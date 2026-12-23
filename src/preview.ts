import { randomBytes } from "node:crypto";
import * as vscode from "vscode";
import type { AnimarkClient, RenderResult } from "./api/client";
import { isUnauthorized, RemoteError } from "./api/errors";
import { authNotice } from "./auth-ui";
import { buildCsp } from "./csp";
import { withCjkFonts } from "./export";
import { decideRender, type LastGoodState } from "./last-good";
import { decodePngDataUrl, parseWebviewMessage, type ExportFormat, type HostToWebview, type PreviewTheme, type ThemePref, type WebviewToHost } from "./protocol";
import { affectsService } from "./service";
import { isAnimarkDoc, resolveSource, type PreviewTarget, type ResolvedSource } from "./sources";
import { makeStudioLink } from "./studio-url";

const CHANGE_DEBOUNCE_MS = 300;
const FLASH_MS = 500;
const THEME_PREF_KEY = "animark.previewTheme";

export function themeFromKind(kind: vscode.ColorThemeKind): PreviewTheme {
  return kind === vscode.ColorThemeKind.Light || kind === vscode.ColorThemeKind.HighContrastLight ? "light" : "dark";
}

function nonce(): string {
  return randomBytes(16).toString("hex");
}

const keyOf = (t: PreviewTarget): string => `${t.uri.toString()}#${t.blockIndex ?? ""}`;

export class PreviewManager implements vscode.Disposable {
  private panel: vscode.WebviewPanel | undefined;
  private target: PreviewTarget | undefined;
  private ready = false;
  private good: LastGoodState = {};
  /** 当前画面上的那一帧 */
  private frame: { key: string; svg: string } | undefined;
  private lineOffset = 0;
  private ideTheme: PreviewTheme = themeFromKind(vscode.window.activeColorTheme.kind);
  private pending: (() => void) | undefined;
  private timer: ReturnType<typeof setTimeout> | undefined;
  private renderSeq = 0;
  private readonly subs: vscode.Disposable[] = [];

  constructor(private readonly ctx: vscode.ExtensionContext, private readonly client: AnimarkClient, onKeysChanged?: (fn: () => void) => { dispose(): void }) {
    if (onKeysChanged) this.subs.push(onKeysChanged(() => this.scheduleRender(0)));
    this.subs.push(
      vscode.workspace.onDidChangeTextDocument((e) => {
        if (this.target && e.document.uri.toString() === this.target.uri.toString()) this.scheduleRender();
      }),
      vscode.window.onDidChangeActiveTextEditor((ed) => {
        // 自动跟随: 切到另一个 .animark / .amk 文件时预览随之切换 (Markdown 块预览保持钉住)
        if (!this.panel || !ed || !isAnimarkDoc(ed.document)) return;
        if (this.target?.uri.toString() === ed.document.uri.toString() && this.target.blockIndex === undefined) return;
        this.target = { uri: ed.document.uri };
        this.scheduleRender(0);
      }),
      vscode.window.onDidChangeActiveColorTheme((t) => {
        this.ideTheme = themeFromKind(t.kind);
        if (this.themePref === "auto") this.scheduleRender(0);
      }),
      vscode.workspace.onDidChangeConfiguration((e) => {
        if (affectsService(e)) this.scheduleRender(0);
      }),
    );
  }

  dispose(): void {
    clearTimeout(this.timer);
    this.panel?.dispose();
    this.subs.forEach((s) => s.dispose());
  }

  private get themePref(): ThemePref {
    return this.ctx.globalState.get<ThemePref>(THEME_PREF_KEY, "auto");
  }

  private get theme(): PreviewTheme {
    const pref = this.themePref;
    return pref === "auto" ? this.ideTheme : pref;
  }

  // ── 命令入口 ──
  openForActiveEditor(): void {
    const ed = vscode.window.activeTextEditor;
    if (!ed || !isAnimarkDoc(ed.document)) {
      void vscode.window.showInformationMessage("Animark: open a .animark / .amk file (or use the ▶ CodeLens above an ```animark block).");
      return;
    }
    this.open({ uri: ed.document.uri });
  }

  openBlock(uri: vscode.Uri, blockIndex: number): void {
    this.open({ uri, blockIndex });
  }

  async export(): Promise<void> {
    const pick = await vscode.window.showQuickPick(
      [{ label: "SVG", format: "svg" as ExportFormat }, { label: "PNG (2x)", format: "png" as ExportFormat }],
      { placeHolder: "Export diagram as…" },
    );
    if (!pick) return;
    if (pick.format === "svg") return this.exportSvg();
    // PNG 在 Webview 内光栅化, 需要预览处于打开状态
    const run = () => this.post({ type: "exportPng" });
    if (this.panel && this.ready && this.frame) return run();
    this.pending = run;
    if (!this.panel) this.openForActiveEditor();
    if (!this.panel) this.pending = undefined;
  }

  openInStudio(): void {
    void this.doOpenInStudio();
  }

  // ── 内部 ──
  private currentTarget(): PreviewTarget | undefined {
    if (this.panel && this.target) return this.target;
    const doc = vscode.window.activeTextEditor?.document;
    return doc && isAnimarkDoc(doc) ? { uri: doc.uri } : undefined;
  }

  private async sourceOf(target: PreviewTarget): Promise<ResolvedSource | undefined> {
    try {
      return resolveSource(await vscode.workspace.openTextDocument(target.uri), target.blockIndex);
    } catch {
      return undefined;
    }
  }

  private async exportSvg(): Promise<void> {
    const target = this.currentTarget();
    if (!target) {
      void vscode.window.showInformationMessage("Animark: open a .animark / .amk file first.");
      return;
    }
    if (this.panel && this.frame?.key === keyOf(target)) return this.save(target, "svg", new TextEncoder().encode(this.frame.svg));
    const src = await this.sourceOf(target);
    if (!src?.dsl.trim()) {
      void vscode.window.showInformationMessage("Animark: nothing to export — the diagram is empty.");
      return;
    }
    try {
      const r = await this.client.render(src.dsl, this.theme);
      if (!r.svg) throw new Error(r.errors[0]?.message ?? "the diagram has errors.");
      await this.save(target, "svg", new TextEncoder().encode(withCjkFonts(r.svg)));
    } catch (e) {
      if (isUnauthorized(e)) authNotice.now(e.message);
      else void vscode.window.showErrorMessage(`Animark: export failed — ${e instanceof Error ? e.message : String(e)}`);
    }
  }

  private open(target: PreviewTarget): void {
    this.target = target;
    if (this.panel) {
      this.panel.reveal(vscode.ViewColumn.Beside, true);
      this.scheduleRender(0);
      return;
    }
    const dist = vscode.Uri.joinPath(this.ctx.extensionUri, "dist");
    const panel = vscode.window.createWebviewPanel("animarkPreview", "Animark Preview", { viewColumn: vscode.ViewColumn.Beside, preserveFocus: true }, {
      enableScripts: true,
      retainContextWhenHidden: true,
      localResourceRoots: [dist],
    });
    this.panel = panel;
    this.ready = false;
    this.good = {};
    this.frame = undefined;
    panel.webview.html = this.html(panel.webview, dist);
    // 面板级监听随面板释放, 避免反复开关预览时在 this.subs 中累积
    const panelSubs: vscode.Disposable[] = [];
    panel.webview.onDidReceiveMessage((raw) => { const m = parseWebviewMessage(raw); if (m) void this.onMessage(m); }, undefined, panelSubs);
    panel.onDidDispose(() => {
      panelSubs.forEach((s) => s.dispose());
      this.panel = undefined;
      this.ready = false;
      this.pending = undefined;
      this.frame = undefined;
      clearTimeout(this.timer);
    }, undefined, this.subs);
  }

  private html(webview: vscode.Webview, dist: vscode.Uri): string {
    const n = nonce();
    const js = webview.asWebviewUri(vscode.Uri.joinPath(dist, "webview.js"));
    const css = webview.asWebviewUri(vscode.Uri.joinPath(dist, "webview.css"));
    const csp = buildCsp(webview.cspSource, n);
    return `<!DOCTYPE html><html lang="en"><head><meta charset="UTF-8"><meta http-equiv="Content-Security-Policy" content="${csp}">
<meta name="viewport" content="width=device-width, initial-scale=1.0"><link rel="stylesheet" href="${css}"><title>Animark Preview</title></head>
<body><div id="app"></div><script nonce="${n}" src="${js}"></script></body></html>`;
  }

  private post(msg: HostToWebview): void {
    if (this.panel && this.ready) void this.panel.webview.postMessage(msg);
  }

  private scheduleRender(delay = CHANGE_DEBOUNCE_MS): void {
    clearTimeout(this.timer);
    this.timer = setTimeout(() => void this.renderNow(), delay);
  }

  private async renderNow(): Promise<void> {
    if (!this.panel || !this.target || !this.ready) return;
    const seq = ++this.renderSeq;
    const target = this.target;
    const key = keyOf(target);
    const src = await this.sourceOf(target);
    if (seq !== this.renderSeq || !this.panel) return;
    if (!src) {
      this.clearFrame("The diagram source is no longer available.");
      return;
    }
    this.lineOffset = src.lineOffset;
    this.panel.title = `Animark: ${src.title}`;

    let result: RenderResult | undefined;
    if (src.dsl.trim()) {
      try {
        result = await this.client.render(src.dsl, this.theme);
      } catch (e) {
        if (seq !== this.renderSeq || !this.panel) return;
        // 服务降级: 同一来源保留上一帧, 否则给出说明; 限流到点自动重试
        const message = e instanceof Error ? e.message : String(e);
        if (this.frame?.key === key) this.post({ type: "diagnostic", message });
        else this.clearFrame(message);
        this.pending = undefined;
        if (e instanceof RemoteError && e.retryAfterMs) this.scheduleRender(e.retryAfterMs);
        return;
      }
      if (seq !== this.renderSeq || !this.panel) return; // 已被更新的输入取代
    }

    const decision = decideRender(this.good, key, src.dsl, { errors: result?.errors ?? [] });
    this.good = decision.next;
    if (decision.action === "render" && result?.svg) {
      // 预览与导出用同一份 SVG (含服务端写入的 8c.3 脚注 + CJK 字体回退), 所见即所得
      const svg = withCjkFonts(result.svg);
      this.frame = { key, svg };
      this.post({ type: "clearDiagnostic" });
      this.post({ type: "render", svg, theme: result.theme ?? this.theme, key });
      return;
    }
    if (decision.action === "render") return;
    this.pending = undefined;
    if (decision.action === "error") this.clearFrame("Fix the syntax error to see the preview.");
    this.post({ type: "diagnostic", ...decision.diagnostic });
  }

  private clearFrame(message: string): void {
    this.frame = undefined;
    this.post({ type: "empty", message });
  }

  private async onMessage(m: WebviewToHost): Promise<void> {
    switch (m.type) {
      case "ready":
        this.ready = true;
        this.post({ type: "themePref", pref: this.themePref });
        this.scheduleRender(0);
        break;
      case "rendered":
        if (m.ok) {
          const p = this.pending;
          this.pending = undefined;
          p?.();
        }
        break;
      case "setTheme":
        await this.ctx.globalState.update(THEME_PREF_KEY, m.pref);
        this.post({ type: "themePref", pref: m.pref });
        this.scheduleRender(0);
        break;
      case "revealLine":
        await this.revealLine(m.line);
        break;
      case "saveSvg":
        await this.exportSvg();
        break;
      case "exportPng":
        if (this.target) await this.save(this.target, "png", decodePngDataUrl(m.dataUrl));
        break;
      case "openInStudio":
        await this.doOpenInStudio();
        break;
    }
  }

  /** 找到文档当前所在的分栏 (含非激活标签页), 找不到才回退到第一栏 */
  private viewColumnFor(doc: vscode.TextDocument): vscode.ViewColumn {
    const visible = vscode.window.visibleTextEditors.find((e) => e.document === doc);
    if (visible?.viewColumn) return visible.viewColumn;
    for (const group of vscode.window.tabGroups.all) {
      for (const tab of group.tabs) {
        const input = tab.input as { uri?: vscode.Uri } | undefined;
        if (input?.uri && input.uri.toString() === doc.uri.toString()) return group.viewColumn;
      }
    }
    return vscode.ViewColumn.One;
  }

  /** 点击提示条 → 跳到出错行 */
  private async revealLine(dslLine: number): Promise<void> {
    if (!this.target) return;
    const doc = await vscode.workspace.openTextDocument(this.target.uri);
    const line = Math.min(Math.max(0, this.lineOffset + dslLine - 1), Math.max(0, doc.lineCount - 1));
    const range = doc.lineAt(line).range;
    const editor = await vscode.window.showTextDocument(doc, { viewColumn: this.viewColumnFor(doc), preserveFocus: false });
    editor.selection = new vscode.Selection(range.start, range.end);
    editor.revealRange(range, vscode.TextEditorRevealType.InCenterIfOutsideViewport);
    const deco = vscode.window.createTextEditorDecorationType({
      isWholeLine: true,
      backgroundColor: new vscode.ThemeColor("editor.findMatchHighlightBackground"),
    });
    editor.setDecorations(deco, [range]);
    setTimeout(() => deco.dispose(), FLASH_MS);
  }

  private async save(target: PreviewTarget, format: ExportFormat, bytes: Uint8Array): Promise<void> {
    const base = (target.uri.path.split("/").pop() ?? "animark").replace(/\.[^.]+$/, "") || "animark";
    const dir = target.uri.scheme === "file" ? vscode.Uri.joinPath(target.uri, "..") : undefined;
    const dest = await vscode.window.showSaveDialog({
      defaultUri: dir ? vscode.Uri.joinPath(dir, `${base}.${format}`) : undefined,
      filters: format === "svg" ? { "SVG image": ["svg"] } : { "PNG image": ["png"] },
    });
    if (!dest) return;
    await vscode.workspace.fs.writeFile(dest, bytes);
    void vscode.window.showInformationMessage(`Animark: exported ${dest.path.split("/").pop()}`);
  }

  private async doOpenInStudio(): Promise<void> {
    const target = this.currentTarget();
    const dsl = target ? ((await this.sourceOf(target))?.dsl ?? "") : "";
    const configured = vscode.workspace.getConfiguration("animark").get<string>("studioUrl");
    const r = makeStudioLink(dsl, configured, this.theme);
    if (r.ok) {
      await vscode.env.openExternal(vscode.Uri.parse(r.url));
      return;
    }
    if (r.reason === "empty") {
      void vscode.window.showInformationMessage("Animark: nothing to open — open a diagram first.");
      return;
    }
    const pick = await vscode.window.showWarningMessage(
      "This diagram is too large to fit in a Studio link. Copy the DSL and paste it into Studio instead.",
      "Copy DSL & Open Studio",
    );
    if (pick) {
      await vscode.env.clipboard.writeText(dsl);
      await vscode.env.openExternal(vscode.Uri.parse(`${r.baseUrl.replace(/\/+$/, "")}/studio`));
    }
  }
}
