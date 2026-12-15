// 图型清单与 `@pin` 能力表 (纯数据 + 纯函数, 不依赖 vscode)。
// 与 animark-web 的 IPlugin.pinMode === '2d' 保持一致 (16 种); 新增图型时同步 tests/fixtures/diagram-catalog.json。

export const DIAGRAM_IDS = [
  "flowchart", "sequence", "state", "pipeline", "journey", "decision", "swimlane", "kanban", "dependency", "class",
  "er", "deployment", "component", "usecase", "package", "mindmap", "wbs", "org", "tree", "fishbone",
  "gantt", "requirement", "block", "ibd", "parametric", "contextmap", "eventstorming", "c4", "capabilitymap", "gitgraph",
  "architecture", "timeline", "sankey", "quadrant", "wardley", "lineage", "consensus", "blastradius", "chord", "tracing",
] as const;

/** 支持 2D `@pin` 的图型: 曲线路由 5 种 + 正交路由 11 种 */
export const PIN_CURVED = ["c4", "contextmap", "eventstorming", "dependency", "tree"] as const;
export const PIN_ORTHOGONAL = ["flowchart", "architecture", "class", "er", "blastradius", "state", "deployment", "block", "ibd", "package", "org"] as const;
export const PIN_DIAGRAMS: ReadonlySet<string> = new Set<string>([...PIN_CURVED, ...PIN_ORTHOGONAL]);

/** 文法接受的图头别名 (小写) → 规范 id */
const ALIASES: Record<string, string> = {
  "architecture-beta": "architecture",
  "capability-map": "capabilitymap",
  "sankey-beta": "sankey",
  quadrantchart: "quadrant",
  wardleymap: "wardley",
  datalineage: "lineage",
  workflowmesh: "consensus",
  chorddiagram: "chord",
  tracewaterfall: "tracing",
};
const KNOWN: ReadonlySet<string> = new Set(DIAGRAM_IDS);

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
export function diagramIdOf(lines: readonly string[]): string | undefined {
  const i = headerIndex(lines);
  if (i < 0) return undefined;
  const words = lines[i].trim().toLowerCase().split(/\s+/);
  const w = words[0] === "animark" ? words[1] : words[0];
  if (!w) return undefined;
  const id = ALIASES[w] ?? w;
  return KNOWN.has(id) ? id : undefined;
}

export const supportsPin = (id: string | undefined): boolean => id !== undefined && PIN_DIAGRAMS.has(id);

const PIN_LINE = /^[ \t]*@pin(?![\w-])/;

/** 图型不支持 2D `@pin` 时, 返回所有 `@pin` 行 (0-based); 图型未知或支持时返回空 */
export function unsupportedPinLines(lines: readonly string[]): { id: string; lines: number[] } | undefined {
  const id = diagramIdOf(lines);
  if (!id || supportsPin(id)) return undefined;
  const hit = lines.flatMap((l, i) => (PIN_LINE.test(l) ? [i] : []));
  return hit.length ? { id, lines: hit } : undefined;
}
