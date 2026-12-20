import { execFileSync } from "node:child_process";
import { existsSync, readFileSync } from "node:fs";
import path from "node:path";
import { describe, expect, it } from "vitest";
import { CapabilityStore, parseCapabilities, SNAPSHOT, SUPPORTED_SCHEMA_VERSION } from "../src/capabilities";
import snapshotJson from "../src/capabilities.snapshot.json";

/** The 40 diagram types of animark-web's list_diagram_types. If the service adds or removes one, update this list together with the snapshot. */
const FORTY = [
  "architecture", "blastradius", "block", "c4", "capabilitymap", "chord", "class", "component", "consensus", "contextmap",
  "decision", "dependency", "deployment", "er", "eventstorming", "fishbone", "flowchart", "gantt", "gitgraph", "ibd",
  "journey", "kanban", "lineage", "mindmap", "org", "package", "parametric", "pipeline", "quadrant", "requirement",
  "sankey", "sequence", "state", "swimlane", "timeline", "tracing", "tree", "usecase", "wardley", "wbs",
];

const root = path.resolve(__dirname, "..");
const clone = () => JSON.parse(JSON.stringify(snapshotJson));

describe("capabilities.snapshot.json", () => {
  it("has all 40 diagram types, each with a skeleton, aliases and semantic data", () => {
    expect(snapshotJson.count).toBe(40);
    expect(SNAPSHOT.types.map((t) => t.id).sort()).toEqual([...FORTY].sort());
    for (const t of SNAPSHOT.types) {
      expect(t.skeleton.trim().length, t.id).toBeGreaterThan(5);
      expect(t.aliases.length, t.id).toBeGreaterThan(0);
      expect(t.label, t.id).toBeTruthy();
      expect(["enum", "aliased", "generic"]).toContain(t.statusValues.kind);
    }
  });

  it("keeps the 16 @pin and 17 Chaos Sim types, and the global limits", () => {
    expect(SNAPSHOT.types.filter((t) => t.pinMode === "2d")).toHaveLength(16);
    expect(SNAPSHOT.types.filter((t) => t.chaosMode !== "none")).toHaveLength(17);
    expect(SNAPSHOT.maxParticleEdges).toBe(7);
    expect(SNAPSHOT.maxDslChars).toBe(100_000);
    expect(SNAPSHOT.genericStatus.error).toContain("error");
    expect(SNAPSHOT.headerRules.skipLinePrefixes).toEqual(["%%", "//", "'"]);
  });

  it("records where it came from and contains no timestamp (stable git diffs)", () => {
    expect(snapshotJson.source).toMatchObject({ repo: "animark-web", ref: "origin/main" });
    expect(snapshotJson.source.commit).toMatch(/^[0-9a-f]{40}$/);
    expect(SNAPSHOT.commit).toBe(snapshotJson.source.commit);
    expect(Object.keys(snapshotJson)).toEqual(["source", "schemaVersion", "count", "types", "capabilities"]);
    expect(Object.keys(snapshotJson.source)).toEqual(["repo", "ref", "commit"]);
    expect(readFileSync(path.join(root, "src", "capabilities.snapshot.json"), "utf8")).not.toMatch(/generatedAt|timestamp/i);
  });

  it("matches the semantic table the engine uses (spot checks from the audit)", () => {
    const sem = (id: string) => SNAPSHOT.byId.get(id)!.semantic;
    expect(sem("flowchart")).toMatchObject({ current: "n", critical: "b", particles: true });
    expect(sem("sequence")).toMatchObject({ current: "n", critical: "n", particles: false });
    expect(sem("dependency")).toMatchObject({ current: "", critical: "", particles: true });
    expect(sem("tracing")).toMatchObject({ particles: false, autoFlow: true });
    expect(SNAPSHOT.byId.get("blastradius")!.statusValues).toMatchObject({ kind: "enum", values: ["fatal", "degraded", "healthy", "tripped"], onInvalid: "error" });
  });
});

describe("parseCapabilities", () => {
  it("accepts the service response shape", () => {
    const c = parseCapabilities(clone(), "server");
    expect(c?.source).toBe("server");
    expect(c?.types).toHaveLength(40);
  });

  it("refuses an unknown schemaVersion, so the caller falls back to the snapshot", () => {
    const raw = clone();
    raw.capabilities.schemaVersion = SUPPORTED_SCHEMA_VERSION + 1;
    expect(parseCapabilities(raw, "server")).toBeUndefined();
    delete raw.capabilities.schemaVersion;
    expect(parseCapabilities(raw, "server")).toBeUndefined();
  });

  it("refuses a response without capabilities (an old runner), or with a broken type entry", () => {
    const old = clone();
    delete old.capabilities;
    for (const t of old.types) for (const k of ["aliases", "semantic", "statusValues", "pinMode"]) delete t[k];
    expect(parseCapabilities(old, "server")).toBeUndefined();
    const broken = clone();
    broken.types[3].semantic.current = "x";
    expect(parseCapabilities(broken, "server")).toBeUndefined();
    const dup = clone();
    dup.types[1].id = dup.types[0].id;
    expect(parseCapabilities(dup, "server")).toBeUndefined();
    for (const junk of [null, 5, "x", [], {}, { types: [], capabilities: {} }]) expect(parseCapabilities(junk, "server")).toBeUndefined();
  });

  it("uses what the server sends: a changed particle limit and an extra type", () => {
    const raw = clone();
    raw.capabilities.maxParticleEdges = 12;
    raw.types.push({ ...raw.types[0], id: "newtype", aliases: ["newtype"] });
    const c = parseCapabilities(raw, "server")!;
    expect(c.maxParticleEdges).toBe(12);
    expect(c.byId.has("newtype")).toBe(true);
  });
});

describe("CapabilityStore", () => {
  it("starts on the snapshot and falls back to it when the request fails or the schema is unknown", async () => {
    const store = new CapabilityStore();
    expect(store.current()).toBe(SNAPSHOT);
    expect(await store.refresh("https://a.example/mcp", async () => { throw new Error("offline"); })).toBe(false);
    expect(store.current()).toBe(SNAPSHOT);
    const future = clone();
    future.capabilities.schemaVersion = 99;
    expect(await store.refresh("https://a.example/mcp", async () => future)).toBe(false);
    expect(store.current()).toBe(SNAPSHOT);
  });

  it("caches per apiUrl and asks each endpoint only once", async () => {
    const store = new CapabilityStore();
    const a = clone();
    a.capabilities.maxParticleEdges = 3;
    const b = clone();
    b.capabilities.maxParticleEdges = 9;
    let calls = 0;
    const get = (v: unknown) => async () => { calls++; return v; };
    expect(await store.refresh("https://a.example/mcp", get(a))).toBe(true);
    expect(store.current().maxParticleEdges).toBe(3);
    expect(await store.refresh("https://b.example/mcp", get(b))).toBe(true);
    expect(store.current().maxParticleEdges).toBe(9);
    expect(await store.refresh("https://a.example/mcp", get(null))).toBe(true); // cached: the fetcher is not called
    expect(store.current().maxParticleEdges).toBe(3);
    expect(calls).toBe(2);
    // an endpoint that has not answered yet is on the snapshot, not on the previous endpoint's data
    store.use("https://c.example/mcp");
    expect(store.current()).toBe(SNAPSHOT);
  });
});

const web = path.resolve(process.env.ANIMARK_WEB_DIR ?? path.join(root, "..", "animark-web"));
// Skips cleanly in a standalone checkout (CI) where the sibling animark-web repo does not exist.
describe.skipIf(!existsSync(path.join(web, "node_modules", "vitest")))("sync with animark-web", () => {
  it("npm run check-capabilities passes against the recorded source commit", () => {
    const env = { ...process.env, ANIMARK_WEB_DIR: web, ANIMARK_WEB_REF: snapshotJson.source.commit };
    expect(() => execFileSync(process.execPath, [path.join(root, "scripts", "sync-capabilities.mjs"), "--check"], { env, stdio: "pipe" })).not.toThrow();
  }, 120_000);
});
