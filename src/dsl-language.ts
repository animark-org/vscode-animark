// 图型清单、图头识别与 `@pin` 能力表: 数据全部来自能力数据 (capabilities.ts: 服务端优先, 离线用快照), 本文件只放纯函数, 不依赖 vscode。
import { currentCapabilities, type Capabilities, type HeaderRules, type TypeCapabilities } from "./capabilities";

export const ROUTING_VALUES = ["orthogonal", "curved", "straight"] as const;

/** 当前能力数据里所有图型 id (服务端返回的顺序) */
export const diagramTypes = (caps: Capabilities = currentCapabilities()): readonly TypeCapabilities[] => caps.types;

export const pinTypes = (caps: Capabilities = currentCapabilities()): string[] => caps.types.filter((t) => t.pinMode === "2d").map((t) => t.id).sort();

/** 图头写法 (小写, 单词) → 规范 id; 多词别名 (`animark gantt`) 由 `animark ` 前缀处理, 不进表 */
const aliasTables = new WeakMap<Capabilities, ReadonlyMap<string, string>>();
function aliasTable(caps: Capabilities): ReadonlyMap<string, string> {
  let t = aliasTables.get(caps);
  if (!t) {
    t = new Map(caps.types.flatMap((x) => [x.id, ...x.aliases].filter((a) => !/\s/.test(a)).map((a) => [a.toLowerCase(), x.id] as const)));
    aliasTables.set(caps, t);
  }
  return t;
}

const FRONTMATTER_FENCE = /^---[ \t]*$/;

/**
 * 首个有效行 (图头) 的 0-based 行号, 没有则 -1。规则与服务端 header-guard 一致:
 * 先跳过开头的 `---` frontmatter, 再跳过空行和以 `//` `%%` `'` 开头的注释行。
 */
export function headerIndex(lines: readonly string[], rules: HeaderRules = currentCapabilities().headerRules): number {
  let from = 0;
  if (rules.skipFrontmatter) {
    const first = lines.findIndex((l) => l.replace(/^\uFEFF/, "").trim() !== "");
    if (first >= 0 && FRONTMATTER_FENCE.test(lines[first].replace(/^\uFEFF/, "").trimStart())) {
      const close = lines.findIndex((l, i) => i > first && FRONTMATTER_FENCE.test(l));
      if (close >= 0) from = close + 1;
    }
  }
  for (let i = from; i < lines.length; i++) {
    const t = lines[i].replace(/^\uFEFF/, "").trim();
    if (t !== "" && !rules.skipLinePrefixes.some((p) => t.startsWith(p))) return i;
  }
  return -1;
}

/** 从图头解析规范图型 id; 无法识别 (含无图头的 PlantUML / 无头写法) 返回 undefined */
export function diagramIdOf(lines: readonly string[], caps: Capabilities = currentCapabilities()): string | undefined {
  const i = headerIndex(lines, caps.headerRules);
  if (i < 0) return undefined;
  const prefix = caps.headerRules.allowedPrefix;
  const m = new RegExp(`^(?:${prefix}[ \\t]+)?([a-z][\\w-]*)`, "i").exec(lines[i].replace(/^\uFEFF/, "").trim());
  return m ? aliasTable(caps).get(m[1].toLowerCase()) : undefined;
}

export const supportsPin = (id: string | undefined, caps: Capabilities = currentCapabilities()): boolean => id !== undefined && caps.byId.get(id)?.pinMode === "2d";

const PIN_LINE = /^[ \t]*@pin(?![\w-])/;

/** 图型不支持 2D `@pin` 时, 返回所有 `@pin` 行 (0-based); 图型未知或支持时返回空 */
export function unsupportedPinLines(lines: readonly string[], caps: Capabilities = currentCapabilities()): { id: string; lines: number[] } | undefined {
  const id = diagramIdOf(lines, caps);
  if (!id || supportsPin(id, caps)) return undefined;
  const hit = lines.flatMap((l, i) => (PIN_LINE.test(l) ? [i] : []));
  return hit.length ? { id, lines: hit } : undefined;
}

const clip = (s: string, n: number): string => (s.length > n ? `${s.slice(0, n - 1).trimEnd()}…` : s);

/** 悬停图头时显示: 标签 + 分类 + 场景说明 (服务端 useCase, 截断) + 可用的图头写法 */
export function diagramDoc(id: string, caps: Capabilities = currentCapabilities()): string {
  const t = caps.byId.get(id);
  if (!t) return `**${id}**`;
  const headers = [t.id, ...t.aliases.filter((a) => a.toLowerCase() !== t.id)].map((h) => `\`${h}\``).join(", ");
  return [`**${t.label}** · ${t.category}`, "", clip(t.useCase, 260), "", `Headers: ${headers}`].join("\n");
}

/** 悬停 `@pin` 行的说明 */
export function pinDoc(id: string | undefined, caps: Capabilities = currentCapabilities()): string {
  const support = id === undefined ? "Support depends on the diagram type."
    : supportsPin(id, caps) ? `\`${id}\` supports 2D pinning (${caps.byId.get(id)?.edgeStyle === "curved" ? "curved" : "orthogonal"} edge routing is kept).`
    : `\`${id}\` does not support 2D pinning: this line has no effect.`;
  return [
    "**`@pin <nodeId> (<x>, <y>)`** — fix a node's centre in layout coordinates; the rest of the diagram lays out around it.",
    "",
    "- Also accepted: `@pin id x=120 y=80`. Quote ids with spaces: `@pin \"api gateway\" (0, 0)`.",
    "- Coordinates are clamped to ±20000. A later `@pin` for the same node overrides an earlier one.",
    "- Dragging a node in the Web Studio rewrites this line in place.",
    "",
    support,
    "",
    `2D pinning: ${pinTypes(caps).join(", ")}.`,
  ].join("\n");
}

export const ROUTING_DOC = "**`routing:`** edge style — `orthogonal` (right-angle polyline), `curved` (cubic Bézier) or `straight`. Overrides the diagram's default for that edge.";

/** 悬停 `@link` 行的说明 (与图型无关, 所有图型通用) */
export const LINK_DOC = [
  "**`@link <nodeId> <target>`** — make a node drill down into another diagram.",
  "",
  "- `@link Pay \"Payment Container\"` — match a project by name (same workspace / team).",
  "- `@link Pay project:<projectId>` — bind to a project by exact id.",
  "- `@link Pay share:<shareSlug>` — a publicly shared diagram.",
  "- `@link Pay template:<slug>` — a built-in architecture template.",
  "",
  "Quote node ids that contain spaces. A later `@link` for the same node overrides an earlier one. An unparseable line is ignored.",
].join("\n");
