import * as vscode from "vscode";
import { extractDslBlocks } from "./dsl-blocks";

const MARKDOWN_SELECTOR: vscode.DocumentSelector = [{ language: "markdown" }, { language: "mdx" }];

/** 在 .md / .mdx 的 ```animark 围栏上方提供 「▶ Preview in AniMark」 */
export function registerCodeLens(): vscode.Disposable {
  const emitter = new vscode.EventEmitter<void>();
  const provider: vscode.CodeLensProvider = {
    onDidChangeCodeLenses: emitter.event,
    provideCodeLenses(doc) {
      return extractDslBlocks(doc.getText()).map(
        (b) =>
          new vscode.CodeLens(new vscode.Range(b.fenceLine, 0, b.fenceLine, 0), {
            title: "▶ Preview in AniMark",
            command: "animark.previewBlock",
            arguments: [doc.uri, b.index],
            tooltip: "Render this animark block in the side preview",
          }),
      );
    },
  };
  return vscode.Disposable.from(emitter, vscode.languages.registerCodeLensProvider(MARKDOWN_SELECTOR, provider));
}
