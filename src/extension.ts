import * as vscode from "vscode";
import { registerCodeLens } from "./codelens";
import { registerCompletion } from "./completion";
import { registerDiagnostics } from "./diagnostics";
import { generateFromSelection } from "./generators/command";
import { registerHover } from "./hover";
import { PreviewManager } from "./preview";
import { createKeyStore, migrateLegacyKeys, registerKeyCommands } from "./key-commands";
import { createClient, registerCapabilities } from "./service";

export async function activate(context: vscode.ExtensionContext): Promise<void> {
  // 密钥先于任何请求加载进缓存; 迁移不阻塞激活
  const keys = await createKeyStore(context);
  void migrateLegacyKeys(keys);
  const client = createClient(keys);
  // 预览先于诊断注册: 同一次编辑里预览的渲染请求先发出, 诊断可复用它的校验结论
  const preview = new PreviewManager(context, client, keys.onDidChange.bind(keys));
  const capabilities = registerCapabilities(client, keys.onDidChange.bind(keys));
  const onDataChanged = (fn: () => void) => vscode.Disposable.from(keys.onDidChange(fn), capabilities.onDidChange(fn));
  context.subscriptions.push(
    preview,
    capabilities,
    registerCodeLens(),
    registerCompletion(),
    registerHover(),
    registerDiagnostics(client, onDataChanged),
    registerKeyCommands(keys, client),
    vscode.commands.registerCommand("animark.openPreviewSide", () => preview.openForActiveEditor()),
    vscode.commands.registerCommand("animark.previewBlock", (uri: vscode.Uri, blockIndex: number) => preview.openBlock(uri, blockIndex)),
    vscode.commands.registerCommand("animark.export", () => preview.export()),
    vscode.commands.registerCommand("animark.generateFromSelection", (uri?: vscode.Uri, uris?: vscode.Uri[]) => generateFromSelection(client, keys, uri, uris)),
    vscode.commands.registerCommand("animark.openInStudio", () => preview.openInStudio()),
  );
}

export function deactivate(): void {}
