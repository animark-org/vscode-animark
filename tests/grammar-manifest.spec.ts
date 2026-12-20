import { readFileSync } from "node:fs";
import path from "node:path";
import { describe, expect, it } from "vitest";
import { DIAGRAM_CATALOG as GENERATED } from "../src/catalog.generated";
import DIAGRAM_CATALOG from "./fixtures/diagram-catalog.json";

const root = path.resolve(__dirname, "..");
const readJson = (p: string) => JSON.parse(readFileSync(path.join(root, p), "utf8"));
const grammar = readJson("syntaxes/animark.tmLanguage.json");
const manifest = readJson("package.json");

/** Oniguruma 的 (?i) 前缀 → JS 'i' 标志, 其余语法两者兼容 */
function compile(src: string): RegExp {
  const insensitive = src.startsWith("(?i)");
  return new RegExp(insensitive ? src.slice(4) : src, insensitive ? "i" : "");
}

function allPatterns(node: unknown, out: string[] = []): string[] {
  if (Array.isArray(node)) node.forEach((n) => allPatterns(n, out));
  else if (node && typeof node === "object") {
    for (const [k, v] of Object.entries(node)) {
      if ((k === "match" || k === "begin" || k === "end" || k === "while") && typeof v === "string") out.push(v);
      else allPatterns(v, out);
    }
  }
  return out;
}

describe("TextMate grammar", () => {
  it("declares source.animark and every regex compiles", () => {
    expect(grammar.scopeName).toBe("source.animark");
    const patterns = allPatterns(grammar);
    expect(patterns.length).toBeGreaterThan(8);
    for (const p of patterns) expect(() => compile(p), p).not.toThrow();
  });

  it("every include resolves to a repository rule", () => {
    const includes = JSON.stringify(grammar).match(/"include":"#([^"]+)"/g) ?? [];
    expect(includes.length).toBeGreaterThan(0);
    for (const inc of includes) expect(grammar.repository).toHaveProperty(inc.slice(12, -1));
  });

  const header = compile(grammar.repository.header.match);

  it("header rule covers all 40 diagram types (id, any case)", () => {
    expect(DIAGRAM_CATALOG).toHaveLength(40);
    for (const { id } of DIAGRAM_CATALOG) expect(header.test(id), id).toBe(true);
  });

  it("header rule covers the documented aliases and the `animark ` prefix", () => {
    const aliases = ["gitGraph", "architecture-beta", "sankey-beta", "quadrantChart", "wardleyMap", "dataLineage", "workflowMesh", "blastRadius", "faultTree", "chordDiagram", "traceWaterfall", "tracing", "capability-map"];
    for (const a of aliases) expect(header.test(a), a).toBe(true);
    expect(header.test("animark tracing")).toBe(true);
    expect(header.test("flowchart LR")).toBe(true);
    expect(header.test("not a diagram")).toBe(false);
  });

  it("header rule covers every single-word alias of the generated catalog", () => {
    for (const [id, e] of Object.entries(GENERATED)) {
      for (const a of e.aliases.filter((x) => !/\s/.test(x))) expect(header.test(a), `${id}:${a}`).toBe(true);
    }
  });

  it("header rule matches the first line of every catalog skeleton", () => {
    for (const e of DIAGRAM_CATALOG) expect(header.test(e.skeleton.split("\n")[0]), e.id).toBe(true);
  });

  it("highlights V3.2 keywords, severed edges and both comment styles", () => {
    const props = compile(grammar.repository.propKeys.match);
    for (const k of ["current", "critical", "particles", "throughput", "backpressure"]) expect(props.test(`${k}: true`), k).toBe(true);
    expect(compile(grammar.repository.entities.match).test("evolve Legacy 0.7")).toBe(true);
    const arrows = grammar.repository.arrows.patterns.map((p: { match: string }) => compile(p.match));
    expect(arrows[0].test("breaker -x user")).toBe(true);
    expect(arrows[1].test("a --> b")).toBe(true);
    const [slash, percent] = grammar.repository.comments.patterns.map((p: { match: string }) => compile(p.match));
    expect(slash.test("// note")).toBe(true);
    expect(percent.test("%% note")).toBe(true);
  });

  it("highlights layout hints: placement, direction and port anchors", () => {
    const [placement, direction, port] = grammar.repository.layoutHints.patterns.map((p: { match: string }) => compile(p.match));
    expect(placement.test("service api(server)[API] in vpc")).toBe(true);
    expect(direction.test("direction LR")).toBe(true);
    expect(port.exec("lb:B --> T:api")?.[0]).toBe("B");
    expect(port.test("node T : Title")).toBe(false);
  });

  it("keeps endpoint and token settings out of reach of workspace settings", () => {
    const p = manifest.contributes.configuration.properties;
    expect(p["animark.apiUrl"].default).toBe("https://www.animark.org/api/mcp");
    for (const k of ["animark.apiUrl", "animark.apiKey", "animark.studioUrl", "animark.ai.endpoint", "animark.ai.apiKey"]) expect(p[k].scope, k).toBe("machine");
  });

  it("highlights the Wardley `+>` value-flow arrow and the walkthrough block keyword", () => {
    const arrow = compile(grammar.repository.arrows.patterns[1].match);
    expect(arrow.test("pump +> tank")).toBe(true);
    const walk = compile(grammar.repository.walkthrough.match);
    expect(walk.test("walkthrough {")).toBe(true);
    expect(walk.test("  walkthrough{")).toBe(true);
    expect(walk.test("walkthroughs")).toBe(false);
    expect(grammar.patterns).toContainEqual({ include: "#walkthrough" });
  });

  it("markdown injection grammar is valid and embeds source.animark", () => {
    const inj = readJson("syntaxes/animark.markdown-injection.json");
    expect(inj.injectionSelector).toContain("text.html.markdown");
    expect(JSON.stringify(inj)).toContain("source.animark");
    const begin = new RegExp(inj.repository["animark-code-block"].begin.replace("(?i:", "(?:"), "i");
    expect(begin.test("```animark")).toBe(true);
    expect(begin.test("```amk")).toBe(true);
    expect(begin.test("```ts")).toBe(false);
  });
});

describe("language configuration", () => {
  const cfg = readJson("language-configuration.json");
  it("auto-closes braces/brackets and supports // comments", () => {
    expect(cfg.comments.lineComment).toBe("//");
    const opens = cfg.autoClosingPairs.map((p: { open: string }) => p.open);
    expect(opens).toEqual(expect.arrayContaining(["{", "["]));
  });
});

describe("extension manifest", () => {
  it("has the required identity and engine range", () => {
    expect(manifest.name).toBe("animark-vscode");
    expect(manifest.publisher).toBe("animark-org");
    expect(manifest.engines.vscode).toBe("^1.85.0");
    expect(manifest.displayName).toBe("AniMark");
    expect(manifest.icon).toBe("media/icon.png");
    expect(manifest.repository.url).toContain("animark-org");
    expect(manifest.main).toBe("./dist/extension.js");
  });

  it("registers the animark language with .animark / .amk", () => {
    const lang = manifest.contributes.languages.find((l: { id: string }) => l.id === "animark");
    expect(lang.extensions).toEqual([".animark", ".amk"]);
  });

  it("registers the commands plus the Cmd/Ctrl+K V keybinding and editor title button", () => {
    const titles = Object.fromEntries(manifest.contributes.commands.map((c: { command: string; title: string; category: string }) => [c.command, `${c.category}: ${c.title}`]));
    expect(titles["animark.openPreviewSide"]).toBe("Animark: Open Preview to the Side");
    expect(titles["animark.lintArchitecture"]).toBe("Animark: Lint Architecture");
    expect(titles["animark.export"]).toBe("Animark: Export SVG / PNG");
    expect(titles["animark.openInStudio"]).toBe("Animark: Open in Web Studio");
    const kb = manifest.contributes.keybindings.find((k: { command: string }) => k.command === "animark.openPreviewSide");
    expect(kb.key).toBe("ctrl+k v");
    expect(kb.mac).toBe("cmd+k v");
    expect(manifest.contributes.menus["editor/title"].some((m: { command: string }) => m.command === "animark.openPreviewSide")).toBe(true);
  });

  it("activates for markdown so the CodeLens works", () => {
    expect(manifest.activationEvents).toEqual(expect.arrayContaining(["onLanguage:animark", "onLanguage:markdown"]));
  });

  it("references files that exist", () => {
    for (const p of [manifest.contributes.languages[0].configuration, ...manifest.contributes.grammars.map((g: { path: string }) => g.path), ...manifest.contributes.snippets.map((s: { path: string }) => s.path)]) {
      expect(() => readFileSync(path.join(root, p)), p).not.toThrow();
    }
  });

  it("has no runtime dependencies (pure JS .vsix, no native modules)", () => {
    expect(manifest.dependencies).toBeUndefined();
    expect(JSON.stringify(manifest)).not.toContain("sharp");
  });
});

describe("generate-from-selection contribution", () => {
  it("registers the command in the Explorer and editor context menus", () => {
    expect(manifest.contributes.commands.some((c: { command: string; title: string }) => c.command === "animark.generateFromSelection" && c.title === "Generate Diagram from Selection...")).toBe(true);
    for (const menu of ["explorer/context", "editor/context"]) {
      expect(manifest.contributes.menus[menu].some((m: { command: string }) => m.command === "animark.generateFromSelection"), menu).toBe(true);
    }
  });

  it("declares the AI fallback and output settings with the documented defaults", () => {
    const p = manifest.contributes.configuration.properties;
    expect(p["animark.ai.endpoint"].default).toBe("");
    expect(p["animark.ai.apiKey"].default).toBe("");
    expect(p["animark.ai.model"].default).toBe("");
    expect(p["animark.outputDirectory"].default).toBe(""); // empty = ask on first generation (suggested diagrams/)
  });
});
