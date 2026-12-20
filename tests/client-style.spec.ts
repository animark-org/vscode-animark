import { describe, expect, it, vi } from "vitest";
import { AnimarkClient } from "../src/api/client";
import snapshotJson from "../src/capabilities.snapshot.json";
import { parseCapabilities } from "../src/capabilities";

const reply = (structuredContent: unknown) => (_url: unknown, init: RequestInit) => {
  const { id } = JSON.parse(String(init.body)) as { id: number };
  return Promise.resolve(Response.json({ jsonrpc: "2.0", id, result: { content: [], structuredContent } }));
};
const invalidParams = (_url: unknown, init: RequestInit) => {
  const { id } = JSON.parse(String(init.body)) as { id: number };
  return Promise.resolve(Response.json({ jsonrpc: "2.0", id, error: { code: -32602, message: "Unrecognized key: style" } }));
};
const fetchOf = (impl: (url: unknown, init: RequestInit) => Promise<Response>) => vi.fn(impl) as unknown as typeof fetch & ReturnType<typeof vi.fn>;
const bodies = (f: ReturnType<typeof vi.fn>) => f.mock.calls.map((c) => JSON.parse(String((c[1] as RequestInit).body)).params as { name: string; arguments: Record<string, unknown> });
const valid = { valid: true, errors: [] };

describe("validate with style findings (animark.diagnostics.style)", () => {
  it("sends style: true to validate_dsl and keeps severity / fix on the warnings", async () => {
    const f = fetchOf(reply({ ...valid, warnings: [{ line: 2, code: "no-literal-color", message: "Hard-coded colour", severity: "info", fix: "Delete it.", docs: "https://x" }] }));
    const r = await new AnimarkClient(() => ({}), f).validate("flowchart\nnode a { fill: red }", { style: true });
    expect(bodies(f)).toEqual([{ name: "validate_dsl", arguments: { dsl: "flowchart\nnode a { fill: red }", style: true } }]);
    expect(r.warnings?.[0]).toMatchObject({ code: "no-literal-color", severity: "info", fix: "Delete it." });
  });

  it("caches the style result per apiUrl + DSL: unchanged content is not asked again, other content or endpoint is", async () => {
    const f = fetchOf(reply({ ...valid, warnings: [{ message: "w" }] }));
    let url = "https://a.example/api/mcp";
    const c = new AnimarkClient(() => ({ apiUrl: url }), f);
    expect(c.cachedStyle("flowchart\na")).toBeUndefined();
    await c.validate("flowchart\na", { style: true });
    await c.validate("flowchart\na", { style: true });
    expect(f).toHaveBeenCalledTimes(1);
    expect(c.cachedStyle("flowchart\na")?.warnings).toHaveLength(1);
    await c.validate("flowchart\nb", { style: true });
    expect(f).toHaveBeenCalledTimes(2);
    url = "https://b.example/api/mcp";
    expect(c.cachedStyle("flowchart\na")).toBeUndefined();
    await c.validate("flowchart\na", { style: true });
    expect(f).toHaveBeenCalledTimes(3);
  });

  it("does not send style when it is off: the request is exactly the old one", async () => {
    const f = fetchOf(reply(valid));
    await new AnimarkClient(() => ({}), f).validate("flowchart\na");
    await new AnimarkClient(() => ({}), f).validate("flowchart\nb", { style: false });
    expect(bodies(f).map((b) => b.arguments)).toEqual([{ dsl: "flowchart\na" }, { dsl: "flowchart\nb" }]);
  });

  it("does not reuse a render verdict when style is on (a render has no style findings)", async () => {
    const f = fetchOf(reply({ ...valid, svg: "<svg></svg>", width: 1, height: 1, theme: "light" }));
    const c = new AnimarkClient(() => ({}), f);
    await c.render("flowchart\na -> b", "light");
    await c.validate("flowchart\na -> b");
    expect(f).toHaveBeenCalledTimes(1); // style off: reused
    await c.validate("flowchart\na -> b", { style: true });
    expect(f).toHaveBeenCalledTimes(2);
    expect(bodies(f)[1].name).toBe("validate_dsl");
  });

  it("an older runner that rejects the parameter: retried once without it, and remembered", async () => {
    const f = fetchOf((u, init) => (JSON.parse(String(init.body)).params.arguments.style ? invalidParams(u, init) : reply(valid)(u, init)));
    const c = new AnimarkClient(() => ({}), f);
    expect((await c.validate("flowchart\na", { style: true })).valid).toBe(true);
    expect(c.styleUnsupported()).toBe(true);
    expect(bodies(f).map((b) => b.arguments.style)).toEqual([true, undefined]);
    await c.validate("flowchart\nb", { style: true });
    expect(bodies(f).slice(2).map((b) => b.arguments.style)).toEqual([undefined]); // no second attempt with style
  });

  it("other errors are not swallowed", async () => {
    const f = fetchOf(() => Promise.resolve(new Response("", { status: 500 })));
    await expect(new AnimarkClient(() => ({}), f).validate("flowchart\na", { style: true })).rejects.toMatchObject({ kind: "server" });
  });
});

describe("listCapabilities", () => {
  it("returns the whole list_diagram_types response, which parseCapabilities accepts", async () => {
    const f = fetchOf(reply(snapshotJson));
    const c = new AnimarkClient(() => ({ apiUrl: "https://corp.example/api/mcp/" }), f);
    expect(c.endpoint()).toBe("https://corp.example/api/mcp");
    const raw = await c.listCapabilities();
    expect(bodies(f)[0]).toEqual({ name: "list_diagram_types", arguments: {} });
    expect(parseCapabilities(raw, "server")?.types).toHaveLength(40);
  });
  it("an old runner's response (no capabilities) is not usable and the caller keeps the snapshot", async () => {
    const f = fetchOf(reply({ count: 1, types: [{ id: "flowchart", label: "Flowchart", useCase: "", skeleton: "flowchart" }] }));
    expect(parseCapabilities(await new AnimarkClient(() => ({}), f).listCapabilities(), "server")).toBeUndefined();
  });
});
