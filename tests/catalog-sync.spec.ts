import { execFileSync } from "node:child_process";
import { existsSync, readFileSync } from "node:fs";
import path from "node:path";
import { describe, expect, it } from "vitest";
import {
  CHAOS_GRAPH_TYPES, CHAOS_SEQUENCE_TYPES, CHAOS_SUPPORTED_TYPES, DIAGRAM_CATALOG, DIAGRAM_TYPES,
  PIN_CURVED_TYPES, PIN_ORTHOGONAL_TYPES, PIN_SUPPORTED_TYPES,
} from "../src/catalog.generated";

const root = path.resolve(__dirname, "..");
const web = path.resolve(process.env.ANIMARK_WEB_DIR ?? path.join(root, "..", "animark-web"));
const manifestPath = path.join(web, "src", "diagrams", "diagrams-manifest.json");

describe("catalog.generated.ts", () => {
  it("has 40 diagrams, 16 @pin (5 curved + 11 orthogonal) and 17 Chaos Sim (16 graph + 1 sequence)", () => {
    expect(DIAGRAM_TYPES).toHaveLength(40);
    expect(PIN_CURVED_TYPES).toHaveLength(5);
    expect(PIN_ORTHOGONAL_TYPES).toHaveLength(11);
    expect(PIN_SUPPORTED_TYPES).toHaveLength(16);
    expect(CHAOS_GRAPH_TYPES).toHaveLength(16);
    expect(CHAOS_SEQUENCE_TYPES).toHaveLength(1);
    expect(CHAOS_SUPPORTED_TYPES).toHaveLength(17);
  });

  it("is deterministic: every list is sorted and the groups are consistent with DIAGRAM_CATALOG", () => {
    for (const list of [DIAGRAM_TYPES, PIN_CURVED_TYPES, PIN_ORTHOGONAL_TYPES, PIN_SUPPORTED_TYPES, CHAOS_GRAPH_TYPES, CHAOS_SEQUENCE_TYPES, CHAOS_SUPPORTED_TYPES]) {
      expect([...list]).toEqual([...list].sort());
    }
    expect(Object.keys(DIAGRAM_CATALOG)).toEqual([...DIAGRAM_TYPES]);
    for (const id of DIAGRAM_TYPES) {
      const e = DIAGRAM_CATALOG[id];
      expect(PIN_SUPPORTED_TYPES.includes(id as never), id).toBe(e.pinMode === "2d");
      expect(CHAOS_SUPPORTED_TYPES.includes(id as never), id).toBe(e.chaosMode !== "none");
      expect(e.edgeStyle === null, id).toBe(e.pinMode !== "2d");
    }
    expect(DIAGRAM_TYPES).toContain("org");
    expect(DIAGRAM_TYPES).not.toContain("orgchart");
  });

  it("contains no timestamp (stable git diffs)", () => {
    expect(readFileSync(path.join(root, "src", "catalog.generated.ts"), "utf8")).not.toMatch(/\b20\d\d-\d\d-\d\d|generatedAt|Date\b/);
  });
});

// Skips cleanly in a standalone checkout (CI) where the sibling animark-web repo does not exist.
describe.skipIf(!existsSync(manifestPath))("sync with animark-web", () => {
  it("npm run check-catalog passes (src/catalog.generated.ts matches diagrams-manifest.json)", () => {
    expect(() => execFileSync(process.execPath, [path.join(root, "scripts", "sync-catalog.mjs"), "--check"], { env: { ...process.env, ANIMARK_WEB_DIR: web }, stdio: "pipe" })).not.toThrow();
  });
});
