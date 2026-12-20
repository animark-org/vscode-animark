import { readFileSync } from "node:fs";
import path from "node:path";
import { describe, expect, it } from "vitest";
// @ts-expect-error plain ESM script without type declarations
import * as release from "../scripts/check-release.mjs";

const root = path.resolve(__dirname, "..");
const manifest = JSON.parse(readFileSync(path.join(root, "package.json"), "utf8"));
const lock = JSON.parse(readFileSync(path.join(root, "package-lock.json"), "utf8"));
const changelog = readFileSync(path.join(root, "CHANGELOG.md"), "utf8");

describe("extension identity (cannot change after the first publish)", () => {
  it("name is animark-vscode and publisher is animark-org, so the ID stays animark-org.animark-vscode", () => {
    expect(manifest.name).toBe("animark-vscode");
    expect(manifest.publisher).toBe("animark-org");
  });

  it("package-lock.json carries the same name and version", () => {
    expect(lock.name).toBe(manifest.name);
    expect(lock.version).toBe(manifest.version);
    expect(lock.packages[""].version).toBe(manifest.version);
  });

  it("the release gate pins the same identity", () => {
    expect(release.EXPECTED_NAME).toBe("animark-vscode");
    expect(release.EXPECTED_PUBLISHER).toBe("animark-org");
    expect(release.checkIdentity(manifest)).toEqual([]);
    expect(release.vsixName(manifest)).toBe(`animark-vscode-${manifest.version}.vsix`);
  });

  it("the current version has a CHANGELOG entry", () => {
    expect(release.checkChangelog(changelog, manifest.version)).toEqual([]);
  });
});

describe("release gate", () => {
  it("rejects a renamed extension or publisher", () => {
    expect(release.checkIdentity({ ...manifest, name: "animark" })).toHaveLength(1);
    expect(release.checkIdentity({ ...manifest, publisher: "someone-else" })).toHaveLength(1);
  });

  it("rejects pre-release versions", () => {
    expect(release.checkIdentity({ ...manifest, version: "0.3.0-beta.1" })).toHaveLength(1);
  });

  it("requires the tag to equal v<version>", () => {
    expect(release.checkTag("v0.3.0", "0.3.0")).toEqual([]);
    expect(release.checkTag("v0.3.1", "0.3.0")).toHaveLength(1);
    expect(release.checkTag("0.3.0", "0.3.0")).toHaveLength(1);
  });

  it("needs a non-empty CHANGELOG section for the version; Unreleased does not count", () => {
    const log = "# Changelog\n\n## Unreleased\n\n- x\n\n## 0.3.0\n\n### Added\n\n- a thing\n\n## 0.2.0\n\n- old\n";
    expect(release.checkChangelog(log, "0.3.0")).toEqual([]);
    expect(release.checkChangelog(log, "0.4.0")).toHaveLength(1);
    expect(release.checkChangelog("## 0.3.0\n\n### Added\n\n## 0.2.0\n- old\n", "0.3.0")).toHaveLength(1);
    expect(release.checkChangelog("## Unreleased\n\n- x\n", "0.3.0")).toHaveLength(1);
  });

  const good = [
    "package.json", "README.md", "LICENSE", "CHANGELOG.md", "ThirdPartyNotices.txt", "language-configuration.json", "media/icon.png",
    "dist/extension.js", "dist/webview.js", "dist/webview.css", "syntaxes/animark.tmLanguage.json", "snippets/animark.code-snippets",
  ];

  it("accepts exactly the expected package contents", () => {
    expect(release.checkFileList(good, "x")).toEqual([]);
  });

  it("flags files that should not ship and files that are missing", () => {
    expect(release.checkFileList([...good, "src/extension.ts"], "x")).toEqual(["x: unexpected file src/extension.ts"]);
    expect(release.checkFileList([...good, ".env"], "x")).toHaveLength(1);
    expect(release.checkFileList(good.filter((f) => f !== "dist/webview.js"), "x")).toEqual(['x: nothing matches expected "dist/webview.js"']);
  });

  it("checks the vsix file name and both listings", () => {
    const ls = good.join("\n");
    const renamed: Record<string, string> = { "README.md": "readme.md", "CHANGELOG.md": "changelog.md", LICENSE: "LICENSE.txt" };
    const zipList = ["[Content_Types].xml", "extension.vsixmanifest", ...good.map((f) => `extension/${renamed[f] ?? f}`)].join("\n");
    expect(release.checkVsix(manifest, `animark-vscode-${manifest.version}.vsix`, { ls, zipList })).toEqual([]);
    expect(release.checkVsix(manifest, "animark-0.0.0.vsix", { ls, zipList })).toHaveLength(1);
    expect(release.checkVsix(manifest, `animark-vscode-${manifest.version}.vsix`, { ls: `${ls}\nsrc/a.ts`, zipList })).toHaveLength(1);
  });

  it("the .vscodeignore allow-list is what the gate expects", () => {
    const ignore = readFileSync(path.join(root, ".vscodeignore"), "utf8").split(/\r?\n/).filter((l) => l.startsWith("!")).map((l) => l.slice(1));
    const expected = new Set<string>(release.PACKAGED_FILES);
    for (const entry of ignore) {
      if (entry === "media/**") expect(expected.has("media/icon.png")).toBe(true);
      else expect(expected.has(entry), entry).toBe(true);
    }
  });
});
