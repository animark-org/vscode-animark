// Webview Content-Security-Policy (纯函数, 不依赖 vscode, 可单测)。
// 脚本只允许带 nonce 的 webview.js; 图表 SVG 以 <img data:> 加载, 其中的脚本不会执行。
export function buildCsp(cspSource: string, nonce: string): string {
  return [
    "default-src 'none'",
    "base-uri 'none'",
    `style-src ${cspSource} 'unsafe-inline'`,
    `script-src 'nonce-${nonce}'`,
    `img-src ${cspSource} data:`,
  ].join("; ");
}
