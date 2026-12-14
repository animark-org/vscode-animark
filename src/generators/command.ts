// VS Code 胶水层: 右键命令 → 扫描 → QuickPick (推荐置顶) → 生成 → 落盘 → 打开并预览。
import * as vscode from "vscode";
import type { AnimarkClient } from "../api/client";
import { promises as fsp } from "node:fs";
import path from "node:path";
import { fingerprint, scanPaths } from "./asset-scanner";
import { GENERATORS } from "./registry";
import { rankGenerators } from "./recommend";
import { runGenerator, targetNameOf, uniqueDiagramPath } from "./run";
import { GeneratorError, type GeneratorId } from "./types";
import { NoModelAvailableError, type Complete } from "./tier2/llm-adapter";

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

function outputDir(firstPath: string): string {
  const configured = vscode.workspace.getConfiguration("animark").get<string>("outputDirectory", "docs/diagrams").trim() || "docs/diagrams";
  if (path.isAbsolute(configured)) return configured;
  const ws = vscode.workspace.getWorkspaceFolder(vscode.Uri.file(firstPath))?.uri.fsPath;
  return path.join(ws ?? (path.extname(firstPath) ? path.dirname(firstPath) : firstPath), configured);
}

export async function generateFromSelection(client: AnimarkClient, uri?: vscode.Uri, uris?: vscode.Uri[]): Promise<void> {
  const selected = resolveSelection(uri, uris);
  if (selected.length === 0) {
    void vscode.window.showInformationMessage("AniMark: select a file or folder in the Explorer first.");
    return;
  }
  const scan = await vscode.window.withProgress({ location: vscode.ProgressLocation.Window, title: "AniMark: scanning…" }, () => scanPaths(selected));
  if (scan.files.length === 0) {
    void vscode.window.showWarningMessage("AniMark: no readable text files found in the selection.");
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

  const targetName = targetNameOf(selected);
  const cfg = vscode.workspace.getConfiguration("animark");
  const input = { scan, targetName };
  try {
    const out = await vscode.window.withProgress({ location: vscode.ProgressLocation.Notification, title: `AniMark: generating ${pick.label}…` }, () =>
      runGenerator(pick.gid!, input, {
        validate: async (dsl) => {
          const v = await client.validate(dsl);
          return { errors: v.errors, warnings: v.warnings ?? [] };
        },
        skeleton: async (id) => (await client.listTypes()).find((t) => t.id.toLowerCase() === id)?.skeleton ?? "",
        llm: { hostComplete, config: { endpoint: cfg.get<string>("ai.endpoint"), apiKey: cfg.get<string>("ai.apiKey"), model: cfg.get<string>("ai.model") } },
      }),
    );
    const dir = outputDir(selected[0]);
    await fsp.mkdir(dir, { recursive: true });
    const file = await uniqueDiagramPath(dir, targetName, pick.gid, exists);
    await fsp.writeFile(file, out.text, { encoding: "utf8", flag: "wx" }); // wx: 绝不覆盖
    const doc = await vscode.workspace.openTextDocument(vscode.Uri.file(file));
    await vscode.window.showTextDocument(doc, { viewColumn: vscode.ViewColumn.One });
    await vscode.commands.executeCommand("animark.openPreviewSide");
    if (out.notes.length) void vscode.window.showInformationMessage(`AniMark: ${out.notes[0]}`);
  } catch (e) {
    if (e instanceof NoModelAvailableError) {
      const spec = "Copy Structured Prompt & Context to Clipboard";
      const choice = await vscode.window.showWarningMessage(
        "AniMark: no language model is available. Configure animark.ai.* or paste a ready-made prompt into your AI chat.",
        spec,
      );
      if (choice === spec) {
        await vscode.env.clipboard.writeText(e.prompt);
        void vscode.window.showInformationMessage("AniMark: prompt copied — paste it into Cursor / Claude Code / any chat, then save the reply as a .animark file.");
      }
      return;
    }
    void vscode.window.showErrorMessage(`AniMark: ${e instanceof GeneratorError || e instanceof Error ? e.message : String(e)}`);
  }
}
