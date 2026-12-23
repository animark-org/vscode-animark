import { describe, expect, it } from "vitest";
import { SNAPSHOT } from "../src/capabilities";
import { completionContext, parseProps, propertyBlocks, semanticKeyAt, semanticKeyDoc, semanticKeysFor, statusValuesFor, THEME_DOCS_URL, lineKindOf } from "../src/semantics";

const type = (id: string) => SNAPSHOT.byId.get(id)!;

describe("completion context inside { }", () => {
  it("offers keys right after the brace and after a comma, on node and on edge lines", () => {
    expect(completionContext("node a : A { ")).toEqual({ kind: "key", line: "node", prefix: "" });
    expect(completionContext("node a : A { cur")).toEqual({ kind: "key", line: "node", prefix: "cur" });
    expect(completionContext("a -> b : go { shape: pill, par")).toEqual({ kind: "key", line: "edge", prefix: "par" });
    expect(completionContext("a -> b { ")).toMatchObject({ kind: "key", line: "edge" });
    expect(completionContext("A ||--o< B : has {")).toMatchObject({ line: "edge" });
    expect(completionContext("Dog --|> Animal {")).toMatchObject({ line: "edge" });
  });
  it("offers values after `key:`", () => {
    expect(completionContext("node a : A { status: er")).toEqual({ kind: "value", key: "status", prefix: "er" });
    expect(completionContext("node a : A { layer: 1, status:")).toEqual({ kind: "value", key: "status", prefix: "" });
    expect(completionContext("a -> b { particles: t")).toEqual({ kind: "value", key: "particles", prefix: "t" });
  });
  it("stays silent outside a brace, after it closed, inside comments and in free text values", () => {
    expect(completionContext("node a : A")).toBeUndefined();
    expect(completionContext("node a : A { layer: 1 } cur")).toBeUndefined();
    expect(completionContext("// node a { cur")).toBeUndefined();
    expect(completionContext("node a : A { tag: Slow S")).toBeUndefined();
  });
  it("a label with a single dash is not an edge", () => {
    expect(lineKindOf("node a : Check-in {")).toBe("node");
    expect(lineKindOf("node a : re-open {")).toBe("node");
    expect(lineKindOf("a -x b {")).toBe("edge");
  });
});

describe("semantic keys offered per diagram type", () => {
  it("node line: role + status + whatever the type draws on nodes", () => {
    expect(semanticKeysFor(type("flowchart"), "node")).toEqual(["role", "status", "current", "critical", "style"]);
    expect(semanticKeysFor(type("dependency"), "node")).toEqual(["role", "status", "style"]); // current / critical are not drawn at all
    expect(semanticKeysFor(type("sequence"), "node")).toEqual(["role", "status", "current", "critical", "style"]);
  });
  it("edge line: particles only where connectors flow, critical only where it is drawn on connectors", () => {
    expect(semanticKeysFor(type("flowchart"), "edge")).toEqual(["critical", "particles", "style"]);
    expect(semanticKeysFor(type("state"), "edge")).toEqual(["current", "critical", "particles", "style"]);
    expect(semanticKeysFor(type("sequence"), "edge")).toEqual(["style"]);
    expect(semanticKeysFor(type("tracing"), "edge")).toEqual(["style"]); // flows by itself
    expect(semanticKeysFor(type("class"), "edge")).toEqual(["critical", "particles", "style"]);
  });
  it("every type: the offered current / critical / particles agree with the capability table", () => {
    for (const t of SNAPSHOT.types) {
      for (const kind of ["node", "edge"] as const) {
        const keys = semanticKeysFor(t, kind);
        const on = (x: string) => x === "b" || x === (kind === "edge" ? "e" : "n");
        expect(keys.includes("current"), `${t.id} ${kind} current`).toBe(on(t.semantic.current));
        expect(keys.includes("critical"), `${t.id} ${kind} critical`).toBe(on(t.semantic.critical));
        expect(keys.includes("particles"), `${t.id} ${kind} particles`).toBe(kind === "edge" && t.semantic.particles);
      }
    }
  });
  it("unknown type: offers the generic set", () => {
    expect(semanticKeysFor(undefined, "node")).toContain("status");
    expect(semanticKeysFor(undefined, "edge")).toContain("particles");
  });
});

describe("status values after `status:`", () => {
  it("lists only the values this type accepts", () => {
    expect(statusValuesFor(type("blastradius"))).toEqual(["fatal", "degraded", "healthy", "tripped"]);
    expect(statusValuesFor(type("tracing"))).toEqual(["ok", "error", "slow"]);
    expect(statusValuesFor(type("blastradius"))).not.toContain("error");
  });
  it("capabilitymap: canonical values first, then aliases", () => {
    const v = statusValuesFor(type("capabilitymap"));
    expect(v.slice(0, 5)).toEqual(["core", "healthy", "modernize", "risk", "outsourced"]);
    expect(v).toContain("strategic");
    expect(v).toContain("debt");
    expect(new Set(v).size).toBe(v.length);
  });
  it("other types: the generic error / inactive words, plus decision's warning", () => {
    expect(statusValuesFor(type("flowchart"))).toEqual(["error", "failed", "failure", "fail", "inactive", "legacy", "inertia", "deprecated"]);
    expect(statusValuesFor(type("decision"))).toEqual(expect.arrayContaining(["error", "warning", "warn"]));
  });
});

describe("property parsing", () => {
  it("finds blocks and keys with their columns", () => {
    const line = "node a : A { status: error, tag: Slow SQL } { x }";
    const blocks = propertyBlocks(line);
    expect(blocks).toHaveLength(2);
    const props = parseProps(blocks[0].body, blocks[0].start);
    expect(props.map((p) => [p.key, p.value])).toEqual([["status", "error"], ["tag", "Slow SQL"]]);
    expect(line.slice(props[0].keyStart, props[0].keyStart + 6)).toBe("status");
    expect(line.slice(props[0].valueStart, props[0].valueStart + 5)).toBe("error");
    expect(propertyBlocks("// { a: b }")).toEqual([]);
  });
  it("semanticKeyAt only reports semantic keys under the cursor", () => {
    const line = "a -> b { particles: true, layer: 1 }";
    expect(semanticKeyAt(line, line.indexOf("particles") + 3)?.key).toBe("particles");
    expect(semanticKeyAt(line, line.indexOf("layer") + 1)).toBeUndefined();
    expect(semanticKeyAt(line, 0)).toBeUndefined();
  });
});

describe("hover docs for semantic keys", () => {
  it("particles: states the limit and that only marked connectors flow", () => {
    const d = semanticKeyDoc("particles", type("flowchart"));
    expect(d).toContain(`At most **${SNAPSHOT.maxParticleEdges}** connectors`);
    expect(d).toContain("Only connectors that carry it flow when the diagram plays.");
    expect(d).toContain("`flowchart` supports particles on connectors");
  });
  it("particles: says so when the type does not draw them or flows by itself", () => {
    expect(semanticKeyDoc("particles", type("gantt"))).toContain("does **not** draw particles");
    const sequence = semanticKeyDoc("particles", type("sequence"));
    expect(sequence).toContain("play their messages in order by themselves: you do not need to write `particles`");
    expect(sequence).not.toContain("Only connectors that carry it flow");
    expect(semanticKeyDoc("particles", type("tracing"))).toContain("animates its critical path by itself");
  });
  it("the limit follows the service, not a constant", () => {
    expect(semanticKeyDoc("particles", type("flowchart"), { ...SNAPSHOT, maxParticleEdges: 12 })).toContain("At most **12** connectors");
  });
  it("current / critical: meaning + whether this type draws them and where", () => {
    expect(semanticKeyDoc("current", type("flowchart"))).toContain("draws it on nodes only");
    expect(semanticKeyDoc("critical", type("flowchart"))).toContain("draws it on nodes and connectors");
    expect(semanticKeyDoc("critical", type("dependency"))).toContain("does **not** draw `critical`");
    expect(semanticKeyDoc("current", type("dependency"))).toContain("does **not** draw `current`");
    expect(semanticKeyDoc("critical", type("flowchart"))).toContain("Do not stack it with `status: error`");
  });
  it("status: enum types say other values are a parse error; aliased types say they fall back", () => {
    expect(semanticKeyDoc("status", type("blastradius"))).toContain("parse error");
    expect(semanticKeyDoc("status", type("capabilitymap"))).toContain("read as the default");
    expect(semanticKeyDoc("status", type("flowchart"))).toContain("plain badges");
  });
  it("every doc links to the theme & semantic highlighting page", () => {
    expect(THEME_DOCS_URL).toMatch(/^https:\/\/www\.animark\.org\/docs\/reference\/themes-and-layout#/);
    for (const k of ["role", "status", "current", "critical", "particles", "style"] as const) expect(semanticKeyDoc(k, type("flowchart")), k).toContain(`](${THEME_DOCS_URL})`);
  });
});
