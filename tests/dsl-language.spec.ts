import { readFileSync } from "node:fs";
import path from "node:path";
import { describe, expect, it } from "vitest";
import { analyzeDsl } from "../src/analyze";
import { SNAPSHOT } from "../src/capabilities";
import { LINK_DOC, diagramDoc, diagramIdOf, diagramTypes, pinDoc, pinTypes, unsupportedPinLines } from "../src/dsl-language";

const grammar = JSON.parse(readFileSync(path.resolve(__dirname, "../syntaxes/animark.tmLanguage.json"), "utf8"));
const lines = (s: string) => s.split("\n");

describe("diagram id list", () => {
  it("comes from the capability data: all 40 types", () => {
    expect(diagramTypes()).toHaveLength(40);
    expect(diagramTypes().map((t) => t.id)).toEqual(SNAPSHOT.types.map((t) => t.id));
  });
  it("pin set is the 16 types (5 curved + 11 orthogonal), all valid ids", () => {
    expect(pinTypes()).toHaveLength(16);
    expect(SNAPSHOT.types.filter((t) => t.edgeStyle === "curved")).toHaveLength(5);
    expect(SNAPSHOT.types.filter((t) => t.edgeStyle === "orthogonal")).toHaveLength(11);
    for (const id of pinTypes()) expect(SNAPSHOT.byId.has(id)).toBe(true);
  });
});

describe("@pin diagnostics", () => {
  const svc = { validate: async () => ({ valid: true, errors: [], warnings: [] }), lint: async () => ({ diagnostics: [] }) } as never;
  it("resolves headers, aliases and the animark prefix", () => {
    expect(diagramIdOf(lines("// c\nanimark blastRadius"))).toBe("blastradius");
    expect(diagramIdOf(lines("sankey-beta"))).toBe("sankey");
    expect(diagramIdOf(lines("graph TD"))).toBe("flowchart");
    expect(diagramIdOf(lines("classDiagram"))).toBe("class");
    expect(diagramIdOf(lines("nonsense"))).toBeUndefined();
  });
  it("warns on every @pin line of a non-2D diagram", async () => {
    const out = await analyzeDsl("sequence\nactor A\n@pin A (10, 20)\n  @pin B (1,2)", 0, svc);
    expect(out.filter((d) => d.code === "PIN_UNSUPPORTED").map((d) => [d.line, d.severity])).toEqual([[2, "warning"], [3, "warning"]]);
  });
  it("is silent for 2D types, unknown headers and non-directive text", async () => {
    expect(unsupportedPinLines(lines("c4\n@pin a (1,2)"))).toBeUndefined();
    expect(unsupportedPinLines(lines("mystery\n@pin a (1,2)"))).toBeUndefined();
    expect(unsupportedPinLines(lines("gantt\n@pinned x"))).toBeUndefined();
  });
});

describe("grammar: directives and routing", () => {
  it("highlights @pin / @link at line start only", () => {
    const re = new RegExp(grammar.repository.directives.match);
    expect(re.test("@pin a (1, 2)")).toBe(true);
    expect(re.test("  @link a b")).toBe(true);
    expect(re.test("@pinned")).toBe(false);
    expect(re.test("a -> b @pin")).toBe(false);
  });
  it("routing values are constants", () => {
    const re = new RegExp(grammar.repository.constants.match);
    for (const v of ["orthogonal", "curved"]) expect(re.test(v), v).toBe(true);
  });
});

describe("hover docs", () => {
  it("every diagram id has a label, a category and a use case", () => {
    for (const t of diagramTypes()) {
      expect(t.useCase.length).toBeGreaterThan(10);
      expect(diagramDoc(t.id)).toContain(t.label);
      expect(diagramDoc(t.id)).toContain(t.category);
    }
  });
  it("linkDoc lists all four target kinds", () => {
    for (const k of ["\"Payment Container\"", "project:", "share:", "template:"]) expect(LINK_DOC).toContain(k);
  });
  it("pinDoc reflects per-type support", () => {
    expect(pinDoc("c4")).toContain("curved");
    expect(pinDoc("flowchart")).toContain("orthogonal");
    expect(pinDoc("gantt")).toContain("no effect");
    expect(pinDoc(undefined)).toContain("depends");
  });
});
