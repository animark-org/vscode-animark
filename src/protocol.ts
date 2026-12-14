// Extension Host ⇄ Webview 消息协议 (纯类型 + 运行时校验, 不依赖 vscode / DOM, 可单测)。

export type PreviewTheme = "light" | "dark";
export type ThemePref = "auto" | PreviewTheme;
export type ExportFormat = "svg" | "png";

export type HostToWebview =
  /** key 标识来源 (uri#block), 变化即视为切换文件 → 重置视口 */
  | { type: "render"; svg: string; theme: PreviewTheme; key: string }
  | { type: "themePref"; pref: ThemePref }
  | { type: "exportPng" }
  | { type: "empty"; message: string }
  /** 保留上一帧, 仅展示非阻塞提示条 */
  | { type: "diagnostic"; message: string; line?: number }
  | { type: "clearDiagnostic" };

export type WebviewToHost =
  | { type: "ready" }
  | { type: "rendered"; ok: boolean; error?: string }
  | { type: "revealLine"; line: number }
  | { type: "setTheme"; pref: ThemePref }
  | { type: "saveSvg" }
  | { type: "exportPng"; dataUrl: string }
  | { type: "openInStudio" };

export const MAX_EXPORT_SVG_CHARS = 20_000_000;
export const MAX_EXPORT_PNG_CHARS = 60_000_000;
export const MAX_REVEAL_LINE = 10_000_000;
const PNG_DATA_URL_PREFIX = "data:image/png;base64,";

const isTheme = (v: unknown): v is PreviewTheme => v === "light" || v === "dark";
const isPref = (v: unknown): v is ThemePref => v === "auto" || isTheme(v);
const isLine = (v: unknown): v is number => typeof v === "number" && Number.isInteger(v) && v >= 1 && v <= MAX_REVEAL_LINE;

/** Host → Webview 消息同样做形状校验 (Webview 不信任任意 postMessage 来源) */
export function parseHostMessage(raw: unknown): HostToWebview | undefined {
  if (typeof raw !== "object" || raw === null) return undefined;
  const m = raw as Record<string, unknown>;
  switch (m.type) {
    case "render":
      if (typeof m.svg !== "string" || !m.svg.startsWith("<svg") || m.svg.length > MAX_EXPORT_SVG_CHARS || !isTheme(m.theme) || typeof m.key !== "string") return undefined;
      return { type: "render", svg: m.svg, theme: m.theme, key: m.key };
    case "themePref":
      return isPref(m.pref) ? { type: "themePref", pref: m.pref } : undefined;
    case "exportPng":
      return { type: "exportPng" };
    case "empty":
      return typeof m.message === "string" ? { type: "empty", message: m.message.slice(0, 500) } : undefined;
    case "diagnostic":
      if (typeof m.message !== "string") return undefined;
      if (m.line === undefined) return { type: "diagnostic", message: m.message.slice(0, 500) };
      return isLine(m.line) ? { type: "diagnostic", message: m.message.slice(0, 500), line: m.line } : undefined;
    case "clearDiagnostic":
      return { type: "clearDiagnostic" };
    default:
      return undefined;
  }
}

/** Webview 来的消息不可信: 严格校验形状与上限, 非法返回 undefined */
export function parseWebviewMessage(raw: unknown): WebviewToHost | undefined {
  if (typeof raw !== "object" || raw === null) return undefined;
  const m = raw as Record<string, unknown>;
  switch (m.type) {
    case "ready":
    case "saveSvg":
    case "openInStudio":
      return { type: m.type };
    case "rendered":
      if (typeof m.ok !== "boolean") return undefined;
      return typeof m.error === "string" ? { type: "rendered", ok: m.ok, error: m.error.slice(0, 500) } : { type: "rendered", ok: m.ok };
    case "revealLine":
      return isLine(m.line) ? { type: "revealLine", line: m.line } : undefined;
    case "setTheme":
      return isPref(m.pref) ? { type: "setTheme", pref: m.pref } : undefined;
    case "exportPng":
      if (typeof m.dataUrl !== "string" || !m.dataUrl.startsWith(PNG_DATA_URL_PREFIX) || m.dataUrl.length > MAX_EXPORT_PNG_CHARS) return undefined;
      return { type: "exportPng", dataUrl: m.dataUrl };
    default:
      return undefined;
  }
}

export function decodePngDataUrl(dataUrl: string): Uint8Array {
  if (!dataUrl.startsWith(PNG_DATA_URL_PREFIX)) throw new Error("not a PNG data URL");
  return Uint8Array.from(Buffer.from(dataUrl.slice(PNG_DATA_URL_PREFIX.length), "base64"));
}
