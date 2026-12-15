import * as vscode from "vscode";
import { DIAGRAM_DOCS, DIAGRAM_IDS, diagramIdOf, headerIndex, pinDoc, ROUTING_DOC } from "./dsl-language";

const md = (s: string) => new vscode.MarkdownString(s);

/** 图头 → 图型说明; `@pin` 行 → 语法与支持范围; `routing:` → 线型说明 */
export function registerHover(): vscode.Disposable {
  return vscode.languages.registerHoverProvider({ language: "animark" }, {
    provideHover(doc, pos) {
      const lines = doc.getText().split(/\r\n|\r|\n/);
      const text = doc.lineAt(pos.line).text;
      if (/^[ \t]*@pin(?![\w-])/.test(text)) {
        const end = text.indexOf("@pin") + 4;
        return new vscode.Hover(md(pinDoc(diagramIdOf(lines))), new vscode.Range(pos.line, end - 4, pos.line, end));
      }
      if (pos.line === headerIndex(lines)) {
        const id = diagramIdOf(lines);
        if (id && (DIAGRAM_IDS as readonly string[]).includes(id)) return new vscode.Hover(md(`**${id}** — ${DIAGRAM_DOCS[id as keyof typeof DIAGRAM_DOCS]}`));
      }
      const r = doc.getWordRangeAtPosition(pos, /\brouting(?=\s*:)/);
      return r ? new vscode.Hover(md(ROUTING_DOC), r) : undefined;
    },
  });
}
