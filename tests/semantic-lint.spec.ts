import { describe, expect, it } from "vitest";
import { analyzeDsl } from "../src/analyze";
import { SNAPSHOT } from "../src/capabilities";
import { semanticIssues } from "../src/semantic-lint";

const run = (dsl: string, caps = SNAPSHOT) => semanticIssues(dsl.split("\n"), caps);
const svc = (v: { errors?: unknown[]; warnings?: unknown[]; valid?: boolean } = {}) =>
  ({ validate: async () => ({ valid: true, errors: [], warnings: [], ...v }), lint: async () => ({ diagnostics: [] }) }) as never;

describe("invalid status value", () => {
  it("blastradius: a value outside fatal | degraded | healthy | tripped", () => {
    const out = run("blastradius\nzone r0 [Z] { severity: critical }\nservice api(service)[API] in r0 { status: down }");
    expect(out).toHaveLength(1);
    expect(out[0]).toMatchObject({ code: "invalid-status", line: 3 });
    expect(out[0].message).toContain("`fatal`, `degraded`, `healthy`, `tripped`");
    expect(out[0].message).toContain("rejects");
    expect("service api(service)[API] in r0 { status: down }".slice(out[0].column - 1, out[0].column + 3)).toBe("down");
  });
  it("tracing and capabilitymap (silent fallback) too; their valid values pass, aliases pass", () => {
    expect(run("tracing\nspan a(x)[y] [0ms, 5ms] { status: warn }")).toHaveLength(1);
    expect(run("tracing\nspan a(x)[y] [0ms, 5ms] { status: slow }")).toEqual([]);
    const cm = run("capabilitymap\ndomain d \"D\" {\n  capability a : A { status: great }\n  capability b : B { status: strategic }\n  capability c : C { status: RISK }\n}");
    expect(cm).toHaveLength(1);
    expect(cm[0].message).toContain("silently read as the default");
  });
  it("generic types accept any word (badge), so nothing is reported", () => {
    expect(run("flowchart\nnode a : A { status: blocked }\nnode b : B { status: error }")).toEqual([]);
  });
});

describe("particles over the limit", () => {
  const edges = (n: number) => Array.from({ length: n }, (_, i) => `n${i} -> n${i + 1} { particles: true }`).join("\n");
  it("warns once, at the first connector past the limit", () => {
    const out = run(`flowchart\n${edges(9)}`);
    expect(out).toHaveLength(1);
    expect(out[0]).toMatchObject({ code: "max-particle-edges", line: 2 + SNAPSHOT.maxParticleEdges });
    expect(out[0].message).toContain(`9 connectors carry \`particles: true\` (limit ${SNAPSHOT.maxParticleEdges})`);
  });
  it("exactly at the limit is fine, and particles: false / no / off / 0 do not count", () => {
    expect(run(`flowchart\n${edges(SNAPSHOT.maxParticleEdges)}`)).toEqual([]);
    const off = ["false", "no", "off", "0"].map((v, i) => `x${i} -> y${i} { particles: ${v} }`).join("\n");
    expect(run(`flowchart\n${edges(SNAPSHOT.maxParticleEdges)}\n${off}`)).toEqual([]);
  });
  it("uses the limit the service reports", () => {
    expect(run(`flowchart\n${edges(4)}`, { ...SNAPSHOT, maxParticleEdges: 3 })).toHaveLength(1);
    expect(run(`flowchart\n${edges(9)}`, { ...SNAPSHOT, maxParticleEdges: 12 })).toEqual([]);
  });
});

describe("critical stacked with status: error", () => {
  it("warns on the same element, in any order and with the error synonyms", () => {
    expect(run("flowchart\nnode a : A { critical: true, status: error }")).toHaveLength(1);
    expect(run("flowchart\nnode a : A { status: failed, critical: true }")[0]).toMatchObject({ code: "critical-with-error", line: 2 });
  });
  it("is quiet for either alone, critical: false, other statuses and two different elements", () => {
    expect(run("flowchart\nnode a : A { critical: true }\nnode b : B { status: error }")).toEqual([]);
    expect(run("flowchart\nnode a : A { critical: false, status: error }")).toEqual([]);
    expect(run("flowchart\nnode a : A { critical: true, status: slow }")).toEqual([]);
  });
});

describe("robustness", () => {
  it("no header, comments and blocks in comments produce nothing", () => {
    expect(run("")).toEqual([]);
    expect(run("// c")).toEqual([]);
    expect(run("flowchart\n// node a { critical: true, status: error }")).toEqual([]);
  });
  it("works behind frontmatter and for a dialect header", () => {
    expect(run("---\ntitle: t\n---\nblastradius\nservice a(service)[A] in r { status: nope }")).toHaveLength(1);
  });
});

describe("merged with the service verdict (analyzeDsl)", () => {
  const flow = "flowchart\nnode a : A { critical: true, status: error }";
  it("shows the three local warnings when the service says nothing", async () => {
    const out = await analyzeDsl(flow, 0, svc());
    expect(out.map((d) => [d.code, d.severity, d.line])).toEqual([["critical-with-error", "warning", 1]]);
  });
  it("shows the service's style warnings as they are, with severity and fix", async () => {
    const out = await analyzeDsl("flowchart\nnode a : A { fill: red }", 0, svc({ warnings: [{ line: 2, code: "no-literal-color", message: "Hard-coded colour `fill: red`", severity: "info", fix: "Delete it." }] }), { style: true });
    expect(out).toHaveLength(1);
    expect(out[0]).toMatchObject({ code: "no-literal-color", severity: "info", line: 1 });
    expect(out[0].message).toBe("Hard-coded colour `fill: red`\nFix: Delete it.");
  });
  it("does not duplicate a rule the service already reported (max-particle-edges)", async () => {
    const dsl = `flowchart\n${Array.from({ length: 9 }, (_, i) => `n${i} -> m${i} { particles: true }`).join("\n")}`;
    expect((await analyzeDsl(dsl, 0, svc())).filter((d) => d.code === "max-particle-edges")).toHaveLength(1);
    const served = await analyzeDsl(dsl, 0, svc({ warnings: [{ line: 9, code: "max-particle-edges", message: "9 connectors", severity: "warning" }] }), { style: true });
    expect(served.filter((d) => d.code === "max-particle-edges")).toHaveLength(1);
    expect(served.find((d) => d.code === "max-particle-edges")!.message).toBe("9 connectors");
  });
  it("does not duplicate the service's INVALID_ATTRIBUTE parse error on the same line", async () => {
    const dsl = "blastradius\nzone r { severity: high }\nservice a(service)[A] in r { status: down }";
    const withError = await analyzeDsl(dsl, 0, svc({ valid: false, errors: [{ line: 3, code: "INVALID_ATTRIBUTE", message: "bad status" }] }));
    expect(withError.map((d) => [d.code, d.severity])).toEqual([["INVALID_ATTRIBUTE", "error"]]);
    const without = await analyzeDsl(dsl, 0, svc());
    expect(without.map((d) => d.code)).toEqual(["invalid-status"]);
  });
  it("passes style to validate only when asked", async () => {
    const seen: unknown[] = [];
    const spy = { validate: async (_d: string, o: unknown) => (seen.push(o), { valid: true, errors: [] }), lint: async () => ({ diagnostics: [] }) } as never;
    await analyzeDsl("flowchart\nnode a : A", 0, spy);
    await analyzeDsl("flowchart\nnode a : A", 0, spy, { style: true });
    expect(seen).toEqual([undefined, { style: true }]); // no style: plain validate (reuses the render verdict)
  });
});
