import { readFileSync, readdirSync, statSync } from "node:fs";
import path from "node:path";
import { describe, expect, it } from "vitest";
import { buildCsp } from "../src/csp";
import { parseHostMessage, parseWebviewMessage } from "../src/protocol";

const root = path.resolve(__dirname, "..");
const read = (p: string) => readFileSync(path.join(root, p), "utf8");
const manifest = JSON.parse(read("package.json"));

function walk(dir: string, out: string[] = []): string[] {
  for (const name of readdirSync(dir)) {
    const f = path.join(dir, name);
    if (statSync(f).isDirectory()) walk(f, out);
    else out.push(f);
  }
  return out;
}

describe("webview CSP and message validation", () => {
  const csp = buildCsp("vscode-resource:", "abc123");
  it("locks everything down except the nonce'd script", () => {
    expect(csp).toContain("default-src 'none'");
    expect(csp).toContain("base-uri 'none'");
    expect(csp).toContain("script-src 'nonce-abc123'");
    expect(csp).not.toMatch(/script-src[^;]*('unsafe-inline'|'unsafe-eval'|\*)/);
    expect(csp).not.toMatch(/connect-src|frame-src|object-src/);
  });

  it("preview.ts uses a fresh nonce, the shared CSP and dist-only resource roots", () => {
    const src = read("src/preview.ts");
    expect(src).toContain("buildCsp(");
    expect(src).toContain("randomBytes(16)");
    expect(src).toMatch(/localResourceRoots: \[dist\]/);
    expect(src).toContain("parseWebviewMessage(raw)");
  });

  it("rejects malformed webview and host messages", () => {
    expect(parseWebviewMessage({ type: "exportPng", dataUrl: "data:text/html;base64,AAAA" })).toBeUndefined();
    expect(parseWebviewMessage({ type: "revealLine", line: -1 })).toBeUndefined();
    expect(parseWebviewMessage({ type: "pwn" })).toBeUndefined();
    expect(parseWebviewMessage("ready")).toBeUndefined();
    expect(parseHostMessage({ type: "render", svg: "<div>", theme: "dark", key: "k" })).toBeUndefined();
  });

  it("every workspace/window event listener is owned by a disposable container", () => {
    for (const f of ["src/preview.ts", "src/diagnostics.ts"]) {
      const src = read(f);
      const listeners = [...src.matchAll(/vscode\.(?:workspace|window)\.(onDid\w+)\(/g)];
      expect(listeners.length, f).toBeGreaterThan(0);
      for (const m of listeners) {
        const owner = Math.max(src.lastIndexOf("this.subs.push(", m.index), src.lastIndexOf("Disposable.from(", m.index));
        expect(owner >= 0 && m.index! - owner < 1500, `${f}: ${m[1]}`).toBe(true);
      }
    }
  });
});

describe("v0.3.1 package", () => {
  it("has the release metadata", () => {
    expect(manifest.version).toBe("0.3.1");
    expect(manifest.engines.vscode).toBe("^1.85.0");
    expect(manifest.icon).toBe("media/icon.png");
    expect(manifest.categories).toContain("Programming Languages");
    expect(manifest.homepage).toBe("https://www.animark.org");
    expect(manifest.scripts["sync-capabilities"]).toBeDefined();
    expect(manifest.scripts["check-capabilities"]).toBeDefined();
    expect(read("CHANGELOG.md")).toMatch(/^## 0\.2\.0$/m);
  });

  it("points every URL at animark.org and leaves no localhost behind", () => {
    const files = [...walk(path.join(root, "src")), ...["package.json", "README.md", "CHANGELOG.md"].map((f) => path.join(root, f))];
    for (const f of files) expect(readFileSync(f, "utf8"), path.relative(root, f)).not.toMatch(/localhost|127\.0\.0\.1|0\.0\.0\.0/);
    expect(manifest.contributes.configuration.properties["animark.studioUrl"].default).toBe("https://www.animark.org");
    expect(manifest.contributes.configuration.properties["animark.apiUrl"].default).toMatch(/^https:\/\/www\.animark\.org\//);
  });

  it(".vscodeignore ships only built output, grammar, snippets and docs", () => {
    const ignore = read(".vscodeignore").split("\n").map((l) => l.trim()).filter(Boolean);
    expect(ignore[0]).toBe("**");
    const allowed = ignore.filter((l) => l.startsWith("!"));
    for (const l of allowed) expect(l, l).not.toMatch(/^!(scripts|src|tests)\b/);
    expect(allowed).toEqual(expect.arrayContaining(["!dist/extension.js", "!dist/webview.js", "!dist/webview.css", "!syntaxes/*.json"]));
  });
});
