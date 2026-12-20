// 图型清单与 `@pin` 能力表: 数据全部来自 catalog.generated.ts (animark-web 的 diagrams-manifest.json), 本文件只放纯函数, 不依赖 vscode。
import { CHAOS_SUPPORTED_TYPES, DIAGRAM_CATALOG, DIAGRAM_TYPES, PIN_CURVED_TYPES, PIN_ORTHOGONAL_TYPES, PIN_SUPPORTED_TYPES, type DiagramType } from "./catalog.generated";

export { CHAOS_SUPPORTED_TYPES, DIAGRAM_CATALOG, DIAGRAM_TYPES, PIN_CURVED_TYPES, PIN_ORTHOGONAL_TYPES, PIN_SUPPORTED_TYPES };
export type { DiagramType };

const PIN_SET: ReadonlySet<string> = new Set<string>(PIN_SUPPORTED_TYPES);
const KNOWN: ReadonlySet<string> = new Set<string>(DIAGRAM_TYPES);

/** 图头写法 (小写, 单词) → 规范 id; 清单里 "animark gantt" 这类多词别名由 `animark ` 前缀处理, 不进表 */
const ALIASES: ReadonlyMap<string, DiagramType> = new Map(
  DIAGRAM_TYPES.flatMap((id) => DIAGRAM_CATALOG[id].aliases.filter((a) => !/\s/.test(a)).map((a) => [a.toLowerCase(), id] as const)),
);

export const ROUTING_VALUES = ["orthogonal", "curved", "straight"] as const;

const isSkippable = (l: string): boolean => {
  const t = l.trim();
  return t === "" || t.startsWith("//") || t.startsWith("%%");
};

/** 首个有效行 (图头) 的 0-based 行号, 没有则 -1 */
export function headerIndex(lines: readonly string[]): number {
  return lines.findIndex((l) => !isSkippable(l));
}

/** 从图头解析规范图型 id; 无法识别返回 undefined */
export function diagramIdOf(lines: readonly string[]): DiagramType | undefined {
  const i = headerIndex(lines);
  if (i < 0) return undefined;
  const words = lines[i].trim().toLowerCase().split(/\s+/);
  const w = words[0] === "animark" ? words[1] : words[0];
  if (!w) return undefined;
  const id = ALIASES.get(w) ?? w;
  return KNOWN.has(id) ? (id as DiagramType) : undefined;
}

export const supportsPin = (id: string | undefined): boolean => id !== undefined && PIN_SET.has(id);

const PIN_LINE = /^[ \t]*@pin(?![\w-])/;

/** 图型不支持 2D `@pin` 时, 返回所有 `@pin` 行 (0-based); 图型未知或支持时返回空 */
export function unsupportedPinLines(lines: readonly string[]): { id: string; lines: number[] } | undefined {
  const id = diagramIdOf(lines);
  if (!id || supportsPin(id)) return undefined;
  const hit = lines.flatMap((l, i) => (PIN_LINE.test(l) ? [i] : []));
  return hit.length ? { id, lines: hit } : undefined;
}

/** 悬停图头时显示: 分类 + 清单里的 aiSummary (与主站同源) */
export const diagramDoc = (id: DiagramType): string => `**${id}** · ${DIAGRAM_CATALOG[id].category}\n\n${DIAGRAM_CATALOG[id].aiSummary}`;

/** 悬停 `@pin` 行的说明 */
export function pinDoc(id: string | undefined): string {
  const support = id === undefined ? "Support depends on the diagram type."
    : supportsPin(id) ? `\`${id}\` supports 2D pinning (${(PIN_CURVED_TYPES as readonly string[]).includes(id) ? "curved" : "orthogonal"} edge routing is kept).`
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
    `2D pinning: ${PIN_SUPPORTED_TYPES.join(", ")}.`,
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
