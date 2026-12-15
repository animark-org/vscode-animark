import * as vscode from "vscode";
import { DIAGRAM_CATALOG, DIAGRAM_TYPES, diagramIdOf, headerIndex, ROUTING_VALUES, supportsPin } from "./dsl-language";

const K = vscode.CompletionItemKind;

/** 图型名 (图头行) / `@pin` (仅 2D 图型) / `routing:` 取值 */
export function registerCompletion(): vscode.Disposable {
  return vscode.languages.registerCompletionItemProvider({ language: "animark" }, {
    provideCompletionItems(doc, pos) {
      const lines = doc.getText().split(/\r\n|\r|\n/);
      const text = doc.lineAt(pos.line).text.slice(0, pos.character);
      const head = headerIndex(lines);
      if (head < 0 || pos.line <= head && /^\s*(?:animark\s+)?[A-Za-z-]*$/.test(text)) {
        return DIAGRAM_TYPES.map((id) => {
          const item = new vscode.CompletionItem(id, K.Class);
          item.detail = DIAGRAM_CATALOG[id].category;
          item.documentation = DIAGRAM_CATALOG[id].aiSummary;
          return item;
        });
      }
      if (/\brouting\s*:\s*[a-z]*$/i.test(text)) return ROUTING_VALUES.map((v) => new vscode.CompletionItem(v, K.EnumMember));
      if (/^\s*@[a-z]*$/.test(text) && supportsPin(diagramIdOf(lines))) {
        const item = new vscode.CompletionItem("@pin", K.Keyword);
        item.insertText = new vscode.SnippetString("@pin ${1:nodeId} (${2:x}, ${3:y})");
        item.documentation = "Pin a node to fixed canvas coordinates (2D layout anchor).";
        item.detail = `${diagramIdOf(lines)} supports 2D pinning`;
        return [item];
      }
      return undefined;
    },
  }, "@", ":", " ");
}
