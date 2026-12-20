import { afterAll, afterEach, describe, expect, it } from "vitest";
import { capabilityStore, SNAPSHOT } from "../src/capabilities";
import { selectMainPath } from "../src/generators/main-path";
import { generateChord } from "../src/generators/tier1/chord";
import { generateDeployment } from "../src/generators/tier1/deployment";
import { generatePackage } from "../src/generators/tier1/package";
import { generatePipeline } from "../src/generators/tier1/pipeline";
import { generateSankey } from "../src/generators/tier3/sankey";
import { generateTimeline } from "../src/generators/tier3/timeline";
import { cleanupFixtures, expectValid, inputFor } from "./gen-fixture";

afterAll(cleanupFixtures);
afterEach(() => capabilityStore.set(undefined));

const particleLines = (dsl: string) => dsl.split("\n").filter((l) => /particles:\s*true/.test(l));
const LIMIT = SNAPSHOT.maxParticleEdges;

describe("selectMainPath", () => {
  it("keeps the heaviest items up to the limit, stable on ties, and ignores weight <= 0", () => {
    const items = ["a", "b", "c", "d", "e"];
    const w: Record<string, number> = { a: 1, b: 5, c: 5, d: 0, e: 3 };
    expect([...selectMainPath(items, (x) => w[x], 3)]).toEqual(["b", "c", "e"]);
    expect(selectMainPath(items, (x) => w[x], 99).size).toBe(4);
    expect(selectMainPath(items, () => 0, 3).size).toBe(0);
    expect(selectMainPath(items, () => 1, 0).size).toBe(0);
  });
  it("defaults to the limit of the capability data in force", () => {
    const many = Array.from({ length: 20 }, (_, i) => i + 1);
    expect(selectMainPath(many, (x) => x).size).toBe(LIMIT);
    capabilityStore.set({ ...SNAPSHOT, maxParticleEdges: 2 });
    expect(selectMainPath(many, (x) => x).size).toBe(2);
  });
});

describe("generators mark at most the limit of connectors with particles", () => {
  it("pipeline: a wide workflow marks the longest chain first, and no more than the limit", async () => {
    const jobs = ["a", "b", "c", "d"].map((k, i, arr) => `  ${k}:\n${i ? `    needs: [${arr[i - 1]}]\n` : "    runs-on: x\n"}`).join("");
    const fan = Array.from({ length: 12 }, (_, i) => `  f${i}:\n    needs: [a]\n`).join("");
    const { dsl } = generatePipeline(await inputFor({ ".github/workflows/ci.yml": `name: ci\non: push\njobs:\n${jobs}${fan}` }));
    const marked = particleLines(dsl);
    expect(marked.length).toBeGreaterThan(0);
    expect(marked.length).toBeLessThanOrEqual(LIMIT);
    for (const e of ["a -> b", "b -> c", "c -> d"]) expect(marked.some((l) => l.startsWith(e)), e).toBe(true);
    await expectValid(dsl);
  });

  it("pipeline: the limit follows the service", async () => {
    capabilityStore.set({ ...SNAPSHOT, maxParticleEdges: 2 });
    const fan = Array.from({ length: 6 }, (_, i) => `  f${i}:\n    needs: [a]\n`).join("");
    const { dsl } = generatePipeline(await inputFor({ ".github/workflows/ci.yml": `name: ci\non: push\njobs:\n  a:\n    runs-on: x\n${fan}` }));
    expect(particleLines(dsl)).toHaveLength(2);
  });

  it("deployment: many published services and ingresses never exceed the limit", async () => {
    const svc = Array.from({ length: 12 }, (_, i) => `  s${i}:\n    image: app${i}\n    ports: ["${8000 + i}:80"]\n`).join("");
    const { dsl } = generateDeployment(await inputFor({ "docker-compose.yml": `services:\n${svc}` }));
    expect(particleLines(dsl).length).toBe(LIMIT);
    await expectValid(dsl);
  });

  it("chord: heavy coupling between many modules never exceeds the limit", async () => {
    const mods = Array.from({ length: 8 }, (_, i) => `m${i}`);
    const files: Record<string, string> = {};
    for (const [i, m] of mods.entries()) {
      const targets = mods.filter((x) => x !== m).slice(0, 5);
      files[`src/${m}/index.ts`] = `${targets.map((t, k) => `import { x${k} } from "../${t}/index";`).join("\n")}\nexport const v${i} = 1;\n`;
    }
    const { dsl } = generateChord(await inputFor(files));
    expect(particleLines(dsl).length).toBeLessThanOrEqual(LIMIT);
    await expectValid(dsl);
  });

  it("sankey: twenty equally big flows never exceed the limit", async () => {
    const rows = Array.from({ length: 20 }, (_, i) => `s${i},t${i},100`).join("\n");
    const { dsl } = generateSankey(await inputFor({ "flow.csv": `source,target,value\n${rows}\n` }));
    expect(particleLines(dsl)).toHaveLength(LIMIT);
    await expectValid(dsl);
  });

  it("sankey: the biggest flows win; a small flow and the smallest of the big ones are left out", async () => {
    const rows = ["a,b,10", "c,d,900", "e,f,800", "g,h,700", "i,j,650", "k,l,600", "m,n,550", "o,p,520", "q,r,500"].join("\n");
    const { dsl } = generateSankey(await inputFor({ "flow.csv": `source,target,value\n${rows}\n` }));
    const marked = particleLines(dsl).join("\n");
    expect(particleLines(dsl)).toHaveLength(LIMIT);
    expect(marked).toContain("c -> d");
    expect(marked).not.toContain("a -> b");
    expect(marked).not.toContain("q -> r");
  });
});

describe("semantic spelling in generator output", () => {
  const files = {
    "src/ui/view.ts": `import { db } from "../data/db";\nexport const v = db;`,
    "src/data/db.ts": `import { v } from "../ui/view";\nexport const db = v;`,
    "src/util/x.ts": `export const x = 1;`,
    "src/core/other.ts": `import { x } from "../util/x";\nexport const o = x;`,
  };
  it("package: a circular dependency is critical, with no colour or weight", async () => {
    const { dsl } = generatePackage(await inputFor(files));
    expect(dsl).toMatch(/cycle \d+ imports \{ style: dashed, critical: true \}/);
    expect(dsl).not.toMatch(/stroke|fill|color|weight|red500/);
    await expectValid(dsl);
  });
  it("timeline: current / critical, never isActive / isCrit", async () => {
    const { dsl } = generateTimeline(await inputFor({ "CHANGELOG.md": "# Changelog\n\n## [2.0.0] - 2025-03-01\n- BREAKING new API\n\n## [1.0.0] - 2024-01-01\n- First release\n" }));
    expect(dsl).toMatch(/\{ current: true \}/);
    expect(dsl).toMatch(/\{ critical: true \}/);
    expect(dsl).not.toMatch(/isActive|isCrit/);
    await expectValid(dsl);
  });
});
