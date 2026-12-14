// 服务端 DslIssue / lint 结果 → 编辑器诊断范围 (纯函数, 不依赖 vscode)。

export interface IssueLike {
  line?: number;
  column?: number;
  code?: string;
  message: string;
}

export interface DiagnosticSpec {
  /** 0-based 文档行 */
  line: number;
  startChar: number;
  endChar: number;
  severity: "error" | "warning" | "info";
  code?: string;
  message: string;
}

/** 首个非空、非注释行 (图表头声明), 无行号的诊断落在这里 */
export function headerLineIndex(dslLines: readonly string[]): number {
  const i = dslLines.findIndex((l) => {
    const t = l.trim();
    return t !== "" && !t.startsWith("//") && !t.startsWith("%%");
  });
  return i < 0 ? 0 : i;
}

/**
 * @param issues 引擎返回的错误 / 告警 (line 为 DSL 内 1-based 行号, column 1-based)
 * @param dslLines DSL 按行切分
 * @param lineOffset DSL 第 1 行在文档中的 0-based 行号 (.animark 文件为 0, Markdown 围栏块为 fenceLine+1)
 */
export function issuesToDiagnostics(
  issues: readonly IssueLike[],
  severity: DiagnosticSpec["severity"],
  dslLines: readonly string[],
  lineOffset = 0,
): DiagnosticSpec[] {
  const last = Math.max(0, dslLines.length - 1);
  const header = headerLineIndex(dslLines);
  return issues.map((issue) => {
    const dslLine = Number.isInteger(issue.line) && (issue.line as number) >= 1 ? Math.min((issue.line as number) - 1, last) : header;
    const text = dslLines[dslLine] ?? "";
    const indent = text.length - text.trimStart().length;
    const trimmedEnd = text.trimEnd().length;
    let start = indent;
    if (Number.isInteger(issue.column) && (issue.column as number) >= 1) start = Math.min((issue.column as number) - 1, trimmedEnd);
    const end = Math.max(trimmedEnd, start);
    return {
      line: lineOffset + dslLine,
      startChar: start,
      endChar: end,
      severity,
      ...(issue.code ? { code: issue.code } : {}),
      message: issue.message,
    };
  });
}

/** lint_architecture 结果 → 诊断; 修复建议拼进消息里, 悬停即可见 */
export function lintToDiagnostics(
  lint: ReadonlyArray<{ ruleId: string; severity: DiagnosticSpec["severity"]; message: string; line?: number; remediation?: string }>,
  dslLines: readonly string[],
  lineOffset = 0,
): DiagnosticSpec[] {
  return lint.flatMap((d) =>
    issuesToDiagnostics(
      [{ code: d.ruleId, line: d.line, message: d.remediation ? `${d.message}\nFix: ${d.remediation}` : d.message }],
      d.severity === "error" || d.severity === "info" ? d.severity : "warning",
      dslLines,
      lineOffset,
    ),
  );
}
