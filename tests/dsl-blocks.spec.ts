import { describe, expect, it } from "vitest";
import { extractDslBlocks } from "../src/dsl-blocks";

describe("extractDslBlocks", () => {
  it("finds animark / amk fences with correct 0-based lines", () => {
    const md = ["# T", "```animark", "flowchart", "a -> b", "```", "text", "~~~amk", "sankey", "~~~"].join("\n");
    const b = extractDslBlocks(md);
    expect(b).toHaveLength(2);
    expect(b[0]).toMatchObject({ index: 0, fenceLine: 1, contentStartLine: 2, dsl: "flowchart\na -> b" });
    expect(b[1]).toMatchObject({ index: 1, fenceLine: 6, dsl: "sankey" });
  });

  it("ignores other languages and fences nested in a longer fence", () => {
    const md = ["````md", "```animark", "x", "```", "````", "```ts", "const a = 1", "```"].join("\n");
    expect(extractDslBlocks(md)).toHaveLength(0);
  });

  it("treats an unterminated fence as running to end of file and supports CRLF", () => {
    const b = extractDslBlocks("```animark\r\nflowchart\r\na -> b");
    expect(b[0].dsl).toBe("flowchart\na -> b");
  });

  it("accepts info-string attributes after the language", () => {
    expect(extractDslBlocks("```animark title=x\nflowchart\n```")).toHaveLength(1);
    expect(extractDslBlocks("```animarkx\nflowchart\n```")).toHaveLength(0);
  });
});
