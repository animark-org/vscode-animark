// 为 10 种语义生成器构造 Prompt: 注入官方 DSL 骨架, 并严格区分新 / 旧图表的关键字规则。
import type { GeneratorId } from "../types";

export interface AiSpec {
  id: GeneratorId;
  /** 图表头关键字 */
  header: string;
  /** 新图表 (#27–#40) 使用 current / critical; 旧图表使用 isActive / isCrit */
  style: "new" | "legacy";
  task: string;
}

export const AI_SPECS: Record<string, AiSpec> = {
  tracing: { id: "tracing", header: "tracing", style: "new", task: "Infer the most important request call chain from the code and render it as a trace waterfall: one root span for the entry request, child spans for downstream service / DB / RPC calls with plausible start offsets and durations (ms). Mark the slowest dependency with `critical: true` and the entry span with `current: true`." },
  sequence: { id: "sequence", header: "sequence", style: "legacy", task: "Trace the main flow route entry -> controller/service -> repository / external RPC and render the synchronous (->) and asynchronous (--> or style: dotted) interactions in time order. Declare one `actor` per participant." },
  flowchart: { id: "flowchart", header: "flowchart", style: "legacy", task: "Extract the core function's control flow: steps, conditions (`shape: diamond`), loops and early exits as nodes and labelled edges. Start with a `shape: pill` start node and finish with end node(s)." },
  decision: { id: "decision", header: "decision", style: "legacy", task: "Extract the rule / risk-control decision paths: each condition is a `shape: diamond` node with labelled yes/no (是/否 or Yes/No) branches leading to outcomes." },
  state: { id: "state", header: "state", style: "legacy", task: "Extract the state enum, the state-machine handlers and the legal transitions. One `node` per state, one labelled edge per transition (label = triggering event)." },
  c4: { id: "c4", header: "c4", style: "legacy", task: "Summarise the system as a C4 container view: `person`, `container`, `database`, `queue` elements inside a `boundary`, with labelled calls (`{ tech: ... }`)." },
  component: { id: "component", header: "component", style: "legacy", task: "Summarise provided / required interfaces and component dependencies: one `node` per component (controller, service, repository, adapters) and edges for dependencies." },
  contextmap: { id: "contextmap", header: "contextMap", style: "legacy", task: "Identify DDD bounded contexts and their upstream / downstream integration patterns (OHS, PL, ACL, CF, SK, Partnership) using `context` nodes and labelled edges with `{ upstream: ..., downstream: ... }`." },
  lineage: { id: "lineage", header: "lineage", style: "new", task: "Extract the data pipeline as lineage: stages (sources -> bronze -> silver -> gold -> serving), assets (`stream`/`job`/`table`/`view`/`consumer` ... `in <stage>`) and the edges between them. Use `particles: true` on hot paths and `critical: true` on the riskiest asset." },
  blastradius: { id: "blastradius", header: "blastRadius", style: "new", task: "Analyse the downstream dependency chain of the core middleware / base service: R0 `zone` (epicenter fault), R1 (blast zone), R2 (isolated zone) with `severity`, components with `status`, `cascade: true` failure edges and `-x` severed edges guarded by a `barrier`." },
};

export function buildPrompt(spec: AiSpec, context: string, targetName: string, skeleton = ""): string {
  const kw = spec.style === "new"
    ? "Use the V3.2 keywords `current: true` (the active / entry element) and `critical: true` (the risky / hot-path element). Do NOT use isActive or isCrit."
    : "Use the legacy keywords `isActive: true` and `isCrit: true` inside `{ ... }`. Do NOT use `current:` or `critical:`.";
  return [
    `You generate AniMark DSL (V3.2) diagrams. Produce a "${spec.header}" diagram for: ${targetName}.`,
    "",
    "TASK:",
    spec.task,
    "",
    ...(skeleton ? ["OFFICIAL SYNTAX SKELETON (follow this exact grammar, header on the first line):", "```", skeleton, "```", ""] : []),
    "RULES:",
    `- The first line must be \`${spec.header}\`. Output ONLY the DSL inside one \`\`\`animark fenced block, no commentary.`,
    `- ${kw}`,
    "- Property blocks are unquoted dictionaries after the label: `{ key: value, key2: value2 }`. Never use JSON-style quoted keys.",
    "- Identifiers: letters, digits and underscore only. Labels must not contain braces, brackets or backticks.",
    "- Keep the diagram readable: at most ~25 nodes.",
    "",
    "CODE CONTEXT (compressed summary):",
    context,
  ].join("\n");
}

export function buildRepairPrompt(previousDsl: string, errors: Array<{ line?: number; message: string }>): string {
  return [
    "The AniMark DSL you produced failed validation. Fix every error and return the full corrected DSL in one ```animark fenced block, with no commentary.",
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
