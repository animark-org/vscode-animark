import { readdirSync, readFileSync } from "node:fs";
import path from "node:path";
import { describe, expect, it, vi } from "vitest";
import { analyzeDsl, isLintable } from "../src/analyze";
import { AnimarkClient, buildRpcRequest, MAX_DSL_CHARS } from "../src/api/client";
import { DEFAULT_API_URL, resolveServiceConfig } from "../src/api/config";

const reply = (structuredContent: unknown, extra: Record<string, unknown> = {}) => (_url: unknown, init: RequestInit) => {
  const { id } = JSON.parse(String(init.body)) as { id: number };
  return Promise.resolve(Response.json({ jsonrpc: "2.0", id, result: { content: [], structuredContent, ...extra } }));
};
const fetchOf = (impl: (url: unknown, init: RequestInit) => Promise<Response>) => vi.fn(impl) as unknown as typeof fetch & ReturnType<typeof vi.fn>;
const client = (f: typeof fetch, settings: { apiUrl?: string; apiKey?: string } = {}, now?: () => number) => new AnimarkClient(() => settings, f, now);
const valid = { valid: true, diagramType: "flowchart", errors: [] };

describe("service configuration", () => {
  it("defaults to the hosted endpoint and trims a private one", () => {
    expect(resolveServiceConfig({})).toEqual({ apiUrl: DEFAULT_API_URL });
    expect(resolveServiceConfig({ apiUrl: " https://animark.corp.example/api/mcp/ ", apiKey: " tok_1 " })).toEqual({ apiUrl: "https://animark.corp.example/api/mcp", apiKey: "tok_1" });
  });

  it.each([{ apiUrl: "nope" }, { apiUrl: "http://example.com/api/mcp" }, { apiUrl: "https://u:p@example.com" }, { apiUrl: "https://example.com/?k=1" }, { apiKey: "a b" }])("rejects %o", (raw) => {
    expect(() => resolveServiceConfig(raw)).toThrow();
  });
});

describe("request building", () => {
  it("is one stateless tools/call, with a bearer token only when configured", () => {
    const r = buildRpcRequest({ apiUrl: DEFAULT_API_URL }, 7, "render_diagram", { dsl: "flowchart", theme: "dark" });
    expect(r.url).toBe(DEFAULT_API_URL);
    expect(r.init.redirect).toBe("error");
    expect(r.init.headers.Authorization).toBeUndefined();
    expect(JSON.parse(r.init.body)).toEqual({ jsonrpc: "2.0", id: 7, method: "tools/call", params: { name: "render_diagram", arguments: { dsl: "flowchart", theme: "dark" } } });
    expect(buildRpcRequest({ apiUrl: DEFAULT_API_URL, apiKey: "tok" }, 1, "validate_dsl", {}).init.headers.Authorization).toBe("Bearer tok");
  });

  it("reads event-stream responses", async () => {
    const f = fetchOf((_u, init) => {
      const { id } = JSON.parse(String(init.body)) as { id: number };
      return Promise.resolve(new Response(`event: message\ndata: ${JSON.stringify({ jsonrpc: "2.0", id, result: { structuredContent: valid } })}\n\n`, { headers: { "content-type": "text/event-stream" } }));
    });
    expect((await client(f).validate("flowchart")).valid).toBe(true);
  });
});

describe("caching and quota", () => {
  it("coalesces identical calls and reuses a render verdict for validation", async () => {
    const f = fetchOf(reply({ ...valid, svg: "<svg></svg>", width: 10, height: 10, theme: "light" }));
    const c = client(f);
    await Promise.all([c.render("flowchart\na -> b", "light"), c.render("flowchart\na -> b", "light")]);
    expect((await c.validate("flowchart\na -> b")).valid).toBe(true);
    expect(f).toHaveBeenCalledTimes(1);
  });

  it("backs off after HTTP 429 without sending more requests, then recovers", async () => {
    let t = 0;
    let limited = true;
    const f = fetchOf((u, init) => (limited ? Promise.resolve(new Response("", { status: 429, headers: { "retry-after": "5" } })) : reply(valid)(u, init)));
    const c = client(f, {}, () => t);
    await expect(c.validate("flowchart\na")).rejects.toMatchObject({ kind: "rate-limit", retryAfterMs: 5000 });
    await expect(c.validate("flowchart\nb")).rejects.toMatchObject({ kind: "rate-limit" });
    expect(f).toHaveBeenCalledTimes(1);
    t = 6000;
    limited = false;
    expect((await c.validate("flowchart\nb")).valid).toBe(true);
  });
});

describe("error degradation", () => {
  it.each([
    ["network", () => Promise.reject(new TypeError("fetch failed"))],
    ["auth", () => Promise.resolve(new Response("", { status: 401 }))],
    ["server", () => Promise.resolve(new Response("", { status: 502 }))],
    ["bad-response", () => Promise.resolve(new Response("<html>"))],
  ])("reports %s errors and does not cache them", async (kind, impl) => {
    const f = fetchOf(impl);
    const c = client(f);
    await expect(c.validate("flowchart")).rejects.toMatchObject({ kind });
    await expect(c.validate("flowchart")).rejects.toMatchObject({ kind });
    expect(f).toHaveBeenCalledTimes(2);
  });

  it("treats a tool-level error and a non-SVG render as failures", async () => {
    await expect(client(fetchOf(reply({ error: {} }, { isError: true }))).validate("x")).rejects.toMatchObject({ kind: "server" });
    await expect(client(fetchOf(reply({ ...valid, svg: "<html>" }))).render("x", "dark")).rejects.toMatchObject({ kind: "bad-response" });
  });

  it("never sends oversized DSL or uses an insecure endpoint", async () => {
    const f = fetchOf(reply(valid));
    await expect(client(f).validate("x".repeat(MAX_DSL_CHARS + 1))).rejects.toMatchObject({ kind: "config" });
    await expect(client(f, { apiUrl: "http://example.com" }).validate("x")).rejects.toMatchObject({ kind: "config" });
    expect(f).not.toHaveBeenCalled();
  });
});

describe("diagnostic line mapping", () => {
  const service = (validation: object, lint: object[] = []) => ({ validate: vi.fn(async () => validation as never), lint: vi.fn(async () => ({ supported: true, diagnostics: lint as never })) });

  it("maps errors, warnings and lint findings to document lines, inside a Markdown block too", async () => {
    const s = service(
      { valid: true, errors: [], warnings: [{ line: 2, message: "w" }] },
      [{ ruleId: "ARCH_DIRECT_DB_BYPASS", severity: "error", message: "bypass", remediation: "add a service", line: 3 }, { ruleId: "ARCH_ORPHAN_INFRA_NODE", severity: "info", message: "orphan" }],
    );
    const out = await analyzeDsl("architecture\nservice a(server)[A]\n  a -> db", 10, s);
    expect(out.map((d) => [d.severity, d.line, d.code])).toEqual([["warning", 11, undefined], ["error", 12, "ARCH_DIRECT_DB_BYPASS"], ["info", 10, "ARCH_ORPHAN_INFRA_NODE"]]);
    expect(out[1]).toMatchObject({ startChar: 2, message: "bypass\nFix: add a service" });
  });

  it("skips lint for unsupported types, invalid DSL and empty text", async () => {
    const s = service({ valid: true, errors: [] });
    await analyzeDsl("sankey\nA -> B : 1", 0, s);
    expect(await analyzeDsl("  \n", 0, s)).toEqual([]);
    const bad = service({ valid: false, errors: [{ line: 1, message: "e" }] });
    await analyzeDsl("flowchart", 0, bad);
    expect(s.lint).not.toHaveBeenCalled();
    expect(bad.lint).not.toHaveBeenCalled();
    expect(isLintable("// c\nanimark flowchart LR")).toBe(true);
  });
});

describe("published bundle boundary", () => {
  it("extension sources never import repository internals", () => {
    const root = path.resolve(__dirname, "../src");
    const files = readdirSync(root, { recursive: true, encoding: "utf8" }).filter((f) => f.endsWith(".ts"));
    expect(files.length).toBeGreaterThan(10);
    for (const f of files) expect(readFileSync(path.join(root, f), "utf8"), f).not.toMatch(/from\s+["'](@\/|(\.\.\/){3,})|import\(\s*["']@\//);
  });
});

describe("403 responses", () => {
  const validate = (body: string) => client(fetchOf(() => Promise.resolve(new Response(body, { status: 403 })))).validate("flowchart");

  it("explains SSO_REQUIRED and keeps the apiKey hint for other 403s", async () => {
    await expect(validate(JSON.stringify({ code: "SSO_REQUIRED" }))).rejects.toMatchObject({ kind: "auth", message: expect.stringContaining("Organization enforces SSO") });
    await expect(validate("Forbidden")).rejects.toMatchObject({ kind: "auth", message: expect.stringContaining("Check animark.apiKey") });
  });
});
