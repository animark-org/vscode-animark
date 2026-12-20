import { describe, expect, it, vi } from "vitest";
import { AnimarkClient, renderLocaleOf, type RenderLocale } from "../src/api/client";

const ok = { valid: true, diagramType: "flowchart", errors: [], svg: "<svg></svg>", width: 1, height: 1, theme: "light" };
type Call = { url: string; args: Record<string, unknown> };

function server(rejectLocale: boolean) {
  const calls: Call[] = [];
  const f = vi.fn(async (url: unknown, init: RequestInit) => {
    const body = JSON.parse(String(init.body)) as { id: number; params: { arguments: Record<string, unknown> } };
    calls.push({ url: String(url), args: body.params.arguments });
    if (rejectLocale && "locale" in body.params.arguments) {
      return Response.json({ jsonrpc: "2.0", id: body.id, error: { code: -32602, message: "Input validation error: Invalid arguments for tool render_diagram: unrecognized key locale" } });
    }
    return Response.json({ jsonrpc: "2.0", id: body.id, result: { content: [], structuredContent: ok } });
  }) as unknown as typeof fetch;
  return { calls, f };
}
const make = (f: typeof fetch, locale: RenderLocale | undefined, apiUrl = "https://a.example/api/mcp") => new AnimarkClient(() => ({ apiUrl }), f, undefined, () => locale);

describe("render locale from the IDE language", () => {
  it.each([
    ["zh-cn", "zh-CN"],
    ["zh-tw", "zh-CN"],
    ["en", "en"],
    ["ja", "en"],
    ["zh", "zh-CN"],
    ["ZH-HK", "zh-CN"],
    ["", "en"],
    [undefined, "en"],
  ])("%s → %s", (lang, expected) => {
    expect(renderLocaleOf(lang)).toBe(expected);
  });

  it.each(["zh-cn", "zh-tw", "en", "ja"])("sends the locale for %s in the render request", async (lang) => {
    const s = server(false);
    await make(s.f, renderLocaleOf(lang)).render("flowchart\na -> b", "dark");
    expect(s.calls).toEqual([{ url: "https://a.example/api/mcp", args: { dsl: "flowchart\na -> b", theme: "dark", locale: lang.startsWith("zh") ? "zh-CN" : "en" } }]);
  });

  it("sends no locale when none is configured", async () => {
    const s = server(false);
    await make(s.f, undefined).render("flowchart", "light");
    expect(s.calls[0].args).toEqual({ dsl: "flowchart", theme: "light" });
  });
});

describe("endpoints that reject locale", () => {
  it("retries once without locale, then remembers the endpoint per URL", async () => {
    const s = server(true);
    const c = make(s.f, "zh-CN");
    const r = await c.render("flowchart\na -> b", "light");
    expect(r.svg).toBe("<svg></svg>");
    expect(s.calls.map((x) => "locale" in x.args)).toEqual([true, false]);
    expect(c.localeUnsupported()).toBe(true);

    await c.render("flowchart\na -> c", "light"); // next diagram: no wasted first attempt
    expect(s.calls.slice(2).map((x) => "locale" in x.args)).toEqual([false]);
  });

  it("does not carry the verdict over to a different endpoint", async () => {
    const s = server(true);
    let url = "https://old.example/api/mcp";
    const c = new AnimarkClient(() => ({ apiUrl: url }), s.f, undefined, () => "zh-CN");
    await c.render("flowchart", "light");
    url = "https://new.example/api/mcp";
    expect(c.localeUnsupported()).toBe(false);
    await c.render("flowchart", "light");
    expect(s.calls[s.calls.length - 2].args).toHaveProperty("locale"); // tried again at the new URL
  });

  it("only retries on parameter rejection: other errors surface unchanged, with a single request", async () => {
    const f = vi.fn(async (_u: unknown, init: RequestInit) => Response.json({ jsonrpc: "2.0", id: (JSON.parse(String(init.body)) as { id: number }).id, error: { code: -32603, message: "boom" } })) as unknown as typeof fetch;
    const c = make(f, "zh-CN");
    await expect(c.render("flowchart", "light")).rejects.toMatchObject({ kind: "server" });
    expect(f).toHaveBeenCalledTimes(1);
    expect(c.localeUnsupported()).toBe(false);
  });

  it("a rejection with no locale in play is not retried", async () => {
    const s = server(false);
    const f = vi.fn(async (_u: unknown, init: RequestInit) => Response.json({ jsonrpc: "2.0", id: (JSON.parse(String(init.body)) as { id: number }).id, error: { code: -32602, message: "bad dsl arg" } })) as unknown as typeof fetch;
    await expect(make(f, undefined).render("x", "light")).rejects.toMatchObject({ invalidParams: true });
    expect(f).toHaveBeenCalledTimes(1);
    void s;
  });

  it("validate() reuses the cached render whether or not it carried a locale", async () => {
    const s = server(true);
    const c = make(s.f, "zh-CN");
    await c.render("flowchart", "light");
    const before = s.calls.length;
    expect((await c.validate("flowchart")).valid).toBe(true);
    expect(s.calls.length).toBe(before);
  });
});
