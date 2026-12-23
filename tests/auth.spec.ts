import { describe, expect, it, vi } from "vitest";
import { describeKeyCheck, TOKENS_URL } from "../src/api/auth";
import { AnimarkClient, type RenderLocale } from "../src/api/client";
import { AuthNotice } from "../src/auth-notice";

const SERVER = "The API key is invalid, revoked or expired.";
const respond = (status: number, body: unknown, headers: Record<string, string> = {}) =>
  vi.fn(async () => new Response(JSON.stringify(body), { status, headers: { "content-type": "application/json", ...headers } })) as unknown as typeof fetch;

function client(fetchImpl: typeof fetch, settings: { apiUrl?: string; apiKey?: string } = { apiKey: "amk_x" }, locale?: RenderLocale, onUnauthorized = vi.fn()) {
  return new AnimarkClient(() => settings, fetchImpl, Date.now, () => locale, onUnauthorized);
}

describe("HTTP 401", () => {
  const unauthorized = respond(401, { code: "invalid_api_key", message: SERVER });

  it("says why, where to create a token, and keeps the server's explanation", async () => {
    const seen = vi.fn();
    const c = client(unauthorized, { apiKey: "amk_x" }, undefined, seen);
    const error = await c.validate("flowchart").catch((e: Error) => e);
    for (const part of ["invalid, expired or revoked", "avatar menu → API Token", TOKENS_URL, SERVER]) expect((error as Error).message).toContain(part);
    expect((error as Error).message.length).toBeLessThan(500);
    expect(seen).toHaveBeenCalledWith((error as Error).message);
  });

  it("is the same for every request kind, and localised", async () => {
    const seen = vi.fn();
    const c = client(unauthorized, { apiKey: "amk_x" }, "zh-CN", seen);
    for (const run of [() => c.render("a", "light"), () => c.validate("b"), () => c.lint("c"), () => c.listCapabilities()]) await expect(run()).rejects.toThrow("无效、已过期或已吊销");
    expect(seen).toHaveBeenCalledTimes(4);
  });

  it("points a self-hosted endpoint at its own token, not the website", async () => {
    const c = client(unauthorized, { apiUrl: "https://runner.example/api/mcp", apiKey: "t" });
    const error = (await c.validate("flowchart").catch((e: Error) => e)) as Error;
    expect(error.message).toContain("ANIMARK_RUNNER_TOKEN");
    expect(error.message).not.toContain("avatar menu");
  });

  it("pops up once per session for background requests; a command always reports", async () => {
    const show = vi.fn();
    const notice = new AuthNotice(show);
    notice.once("a");
    notice.once("b");
    await new Promise((r) => setTimeout(r, 5));
    expect(show).toHaveBeenCalledTimes(1);
    notice.now("c");
    expect(show).toHaveBeenCalledTimes(2);
    const other = new AuthNotice(show);
    other.once("d");
    other.now("d");
    await new Promise((r) => setTimeout(r, 5));
    expect(show).toHaveBeenCalledTimes(3);
  });
});

describe("Check API Key", () => {
  const list = (limit?: string, status = 200) => respond(status, { jsonrpc: "2.0", id: 1, result: { tools: [] } }, limit ? { "ratelimit-limit": limit } : {});
  const check = (f: typeof fetch, settings?: { apiUrl?: string; apiKey?: string }) => client(f, settings).checkKey();

  it("sends one tools/list", async () => {
    const f = list("300");
    await check(f);
    expect(f).toHaveBeenCalledTimes(1);
    expect(JSON.parse((vi.mocked(f).mock.calls[0][1] as RequestInit).body as string)).toEqual({ jsonrpc: "2.0", id: 1, method: "tools/list" });
  });

  it("reads the token state from the status and RateLimit-Limit", async () => {
    await expect(check(list("120"))).resolves.toEqual({ outcome: "valid", limit: 120, exhausted: false });
    await expect(check(list("600", 429))).resolves.toEqual({ outcome: "valid", limit: 600, exhausted: true });
    await expect(check(list("60"), {})).resolves.toEqual({ outcome: "anonymous", limit: 60 });
    await expect(check(list("60"))).resolves.toEqual({ outcome: "unrecognized", limit: 60 });
    await expect(check(list(), { apiUrl: "https://runner.example/api/mcp", apiKey: "t" })).resolves.toEqual({ outcome: "unknown", hasKey: true });
    await expect(check(respond(401, { message: SERVER }))).resolves.toMatchObject({ outcome: "invalid" });
    await expect(check(respond(503, {}))).rejects.toMatchObject({ kind: "server" });
  });

  it("reports every outcome in both languages; only a rejected token is an error", () => {
    const invalid = describeKeyCheck({ outcome: "invalid", message: "m" }, "en");
    expect(invalid).toEqual({ level: "error", offerKey: true, message: "m" });
    for (const locale of ["en", "zh-CN"] as const) {
      expect(describeKeyCheck({ outcome: "valid", limit: 300, exhausted: false }, locale).message).toContain("300");
      expect(describeKeyCheck({ outcome: "anonymous", limit: 60 }, locale).message).toContain(TOKENS_URL);
      expect(describeKeyCheck({ outcome: "unknown", hasKey: true }, locale).message).toContain("RateLimit-Limit");
    }
  });
});
