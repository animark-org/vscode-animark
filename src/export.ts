// 导出的纯函数 (无 vscode / DOM 依赖, 可单测)。
//
// 对齐结论 (docs/ALIGN_AUDIT.md §1.2 / §6.4):
//  - 服务端没有 PNG 导出工具 (render_diagram 只附 ≤2 MiB 的聊天预览图, 依赖可选的 sharp, 字体取决于服务器);
//  - 8c.3 的导出脚注由共享的 composeDiagramSvg 写进了服务端返回的 SVG, 所以直接保存 SVG、或把它光栅化, 都自带脚注;
//  - SVG 不内嵌字体, 字形取决于看图的机器 → 这里补一条 CJK 回退链, 并在纯中文内容时标注 xml:lang。

export type ExportTheme = "light" | "dark";

/** Paper 画布色, 与服务端 paperCanvas() / Studio 导出底色一致 */
export const PAPER_CANVAS: Record<ExportTheme, string> = { light: "#FAF8F5", dark: "#0F0E0D" };

export const PNG_SCALE = 2;
const MAX_PNG_SIDE = 16_000;

/** PNG 目标尺寸: 源尺寸的 2 倍; 极大的图为不超过画布上限而降倍率 */
export function pngExportSize(width: number, height: number): { width: number; height: number; scale: number } {
  const w = Math.max(1, width);
  const h = Math.max(1, height);
  const scale = Math.min(PNG_SCALE, MAX_PNG_SIDE / Math.max(w, h));
  return { width: Math.max(1, Math.round(w * scale)), height: Math.max(1, Math.round(h * scale)), scale };
}

/** 读 PNG 的 IHDR 得到像素尺寸; 不是 PNG 返回 undefined */
export function pngSizeOf(bytes: Uint8Array): { width: number; height: number } | undefined {
  const sig = [0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a];
  if (bytes.length < 24 || sig.some((b, i) => bytes[i] !== b)) return undefined;
  const v = new DataView(bytes.buffer, bytes.byteOffset, bytes.byteLength);
  return { width: v.getUint32(16), height: v.getUint32(20) };
}

// 各平台的中文无衬线字体; 不加引号, 在 CSS 里多词族名按标识符序列同样合法, 因此放进任何引号环境的属性都安全
const CJK_FALLBACK = ["PingFang SC", "Hiragino Sans GB", "Microsoft YaHei", "Noto Sans CJK SC", "Source Han Sans SC", "WenQuanYi Micro Hei"];

function addCjkFallback(list: string): string {
  const have = new Set(list.split(",").map((f) => f.trim().replace(/^(?:['"]|&apos;|&quot;)|(?:['"]|&apos;|&quot;)$/g, "").toLowerCase()));
  const extra = CJK_FALLBACK.filter((f) => !have.has(f.toLowerCase()));
  if (!extra.length) return list;
  const parts = list.split(",").map((f) => f.trim()).filter(Boolean);
  // 放在通用族 (sans-serif 等) 之前, 否则回退链走不到
  const generic = parts.findIndex((f) => /^(sans-serif|serif|system-ui|monospace)$/i.test(f));
  parts.splice(generic === -1 ? parts.length : generic, 0, ...extra);
  return parts.join(", ");
}

const HAN = /[\u3400-\u9fff\uf900-\ufaff]/;
const KANA_HANGUL = /[\u3040-\u30ff\uac00-\ud7af]/;

/**
 * 给服务端 SVG 补上 CJK 字体回退链; 内容含汉字且不含假名 / 谚文时标注 xml:lang="zh-CN",
 * 避免 Han 统一后落到日文 / 韩文字形。幂等; 不改变任何文字、坐标与脚注。
 */
export function withCjkFonts(svg: string): string {
  let out = svg
    .replace(/(\bfont-family\s*=\s*")([^"]*)(")/g, (_m, a: string, list: string, z: string) => a + addCjkFallback(list) + z)
    .replace(/(\bfont-family\s*=\s*')([^']*)(')/g, (_m, a: string, list: string, z: string) => a + addCjkFallback(list) + z)
    .replace(/(font-family\s*:\s*)([^;"'}]*(?:'[^']*'[^;"'}]*)*)/g, (_m, a: string, list: string) => a + addCjkFallback(list));
  const text = out.replace(/<[^>]*>/g, "");
  const root = /^<svg\b[^>]*>/.exec(out)?.[0];
  if (root && !/\b(xml:)?lang\s*=/.test(root) && HAN.test(text) && !KANA_HANGUL.test(text)) {
    out = out.replace(/^<svg\b/, '<svg xml:lang="zh-CN"');
  }
  return out;
}
