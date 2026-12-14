import { describe, expect, it } from "vitest";
import verdicts from "./fixtures/service-verdicts.json";
import type { DslIssue } from "../src/api/client";
import { headerLineIndex, issuesToDiagnostics } from "../src/diagnostics-map";
import { extractDslBlocks } from "../src/dsl-blocks";

const lines = (s: string) => s.split("\n");

describe("issuesToDiagnostics", () => {
  const dsl = ["// c", "flowchart", "  node a : A", "a -> b"];

  it("maps 1-based DSL line to 0-based document line, skipping indentation", () => {
    const [d] = issuesToDiagnostics([{ line: 3, message: "x", code: "E1" }], "error", dsl);
    expect(d).toMatchObject({ line: 2, startChar: 2, endChar: 12, severity: "error", code: "E1" });
  });

  it("adds the block offset for markdown fences", () => {
    const [d] = issuesToDiagnostics([{ line: 1, message: "x" }], "warning", dsl, 10);
    expect(d.line).toBe(10);
    expect(d.severity).toBe("warning");
  });

  it("honours 1-based column and clamps it into the line", () => {
    expect(issuesToDiagnostics([{ line: 4, column: 6, message: "x" }], "error", dsl)[0].startChar).toBe(5);
    const far = issuesToDiagnostics([{ line: 4, column: 999, message: "x" }], "error", dsl)[0];
    expect(far.startChar).toBe(far.endChar);
  });

  it("falls back to the header line when no line is given, and clamps out-of-range lines", () => {
    expect(headerLineIndex(dsl)).toBe(1);
    expect(issuesToDiagnostics([{ message: "x" }], "error", dsl)[0].line).toBe(1);
    expect(issuesToDiagnostics([{ line: 999, message: "x" }], "error", dsl)[0].line).toBe(3);
    expect(issuesToDiagnostics([{ line: 0, message: "x" }], "error", dsl)[0].line).toBe(1);
  });

  it("handles empty documents", () => {
    expect(issuesToDiagnostics([{ message: "x" }], "error", [""])[0].line).toBe(0);
  });
});

describe("service issues → editor squiggles (recorded verdicts)", () => {
  function run({ dsl, errors, warnings }: { dsl: string; errors: DslIssue[]; warnings: DslIssue[] }, offset = 0) {
    return [...issuesToDiagnostics(errors, "error", lines(dsl), offset), ...issuesToDiagnostics(warnings, "warning", lines(dsl), offset)];
  }

  it("TRACING_CYCLE_DETECTED → Error on the offending span line", () => {
    const d = run(verdicts.tracingCycle).find((x) => x.code === "TRACING_CYCLE_DETECTED");
    expect(d).toBeDefined();
    expect(d!.severity).toBe("error");
    expect(d!.line).toBe(3);
  });

  it("WARDLEY_COORDINATE_CLAMPED → Warning on the component line", () => {
    const d = run(verdicts.wardleyClamped).find((x) => x.code === "WARDLEY_COORDINATE_CLAMPED");
    expect(d).toMatchObject({ severity: "warning", line: 2 });
  });

  it("isolation breach warning maps to the cascade edge, offset into a markdown block", () => {
    const md = ["# Doc", "", "```animark", verdicts.isolationBreach.dsl, "```"].join("\n");
    const [block] = extractDslBlocks(md);
    const d = run(verdicts.isolationBreach, block.contentStartLine).find((x) => /ISOLATION_BREACH/.test(x.code ?? ""));
    expect(d).toBeDefined();
    expect(md.split("\n")[d!.line]).toBe("f -> s { cascade: true }");
  });

  it("a clean diagram yields no diagnostics", () => {
    expect(run(verdicts.clean)).toEqual([]);
  });
});
