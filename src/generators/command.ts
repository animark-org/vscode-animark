// VS Code 胶水层: 右键命令 → 扫描 → QuickPick (推荐置顶) → 生成 → 落盘 → 打开并预览。
import * as vscode from "vscode";
import type { AnimarkClient } from "../api/client";
import { isUnauthorized } from "../api/errors";
import { authNotice } from "../auth-ui";
import { currentCapabilities } from "../capabilities";
import { promises as fsp } from "node:fs";
import path from "node:path";
import { fingerprint, scanPaths } from "./asset-scanner";
import { GENERATORS } from "./registry";
import { rankGenerators } from "./recommend";
import { runGenerator, targetNameOf, uniqueDiagramPath } from "./run";
import { GeneratorError, type GeneratorId } from "./types";
import { NoModelAvailableError, type Complete } from "./tier2/llm-adapter";
import { resolveOutputDir, toSettingValue, type OutputDirDeps } from "./output-dir";
import type { KeyStore } from "../secrets";

const exists = async (p: string): Promise<boolean> => fsp.stat(p).then(() => true, () => false);

/** 通道 A: vscode.lm (1.90+ / Copilot); 旧版本或宿主未暴露时返回 undefined */
async function hostComplete(): Promise<Complete | undefined> {
  const lm = (vscode as unknown as { lm?: { selectChatModels(sel?: object): Thenable<Array<{ sendRequest(m: unknown[], o: object, t?: vscode.CancellationToken): Thenable<{ text: AsyncIterable<string> }> }>> } }).lm;
  const Msg = (vscode as unknown as { LanguageModelChatMessage?: { User(c: string): unknown } }).LanguageModelChatMessage;
  if (!lm?.selectChatModels || !Msg) return undefined;
  const models = await lm.selectChatModels();
  if (!models?.length) return undefined;
  return async (prompt) => {
    const res = await models[0].sendRequest([Msg.User(prompt)], {});
    let out = "";
    for await (const chunk of res.text) out += chunk;
    return out;
  };
}

function resolveSelection(uri?: vscode.Uri, uris?: vscode.Uri[]): string[] {
  const picked = uris?.length ? uris : uri ? [uri] : [];
  if (picked.length) return picked.filter((u) => u.scheme === "file").map((u) => u.fsPath);
  const ed = vscode.window.activeTextEditor;
  if (ed?.document.uri.scheme === "file") return [ed.document.uri.fsPath];
  return vscode.workspace.workspaceFolders?.map((w) => w.uri.fsPath).slice(0, 1) ?? [];
}

/** 为这次生成确定输出目录: 显式配置 → 照旧; 否则首次询问并记住; 不存在则先确认再创建 */
async function chooseOutputDir(firstPath: string): Promise<string | undefined> {
  const uri = vscode.Uri.file(firstPath);
  const folder = vscode.workspace.getWorkspaceFolder(uri);
  const cfg = vscode.workspace.getConfiguration("animark", folder?.uri);
  const info = cfg.inspect<string>("outputDirectory");
  const explicit = [info?.workspaceFolderValue, info?.workspaceValue, info?.globalValue].find((v) => typeof v === "string" && v.trim());
  const root = folder?.uri.fsPath;
  const base = root ?? (path.extname(firstPath) ? path.dirname(firstPath) : firstPath);
  const multiRoot = (vscode.workspace.workspaceFolders?.length ?? 0) > 1;
  const deps: OutputDirDeps = {
    explicit,
    base,
    canRemember: !!root,
    exists,
    mkdir: async (dir) => void (await fsp.mkdir(dir, { recursive: true })),
    remember: (dir) => Promise.resolve(cfg.update("outputDirectory", toSettingValue(path.resolve(base, dir), root), multiRoot ? vscode.ConfigurationTarget.WorkspaceFolder : vscode.ConfigurationTarget.Workspace)),
    ui: {
      confirmCreate: async (dir) => {
        const create = "Create Folder";
        return (await vscode.window.showWarningMessage(`Animark: the folder ${dir} does not exist.`, { modal: true, detail: "Create it and write the generated diagram there?" }, create)) === create;
      },
      pick: async ({ suggested, existing }) => {
        const other = "Choose another folder…";
        const items: vscode.QuickPickItem[] = [
          { label: `${suggested}/`, description: "suggested" },
          ...existing.map((e) => ({ label: `${e}/`, description: "already in this project" })),
          { label: other },
        ];
        const pick = await vscode.window.showQuickPick(items, { title: "Animark: where should generated diagrams go?", placeHolder: root ? "Your choice is saved in this workspace's settings (animark.outputDirectory)." : "Open a folder to have this remembered.", ignoreFocusOut: true });
        if (!pick) return undefined;
        if (pick.label !== other) return pick.label.replace(/\/$/, "");
        const chosen = await vscode.window.showOpenDialog({ canSelectFolders: true, canSelectFiles: false, canSelectMany: false, defaultUri: vscode.Uri.file(base), openLabel: "Use This Folder" });
        return chosen?.[0]?.fsPath;
      },
    },
  };
  return resolveOutputDir(deps);
}

export async function generateFromSelection(client: AnimarkClient, keys: KeyStore, uri?: vscode.Uri, uris?: vscode.Uri[]): Promise<void> {
  const selected = resolveSelection(uri, uris);
  if (selected.length === 0) {
    void vscode.window.showInformationMessage("Animark: select a file or folder in the Explorer first.");
    return;
  }
  const scan = await vscode.window.withProgress({ location: vscode.ProgressLocation.Window, title: "Animark: scanning…" }, () => scanPaths(selected));
  if (scan.files.length === 0) {
    void vscode.window.showWarningMessage("Animark: no readable text files found in the selection.");
    return;
  }
  const fp = fingerprint(scan);
  const { recommended, all } = rankGenerators(GENERATORS, fp);
  type Item = vscode.QuickPickItem & { gid?: GeneratorId };
  const toItem = (r: (typeof all)[number]): Item => ({ label: r.meta.label, description: r.mode, detail: `Tier ${r.meta.tier}`, gid: r.meta.id });
  const items: Item[] = [];
  if (recommended.length) items.push({ label: "Recommended for Selection", kind: vscode.QuickPickItemKind.Separator }, ...recommended.map(toItem));
  items.push({ label: "All Generators (28 Types)", kind: vscode.QuickPickItemKind.Separator }, ...all.map(toItem));
  const pick = await vscode.window.showQuickPick(items, { placeHolder: `Generate a diagram from ${scan.files.length} file(s)…`, matchOnDescription: true });
  if (!pick?.gid) return;

  // 先定目录再生成: 取消就不浪费一次模型调用
  const dir = await chooseOutputDir(selected[0]);
  if (!dir) return;
  const targetName = targetNameOf(selected);
  const cfg = vscode.workspace.getConfiguration("animark");
  const input = { scan, targetName };
  /** 校验被 401 拒绝: 文件照常生成 (注明未经校验), 之后给出与其他路径一致的提示 */
  let rejected: string | undefined;
  try {
    const out = await vscode.window.withProgress({ location: vscode.ProgressLocation.Notification, title: `Animark: generating ${pick.label}…` }, () =>
      runGenerator(pick.gid!, input, {
        validate: async (dsl) => {
          try {
            const v = await client.validate(dsl, { style: vscode.workspace.getConfiguration("animark").get<boolean>("diagnostics.style", true) });
            return { errors: v.errors, warnings: v.warnings ?? [] };
          } catch (e) {
            if (isUnauthorized(e)) rejected = e.message;
            throw e;
          }
        },
        skeleton: async (id) => currentCapabilities().byId.get(id)?.skeleton ?? "",
        llm: { hostComplete, config: { endpoint: cfg.get<string>("ai.endpoint"), apiKey: keys.get("ai"), model: cfg.get<string>("ai.model") } },
      }),
    );
    const file = await uniqueDiagramPath(dir, targetName, pick.gid, exists);
    await fsp.writeFile(file, out.text, { encoding: "utf8", flag: "wx" }); // wx: 绝不覆盖
    const doc = await vscode.workspace.openTextDocument(vscode.Uri.file(file));
    await vscode.window.showTextDocument(doc, { viewColumn: vscode.ViewColumn.One });
    await vscode.commands.executeCommand("animark.openPreviewSide");
    if (rejected) authNotice.now(rejected);
    else if (out.notes.length) void vscode.window.showInformationMessage(`Animark: ${out.notes[0]}`);
  } catch (e) {
    if (e instanceof NoModelAvailableError) {
      const spec = "Copy Structured Prompt & Context to Clipboard";
      const choice = await vscode.window.showWarningMessage(
        "Animark: no language model is available. Configure animark.ai.endpoint (and “Animark: Set AI API Key”) or paste a ready-made prompt into your AI chat.",
        spec,
      );
      if (choice === spec) {
        await vscode.env.clipboard.writeText(e.prompt);
        void vscode.window.showInformationMessage("Animark: prompt copied — paste it into Cursor / Claude Code / any chat, then save the reply as a .animark file.");
      }
      return;
    }
    void vscode.window.showErrorMessage(`Animark: ${e instanceof GeneratorError || e instanceof Error ? e.message : String(e)}`);
  }
}
