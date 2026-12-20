#!/usr/bin/env node
// Pre-publish gate, run by .github/workflows/release.yml before anything is uploaded to a registry.
//
//   node scripts/check-release.mjs --tag v0.3.0     manifest identity, tag == version, CHANGELOG entry
//   node scripts/check-release.mjs --vsix animark-vscode-0.3.0.vsix
//                                                   file name, `vsce ls` and the .vsix contents == PACKAGED_FILES
//
// The extension ID (`<publisher>.<name>`) cannot change after the first publish, so it is pinned here and in
// tests/package-identity.spec.ts. Pure checks are exported for the unit tests; the CLI part only runs when invoked directly.
import { execFileSync } from "node:child_process";
import { readFileSync } from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";

export const EXPECTED_NAME = "animark-vscode";
export const EXPECTED_PUBLISHER = "animark-org";

/** The complete contents of the .vsix, as `.vscodeignore` is meant to produce them. A pattern's `*` matches within one folder. */
export const PACKAGED_FILES = [
  "package.json",
  "README.md",
  "LICENSE",
  "CHANGELOG.md",
  "ThirdPartyNotices.txt",
  "language-configuration.json",
  "media/icon.png",
  "dist/extension.js",
  "dist/webview.js",
  "dist/webview.css",
  "syntaxes/*.json",
  "snippets/*.code-snippets",
];

/** vsce renames these three inside the .vsix (`vsce ls` still lists the source names). */
const VSIX_RENAMES = { "README.md": "readme.md", "CHANGELOG.md": "changelog.md", LICENSE: "LICENSE.txt" };
export const VSIX_FILES = PACKAGED_FILES.map((f) => VSIX_RENAMES[f] ?? f);

const escapeRe = (s) => s.replace(/[.+?^${}()|[\]\\]/g, "\\$&");
const patternRe = (pattern) => new RegExp(`^${pattern.split("*").map(escapeRe).join("[^/]*")}$`);

export const vsixName = (manifest) => `${manifest.name}-${manifest.version}.vsix`;

export function checkIdentity(manifest) {
  const problems = [];
  if (manifest.name !== EXPECTED_NAME) problems.push(`package.json name is "${manifest.name}", expected "${EXPECTED_NAME}"`);
  if (manifest.publisher !== EXPECTED_PUBLISHER) problems.push(`package.json publisher is "${manifest.publisher}", expected "${EXPECTED_PUBLISHER}"`);
  if (!/^\d+\.\d+\.\d+$/.test(String(manifest.version))) problems.push(`version "${manifest.version}" is not a plain MAJOR.MINOR.PATCH (the VS Code Marketplace rejects pre-release versions)`);
  return problems;
}

export function checkTag(tag, version) {
  return tag === `v${version}` ? [] : [`tag "${tag}" does not match package.json version (expected "v${version}")`];
}

/** CHANGELOG needs a `## <version>` section that has content. `## Unreleased` does not count. */
export function checkChangelog(changelog, version) {
  const lines = changelog.split(/\r?\n/);
  const start = lines.findIndex((l) => l.trim() === `## ${version}` || l.startsWith(`## ${version} `) || l.startsWith(`## [${version}]`));
  if (start < 0) return [`CHANGELOG.md has no "## ${version}" section`];
  const rest = lines.slice(start + 1);
  const end = rest.findIndex((l) => l.startsWith("## "));
  const body = (end < 0 ? rest : rest.slice(0, end)).filter((l) => l.trim() && !l.startsWith("#"));
  return body.length ? [] : [`CHANGELOG.md section "## ${version}" is empty`];
}

/** Compare a file list against PACKAGED_FILES, both ways: nothing unexpected, nothing missing. */
export function checkFileList(files, label, expected = PACKAGED_FILES) {
  const res = expected.map(patternRe);
  const problems = [];
  for (const f of files) if (!res.some((re) => re.test(f))) problems.push(`${label}: unexpected file ${f}`);
  expected.forEach((p, i) => {
    if (!files.some((f) => res[i].test(f))) problems.push(`${label}: nothing matches expected "${p}"`);
  });
  return problems;
}

const lines = (text) => text.split(/\r?\n/).map((l) => l.trim()).filter(Boolean);

export function checkVsix(manifest, vsixPath, { ls, zipList }) {
  const problems = [];
  const expectedName = vsixName(manifest);
  if (path.basename(vsixPath) !== expectedName) problems.push(`vsix is named "${path.basename(vsixPath)}", expected "${expectedName}"`);
  problems.push(...checkFileList(lines(ls), "vsce ls"));
  const inZip = lines(zipList).filter((f) => f.startsWith("extension/") && !f.endsWith("/")).map((f) => f.slice("extension/".length));
  problems.push(...checkFileList(inZip, "vsix", VSIX_FILES));
  return problems;
}

function main(argv) {
  const root = path.resolve(fileURLToPath(new URL("..", import.meta.url)));
  const manifest = JSON.parse(readFileSync(path.join(root, "package.json"), "utf8"));
  const arg = (name) => {
    const i = argv.indexOf(name);
    return i >= 0 ? argv[i + 1] : undefined;
  };
  const tag = arg("--tag");
  const vsix = arg("--vsix");
  if (!tag && !vsix) {
    console.error("usage: check-release.mjs [--tag vX.Y.Z] [--vsix <file>]");
    return 2;
  }
  const problems = [...checkIdentity(manifest)];
  if (tag) {
    problems.push(...checkTag(tag, manifest.version));
    problems.push(...checkChangelog(readFileSync(path.join(root, "CHANGELOG.md"), "utf8"), manifest.version));
  }
  if (vsix) {
    const run = (cmd, args) => execFileSync(cmd, args, { cwd: root, encoding: "utf8" });
    problems.push(...checkVsix(manifest, vsix, { ls: run("npx", ["--no-install", "vsce", "ls"]), zipList: run("unzip", ["-Z1", vsix]) }));
  }
  if (problems.length) {
    for (const p of problems) console.error(`check-release: ${p}`);
    return 1;
  }
  console.log(`check-release: ok (${manifest.publisher}.${manifest.name}@${manifest.version}${tag ? `, tag ${tag}` : ""}${vsix ? `, ${path.basename(vsix)}` : ""})`);
  return 0;
}

if (process.argv[1] && path.resolve(process.argv[1]) === fileURLToPath(import.meta.url)) process.exit(main(process.argv.slice(2)));
