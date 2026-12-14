// 统一运行器: 离线 / AI 通道 → 前置静态校验 → 头部注释 (告警提示) → 安全落盘命名。
import path from "node:path";
import type { GeneratorId, GeneratorInput } from "./types";
import { GeneratorError } from "./types";
import { AI_ONLY, OFFLINE, metaOf } from "./registry";
import { generateWithLlm, type Validate } from "./tier2/ai-generator";
import type { AdapterDeps } from "./tier2/llm-adapter";

export interface GeneratedDiagram {
  id: GeneratorId;
  /** 含头部注释的最终文件内容 */
  text: string;
  notes: string[];
  via: "offline" | "ai";
}

export interface RunDeps {
  llm: AdapterDeps;
  /** 远端校验; 抛错 (服务不可用) 时仍生成文件, 并注明未经校验 */
  validate: Validate;
  /** 图表类型 id → 官方语法骨架 (仅 AI 通道使用) */
  skeleton?: (id: GeneratorId) => Promise<string>;
}

/**
 * 在图表头声明之后插入来源与告警注释: 部分图表的路由嗅探要求首个有效行就是图表头, 因此注释不能放在文件最前面。
 */
export function withHeader(dsl: string, id: GeneratorId, targetName: string, via: string, notes: string[]): string {
  const comments = [`// AniMark · ${id} diagram generated from "${targetName.replace(/[\r\n]/g, " ")}" (${via})`, ...notes.map((n) => `// ! ${n.replace(/[\r\n]+/g, " ")}`)];
  const lines = dsl.trimStart().split("\n");
  const headerAt = Math.max(0, lines.findIndex((l) => l.trim() !== "" && !l.trim().startsWith("//") && !l.trim().startsWith("%%")));
  return [...lines.slice(0, headerAt + 1), ...comments, ...lines.slice(headerAt + 1)].join("\n");
}

export async function runGenerator(id: GeneratorId, input: GeneratorInput, deps: RunDeps): Promise<GeneratedDiagram> {
  const validate: Validate = async (text) => {
    try {
      return await deps.validate(text);
    } catch (e) {
      return { errors: [], warnings: [{ code: "UNVALIDATED", message: `Not validated: ${e instanceof Error ? e.message : String(e)}` }] };
    }
  };
  const meta = metaOf(id);
  const hasTrace = input.scan.files.some((f) => f.kind === "trace");
  const useOffline = meta.mode === "offline" || (meta.mode === "hybrid" && hasTrace);
  if (!useOffline && !AI_ONLY.includes(id)) throw new GeneratorError(`Generator ${id} has no implementation.`);

  let dsl: string;
  let notes: string[];
  if (useOffline) {
    const r = await OFFLINE[id]!(input);
    dsl = r.dsl;
    notes = [...(r.notes ?? [])];
    const v = await validate(dsl);
    if (v.errors.length > 0) throw new GeneratorError(`Generated ${id} diagram failed validation: ${v.errors[0].message}${v.errors[0].line ? ` (line ${v.errors[0].line})` : ""}`, { dsl, errors: v.errors });
    notes.push(...v.warnings.map((w) => `${w.code ? `${w.code}: ` : ""}${w.message}`));
  } else {
    const skeleton = (await deps.skeleton?.(id).catch(() => "")) ?? "";
    const r = await generateWithLlm(id, input, deps.llm, validate, skeleton);
    dsl = r.dsl;
    notes = r.notes ?? [];
  }
  if (input.scan.truncated) notes.push("Scan stopped at 150 files; the diagram may be incomplete.");
  if (input.scan.skipped.length) notes.push(`${input.scan.skipped.length} file(s) over 512KB were skipped.`);
  return { id, text: withHeader(dsl, id, input.targetName, useOffline ? "offline" : "AI", notes), notes, via: useOffline ? "offline" : "ai" };
}

export function targetNameOf(selected: string[]): string {
  const clean = (s: string): string => s.replace(/\.[^.]+$/, "").replace(/[^\w.-]+/g, "-").replace(/^-+|-+$/g, "") || "diagram";
  if (selected.length === 1) return clean(path.basename(selected[0]));
  return clean(path.basename(path.dirname(selected[0])));
}

/** `<target>.<type>.animark`, 已存在则追加 -2、-3 …, 绝不覆盖 */
export async function uniqueDiagramPath(dir: string, target: string, id: GeneratorId, exists: (p: string) => Promise<boolean>): Promise<string> {
  for (let n = 1; n < 1000; n++) {
    const p = path.join(dir, `${target}${n === 1 ? "" : `-${n}`}.${id}.animark`);
    if (!(await exists(p))) return p;
  }
  throw new GeneratorError("Too many existing diagrams with this name.");
}
