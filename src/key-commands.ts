// 密钥相关的 VS Code 胶水: 命令、启动迁移与"删除旧设置"提示。逻辑在 secrets.ts。
import * as vscode from "vscode";
import { describeKeyCheck } from "./api/auth";
import { renderLocaleOf, type AnimarkClient } from "./api/client";
import { showKeyReport } from "./auth-ui";
import { KEY_INFO, KeyStore, settingNames, validateKey, type KeyKind, type LegacySettingsLike } from "./secrets";

const legacySettings: LegacySettingsLike = {
  read(setting) {
    const info = vscode.workspace.getConfiguration().inspect<string>(setting);
    return { global: info?.globalValue, other: info?.workspaceValue ?? info?.workspaceFolderValue };
  },
  async removeGlobal(setting) {
    await vscode.workspace.getConfiguration().update(setting, undefined, vscode.ConfigurationTarget.Global);
  },
};

export async function createKeyStore(ctx: vscode.ExtensionContext): Promise<KeyStore> {
  const keys = new KeyStore(ctx.secrets, legacySettings);
  await keys.load();
  ctx.subscriptions.push(ctx.secrets.onDidChange(() => void keys.refresh()));
  return keys;
}

/** 启动迁移: 不阻塞激活, 失败静默 (旧设置值继续可用) */
export async function migrateLegacyKeys(keys: KeyStore): Promise<void> {
  const report = await keys.migrate().catch(() => ({ migrated: [] as KeyKind[], failed: [] as KeyKind[] }));
  if (!report.migrated.length) return;
  const names = settingNames(report.migrated);
  const remove = "Remove from settings.json";
  const choice = await vscode.window.showInformationMessage(
    `Animark now keeps your ${names} in VS Code's secret storage. The plain-text copy is still in your user settings.`,
    remove,
  );
  if (choice !== remove) return;
  const failed = await keys.removeLegacy(report.migrated);
  if (failed.length) {
    void vscode.window.showWarningMessage(`Animark: could not remove ${settingNames(failed)} automatically. Delete ${failed.length > 1 ? "them" : "it"} from settings.json by hand.`);
  } else {
    void vscode.window.showInformationMessage("Animark: removed the plain-text key from your user settings.");
  }
}

async function promptAndStore(keys: KeyStore, kind: KeyKind, prompt: string): Promise<void> {
  const value = await vscode.window.showInputBox({
    title: `Animark: Set ${KEY_INFO[kind].label}`,
    prompt,
    password: true,
    ignoreFocusOut: true,
    validateInput: validateKey,
  });
  if (value === undefined || !value.trim()) return; // 取消或留空 = 不改; 要清除请用 Clear API Keys
  try {
    await keys.set(kind, value);
    void vscode.window.showInformationMessage(`Animark: ${KEY_INFO[kind].label} saved to secret storage.`);
  } catch (e) {
    void vscode.window.showErrorMessage(`Animark: could not save the key — ${e instanceof Error ? e.message : String(e)}`);
  }
}

async function clearAll(keys: KeyStore): Promise<void> {
  const clear = "Clear Keys";
  const choice = await vscode.window.showWarningMessage(
    "Clear the Animark API key and AI API key stored on this machine?",
    { modal: true, detail: "Any plain-text copy left in your user settings is removed too." },
    clear,
  );
  if (choice !== clear) return;
  try {
    const { legacyRemoveFailed } = await keys.clearAll();
    if (legacyRemoveFailed.length) {
      void vscode.window.showWarningMessage(`Animark: keys cleared, but ${settingNames(legacyRemoveFailed)} could not be removed from settings.json. Delete ${legacyRemoveFailed.length > 1 ? "them" : "it"} by hand.`);
    } else {
      void vscode.window.showInformationMessage("Animark: API keys cleared.");
    }
  } catch (e) {
    void vscode.window.showErrorMessage(`Animark: could not clear the keys — ${e instanceof Error ? e.message : String(e)}`);
  }
}

async function checkKey(client: AnimarkClient): Promise<void> {
  try {
    const result = await vscode.window.withProgress({ location: vscode.ProgressLocation.Window, title: "Animark: checking the API key…" }, () => client.checkKey());
    const report = describeKeyCheck(result, renderLocaleOf(vscode.env.language));
    await showKeyReport({ ...report, message: `Animark: ${report.message}` });
  } catch (e) {
    void vscode.window.showErrorMessage(`Animark: ${e instanceof Error ? e.message : String(e)}`);
  }
}

export function registerKeyCommands(keys: KeyStore, client: AnimarkClient): vscode.Disposable {
  return vscode.Disposable.from(
    vscode.commands.registerCommand("animark.setApiKey", () => promptAndStore(keys, "api", "Token sent to the Animark service as “Authorization: Bearer …”. Stored in VS Code's secret storage, not settings.json.")),
    vscode.commands.registerCommand("animark.setAiApiKey", () => promptAndStore(keys, "ai", "Key sent to animark.ai.endpoint by the AI generators. Stored in VS Code's secret storage, not settings.json.")),
    vscode.commands.registerCommand("animark.clearApiKeys", () => clearAll(keys)),
    vscode.commands.registerCommand("animark.checkApiKey", () => checkKey(client)),
  );
}
