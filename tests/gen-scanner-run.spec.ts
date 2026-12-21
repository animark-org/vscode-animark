import { mkdirSync, writeFileSync } from "node:fs";
import path from "node:path";
import { afterAll, describe, expect, it } from "vitest";
import { cleanupFixtures, expectValid, headlessValidate, inputFor, makeFixture } from "./gen-fixture";
import { classifyFile, fingerprint, IGNORED_DIRS, MAX_FILE_BYTES, MAX_FILES, scanPaths } from "../src/generators/asset-scanner";
import { rankGenerators } from "../src/generators/recommend";
import { GENERATORS } from "../src/generators/registry";
import { GENERATOR_IDS } from "../src/generators/types";
import { runGenerator, targetNameOf, uniqueDiagramPath, withHeader } from "../src/generators/run";
import { SNAPSHOT } from "../src/capabilities";

afterAll(cleanupFixtures);

const DIAGRAM_CATALOG = SNAPSHOT.types;

describe("asset scanner", () => {
  it("ignores build/artifact directories", async () => {
    const files: Record<string, string> = { "src/a.ts": "x" };
    for (const d of ["node_modules", ".git", "dist", "build", "coverage", ".next", ".turbo", "vendor"]) files[`${d}/skip.ts`] = "x";
    const scan = await scanPaths([makeFixture(files)]);
    expect(scan.files.map((f) => f.rel)).toEqual(["src/a.ts"]);
    for (const d of ["node_modules", ".git", "dist", "build", "coverage", ".next", ".turbo", "vendor"]) expect(IGNORED_DIRS.has(d)).toBe(true);
  });

  it("caps at 150 files and skips files over 512KB", async () => {
    const files: Record<string, string> = { "big.ts": "x".repeat(MAX_FILE_BYTES + 1) };
    for (let i = 0; i < 200; i++) files[`f${String(i).padStart(3, "0")}.ts`] = "x";
    const scan = await scanPaths([makeFixture(files)]);
    expect(scan.files.length).toBeLessThanOrEqual(MAX_FILES);
    expect(scan.truncated).toBe(true);
    const only = await scanPaths([makeFixture({ "big.ts": "x".repeat(MAX_FILE_BYTES + 1), "ok.ts": "x" })]);
    expect(only.skipped).toEqual(["big.ts"]);
    expect(only.files.map((f) => f.rel)).toEqual(["ok.ts"]);
  });

  it("supports single files, multi-selection and a common root", async () => {
    const root = makeFixture({ "a/x.ts": "1", "a/y.ts": "2", "b/z.ts": "3" });
    const single = await scanPaths([path.join(root, "a/x.ts")]);
    expect(single.files.map((f) => f.rel)).toEqual(["x.ts"]);
    expect(single.hasDirectory).toBe(false);
    const multi = await scanPaths([path.join(root, "a/x.ts"), path.join(root, "b/z.ts")]);
    expect(multi.files.map((f) => f.rel).sort()).toEqual(["a/x.ts", "b/z.ts"]);
  });

  it("classifies the documented file fingerprints", () => {
    const k = (rel: string, c = "") => classifyFile(rel, c);
    expect(k("docker-compose.prod.yml")).toBe("compose");
    expect(k("k8s/a.yaml", "apiVersion: v1\nkind: Pod\n")).toBe("k8s");
    expect(k("Dockerfile")).toBe("dockerfile");
    expect(k("infra/main.tf")).toBe("terraform");
    expect(k(".github/workflows/ci.yml")).toBe("ci");
    expect(k(".gitlab-ci.yml")).toBe("ci");
    expect(k("package.json")).toBe("manifest");
    expect(k("go.mod")).toBe("manifest");
    expect(k("pom.xml")).toBe("manifest");
    expect(k("Cargo.toml")).toBe("manifest");
    expect(k("t.json", '{"spans":[]}')).toBe("trace");
    expect(k("d.json", "[]")).toBe("json");
    expect(k("CHANGELOG.md")).toBe("changelog");
    expect(k("a.prisma")).toBe("prisma");
    expect(k("a.sql")).toBe("sql");
    expect(k("a.csv")).toBe("csv");
    expect(k("a.java")).toBe("code");
  });

  it("detects Git repositories", async () => {
    const root = makeFixture({ "a.ts": "x" });
    mkdirSync(path.join(root, ".git"));
    writeFileSync(path.join(root, ".git/HEAD"), "ref");
    expect((await scanPaths([root])).inGit).toBe(true);
  });
});

describe("recommendation ranking", () => {
  const rank = async (files: Record<string, string>) => rankGenerators(GENERATORS, fingerprint((await inputFor(files)).scan));
  const ids = (r: { recommended: Array<{ meta: { id: string } }> }) => r.recommended.map((x) => x.meta.id);

  it("exposes all 28 generators across the three tiers", () => {
    expect(GENERATORS).toHaveLength(28);
    expect(GENERATORS.map((g) => g.id).sort()).toEqual([...GENERATOR_IDS].sort());
    expect(GENERATORS.filter((g) => g.tier === 1)).toHaveLength(10);
    expect(GENERATORS.filter((g) => g.tier === 2)).toHaveLength(10);
    expect(GENERATORS.filter((g) => g.tier === 3)).toHaveLength(8);
  });

  it("recommends 3–5 matching generators on top, with offline/AI labels", async () => {
    const r = await rank({ "schema.prisma": "model A { id Int @id }", "src/a.ts": "export class A {}" });
    expect(ids(r)[0]).toBe("er");
    expect(r.recommended.length).toBeGreaterThanOrEqual(3);
    expect(r.recommended.length).toBeLessThanOrEqual(5);
    expect(r.recommended[0].mode).toBe("Offline AST/Config");
    expect(r.recommended.some((x) => x.mode === "AI Semantic")).toBe(true);
    expect(r.all).toHaveLength(28);
  });

  it.each([
    [{ ".github/workflows/ci.yml": "jobs: {}" }, "pipeline"],
    [{ "main.tf": 'resource "aws_vpc" "m" {}' }, "architecture"],
    [{ "docker-compose.yml": "services: {}" }, "deployment"],
    [{ "package.json": "{}" }, "dependency"],
    [{ "CHANGELOG.md": "# c" }, "timeline"],
    [{ "flow.csv": "source,target,value\na,b,1" }, "sankey"],
  ] as Array<[Record<string, string>, string]>)("ranks the right generator first for %#", async (files, first) => {
    expect(ids(await rank(files))[0]).toBe(first);
  });

  it("trace JSON promotes tracing and labels it offline; plain code labels it AI", async () => {
    const t = await rank({ "trace.json": '{"spans":[]}' });
    expect(t.recommended[0]).toMatchObject({ meta: { id: "tracing" }, mode: "Offline AST/Config" });
    const c = await rank({ "src/a.ts": "export class A {}", "src/b.ts": "x", "src/c.ts": "x" });
    expect(c.all.find((x) => x.meta.id === "tracing")!.mode).toBe("AI Semantic");
  });

  it("recommends nothing for an unrelated single file", async () => {
    const r = rankGenerators(GENERATORS, fingerprint((await inputFor({ "notes.txt": "hello" }, ["notes.txt"])).scan));
    expect(r.recommended).toEqual([]);
  });
});

describe("output naming (never overwrite)", () => {
  it("adds -2, -3 suffixes when files exist", async () => {
    const taken = new Set(["/o/demo.class.animark", "/o/demo-2.class.animark"]);
    const p = await uniqueDiagramPath("/o", "demo", "class", async (f) => taken.has(f));
    expect(p).toBe("/o/demo-3.class.animark");
    expect(await uniqueDiagramPath("/o", "x", "er", async () => false)).toBe("/o/x.er.animark");
  });
  it("derives the target name from the selection", () => {
    expect(targetNameOf(["/a/b/My Service"])).toBe("My-Service");
    expect(targetNameOf(["/a/b/x.ts", "/a/b/y.ts"])).toBe("b");
  });
  it("header comments do not break routing, and carry warnings", async () => {
    const text = withHeader("flowchart\nnode a : A\nnode b : B\na -> b\n", "flowchart", "demo", "offline", ["heads up"]);
    expect(text.split("\n")[0]).toBe("flowchart");
    expect(text).toMatch(/\n\/\/ Animark/);
    expect(text).toMatch(/\/\/ ! heads up/);
    await expectValid(text);
  });
});

describe("all 28 generators produce validated DSL end-to-end", () => {
  const fx: Record<string, Record<string, string>> = {
    class: { "a.ts": "export class A { x: number }\nexport class B extends A {}" },
    er: { "s.prisma": "model A {\n  id Int @id\n}\n" },
    package: { "src/a/x.ts": 'import "../b/y";', "src/b/y.ts": "export const y=1" },
    dependency: { "package.json": '{"name":"p","dependencies":{"a":"1"}}' },
    chord: { "src/a/x.ts": 'import "../b/y";', "src/b/y.ts": 'import "../a/x";' },
    tree: { "a/b.ts": "x" },
    deployment: { "docker-compose.yml": "services:\n  a:\n    image: nginx\n" },
    architecture: { "m.tf": 'resource "aws_s3_bucket" "b" {}' },
    pipeline: { ".github/workflows/ci.yml": "jobs:\n  a: {}\n" },
    tracing: { "t.json": JSON.stringify({ spans: [{ spanId: "1", name: "r", startTime: 0, duration: 5 }] }) },
    sankey: { "f.csv": "source,target,value\na,b,1" },
    quadrant: { "q.csv": "name,x,y\na,0.2,0.3" },
    usecase: { "u.md": "- As a user, I want to log in." },
    requirement: { "r.md": "- REQ-1: Must work." },
    gantt: { "g.md": "- Task: 2026-01-01 ~ 2026-01-05" },
    timeline: { "CHANGELOG.md": "## 1.0.0 - 2024-01-01\n- first" },
    kanban: { "k.md": "## Todo\n- a" },
    wbs: { "w.md": "# P\n## A" },
  };
  const llm = (id: string) => ({ hostComplete: async () => async () => "```animark\n" + DIAGRAM_CATALOG.find((e) => e.id === id)!.skeleton + "```", config: {} });

  it.each(GENERATOR_IDS)("%s", async (id) => {
    if (id === "gitgraph") {
      const input = await inputFor({ "a.txt": "x" });
      input.runGit = async () => "h2|h1|HEAD -> main|second\nh1||tag: v1|first";
      const out = await runGenerator(id, input, { validate: headlessValidate, llm: llm(id) });
      await expectValid(out.text);
      return;
    }
    const input = await inputFor(fx[id] ?? { "src/a.ts": "export class A { run() {} }" });
    const out = await runGenerator(id, input, { validate: headlessValidate, llm: llm(id) });
    await expectValid(out.text);
    expect(out.id).toBe(id);
  });
});
