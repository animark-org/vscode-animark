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

/** 图型一句话说明 (悬停图头时显示) */
export const DIAGRAM_DOCS: Record<(typeof DIAGRAM_IDS)[number], string> = {
  flowchart: "Generic process or algorithm branching. Use only when no more specific type fits.",
  sequence: "Request / response interaction between actors in time order.",
  state: "State machines and lifecycle transitions.",
  pipeline: "CI/CD or build stages and gates.",
  journey: "User journey with satisfaction scoring.",
  decision: "Decision tree / rule evaluation.",
  swimlane: "Cross-team or cross-role process with handoffs.",
  kanban: "Work-in-progress board with columns and cards.",
  dependency: "Package / service dependency graph; impact of upgrading a library.",
  class: "OO class structure, inheritance and composition.",
  er: "Database schema: tables and foreign keys.",
  deployment: "Nodes, containers and artifacts deployed on infrastructure.",
  component: "Components, interfaces and ports of one system.",
  usecase: "Actors and use cases within a system boundary.",
  package: "Package / namespace / module nesting.",
  mindmap: "Brainstorm or concept hierarchy radiating from one root.",
  wbs: "Work breakdown structure for project scope.",
  org: "Organization chart / reporting lines.",
  tree: "File / directory or generic hierarchical tree.",
  fishbone: "Fishbone root-cause analysis by cause category.",
  gantt: "Schedule with tasks, durations and dependencies.",
  requirement: "SysML-style requirements and trace links.",
  block: "Block diagram of subsystems and connections.",
  ibd: "SysML internal block diagram with ports and flows.",
  parametric: "SysML parametric constraints and equations.",
  contextmap: "DDD context map: bounded contexts and relationship patterns.",
  eventstorming: "Event storming: events, commands, aggregates and policies.",
  c4: "C4 model: system context / container / component views.",
  capabilitymap: "Business capability map by domain and maturity.",
  gitgraph: "Branching, merge and release history.",
  architecture: "Cloud-native topology: regions, multi-AZ, VPC, services and databases.",
  timeline: "Chronological milestones, incident or release history.",
  sankey: "Quantified flow between stages (traffic, cost, conversion).",
  quadrant: "2x2 prioritisation (value vs effort, risk vs impact).",
  wardley: "Strategic evolution of components along the value chain (genesis → commodity).",
  lineage: "ETL / Kafka / Flink / lakehouse data flow and downstream impact.",
  consensus: "Raft / Paxos leader election, quorum, 2PC / Saga / workflow mesh.",
  blastradius: "Single points of failure, outage cascades, circuit-breaker isolation.",
  chord: "Module coupling and circular-dependency detection between packages.",
  tracing: "Microservice call latency / RPC timeout root cause (OTel / Jaeger spans).",
};

/** 悬停 `@pin` 行的说明 */
export function pinDoc(id: string | undefined): string {
  const support = id === undefined ? "Support depends on the diagram type."
    : supportsPin(id) ? `\`${id}\` supports 2D pinning (${(PIN_CURVED as readonly string[]).includes(id) ? "curved" : "orthogonal"} edge routing is kept).`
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
    `2D pinning: ${[...PIN_DIAGRAMS].join(", ")}.`,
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
