// 「Open in Web Studio」链接: `?dsl=z.<deflate-raw + base64url>` (公开的 URL 编码格式, 与渲染引擎无关)。
import { deflateRawSync } from "node:zlib";
import type { PreviewTheme } from "./protocol";

export const DEFAULT_STUDIO_URL = "https://www.animark.org";
export const MAX_STUDIO_URL_CHARS = 8000;

export type StudioLinkResult = { ok: true; url: string } | { ok: false; reason: "too-long" | "empty"; baseUrl: string };

export function studioBaseUrl(configured: string | undefined): string {
  const v = (configured ?? "").trim();
  return /^https?:\/\//i.test(v) ? v : DEFAULT_STUDIO_URL;
}

export function makeStudioLink(dsl: string, configured: string | undefined, theme?: PreviewTheme): StudioLinkResult {
  const base = studioBaseUrl(configured);
  if (!dsl.trim()) return { ok: false, reason: "empty", baseUrl: base };
  const root = base.trim().replace(/\/+$/, "");
  const q = new URLSearchParams({ dsl: "z." + deflateRawSync(Buffer.from(dsl, "utf8"), { level: 9 }).toString("base64url") });
  if (theme) q.set("theme", theme);
  const url = `${root.endsWith("/studio") ? root : `${root}/studio`}?${q.toString()}`;
  return url.length <= MAX_STUDIO_URL_CHARS ? { ok: true, url } : { ok: false, reason: "too-long", baseUrl: base };
}
