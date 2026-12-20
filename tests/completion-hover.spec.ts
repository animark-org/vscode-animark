// Drives the real completion / hover providers with a minimal fake `vscode`, on a document + cursor.
import { describe, expect, it, vi } from "vitest";

const reg = vi.hoisted(() => ({ completion: undefined as undefined | { provideCompletionItems(doc: unknown, pos: unknown): unknown }, hover: undefined as undefined | { provideHover(doc: unknown, pos: unknown): unknown } }));

vi.mock("vscode", () => {
  class CompletionItem {
    detail?: string;
    documentation?: unknown;
    insertText?: unknown;
    command?: unknown;
    constructor(readonly label: string, readonly kind?: number) {}
  }
  class MarkdownString {
    constructor(readonly value: string) {}
  }
  class Hover {
    constructor(readonly contents: MarkdownString, readonly range?: unknown) {}
  }
  class Range {
    constructor(readonly startLine: number, readonly start: number, readonly endLine: number, readonly end: number) {}
  }
  class SnippetString {
    constructor(readonly value: string) {}
  }
  return {
    CompletionItem, MarkdownString, Hover, Range, SnippetString,
    CompletionItemKind: { Class: 6, Keyword: 13, EnumMember: 19, Property: 9 },
    languages: {
      registerCompletionItemProvider: (_s: unknown, p: never) => ((reg.completion = p), { dispose() {} }),
      registerHoverProvider: (_s: unknown, p: never) => ((reg.hover = p), { dispose() {} }),
    },
  };
});

import { registerCompletion } from "../src/completion";
import { registerHover } from "../src/hover";

registerCompletion();
registerHover();

const doc = (text: string) => {
  const lines = text.split("\n");
  return {
    getText: () => text,
    lineAt: (n: number) => ({ text: lines[n] }),
    getWordRangeAtPosition: (pos: { line: number; character: number }, re: RegExp) => {
      const t = lines[pos.line];
      for (const m of t.matchAll(new RegExp(re.source, "g"))) if (pos.character >= m.index! && pos.character <= m.index! + m[0].length) return { start: m.index, end: m.index! + m[0].length };
      return undefined;
    },
  };
};
/** `|` marks the cursor */
function at(text: string): { d: ReturnType<typeof doc>; pos: { line: number; character: number } } {
  const lines = text.split("\n");
  const line = lines.findIndex((l) => l.includes("|"));
  const character = lines[line].indexOf("|");
  lines[line] = lines[line].replace("|", "");
  return { d: doc(lines.join("\n")), pos: { line, character } };
}
const complete = (text: string) => {
  const { d, pos } = at(text);
  return (reg.completion!.provideCompletionItems(d, pos) as Array<{ label: string; insertText?: unknown }> | undefined)?.map((i) => i.label);
};
const hover = (text: string) => {
  const { d, pos } = at(text);
  const h = reg.hover!.provideHover(d, pos) as { contents: { value: string } } | undefined;
  return h?.contents.value;
};

describe("completion inside { }", () => {
  it("node line: only the keys this diagram type draws on nodes", () => {
    expect(complete("flowchart\nnode a : A { |")).toEqual(["role", "status", "current", "critical", "style"]);
    expect(complete("dependency\nnode a : A { |")).toEqual(["role", "status", "style"]);
  });
  it("edge line: particles only where connectors flow", () => {
    expect(complete("flowchart\na -> b { |")).toEqual(["critical", "particles", "style"]);
    expect(complete("sequence\nA -> B : hi { |")).toEqual(["style"]);
    expect(complete("flowchart\na -> b : go { style: dashed, par| }")).toContain("particles");
  });
  it("works behind frontmatter and for a dialect header", () => {
    expect(complete("---\ntitle: t\n---\nstateDiagram-v2\na -> b { |")).toEqual(["current", "critical", "particles", "style"]);
  });
  it("flag keys insert `key: true`; keys that take a value insert `key: ` and re-trigger suggestions", () => {
    const { d, pos } = at("flowchart\nnode a : A { |");
    const items = reg.completion!.provideCompletionItems(d, pos) as Array<{ label: string; insertText: string; command?: unknown }>;
    expect(items.find((i) => i.label === "critical")!.insertText).toBe("critical: true");
    expect(items.find((i) => i.label === "status")).toMatchObject({ insertText: "status: ", command: { command: "editor.action.triggerSuggest" } });
  });
  it("each key carries the same documentation the hover shows, with the docs link", () => {
    const { d, pos } = at("flowchart\nnode a : A { |");
    const items = reg.completion!.provideCompletionItems(d, pos) as Array<{ label: string; documentation: { value: string } }>;
    expect(items.find((i) => i.label === "current")!.documentation.value).toContain("themes-and-layout");
  });
});

describe("status: lists only legal values", () => {
  it("blastradius", () => {
    expect(complete("blastRadius\nservice a(service)[A] in r { status: |")).toEqual(["fatal", "degraded", "healthy", "tripped"]);
    expect(complete("blastradius\nservice a(service)[A] in r { status: de| }")).toEqual(["fatal", "degraded", "healthy", "tripped"]);
  });
  it("tracing, capabilitymap, flowchart", () => {
    expect(complete("tracing\nspan a(x)[y] [0ms, 1ms] { status: |")).toEqual(["ok", "error", "slow"]);
    expect(complete("capabilitymap\ncapability a : A { status: |")).toEqual(expect.arrayContaining(["core", "risk", "strategic"]));
    expect(complete("flowchart\nnode a : A { status: |")).toEqual(["error", "failed", "failure", "fail", "inactive", "legacy", "inertia", "deprecated"]);
  });
  it("role, style and flag values", () => {
    expect(complete("flowchart\nnode a : A { role: |")).toContain("store");
    expect(complete("flowchart\na -> b { style: |")).toEqual(["solid", "dashed", "dotted"]);
    expect(complete("flowchart\na -> b { particles: |")).toEqual(["true", "false"]);
  });
});

describe("the other completions still work", () => {
  it("diagram names on the header line, from the capability data", () => {
    const labels = complete("|")!;
    expect(labels).toHaveLength(40);
    expect(complete("// c\nflo|")).toHaveLength(40);
  });
  it("routing values, @pin only for 2D types, nothing in plain text", () => {
    expect(complete("flowchart\na -> b { routing: |")).toEqual(["orthogonal", "curved", "straight"]);
    expect(complete("flowchart\n@|")).toEqual(["@pin"]);
    expect(complete("sequence\n@|")).toBeUndefined();
    expect(complete("flowchart\nnode a : Some label|")).toBeUndefined();
  });
});

describe("hover", () => {
  it("particles: the limit and that only marked connectors flow", () => {
    const h = hover("flowchart\na -> b { par|ticles: true }")!;
    expect(h).toContain("At most **7** connectors");
    expect(h).toContain("Only connectors that carry it flow when the diagram plays.");
    expect(h).toContain("themes-and-layout");
  });
  it("current / critical: says whether this diagram type draws it", () => {
    expect(hover("flowchart\nnode a : A { cur|rent: true }")).toContain("draws it on nodes only");
    expect(hover("dependency\nnode a : A { crit|ical: true }")).toContain("does **not** draw `critical`");
  });
  it("status shows this type's values", () => {
    expect(hover("blastradius\nservice a(service)[A] in r { sta|tus: fatal }")).toContain("`fatal`, `degraded`, `healthy`, `tripped`");
  });
  it("non-semantic keys, values and plain text have no semantic hover; header, @pin and routing keep theirs", () => {
    expect(hover("flowchart\nnode a : A { lay|er: 1 }")).toBeUndefined();
    expect(hover("flowchart\nnode a : A { status: er|ror }")).toBeUndefined();
    expect(hover("flowchart\nnode a : cur|rent")).toBeUndefined();
    expect(hover("flow|chart\nnode a : A")).toContain("Flowchart");
    expect(hover("flowchart\n@p|in a (1, 2)")).toContain("2D pinning");
    expect(hover("flowchart\na -> b { rout|ing: curved }")).toContain("routing");
  });
  it("the header hover resolves dialect headers behind frontmatter", () => {
    expect(hover("---\nx: 1\n---\nc4-mo|del\nperson u : U")).toContain("C4");
  });
});
