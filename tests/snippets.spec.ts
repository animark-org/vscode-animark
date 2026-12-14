import { readFileSync } from "node:fs";
import path from "node:path";
import { describe, expect, it } from "vitest";
import { validateDslOffline } from "./support/offline-validate";

const snippets = JSON.parse(readFileSync(path.resolve(__dirname, "../snippets/animark.code-snippets"), "utf8")) as Record<string, { prefix: string; body: string[] }>;

/** 展开 TextMate 片段: ${n:default} → default, $n / $0 → 空 */
export function expandSnippet(body: string[]): string {
  return body.join("\n").replace(/\$\{\d+:([^}]*)\}/g, "$1").replace(/\$\d+/g, "");
}

const EXPECTED = ["amk-tracing", "amk-blast", "amk-lineage", "amk-arch", "amk-wardley", "amk-consensus", "amk-chord", "amk-sankey", "amk-flow", "amk-seq", "amk-er", "amk-c4"];

describe("snippets", () => {
  it("ships all core prefixes", () => {
    expect(Object.keys(snippets).sort()).toEqual([...EXPECTED].sort());
    for (const [k, s] of Object.entries(snippets)) expect(s.prefix).toBe(k);
  });

  it("uses V3.2 unquoted property dictionaries (no quoted keys)", () => {
    for (const s of Object.values(snippets)) expect(s.body.join("\n")).not.toMatch(/\{\s*"[A-Za-z]+"\s*:/);
  });

  it.each(EXPECTED)("%s expands to a structurally sound diagram", (prefix) => {
    const dsl = expandSnippet(snippets[prefix].body);
    const out = validateDslOffline(dsl);
    expect(out.errors, dsl).toEqual([]);
    expect(out.valid).toBe(true);
  });

  it("tracing / blast snippets use current / critical / -x keywords", () => {
    expect(snippets["amk-tracing"].body.join("\n")).toMatch(/current: true/);
    expect(snippets["amk-tracing"].body.join("\n")).toMatch(/critical: true/);
    expect(snippets["amk-blast"].body.join("\n")).toMatch(/ -x /);
  });
});
