// Webview 客户端: 只负责展示服务端返回的 SVG (经 <img> 加载, 脚本不可执行) 与缩放 / 平移 / PNG 导出。
import { parseHostMessage, type ThemePref, type WebviewToHost } from "../protocol";
import { PAPER_CANVAS, pngExportSize } from "../export";
import { bannerText } from "./banner";
import { clampPan, clampZoom, fitView, percent, zoomAt, ZOOM_STEP, type View } from "./viewport-math";

declare function acquireVsCodeApi(): { postMessage(msg: WebviewToHost): void };

const vscode = acquireVsCodeApi();
const send = (m: WebviewToHost) => vscode.postMessage(m);

const app = document.getElementById("app") as HTMLElement;
app.innerHTML = `
<header class="toolbar">
  <div class="group">
    <button id="btn-zout" title="Zoom out">−</button>
    <button id="btn-100" title="Zoom to 100%">100%</button>
    <button id="btn-zin" title="Zoom in">+</button>
    <button id="btn-fit" title="Fit and center the diagram">Fit</button>
    <span id="zoom-label" class="zoom-label" aria-live="polite">100%</span>
    <button id="btn-theme" title="Diagram theme: Auto (follows the IDE light/dark) / Paper Light / Paper Dark">Theme: Auto</button>
  </div>
  <div class="group">
    <button id="btn-svg" title="Save the diagram as SVG">Export SVG</button>
    <button id="btn-png" title="Save the diagram as 2x PNG">Export PNG</button>
    <button id="btn-studio" title="Open this diagram in the AniMark web Studio">Open in Studio</button>
  </div>
</header>
<div id="diag" class="diag" role="status" hidden></div>
<div id="status" class="status" hidden></div>
<main id="wrapper" class="wrapper" tabindex="0"></main>`;

const $ = <T extends HTMLElement>(id: string) => document.getElementById(id) as T;
const wrapper = $<HTMLElement>("wrapper");
const status = $<HTMLElement>("status");
const diag = $<HTMLElement>("diag");

let img: HTMLImageElement | undefined;
let svgSource: string | undefined;
let view: View = { scale: 1, ox: 0, oy: 0 };
/** 适配模式: 新文件 / 点击 Fit 后, 面板尺寸变化时自动重新居中; 手动缩放 / 平移后退出 */
let fitMode = true;
let lastKey: string | undefined;
let pref: ThemePref = "auto";
let frameTheme: "light" | "dark" = "light";
const THEME_LABEL: Record<ThemePref, string> = { auto: "Auto", light: "Paper Light", dark: "Paper Dark" };
let seq = 0;

const size = () => ({ w: img?.naturalWidth || 1, h: img?.naturalHeight || 1 });
const box = () => ({ w: Math.max(1, wrapper.clientWidth), h: Math.max(1, wrapper.clientHeight) });

function apply(): void {
  $("zoom-label").textContent = percent(view.scale);
  if (!img) return;
  const { w, h } = size();
  img.style.width = `${w * view.scale}px`;
  img.style.height = `${h * view.scale}px`;
  img.style.transform = `translate(${view.ox}px, ${view.oy}px)`;
}

function fit(): void {
  const { w, h } = box();
  const l = size();
  view = fitView(w, h, l.w, l.h);
  fitMode = true;
  apply();
}

function setView(next: View): void {
  const { w, h } = box();
  const l = size();
  view = clampPan(next, w, h, l.w, l.h);
  fitMode = false;
  apply();
}

function zoomTo(scale: number, px?: number, py?: number): void {
  const { w, h } = box();
  setView(zoomAt(view, clampZoom(scale), px ?? w / 2, py ?? h / 2));
}

function showStatus(text: string | null): void {
  status.hidden = text === null;
  status.textContent = text ?? "";
}

let diagLine: number | undefined;
function showDiagnostic(message: string | null, line?: number): void {
  diagLine = line;
  diag.hidden = message === null;
  diag.textContent = message === null ? "" : bannerText(message, line);
  diag.classList.toggle("clickable", line !== undefined);
}
diag.addEventListener("click", () => {
  if (diagLine !== undefined) send({ type: "revealLine", line: diagLine });
});

const dataUrl = (svg: string) => "data:image/svg+xml;charset=utf-8," + encodeURIComponent(svg);

async function load(svg: string): Promise<HTMLImageElement> {
  const next = new Image();
  next.src = dataUrl(svg);
  await next.decode();
  return next;
}

/** 新图解码完成后再整体替换旧图, 编辑过程中不闪烁 */
async function render(svg: string, theme: "light" | "dark", key: string): Promise<void> {
  const id = ++seq;
  try {
    const next = await load(svg);
    if (id !== seq) return;
    next.className = "diagram";
    next.alt = "AniMark diagram preview";
    next.draggable = false;
    wrapper.replaceChildren(next);
    img = next;
    svgSource = svg;
    wrapper.dataset.theme = theme;
    frameTheme = theme;
    showStatus(null);
    if (key !== lastKey || fitMode) fit();
    else setView(view);
    lastKey = key;
    send({ type: "rendered", ok: true });
  } catch {
    showStatus("The SVG returned by the service could not be displayed.");
    send({ type: "rendered", ok: false });
  }
}

async function exportPng(): Promise<void> {
  if (!svgSource) return showStatus("Nothing to export yet.");
  const source = await load(svgSource);
  const { naturalWidth: w, naturalHeight: h } = source;
  const target = pngExportSize(w, h);
  const out = document.createElement("canvas");
  out.width = target.width;
  out.height = target.height;
  const ctx = out.getContext("2d")!;
  // 与 Studio 的 PNG 一样铺 Paper 画布底色 (按服务端实际返回的主题), 而不是透明
  ctx.fillStyle = PAPER_CANVAS[frameTheme];
  ctx.fillRect(0, 0, out.width, out.height);
  ctx.drawImage(source, 0, 0, out.width, out.height);
  send({ type: "exportPng", dataUrl: out.toDataURL("image/png") });
}
const exportPngSafe = () => void exportPng().catch(() => showStatus("PNG export failed."));

let drag: { x: number; y: number; ox: number; oy: number } | null = null;
wrapper.addEventListener("pointerdown", (e) => {
  if (e.button !== 0 && e.button !== 1) return;
  drag = { x: e.clientX, y: e.clientY, ox: view.ox, oy: view.oy };
  wrapper.setPointerCapture(e.pointerId);
  wrapper.classList.add("grabbing");
});
wrapper.addEventListener("pointermove", (e) => {
  if (drag) setView({ scale: view.scale, ox: drag.ox + e.clientX - drag.x, oy: drag.oy + e.clientY - drag.y });
});
const endDrag = () => {
  drag = null;
  wrapper.classList.remove("grabbing");
};
wrapper.addEventListener("pointerup", endDrag);
wrapper.addEventListener("pointercancel", endDrag);

wrapper.addEventListener("wheel", (e) => {
  if (!img) return;
  e.preventDefault();
  if (e.ctrlKey || e.metaKey) {
    const r = wrapper.getBoundingClientRect();
    const factor = Math.exp(-e.deltaY * (Math.abs(e.deltaY) < 20 ? 0.01 : 0.0015));
    setView(zoomAt(view, view.scale * factor, e.clientX - r.left, e.clientY - r.top));
  } else {
    setView({ scale: view.scale, ox: view.ox - e.deltaX, oy: view.oy - e.deltaY });
  }
}, { passive: false });

$("btn-zout").addEventListener("click", () => zoomTo(view.scale / ZOOM_STEP));
$("btn-zin").addEventListener("click", () => zoomTo(view.scale * ZOOM_STEP));
$("btn-100").addEventListener("click", () => zoomTo(1));
$("btn-fit").addEventListener("click", fit);
$("btn-theme").addEventListener("click", () => send({ type: "setTheme", pref: pref === "auto" ? "light" : pref === "light" ? "dark" : "auto" }));
$("btn-svg").addEventListener("click", () => send({ type: "saveSvg" }));
$("btn-png").addEventListener("click", exportPngSafe);
$("btn-studio").addEventListener("click", () => send({ type: "openInStudio" }));

window.addEventListener("keydown", (e) => {
  if (!(e.ctrlKey || e.metaKey)) return;
  if (e.key === "=" || e.key === "+") zoomTo(view.scale * ZOOM_STEP);
  else if (e.key === "-") zoomTo(view.scale / ZOOM_STEP);
  else if (e.key === "0") fit();
  else return;
  e.preventDefault();
});

new ResizeObserver(() => {
  if (img && fitMode) fit();
}).observe(wrapper);

window.addEventListener("message", (e: MessageEvent<unknown>) => {
  const m = parseHostMessage(e.data);
  if (!m) return;
  switch (m.type) {
    case "render":
      void render(m.svg, m.theme, m.key);
      break;
    case "themePref":
      pref = m.pref;
      $("btn-theme").textContent = `Theme: ${THEME_LABEL[pref]}`;
      break;
    case "exportPng":
      exportPngSafe();
      break;
    case "empty":
      seq++;
      img = undefined;
      svgSource = undefined;
      lastKey = undefined;
      wrapper.replaceChildren();
      showDiagnostic(null);
      showStatus(m.message);
      break;
    case "diagnostic":
      showDiagnostic(m.message, m.line);
      break;
    case "clearDiagnostic":
      showDiagnostic(null);
      break;
  }
});

send({ type: "ready" });
