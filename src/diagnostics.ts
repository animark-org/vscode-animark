import * as vscode from "vscode";
import { analyzeDsl, isLintable } from "./analyze";
import type { AnimarkClient } from "./api/client";
import { RemoteError } from "./api/errors";
import type { DiagnosticSpec } from "./diagnostics-map";
import { extractDslBlocks } from "./dsl-blocks";
import { affectsService } from "./service";
import { isAnimarkDoc, isMarkdownDoc } from "./sources";

const DEBOUNCE_MS = 300;
/** 单个 Markdown 文档最多检查的块数, 避免打开长文档时耗尽限流额度 */
const MAX_BLOCKS = 10;
const STATUS_MS = 8000;

const SEVERITY = {
  error: vscode.DiagnosticSeverity.Error,
  warning: vscode.DiagnosticSeverity.Warning,
  info: vscode.DiagnosticSeverity.Information,
} as const;

function toDiagnostic(doc: vscode.TextDocument, s: DiagnosticSpec): vscode.Diagnostic {
  const line = Math.min(s.line, Math.max(0, doc.lineCount - 1));
  const d = new vscode.Diagnostic(new vscode.Range(line, s.startChar, line, s.endChar), s.message, SEVERITY[s.severity]);
  d.source = "AniMark";
  if (s.code) d.code = s.code;
  return d;
}

const sourcesOf = (doc: vscode.TextDocument): Array<{ dsl: string; offset: number }> =>
  isAnimarkDoc(doc)
    ? [{ dsl: doc.getText(), offset: 0 }]
    : extractDslBlocks(doc.getText()).slice(0, MAX_BLOCKS).map((b) => ({ dsl: b.dsl, offset: b.contentStartLine }));

/** 文档打开 / 变更 (300ms 防抖) 时调用远端校验与 lint, 映射为波浪线与 Problems 条目 */
export function registerDiagnostics(client: AnimarkClient, onKeysChanged?: (fn: () => void) => { dispose(): void }): vscode.Disposable {
  const collection = vscode.languages.createDiagnosticCollection("animark");
  const timers = new Map<string, ReturnType<typeof setTimeout>>();
  const enabled = () => vscode.workspace.getConfiguration("animark").get<boolean>("diagnostics.enabled", true);
  const style = () => vscode.workspace.getConfiguration("animark").get<boolean>("diagnostics.style", true);

  async function check(doc: vscode.TextDocument): Promise<void> {
    const version = doc.version;
    const specs: DiagnosticSpec[] = [];
    for (const s of sourcesOf(doc)) specs.push(...(await analyzeDsl(s.dsl, s.offset, client, { style: style() })));
    if (doc.isClosed || doc.version !== version) return; // 期间又被编辑: 交给下一轮
    collection.set(doc.uri, specs.map((s) => toDiagnostic(doc, s)));
  }

  async function run(doc: vscode.TextDocument): Promise<void> {
    if (!enabled()) return collection.delete(doc.uri);
    try {
      await check(doc);
    } catch (e) {
      // 服务不可用时保留上一轮诊断, 只在状态栏提示; 限流则到点重试
      vscode.window.setStatusBarMessage(`$(warning) AniMark: ${e instanceof Error ? e.message : String(e)}`, STATUS_MS);
      if (e instanceof RemoteError && e.retryAfterMs) schedule(doc, e.retryAfterMs);
    }
  }

  function schedule(doc: vscode.TextDocument, delay = DEBOUNCE_MS): void {
    if (!(isAnimarkDoc(doc) || isMarkdownDoc(doc))) return;
    const key = doc.uri.toString();
    clearTimeout(timers.get(key));
    timers.set(key, setTimeout(() => { timers.delete(key); void run(doc); }, delay));
  }

  async function lintCommand(): Promise<void> {
    const doc = vscode.window.activeTextEditor?.document;
    if (!doc || !(isAnimarkDoc(doc) || isMarkdownDoc(doc))) {
      void vscode.window.showInformationMessage("AniMark: open a .animark / .amk file or a Markdown file with animark blocks first.");
      return;
    }
    try {
      await vscode.window.withProgress({ location: vscode.ProgressLocation.Window, title: "AniMark: linting…" }, () => check(doc));
    } catch (e) {
      void vscode.window.showErrorMessage(`AniMark: ${e instanceof Error ? e.message : String(e)}`);
      return;
    }
    const found = collection.get(doc.uri)?.length ?? 0;
    const skipped = sourcesOf(doc).some((s) => isLintable(s.dsl)) ? "" : " Architecture rules apply to architecture, c4, deployment, flowchart and component diagrams only; syntax was checked.";
    void vscode.window.showInformationMessage(`AniMark: ${found === 0 ? "no problems found." : `${found} problem(s), see the Problems panel.`}${skipped}`);
    if (found > 0) await vscode.commands.executeCommand("workbench.actions.view.problems");
  }

  for (const doc of vscode.workspace.textDocuments) schedule(doc);
  return vscode.Disposable.from(
    collection,
    vscode.commands.registerCommand("animark.lintArchitecture", lintCommand),
    vscode.workspace.onDidOpenTextDocument((doc) => schedule(doc)),
    vscode.workspace.onDidChangeTextDocument((e) => schedule(e.document)),
    vscode.workspace.onDidCloseTextDocument((doc) => {
      clearTimeout(timers.get(doc.uri.toString()));
      timers.delete(doc.uri.toString());
      collection.delete(doc.uri);
    }),
    vscode.workspace.onDidChangeConfiguration((e) => {
      if (e.affectsConfiguration("animark.diagnostics.enabled") || e.affectsConfiguration("animark.diagnostics.style") || affectsService(e)) for (const doc of vscode.workspace.textDocuments) schedule(doc);
    }),
    onKeysChanged?.(() => { for (const doc of vscode.workspace.textDocuments) schedule(doc); }) ?? { dispose() {} },
    { dispose: () => timers.forEach((t) => clearTimeout(t)) },
  );
}
