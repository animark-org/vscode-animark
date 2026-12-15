import * as vscode from "vscode";
import { registerCodeLens } from "./codelens";
import { registerCompletion } from "./completion";
import { registerDiagnostics } from "./diagnostics";
import { generateFromSelection } from "./generators/command";
import { registerHover } from "./hover";
import { PreviewManager } from "./preview";
import { createClient } from "./service";

export function activate(context: vscode.ExtensionContext): void {
  const client = createClient();
  // 预览先于诊断注册: 同一次编辑里预览的渲染请求先发出, 诊断可复用它的校验结论
  const preview = new PreviewManager(context, client);
  context.subscriptions.push(
    preview,
    registerCodeLens(),
    registerCompletion(),
    registerHover(),
    registerDiagnostics(client),
    vscode.commands.registerCommand("animark.openPreviewSide", () => preview.openForActiveEditor()),
    vscode.commands.registerCommand("animark.previewBlock", (uri: vscode.Uri, blockIndex: number) => preview.openBlock(uri, blockIndex)),
    vscode.commands.registerCommand("animark.export", () => preview.export()),
    vscode.commands.registerCommand("animark.generateFromSelection", (uri?: vscode.Uri, uris?: vscode.Uri[]) => generateFromSelection(client, uri, uris)),
    vscode.commands.registerCommand("animark.openInStudio", () => preview.openInStudio()),
  );
}

export function deactivate(): void {}
