// 导出: 带脚注的图导出 SVG 含脚注文字、中文字体回退、PNG 为 2 倍尺寸与 Paper 底色。
import { readFileSync } from "node:fs";
import path from "node:path";
import { beforeEach, describe, expect, it, vi } from "vitest";

const fake = vi.hoisted(() => ({
  written: [] as Array<{ name: string; bytes: Uint8Array }>,
  receive: undefined as ((m: unknown) => void) | undefined,
  posted: [] as Array<Record<string, unknown>>,
  pickFormat: "svg",
}));

vi.mock("vscode", () => {
  const webview = {
    cspSource: "x",
    html: "",
    asWebviewUri: (u: unknown) => u,
    postMessage: (m: Record<string, unknown>) => fake.posted.push(m),
    onDidReceiveMessage: (fn: (m: unknown) => void) => ((fake.receive = fn), { dispose() {} }),
  };
  const none = () => ({ dispose() {} });
  return {
    ColorThemeKind: { Light: 1, Dark: 2, HighContrastLight: 4 },
    ViewColumn: { One: 1, Beside: -2 },
    Uri: { joinPath: (_b: unknown, ...p: string[]) => ({ path: p.join("/"), toString: () => p.join("/") }) },
    workspace: {
      openTextDocument: async () => doc,
      onDidChangeTextDocument: none,
      onDidChangeConfiguration: none,
      fs: { writeFile: async (u: { path: string }, bytes: Uint8Array) => void fake.written.push({ name: u.path, bytes }) },
    },
    window: {
      activeColorTheme: { kind: 1 },
      get activeTextEditor() {
        return { document: doc };
      },
      onDidChangeActiveTextEditor: none,
      onDidChangeActiveColorTheme: none,
      showQuickPick: async () => ({ format: fake.pickFormat }),
      showSaveDialog: async (o: { defaultUri?: { path: string } }) => ({ path: o.defaultUri?.path ?? "out" }),
      showInformationMessage: async () => undefined,
      showErrorMessage: async () => undefined,
      createWebviewPanel: () => ({ webview, reveal() {}, onDidDispose: () => ({ dispose() {} }), dispose() {}, title: "" }),
    },
  };
});

import { PNG_SCALE, PAPER_CANVAS, pngExportSize, pngSizeOf, withCjkFonts } from "../src/export";
import { PreviewManager } from "../src/preview";
import { decodePngDataUrl } from "../src/protocol";

const fx = (n: string) => readFileSync(path.join(__dirname, "fixtures", n), "utf8");
const FOOTNOTE_SVG = fx("footnote-zh.svg"); // 服务端 (animark-web headless) 对 footnote-zh.animark 的真实输出
const FOOTNOTE_TEXT = "支付结果确认，通知订单聚合并更新读模型";

const doc = {
  text: fx("footnote-zh.animark"),
  languageId: "animark",
  uri: { path: "/proj/checkout.animark", scheme: "file", toString: () => "file:///proj/checkout.animark" },
  getText() {
    return this.text;
  },
};

const ctx = { extensionUri: "x", globalState: { get: (_k: string, d: unknown) => d, update: async () => {} } };
const decode = (b: Uint8Array) => new TextDecoder().decode(b);

beforeEach(() => {
  fake.written.length = 0;
  fake.posted.length = 0;
  fake.pickFormat = "svg";
});

describe("fixture sanity", () => {
  it("the service SVG really carries the 8c.3 footnote (and not as a data-less placeholder)", () => {
    expect(FOOTNOTE_SVG).toContain('class="am-label-footnotes"');
    expect(FOOTNOTE_SVG).toContain(`>${FOOTNOTE_TEXT}</text>`);
    expect(FOOTNOTE_SVG).toContain('font-family="sans-serif"'); // the footnote text has only the generic family
  });
});

describe("Export SVG", () => {
  it("fresh export (no preview open) saves the footnote text and a CJK font chain", async () => {
    const render = vi.fn(async () => ({ valid: true, errors: [], svg: FOOTNOTE_SVG, theme: "light" }));
    await new PreviewManager(ctx as never, { render } as never).export();
    expect(render).toHaveBeenCalledOnce();
    expect(fake.written).toHaveLength(1);
    expect(fake.written[0].name).toBe("checkout.svg");
    const svg = decode(fake.written[0].bytes);
    expect(svg).toContain(FOOTNOTE_TEXT);
    expect(svg).toContain('class="am-label-footnotes"');
    expect(svg).toMatch(/font-family="[^"]*PingFang SC[^"]*Microsoft YaHei[^"]*Noto Sans CJK SC[^"]*sans-serif"/);
    expect(svg).toContain('xml:lang="zh-CN"');
  });

  it("exports exactly what the preview shows: same SVG, footnote included", async () => {
    const render = vi.fn(async () => ({ valid: true, errors: [], svg: FOOTNOTE_SVG, theme: "light" }));
    const mgr = new PreviewManager(ctx as never, { render } as never);
    mgr.openForActiveEditor();
    fake.receive!({ type: "ready" });
    await vi.waitFor(() => expect(fake.posted.some((m) => m.type === "render")).toBe(true));
    const shown = fake.posted.find((m) => m.type === "render")!.svg as string;
    expect(shown).toContain(FOOTNOTE_TEXT);

    render.mockClear();
    await mgr.export();
    expect(render).not.toHaveBeenCalled(); // reuses the frame, no extra request
    expect(decode(fake.written[0].bytes)).toBe(shown);
  });
});

describe("withCjkFonts", () => {
  it("adds the fallback chain before the generic family, in attributes and style, idempotently", () => {
    const once = withCjkFonts('<svg><text font-family="-apple-system, &apos;Segoe UI&apos;, sans-serif">中</text><g style="font-family: Roboto, sans-serif">x</g></svg>');
    expect(once).toContain('font-family="-apple-system, &apos;Segoe UI&apos;, PingFang SC,');
    expect(once).toMatch(/Source Han Sans SC, WenQuanYi Micro Hei, sans-serif"/);
    expect(once).toMatch(/style="font-family: Roboto, PingFang SC,[^"]*, sans-serif"/);
    expect(withCjkFonts(once)).toBe(once);
  });

  it("leaves text, geometry and non-Chinese diagrams alone; never overrides an existing lang", () => {
    const latin = '<svg viewBox="0 0 1 1"><text font-family="sans-serif">API gateway</text></svg>';
    expect(withCjkFonts(latin)).not.toContain("xml:lang");
    expect(withCjkFonts(latin).replace(/font-family="[^"]*"/, "")).toBe(latin.replace(/font-family="[^"]*"/, ""));
    expect(withCjkFonts('<svg xml:lang="en"><text>网关</text></svg>')).toContain('xml:lang="en"');
    expect(withCjkFonts("<svg><text>ゲートウェイ 网关</text></svg>")).not.toContain("xml:lang");
  });
});

describe("Export PNG", () => {
  it("renders at 2x the SVG's own size", () => {
    expect(PNG_SCALE).toBe(2);
    expect(pngExportSize(1012, 698)).toEqual({ width: 2024, height: 1396, scale: 2 });
    expect(pngExportSize(640.4, 100)).toEqual({ width: 1281, height: 200, scale: 2 });
  });

  it("lowers the factor only to stay under the canvas limit", () => {
    const big = pngExportSize(12_000, 600);
    expect(big.width).toBeLessThanOrEqual(16_000);
    expect(big.scale).toBeLessThan(2);
    expect(pngExportSize(0, 0)).toEqual({ width: 2, height: 2, scale: 2 });
  });

  it("uses the Paper canvas colours", () => {
    expect(PAPER_CANVAS).toEqual({ light: "#FAF8F5", dark: "#0F0E0D" });
    expect(FOOTNOTE_SVG).toContain(`fill="${PAPER_CANVAS.light}"`); // matches the server's own page colour
  });

  it("saves the PNG bytes the webview rasterised, whose pixel size is 2x the diagram", async () => {
    const { width, height } = pngExportSize(1012, 698);
    const ihdr = Buffer.alloc(33);
    Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a, 0, 0, 0, 13]).copy(ihdr);
    ihdr.write("IHDR", 12);
    ihdr.writeUInt32BE(width, 16);
    ihdr.writeUInt32BE(height, 20);
    const dataUrl = `data:image/png;base64,${ihdr.toString("base64")}`;
    expect(pngSizeOf(decodePngDataUrl(dataUrl))).toEqual({ width: 2024, height: 1396 });
    expect(pngSizeOf(new Uint8Array([1, 2, 3]))).toBeUndefined();

    const render = vi.fn(async () => ({ valid: true, errors: [], svg: FOOTNOTE_SVG, theme: "light" }));
    const mgr = new PreviewManager(ctx as never, { render } as never);
    mgr.openForActiveEditor();
    fake.receive!({ type: "ready" });
    await vi.waitFor(() => expect(fake.posted.some((m) => m.type === "render")).toBe(true));
    fake.receive!({ type: "exportPng", dataUrl });
    await vi.waitFor(() => expect(fake.written).toHaveLength(1));
    expect(fake.written[0].name).toBe("checkout.png");
    expect(pngSizeOf(fake.written[0].bytes)).toEqual({ width: 2024, height: 1396 });
  });
});
