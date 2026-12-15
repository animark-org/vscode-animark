// DSL → 编辑器诊断 (校验 + 架构 lint), 不依赖 vscode。远端错误原样抛出, 由调用方决定降级方式。
import type { AnimarkClient } from "./api/client";
import { MAX_DSL_CHARS } from "./api/client";
import { unsupportedPinLines, PIN_SUPPORTED_TYPES } from "./dsl-language";
import { headerLineIndex, issuesToDiagnostics, lintToDiagnostics, type DiagnosticSpec } from "./diagnostics-map";

/** 服务端 lint_architecture 支持的图表头; 其余类型不发请求 */
const LINTABLE = new Set(["architecture", "architecture-beta", "c4", "deployment", "flowchart", "component"]);

export function isLintable(dsl: string): boolean {
  const lines = dsl.split(/\r\n|\r|\n/);
  const words = (lines[headerLineIndex(lines)] ?? "").trim().toLowerCase().split(/\s+/);
  return LINTABLE.has(words[0] === "animark" ? (words[1] ?? "") : words[0]);
}

export async function analyzeDsl(dsl: string, lineOffset: number, service: Pick<AnimarkClient, "validate" | "lint">): Promise<DiagnosticSpec[]> {
  if (!dsl.trim()) return [];
  const lines = dsl.split(/\r\n|\r|\n/);
  if (dsl.length > MAX_DSL_CHARS) {
    return issuesToDiagnostics([{ code: "DSL_TOO_LARGE", message: `Diagram exceeds ${MAX_DSL_CHARS} characters and was not checked.` }], "warning", lines, lineOffset);
  }
  const v = await service.validate(dsl);
  const out = [...issuesToDiagnostics(v.errors, "error", lines, lineOffset), ...issuesToDiagnostics(v.warnings ?? [], "warning", lines, lineOffset)];
  const pin = unsupportedPinLines(lines);
  if (pin) {
    const message = `@pin has no effect on ${pin.id} diagrams. 2D pinning is available for: ${PIN_SUPPORTED_TYPES.join(", ")}.`;
    for (const l of pin.lines) out.push(...issuesToDiagnostics([{ code: "PIN_UNSUPPORTED", line: l + 1, message }], "warning", lines, lineOffset));
  }
  if (v.valid && isLintable(dsl)) out.push(...lintToDiagnostics((await service.lint(dsl)).diagnostics, lines, lineOffset));
  return out;
}
