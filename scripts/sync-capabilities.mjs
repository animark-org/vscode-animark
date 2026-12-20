#!/usr/bin/env node
// Regenerates src/capabilities.snapshot.json: the bundled fallback for the service's `list_diagram_types` response
// (per-type capabilities + global limits + header rules). The extension prefers the live response; this file is what it
// uses offline, on an old self-hosted runner, or when the response carries an unknown schemaVersion.
//
//   node scripts/sync-capabilities.mjs           regenerate
//   node scripts/sync-capabilities.mjs --check   exit 1 when the committed snapshot differs from animark-web
//
// animark-web is only READ: `git archive <ref>` of src/ + packages/ is unpacked into a temp directory (the checkout and its
// working tree are never touched) and the real `listDiagramTypes()` is run there with animark-web's own vitest.
//   ANIMARK_WEB_DIR  animark-web checkout (default ../animark-web; needs node_modules installed)
//   ANIMARK_WEB_REF  ref to read (default origin/main; run `git fetch` there first if you want the latest)
// The output has no timestamp, so diffs stay stable; the source commit is recorded in `source`.
import { execFileSync, spawnSync } from "node:child_process";
import { existsSync, mkdtempSync, readFileSync, rmSync, symlinkSync, writeFileSync } from "node:fs";
import os from "node:os";
import path from "node:path";
import { fileURLToPath } from "node:url";

const root = path.resolve(fileURLToPath(new URL("..", import.meta.url)));
const web = path.resolve(process.env.ANIMARK_WEB_DIR ?? path.join(root, "..", "animark-web"));
const ref = process.env.ANIMARK_WEB_REF ?? "origin/main";
const out = path.join(root, "src", "capabilities.snapshot.json");
const check = process.argv.includes("--check");
const SUPPORTED_SCHEMA = 1;

const fail = (message) => {
  console.error(`sync-capabilities: ${message}`);
  process.exit(2);
};

const git = (...args) => execFileSync("git", ["-C", web, ...args], { encoding: "utf8", maxBuffer: 1 << 28 }).trim();

if (!existsSync(path.join(web, ".git"))) fail(`${web} is not a git checkout (set ANIMARK_WEB_DIR to an animark-web checkout)`);
const vitest = path.join(web, "node_modules", "vitest", "vitest.mjs");
if (!existsSync(vitest)) fail(`${web} has no node_modules (run its install once; vitest is used to execute listDiagramTypes)`);

let commit;
try {
  commit = git("rev-parse", "--verify", `${ref}^{commit}`);
} catch {
  fail(`cannot resolve ${ref} in ${web}`);
}

const tmp = mkdtempSync(path.join(os.tmpdir(), "animark-capabilities-"));
let raw;
try {
  const archive = execFileSync("git", ["-C", web, "archive", commit, "src", "packages", "package.json", "tsconfig.json"], { maxBuffer: 1 << 29 });
  const untar = spawnSync("tar", ["-x", "-C", tmp], { input: archive });
  if (untar.status !== 0) fail(`tar failed: ${untar.stderr?.toString()}`);
  symlinkSync(path.join(web, "node_modules"), path.join(tmp, "node_modules"));
  writeFileSync(path.join(tmp, "empty.ts"), "export {};\n");
  writeFileSync(
    path.join(tmp, "dump.spec.ts"),
    'import { it } from "vitest";\nimport { writeFileSync } from "node:fs";\nimport { listDiagramTypes } from "@/mcp/tools";\nit("dump", () => { writeFileSync(process.env.OUT as string, JSON.stringify(listDiagramTypes())); });\n',
  );
  writeFileSync(
    path.join(tmp, "vitest.config.ts"),
    'import { defineConfig } from "vitest/config";\nimport path from "path";\nexport default defineConfig({ resolve: { alias: { "@": path.resolve(__dirname, "src"), "server-only": path.resolve(__dirname, "empty.ts") } }, test: { globals: true, environment: "node", include: ["dump.spec.ts"] } });\n',
  );
  const jsonPath = path.join(tmp, "list-diagram-types.json");
  const run = spawnSync(process.execPath, [vitest, "run", "--config", path.join(tmp, "vitest.config.ts"), "--root", tmp], { env: { ...process.env, OUT: jsonPath }, encoding: "utf8" });
  if (run.status !== 0) fail(`running listDiagramTypes at ${commit.slice(0, 8)} failed:\n${run.stdout}\n${run.stderr}`);
  raw = JSON.parse(readFileSync(jsonPath, "utf8"));
} finally {
  rmSync(tmp, { recursive: true, force: true });
}

if (raw?.capabilities?.schemaVersion !== SUPPORTED_SCHEMA) fail(`animark-web ${commit.slice(0, 8)} returned capabilities.schemaVersion ${JSON.stringify(raw?.capabilities?.schemaVersion)} (this script knows ${SUPPORTED_SCHEMA})`);
if (!Array.isArray(raw.types) || raw.types.length === 0) fail("list_diagram_types returned no types");
const ids = raw.types.map((t) => t.id);
if (new Set(ids).size !== ids.length) fail("duplicate diagram ids");
for (const t of raw.types) {
  for (const k of ["id", "label", "skeleton", "aliases", "category", "pinMode", "chaosMode", "semantic", "statusValues"]) if (t[k] === undefined) fail(`type "${t.id}" has no ${k}`);
}

const snapshot = {
  source: { repo: "animark-web", ref, commit },
  schemaVersion: raw.capabilities.schemaVersion,
  count: raw.count,
  types: raw.types,
  capabilities: raw.capabilities,
};
const current = existsSync(out) ? readFileSync(out, "utf8") : "";
// `--check` against the recorded commit itself (ANIMARK_WEB_REF=<sha>, what the unit test does) keeps the ref name that was recorded
if (check && current) {
  const recorded = JSON.parse(current).source;
  if (recorded?.commit === commit) snapshot.source.ref = recorded.ref;
}
const expected = JSON.stringify(snapshot, null, 2) + "\n";

if (check) {
  if (current !== expected) {
    console.error(`sync-capabilities: src/capabilities.snapshot.json is out of date with animark-web ${ref} (${commit.slice(0, 8)}). Run: npm run sync-capabilities`);
    process.exit(1);
  }
  console.error(`sync-capabilities: snapshot is in sync with animark-web ${ref} (${commit.slice(0, 8)})`);
} else {
  writeFileSync(out, expected);
  console.error(`sync-capabilities: wrote src/capabilities.snapshot.json (${ids.length} types) from animark-web ${ref} @ ${commit.slice(0, 8)}`);
}
