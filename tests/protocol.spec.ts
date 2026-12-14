import { describe, expect, it } from "vitest";
import { decodePngDataUrl, parseHostMessage, parseWebviewMessage } from "../src/protocol";
import { inflateRawSync } from "node:zlib";
import { makeStudioLink, studioBaseUrl } from "../src/studio-url";

/** The public `?dsl=z.<base64url(deflate-raw)>` link format, decoded the way the Studio does */
const decodeDslParam = (param: string | null) => inflateRawSync(Buffer.from(param!.slice(2), "base64url")).toString("utf8");

describe("parseWebviewMessage", () => {
  it("accepts well-formed messages", () => {
    for (const ok of [{ type: "ready" }, { type: "saveSvg" }, { type: "openInStudio" }, { type: "revealLine", line: 12 }, { type: "setTheme", pref: "auto" }, { type: "exportPng", dataUrl: "data:image/png;base64,AAAA" }, { type: "rendered", ok: false, error: "boom" }]) {
      expect(parseWebviewMessage(ok)).toEqual(ok);
    }
  });

  it("rejects malformed or hostile messages", () => {
    for (const bad of [null, undefined, "x", 1, {}, { type: "nope" }, { type: "revealLine" }, { type: "revealLine", line: 0 }, { type: "revealLine", line: 1.5 }, { type: "revealLine", line: "3" }, { type: "revealLine", line: 1e9 }, { type: "setTheme", pref: "blue" }, { type: "exportPng", dataUrl: "data:text/html;base64,AAAA" }, { type: "rendered" }]) {
      expect(parseWebviewMessage(bad), JSON.stringify(bad)).toBeUndefined();
    }
  });

  it("accepts only SVG frames from the host", () => {
    const frame = { type: "render", svg: "<svg></svg>", theme: "dark", key: "k" };
    expect(parseHostMessage(frame)).toEqual(frame);
    expect(parseHostMessage({ ...frame, svg: "<html>" })).toBeUndefined();
    expect(parseHostMessage({ ...frame, theme: "auto" })).toBeUndefined();
  });

  it("decodes PNG data URLs and refuses others", () => {
    expect(Array.from(decodePngDataUrl("data:image/png;base64,iVBORw0="))).toEqual([0x89, 0x50, 0x4e, 0x47, 0x0d]);
    expect(() => decodePngDataUrl("data:image/jpeg;base64,AA")).toThrow();
  });
});

describe("Open in Studio link", () => {
  it("round-trips through Studio's decoder", async () => {
    const dsl = "flowchart\nnode a : 开始\na -> b";
    const r = makeStudioLink(dsl, "https://studio.example.com", "dark");
    expect(r.ok).toBe(true);
    if (!r.ok) return;
    const u = new URL(r.url);
    expect(u.origin + u.pathname).toBe("https://studio.example.com/studio");
    expect(u.searchParams.get("theme")).toBe("dark");
    expect(u.searchParams.get("dsl")).toMatch(/^z\./);
    expect(decodeDslParam(u.searchParams.get("dsl"))).toBe(dsl);
  });

  it("reports too-long DSL (incompressible) and empty DSL", () => {
    let seed = 1;
    const noise = Array.from({ length: 20000 }, () => ((seed = (seed * 1103515245 + 12345) & 0x7fffffff), String.fromCharCode(33 + (seed % 90)))).join("");
    expect(makeStudioLink("flowchart\n" + noise, undefined)).toMatchObject({ ok: false, reason: "too-long" });
    expect(makeStudioLink("  ", undefined)).toMatchObject({ ok: false, reason: "empty" });
  });

  it("falls back to the default base for invalid settings", () => {
    expect(studioBaseUrl("javascript:alert(1)")).toBe("https://www.animark.org");
    expect(studioBaseUrl("")).toBe("https://www.animark.org");
  });
});
