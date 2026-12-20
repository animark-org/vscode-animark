// DSL → 编辑器诊断 (校验 + 架构 lint), 不依赖 vscode。远端错误原样抛出, 由调用方决定降级方式。
import type { AnimarkClient } from "./api/client";
import { MAX_DSL_CHARS } from "./api/client";
import { currentCapabilities } from "./capabilities";
import { diagramIdOf, headerIndex, pinTypes, unsupportedPinLines } from "./dsl-language";
import { issuesToDiagnostics, lintToDiagnostics, warningsToDiagnostics, type DiagnosticSpec } from "./diagnostics-map";
import { semanticIssues } from "./semantic-lint";

/** 服务端 lint_architecture 支持的图表头; 其余类型不发请求 */
const LINTABLE = new Set(["architecture", "c4", "deployment", "flowchart", "component"]);

export function isLintable(dsl: string): boolean {
  const id = diagramIdOf(dsl.split(/\r\n|\r|\n/));
  return id !== undefined && LINTABLE.has(id);
}

export interface AnalyzeOptions {
  /** 现在就发带 style: true 的校验 (animark.diagnostics.style 开启, 且是保存或停止输入之后); 否则只在已有该 DSL 的 style 结果时复用它 */
  style?: boolean;
}

export async function analyzeDsl(dsl: string, lineOffset: number, service: Pick<AnimarkClient, "validate" | "lint"> & Partial<Pick<AnimarkClient, "cachedStyle">>, options: AnalyzeOptions = {}): Promise<DiagnosticSpec[]> {
  if (!dsl.trim()) return [];
  const lines = dsl.split(/\r\n|\r|\n/);
  if (dsl.length > MAX_DSL_CHARS) {
    return issuesToDiagnostics([{ code: "DSL_TOO_LARGE", message: `Diagram exceeds ${MAX_DSL_CHARS} characters and was not checked.` }], "warning", lines, lineOffset);
  }
  const v = options.style === true ? await service.validate(dsl, { style: true }) : (service.cachedStyle?.(dsl) ?? (await service.validate(dsl)));
  const warnings = v.warnings ?? [];
  const out = [...issuesToDiagnostics(v.errors, "error", lines, lineOffset), ...warningsToDiagnostics(warnings, lines, lineOffset)];
  // 服务端已经报过的不重复: 同名规则 (max-particle-edges) 或同一行已有的 INVALID_ATTRIBUTE 解析错误
  const reported = new Set(warnings.map((w) => w.code));
  const attributeErrorLines = new Set(v.errors.filter((e) => e.code === "INVALID_ATTRIBUTE").map((e) => e.line));
  if (headerIndex(lines) >= 0) {
    const local = semanticIssues(lines, currentCapabilities()).filter((i) => !reported.has(i.code) && !(i.code === "invalid-status" && attributeErrorLines.has(i.line)));
    out.push(...local.flatMap((i) => issuesToDiagnostics([i], "warning", lines, lineOffset)));
  }
  const pin = unsupportedPinLines(lines);
  if (pin) {
    const message = `@pin has no effect on ${pin.id} diagrams. 2D pinning is available for: ${pinTypes().join(", ")}.`;
    for (const l of pin.lines) out.push(...issuesToDiagnostics([{ code: "PIN_UNSUPPORTED", line: l + 1, message }], "warning", lines, lineOffset));
  }
  if (v.valid && isLintable(dsl)) out.push(...lintToDiagnostics((await service.lint(dsl)).diagnostics, lines, lineOffset));
  return out;
}
