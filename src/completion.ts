import * as vscode from "vscode";
import { currentCapabilities } from "./capabilities";
import { diagramIdOf, diagramTypes, headerIndex, ROUTING_VALUES, supportsPin } from "./dsl-language";
import { completionContext, FLAG_VALUES, inComment, ROLE_VALUES, semanticKeyDoc, semanticKeysFor, statusValuesFor, STYLE_VALUES, type SemanticKey } from "./semantics";

const K = vscode.CompletionItemKind;

const values = (list: readonly string[]): vscode.CompletionItem[] => list.map((v) => new vscode.CompletionItem(v, K.EnumMember));

/** 键的插入文本: 取值固定的键直接补 `true`, 其余补 `key: ` 并立刻再弹出取值 */
function keyItem(key: SemanticKey, doc: string): vscode.CompletionItem {
  const item = new vscode.CompletionItem(key, K.Property);
  item.documentation = new vscode.MarkdownString(doc);
  if (key === "current" || key === "critical" || key === "particles") {
    item.insertText = `${key}: true`;
  } else {
    item.insertText = `${key}: `;
    item.command = { command: "editor.action.triggerSuggest", title: "Suggest values" };
  }
  return item;
}

/** 图型名 (图头行) / `@pin` (仅 2D 图型) / `{ }` 里该图型支持的语义键 / `status:` 等键之后的合法取值 / `routing:` 取值 */
export function registerCompletion(): vscode.Disposable {
  return vscode.languages.registerCompletionItemProvider({ language: "animark" }, {
    provideCompletionItems(doc, pos) {
      const lines = doc.getText().split(/\r\n|\r|\n/);
      const text = doc.lineAt(pos.line).text.slice(0, pos.character);
      const caps = currentCapabilities();
      const head = headerIndex(lines, caps.headerRules);
      if (head < 0 || pos.line <= head && /^\s*(?:animark\s+)?[A-Za-z-]*:?$/.test(text)) {
        return diagramTypes(caps).map((t) => {
          const item = new vscode.CompletionItem(t.id, K.Class);
          item.detail = `${t.label} · ${t.category}`;
          item.documentation = t.useCase.length > 200 ? `${t.useCase.slice(0, 199)}…` : t.useCase;
          return item;
        });
      }
      if (inComment(text)) return undefined;
      if (/\brouting\s*:\s*[a-z]*$/i.test(text)) return values(ROUTING_VALUES);
      const ctx = completionContext(text);
      if (ctx?.kind === "value") {
        const id = diagramIdOf(lines, caps);
        const type = id ? caps.byId.get(id) : undefined;
        if (ctx.key === "status") return values(statusValuesFor(type, caps));
        if (ctx.key === "role") return values(ROLE_VALUES);
        if (ctx.key === "style") return values(STYLE_VALUES);
        if (ctx.key === "current" || ctx.key === "critical" || ctx.key === "particles") return values(FLAG_VALUES);
        return undefined;
      }
      if (ctx?.kind === "key") {
        const id = diagramIdOf(lines, caps);
        const type = id ? caps.byId.get(id) : undefined;
        return semanticKeysFor(type, ctx.line).map((k) => keyItem(k, semanticKeyDoc(k, type, caps)));
      }
      if (/^\s*@[a-z]*$/.test(text) && supportsPin(diagramIdOf(lines, caps), caps)) {
        const item = new vscode.CompletionItem("@pin", K.Keyword);
        item.insertText = new vscode.SnippetString("@pin ${1:nodeId} (${2:x}, ${3:y})");
        item.documentation = "Pin a node to fixed canvas coordinates (2D layout anchor).";
        item.detail = `${diagramIdOf(lines, caps)} supports 2D pinning`;
        return [item];
      }
      return undefined;
    },
  }, "@", ":", " ", "{", ",");
}
