import { readFileSync } from "node:fs";
import path from "node:path";
import { describe, expect, it } from "vitest";
import { SNAPSHOT } from "../src/capabilities";
import { diagramIdOf } from "../src/dsl-language";
import { validateDslOffline } from "./support/offline-validate";

const snippets = JSON.parse(readFileSync(path.resolve(__dirname, "../snippets/animark.code-snippets"), "utf8")) as Record<string, { prefix: string; description: string; body: string[] }>;

/** 展开 TextMate 片段: ${n:default} → default, $n / $0 → 空; `\$` `\}` `\\` 还原 */
export function expandSnippet(body: string[]): string {
  return body.join("\n").replace(/\$\{\d+:((?:\\.|[^}\\])*)\}/g, "$1").replace(/\$\d+/g, "").replace(/\\([$}\\])/g, "$1");
}

/** Prefixes that existed before every type had one; kept so nobody's muscle memory breaks */
const LEGACY_PREFIX: Record<string, string> = {
  "amk-tracing": "tracing", "amk-blast": "blastradius", "amk-lineage": "lineage", "amk-arch": "architecture", "amk-wardley": "wardley", "amk-consensus": "consensus",
  "amk-chord": "chord", "amk-sankey": "sankey", "amk-flow": "flowchart", "amk-seq": "sequence", "amk-er": "er", "amk-c4": "c4",
};
const typeOf = (prefix: string): string => LEGACY_PREFIX[prefix] ?? prefix.replace(/^amk-/, "");

describe("snippets", () => {
  it("has exactly one minimal example per diagram type (40), and no stray ones", () => {
    const covered = Object.keys(snippets).map(typeOf).sort();
    expect(covered).toEqual(SNAPSHOT.types.map((t) => t.id).sort());
    for (const [k, s] of Object.entries(snippets)) expect(s.prefix).toBe(k);
  });

  it("each snippet's header resolves to the type its prefix names", () => {
    for (const [prefix, s] of Object.entries(snippets)) expect(diagramIdOf(expandSnippet(s.body).split("\n")), prefix).toBe(typeOf(prefix));
  });

  it("uses unquoted property dictionaries (no quoted keys) and never says V3.2", () => {
    for (const s of Object.values(snippets)) {
      expect(s.body.join("\n")).not.toMatch(/\{\s*"[A-Za-z]+"\s*:/);
      expect(s.description).not.toMatch(/V3\.2/);
    }
  });

  it("only uses the semantic spelling: no colours, no isActive / isCrit, no version line", () => {
    for (const [k, s] of Object.entries(snippets)) {
      const text = expandSnippet(s.body);
      expect(text, k).not.toMatch(/\b(?:isActive|isCrit|fill|stroke|weight)\s*:/);
      expect(text, k).not.toMatch(/(?:^|[{,]\s*)color\s*:/m);
      expect(text, k).not.toMatch(/^\s*version\s/m);
    }
  });

  it.each(Object.keys(snippets))("%s expands to default values that validate with no semantic warning", (prefix) => {
    const dsl = expandSnippet(snippets[prefix].body);
    expect(dsl).not.toMatch(/\$\{|\$\d/);
    const out = validateDslOffline(dsl);
    expect(out.errors, dsl).toEqual([]);
    expect(out.valid).toBe(true);
    expect(out.warnings, dsl).toEqual([]);
  });

  it("tracing / blast snippets use current / critical / -x keywords", () => {
    expect(snippets["amk-tracing"].body.join("\n")).toMatch(/current: true/);
    expect(snippets["amk-tracing"].body.join("\n")).toMatch(/critical: true/);
    expect(snippets["amk-blast"].body.join("\n")).toMatch(/ -x /);
  });

  it("the timeline snippet uses current / critical (the service's own skeleton still says isActive / isCrit)", () => {
    const text = expandSnippet(snippets["amk-timeline"].body);
    expect(text).toMatch(/\{ critical: true \}/);
    expect(text).toMatch(/\{ current: true \}/);
  });
});
