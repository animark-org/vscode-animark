import * as vscode from "vscode";
import { analyzeDsl, isLintable } from "./analyze";
import type { AnimarkClient } from "./api/client";
import { isUnauthorized, RemoteError } from "./api/errors";
import { authNotice } from "./auth-ui";
import type { DiagnosticSpec } from "./diagnostics-map";
import { extractDslBlocks } from "./dsl-blocks";
import { affectsService } from "./service";
import { isAnimarkDoc, isMarkdownDoc } from "./sources";

const DEBOUNCE_MS = 300;
/** 样式检查: 停止输入这么久之后才发 (保存时立即发) */
const STYLE_IDLE_MS = 2000;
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
  d.source = "Animark";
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
  const styleTimers = new Map<string, ReturnType<typeof setTimeout>>();
  const started = new Map<string, number>();
  let seq = 0;
  const enabled = () => vscode.workspace.getConfiguration("animark").get<boolean>("diagnostics.enabled", true);
  const style = () => vscode.workspace.getConfiguration("animark").get<boolean>("diagnostics.style", true);

  async function check(doc: vscode.TextDocument, withStyle = false): Promise<void> {
    const version = doc.version;
    const mine = ++seq;
    started.set(doc.uri.toString(), mine);
    const specs: DiagnosticSpec[] = [];
    for (const s of sourcesOf(doc)) specs.push(...(await analyzeDsl(s.dsl, s.offset, client, { style: withStyle && style() })));
    if (doc.isClosed || doc.version !== version) return; // 期间又被编辑: 交给下一轮
    if (started.get(doc.uri.toString()) !== mine) return; // 之后又开始了另一轮 (如样式检查): 以它为准
    collection.set(doc.uri, specs.map((s) => toDiagnostic(doc, s)));
  }

  async function run(doc: vscode.TextDocument, withStyle = false): Promise<void> {
    if (!enabled()) return collection.delete(doc.uri);
    try {
      await check(doc, withStyle);
    } catch (e) {
      // 服务不可用时保留上一轮诊断, 只在状态栏提示; 限流则到点重试
      vscode.window.setStatusBarMessage(`$(warning) Animark: ${e instanceof Error ? e.message : String(e)}`, STATUS_MS);
      if (e instanceof RemoteError && e.retryAfterMs) schedule(doc, e.retryAfterMs, withStyle);
    }
  }

  /** 300ms 防抖的语法校验 (复用渲染结果); 同时重置 2 秒的样式检查计时 */
  function schedule(doc: vscode.TextDocument, delay = DEBOUNCE_MS, withStyle = false): void {
    if (!(isAnimarkDoc(doc) || isMarkdownDoc(doc))) return;
    const key = doc.uri.toString();
    clearTimeout(timers.get(key));
    timers.set(key, setTimeout(() => { timers.delete(key); void run(doc, withStyle); }, delay));
    scheduleStyle(doc);
  }

  /** 样式检查只在停止输入 2 秒后或保存时执行; 它的响应同时更新语法诊断 */
  function scheduleStyle(doc: vscode.TextDocument, delay = STYLE_IDLE_MS): void {
    const key = doc.uri.toString();
    clearTimeout(styleTimers.get(key));
    styleTimers.delete(key);
    if (!style() || !(isAnimarkDoc(doc) || isMarkdownDoc(doc))) return;
    styleTimers.set(key, setTimeout(() => { styleTimers.delete(key); void run(doc, true); }, delay));
  }

  function styleNow(doc: vscode.TextDocument): void {
    if (!style() || !(isAnimarkDoc(doc) || isMarkdownDoc(doc))) return;
    const key = doc.uri.toString();
    clearTimeout(timers.get(key));
    timers.delete(key);
    clearTimeout(styleTimers.get(key));
    styleTimers.delete(key);
    void run(doc, true);
  }

  async function lintCommand(): Promise<void> {
    const doc = vscode.window.activeTextEditor?.document;
    if (!doc || !(isAnimarkDoc(doc) || isMarkdownDoc(doc))) {
      void vscode.window.showInformationMessage("Animark: open a .animark / .amk file or a Markdown file with animark blocks first.");
      return;
    }
    try {
      await vscode.window.withProgress({ location: vscode.ProgressLocation.Window, title: "Animark: linting…" }, () => check(doc, true));
    } catch (e) {
      if (isUnauthorized(e)) authNotice.now(e.message);
      else void vscode.window.showErrorMessage(`Animark: ${e instanceof Error ? e.message : String(e)}`);
      return;
    }
    const found = collection.get(doc.uri)?.length ?? 0;
    const skipped = sourcesOf(doc).some((s) => isLintable(s.dsl)) ? "" : " Architecture rules apply to architecture, c4, deployment, flowchart and component diagrams only; syntax was checked.";
    void vscode.window.showInformationMessage(`Animark: ${found === 0 ? "no problems found." : `${found} problem(s), see the Problems panel.`}${skipped}`);
    if (found > 0) await vscode.commands.executeCommand("workbench.actions.view.problems");
  }

  for (const doc of vscode.workspace.textDocuments) schedule(doc);
  return vscode.Disposable.from(
    collection,
    vscode.commands.registerCommand("animark.lintArchitecture", lintCommand),
    vscode.workspace.onDidOpenTextDocument((doc) => schedule(doc)),
    vscode.workspace.onDidChangeTextDocument((e) => schedule(e.document)),
    vscode.workspace.onDidSaveTextDocument((doc) => styleNow(doc)),
    vscode.workspace.onDidCloseTextDocument((doc) => {
      clearTimeout(timers.get(doc.uri.toString()));
      timers.delete(doc.uri.toString());
      clearTimeout(styleTimers.get(doc.uri.toString()));
      styleTimers.delete(doc.uri.toString());
      started.delete(doc.uri.toString());
      collection.delete(doc.uri);
    }),
    vscode.workspace.onDidChangeConfiguration((e) => {
      if (e.affectsConfiguration("animark.diagnostics.enabled") || e.affectsConfiguration("animark.diagnostics.style") || affectsService(e)) for (const doc of vscode.workspace.textDocuments) schedule(doc);
    }),
    onKeysChanged?.(() => { for (const doc of vscode.workspace.textDocuments) schedule(doc); }) ?? { dispose() {} },
    { dispose: () => [...timers.values(), ...styleTimers.values()].forEach((t) => clearTimeout(t)) },
  );
}
