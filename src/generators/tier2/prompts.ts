// 为 10 种语义生成器构造 Prompt: 注入服务端的官方 DSL 骨架, 并统一使用语义写法 (role / status / current / critical / particles)。
// 规则与 animark-web 的 AI 提示词一致: 不写颜色、不写 version 行、菱形只用于判断、current 至多 1 处且只在任务要求时用、
// critical 不与 status: error 叠用、图型做不到时如实说明而不替代、标题跟随用户语言、particles 只标主路径且不超过上限。各图型能画什么、status 取什么值, 读自能力数据, 不在这里写死。
import { currentCapabilities, type Capabilities, type SemanticTarget } from "../../capabilities";
import { statusValuesFor } from "../../semantics";
import type { GeneratorId } from "../types";

export interface AiSpec {
  id: GeneratorId;
  /** 图表头关键字 */
  header: string;
  task: string;
}

export const AI_SPECS: Record<string, AiSpec> = {
  tracing: { id: "tracing", header: "tracing", task: "Infer the most important request call chain from the code and render it as a trace waterfall: one root span for the entry request, child spans for downstream service / DB / RPC calls with plausible start offsets and durations (ms). Mark only the single slowest dependency with `critical: true`." },
  sequence: { id: "sequence", header: "sequence", task: "Trace the main flow route entry -> controller/service -> repository / external RPC and render the synchronous (->) and asynchronous (--> or style: dotted) interactions in time order. Declare one `actor` per participant." },
  flowchart: { id: "flowchart", header: "flowchart", task: "Extract the core function's control flow: steps, conditions (`shape: diamond`), loops and early exits as nodes and labelled edges. Start with a `shape: pill` start node and finish with end node(s)." },
  decision: { id: "decision", header: "decision", task: "Extract the rule / risk-control decision paths: each condition is a `shape: diamond` node with labelled yes/no (是/否 or Yes/No) branches leading to outcomes." },
  state: { id: "state", header: "state", task: "Extract the state enum, the state-machine handlers and the legal transitions. One `node` per state, one labelled edge per transition (label = triggering event)." },
  c4: { id: "c4", header: "c4", task: "Summarise the system as a C4 container view: `person`, `container`, `database`, `queue` elements inside a `boundary`, with labelled calls (`{ tech: ... }`)." },
  component: { id: "component", header: "component", task: "Summarise provided / required interfaces and component dependencies: one `node` per component (controller, service, repository, adapters) and edges for dependencies." },
  contextmap: { id: "contextmap", header: "contextMap", task: "Identify DDD bounded contexts and their upstream / downstream integration patterns (OHS, PL, ACL, CF, SK, Partnership) using `context` nodes and labelled edges with `{ upstream: ..., downstream: ... }`." },
  lineage: { id: "lineage", header: "lineage", task: "Extract the data pipeline as lineage: stages (sources -> bronze -> silver -> gold -> serving), assets (`stream`/`job`/`table`/`view`/`consumer` ... `in <stage>`) and the edges between them. Use `particles: true` on hot paths and `critical: true` on the riskiest asset." },
  blastradius: { id: "blastradius", header: "blastRadius", task: "Analyse the downstream dependency chain of the core middleware / base service: R0 `zone` (epicenter fault), R1 (blast zone), R2 (isolated zone) with `severity`, components with `status`, `cascade: true` failure edges and `-x` severed edges guarded by a `barrier`." },
};

const where = (t: SemanticTarget): string => (t === "b" ? "on nodes and connectors" : t === "n" ? "on nodes only" : t === "e" ? "on connectors only" : "NOT drawn (never write it)");

/** 该图型的语义支持, 读自能力数据 (服务端优先, 离线用快照) */
export function semanticSupportLine(typeId: string, caps: Capabilities = currentCapabilities()): string {
  const t = caps.byId.get(typeId);
  if (!t) return "";
  const s = t.semantic;
  const particles = s.autoFlow ? "flows by itself (nothing to write)" : s.particles ? "supported on connectors" : "NOT drawn (never write it)";
  const status = statusValuesFor(t, caps);
  const statusText = t.statusValues.kind === "enum" ? `only ${status.join(" | ")} (anything else is a parse error)`
    : t.statusValues.kind === "aliased" ? `${t.statusValues.values.join(" | ")} (other words fall back to the default)`
    : `${[...caps.genericStatus.error, ...caps.genericStatus.inactive].join(" | ")} have dedicated looks; other words are plain badges`;
  return `In \`${t.id}\` diagrams: \`current\` ${where(s.current)}; \`critical\` ${where(s.critical)}; \`particles\` ${particles}; \`status:\` ${statusText}.`;
}

/** 去掉属性块里的颜色写法 (fill / stroke / color / weight / 十六进制色值) */
function stripColourProps(line: string): string {
  return line.replace(/\{([^{}]*)\}/g, (whole, body: string) => {
    const kept = body.split(",").map((x) => x.trim()).filter((x) => x && !/^(fill|stroke|color|weight)\s*:/i.test(x) && !/#[0-9a-f]{3,8}\b/i.test(x));
    return kept.length === body.split(",").filter((x) => x.trim()).length ? whole : kept.length ? `{ ${kept.join(", ")} }` : "";
  }).replace(/\s+$/, "");
}

/**
 * 骨架 (示例) 也必须遵守同一套规则: 旧写法 isActive / isCrit 转成语义写法, 删 version 行和颜色写法;
 * critical 与 status: error 不叠用 (留 critical 以外的 error 状态, 即去掉 critical); current 只在用户要求时用, 示例里一律去掉。
 */
export function normalizeSkeleton(skeleton: string): string {
  return skeleton
    .replace(/\bisActive\b/g, "current")
    .replace(/\bisCrit\b/g, "critical")
    .split("\n")
    .filter((l) => !/^\s*version\s+\S+\s*$/i.test(l))
    .map((l) => {
      let out = stripColourProps(l);
      out = out.replace(/\{([^{}]*)\}/g, (whole, body: string) => {
        let parts = body.split(",").map((x) => x.trim()).filter(Boolean);
        parts = parts.filter((x) => !/^current\s*:\s*true$/i.test(x));
        if (parts.some((x) => /^status\s*:\s*error$/i.test(x))) parts = parts.filter((x) => !/^critical\s*:\s*true$/i.test(x));
        if (parts.length === body.split(",").filter((x) => x.trim()).length) return whole;
        return parts.length ? `{ ${parts.join(", ")} }` : "";
      });
      return out.replace(/\s+$/, "");
    })
    .join("\n");
}

/** 模型按约定回答「做不到」时的围栏块 */
export const UNCHANGED_TAG = "animark-unchanged";

export interface CannotFulfil { reason: string; suggestions: string[] }

/** 回复里有 animark-unchanged 块、且没有 animark 块 → 无法生成 */
export function parseCannotFulfil(reply: string): CannotFulfil | undefined {
  if (/```(?:animark|amk)\s*\n/i.test(reply)) return undefined;
  const m = /```animark-unchanged\s*\n([\s\S]*?)```/i.exec(reply);
  if (!m) return undefined;
  try {
    const j = JSON.parse(m[1]) as { reason?: unknown; suggestions?: unknown };
    const reason = typeof j.reason === "string" && j.reason.trim() ? j.reason.trim() : "The request cannot be drawn as this diagram type.";
    const suggestions = Array.isArray(j.suggestions) ? j.suggestions.filter((x): x is string => typeof x === "string").slice(0, 3) : [];
    return { reason, suggestions };
  } catch {
    return { reason: "The request cannot be drawn as this diagram type.", suggestions: [] };
  }
}

export function buildPrompt(spec: AiSpec, context: string, targetName: string, skeleton = "", caps: Capabilities = currentCapabilities()): string {
  const clean = normalizeSkeleton(skeleton);
  const support = semanticSupportLine(spec.id, caps);
  return [
    `You generate Animark DSL diagrams. Produce a "${spec.header}" diagram for: ${targetName}.`,
    "",
    "TASK:",
    spec.task,
    "",
    ...(clean ? ["OFFICIAL SYNTAX SKELETON (follow this exact grammar, header on the first line):", "```", clean, "```", ""] : []),
    "RULES:",
    `- The first line must be \`${spec.header}\`. Output ONLY the DSL inside one \`\`\`animark fenced block, no commentary (except in the cannot-draw case below).`,
    "- Do not write a `version` line.",
    "- The title, descriptions and labels follow the language of the code context and comments (for example Chinese comments -> Chinese labels); ids stay ASCII.",
    "- Property blocks are unquoted dictionaries after the label: `{ key: value, key2: value2 }`. Never use JSON-style quoted keys.",
    "- Identifiers: letters, digits and underscore only. Labels must not contain braces, brackets or backticks.",
    "- Keep the diagram readable: at most ~25 nodes.",
    "",
    "SEMANTIC STYLING (the only styling vocabulary; the theme decides how it looks):",
    "- Never write colours or emphasis: no fill, stroke, color, weight, isActive or isCrit. Say what a part MEANS instead: `role: service | store | queue | external | actor | gate | terminal` and `status: <word>`.",
    "- `shape: diamond` is only for decisions or gates (a yes/no question with labelled branches), never for ordinary steps.",
    "- `current: true` is for what the user explicitly asks to highlight as the current step. This task does not ask for it: do not write `current`. In any case at most once per diagram.",
    "- `critical: true` marks the ONE bottleneck or critical-path element. Never put it together with `status: error` on the same element: pick one.",
    `- \`particles: true\` goes on the connectors of the MAIN PATH only (connectors flow only if they carry it), at most ${caps.maxParticleEdges} per diagram, and only where the diagram type draws it.`,
    ...(support ? [`- ${support} Never write a flag where it is NOT drawn: it is silently ignored.`] : []),
    "- If this diagram type cannot show what the code needs, say so; do not fake it with another construct (no marking a whole participant instead, no stars or emoji in labels, no unsupported flag).",
    "",
    "WHEN YOU CANNOT DRAW IT:",
    `- If the context has nothing this diagram type can show, or the task cannot be done with this type, do NOT produce a forced diagram and NO \`animark\` block. Reply with one short sentence giving the reason in the user's language, then exactly one fenced code block tagged \`${UNCHANGED_TAG}\` holding JSON: {"reason": "...", "suggestions": ["...", "..."]} (2 or 3 suggestions, each a complete request of at most 100 characters).`,
    "",
    "CODE CONTEXT (compressed summary):",
    context,
  ].join("\n");
}

export function buildRepairPrompt(previousDsl: string, errors: Array<{ line?: number; message: string }>): string {
  return [
    "The Animark DSL you produced failed validation. Fix every error and return the full corrected DSL in one ```animark fenced block, with no commentary.",
    "",
    "ERRORS:",
    ...errors.map((e) => `- ${e.line ? `line ${e.line}: ` : ""}${e.message}`),
    "",
    "PREVIOUS DSL:",
    "```animark",
    previousDsl,
    "```",
  ].join("\n");
}

export function extractDsl(reply: string): string {
  const fenced = /```(?:animark|amk|dsl|text)?\s*\n([\s\S]*?)```/i.exec(reply);
  return (fenced ? fenced[1] : reply).trim() + "\n";
}
