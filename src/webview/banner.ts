/** 提示条文案。部分服务端消息自带 "(line N)", 同一行号不重复追加 */
export function bannerText(message: string, line?: number): string {
  if (line === undefined) return `⚠ ${message}`;
  const named = new RegExp(`(?:line|行)\\s*${line}(?!\\d)`, "i").test(message);
  return `⚠ ${message}${named ? "" : ` (line ${line})`} — click to jump`;
}
