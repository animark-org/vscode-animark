import * as vscode from "vscode";
import { currentCapabilities } from "./capabilities";
import { diagramDoc, diagramIdOf, headerIndex, LINK_DOC, pinDoc, ROUTING_DOC } from "./dsl-language";
import { semanticKeyAt, semanticKeyDoc } from "./semantics";

const md = (s: string) => new vscode.MarkdownString(s);

/** 图头 → 图型说明; `@pin` 行 → 语法与支持范围; `@link` 行 → 下钻目标写法; `routing:` → 线型说明; `{ }` 里的语义键 → 含义 + 本图型是否支持 + 文档链接 */
export function registerHover(): vscode.Disposable {
  return vscode.languages.registerHoverProvider({ language: "animark" }, {
    provideHover(doc, pos) {
      const lines = doc.getText().split(/\r\n|\r|\n/);
      const text = doc.lineAt(pos.line).text;
      const caps = currentCapabilities();
      if (/^[ \t]*@pin(?![\w-])/.test(text)) {
        const end = text.indexOf("@pin") + 4;
        return new vscode.Hover(md(pinDoc(diagramIdOf(lines, caps), caps)), new vscode.Range(pos.line, end - 4, pos.line, end));
      }
      if (/^[ \t]*@link(?![\w-])/.test(text)) {
        const at = text.indexOf("@link");
        return new vscode.Hover(md(LINK_DOC), new vscode.Range(pos.line, at, pos.line, at + 5));
      }
      if (pos.line === headerIndex(lines, caps.headerRules)) {
        const id = diagramIdOf(lines, caps);
        if (id) return new vscode.Hover(md(diagramDoc(id, caps)));
      }
      const r = doc.getWordRangeAtPosition(pos, /\brouting(?=\s*:)/);
      if (r) return new vscode.Hover(md(ROUTING_DOC), r);
      const key = semanticKeyAt(text, pos.character);
      if (key) {
        const id = diagramIdOf(lines, caps);
        const body = md(semanticKeyDoc(key.key, id ? caps.byId.get(id) : undefined, caps));
        return new vscode.Hover(body, new vscode.Range(pos.line, key.start, pos.line, key.end));
      }
      return undefined;
    },
  });
}
