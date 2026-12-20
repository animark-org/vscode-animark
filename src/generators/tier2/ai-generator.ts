// 第二梯队运行器: 压缩上下文 → 构造 Prompt → 选择模型通道 → 校验 → 至多 1 次自愈重写。
import type { GeneratorInput, OfflineResult } from "../types";
import { CannotGenerateError, GeneratorError } from "../types";
import { summarizeContext } from "./context-summarizer";
import { AI_SPECS, buildPrompt, buildRepairPrompt, extractDsl, parseCannotFulfil } from "./prompts";
import { selectChannel, type AdapterDeps } from "./llm-adapter";

export interface Issue { line?: number; message: string; code?: string }
export type Validate = (dsl: string) => Promise<{ errors: Issue[]; warnings: Issue[] }>;

export async function generateWithLlm(id: string, input: GeneratorInput, deps: AdapterDeps, validate: Validate, skeleton = ""): Promise<OfflineResult> {
  const spec = AI_SPECS[id];
  if (!spec) throw new GeneratorError(`No AI spec for ${id}`);
  const context = summarizeContext(input.scan);
  if (!context.trim()) throw new GeneratorError("Nothing to summarise: the selection has no readable source files.");
  const prompt = buildPrompt(spec, context, input.targetName, skeleton);
  const { complete } = await selectChannel(deps, prompt);

  const first = await complete(prompt);
  const no = parseCannotFulfil(first);
  if (no) throw new CannotGenerateError(no.reason, no.suggestions);
  let dsl = extractDsl(first);
  let result = await validate(dsl);
  let healed = false;
  if (result.errors.length > 0) {
    healed = true;
    const fixed = await complete(buildRepairPrompt(dsl, result.errors));
    const no2 = parseCannotFulfil(fixed);
    if (no2) throw new CannotGenerateError(no2.reason, no2.suggestions);
    dsl = extractDsl(fixed);
    result = await validate(dsl);
  }
  if (result.errors.length > 0) {
    throw new GeneratorError(`The model output still has ${result.errors.length} error(s) after one self-repair attempt: ${result.errors[0].message}`, { dsl, errors: result.errors });
  }
  const notes = result.warnings.map((w) => `${w.code ? `${w.code}: ` : ""}${w.message}`);
  if (healed) notes.unshift("The first model answer had syntax errors and was repaired automatically.");
  return { dsl, notes };
}
