// Header recognition must agree with the service (animark-web src/diagrams/header-guard.ts). The cases below are lifted from
// animark-web's HeaderGuard.spec.ts and diagram-capabilities.spec.ts (origin/main 4d63b09b) and run against the extension's reader.
import { describe, expect, it } from "vitest";
import { SNAPSHOT } from "../src/capabilities";
import { diagramIdOf, headerIndex, unsupportedPinLines } from "../src/dsl-language";
import { headerLineIndex } from "../src/diagnostics-map";

const lines = (s: string) => s.split("\n");
const idOf = (s: string) => diagramIdOf(lines(s));

describe("every skeleton and every alias resolves to its own type (diagram-capabilities.spec: aliases pass the guard)", () => {
  it.each(SNAPSHOT.types.map((t) => [t.id, t.skeleton] as const))("%s: the skeleton's own header resolves to it", (id, skeleton) => {
    expect(idOf(skeleton)).toBe(id);
  });

  it("each single-word alias resolves to its type, also with the animark prefix, a trailing colon, odd case and a direction", () => {
    for (const t of SNAPSHOT.types) {
      for (const a of t.aliases.filter((x) => !/\s/.test(x))) {
        for (const dsl of [`${a}\nnode a`, `animark ${a}\nnode a`, `${a}:\nnode a`, `${a.toUpperCase()}\nnode a`, `${a} LR\nnode a`, `${a} td:\nnode a`]) {
          expect(idOf(dsl), `${t.id}: ${JSON.stringify(dsl)}`).toBe(t.id);
        }
      }
    }
  });

  it("covers the dialect headers of header-guard.ts (DIALECT_HEADERS_BY_TYPE)", () => {
    const dialects: Record<string, string[]> = {
      c4: ["c4-model", "c4context", "c4container", "c4component", "c4dynamic", "c4deployment"],
      class: ["classdiagram-v2"],
      flowchart: ["flowchart-elk"],
      state: ["statediagram-v2"],
      fishbone: ["ishikawa-beta", "fishbone-beta"],
      tree: ["treemap-beta"],
      usecase: ["usecasediagram"],
      component: ["componentdiagram"],
      deployment: ["deploymentdiagram"],
      package: ["packagediagram"],
      org: ["orgchart", "organization"],
      decision: ["decisiontree"],
      sequence: ["autonumber"],
    };
    for (const [id, heads] of Object.entries(dialects)) for (const h of heads) expect(idOf(`${h}\nA -> B`), h).toBe(id);
  });
});

describe("mistyped headers do not resolve (HeaderGuard.spec: the real header routes, typos do not)", () => {
  it.each(SNAPSHOT.types.map((t) => [t.id, t.skeleton] as const))("%s: typos are not a diagram type", (_id, skeleton) => {
    const [head, ...rest] = skeleton.split("\n");
    const word = head.split(/\s+/)[0];
    for (const typo of [`${word}x`, `zz${word}`]) expect(idOf([head.replace(word, typo), ...rest].join("\n")), typo).toBeUndefined();
  });

  it("rejects a typo behind comments, frontmatter, a prefix or a direction", () => {
    for (const dsl of ["// c\nflowchartx\na -> b", "---\ntitle: t\n---\nflowchartx LR\na -> b", "animark flowchartx\na -> b", "' c\nflowchartx\na -> b"]) expect(idOf(dsl), dsl).toBeUndefined();
  });
});

describe("what comes before the header", () => {
  it("skips // and %% comments, ' comments, blank lines (guard: HEADER_COMMENT_PREFIXES)", () => {
    for (const c of SNAPSHOT.headerRules.skipLinePrefixes) expect(idOf(`${c} note\n\nflowchart\na -> b`), c).toBe("flowchart");
    expect(headerIndex(lines("' c\n\n  // d\nflowchart"))).toBe(3);
  });

  it("skips a leading --- frontmatter block", () => {
    expect(idOf("---\ntitle: t\n---\nflowchart\na -> b")).toBe("flowchart");
    expect(headerIndex(lines("---\ntitle: t\n---\nflowchart"))).toBe(3);
    expect(idOf("\n  ---  \ntitle: t\n---\n// x\ngantt")).toBe("gantt");
    expect(idOf("\uFEFFflowchart\na -> b")).toBe("flowchart");
  });

  it("does not treat an unclosed --- or one that is not first as frontmatter", () => {
    expect(idOf("---\ntitle: t\nflowchart")).toBeUndefined();
    expect(idOf("// c\n---\ntitle: t\n---\nflowchart")).toBeUndefined();
  });

  it("accepts a trailing colon, the animark prefix and a direction (BARE_HEADER)", () => {
    expect(idOf("flowchart:\na -> b")).toBe("flowchart");
    expect(idOf("gitGraph LR:\ncommit")).toBe("gitgraph");
    expect(idOf("animark gantt\nx")).toBe("gantt");
    expect(idOf("FlowChart TB\nx")).toBe("flowchart");
  });

  it("the first meaningful line must be the header: later words do not count, an empty file has none", () => {
    expect(idOf("// only a comment")).toBeUndefined();
    expect(idOf("")).toBeUndefined();
    expect(headerIndex(lines(""))).toBe(-1);
    expect(headerLineIndex(lines("' c\n---\nx\n---\ngantt"))).toBe(1); // "---" after a comment is not frontmatter: the first meaningful line is "---"
  });
});

describe("keeps every declared alias, dialect header and headerless form (HeaderGuard.spec)", () => {
  it.each([
    ["graph TD\nA --> B", "flowchart"],
    ["sequenceDiagram\nA->>B: hi", "sequence"],
    ["stateDiagram-v2\n[*] --> A", "state"],
    ["gitGraph LR:\ncommit", "gitgraph"],
    ["ishikawa-beta\n  root\n    cause", "fishbone"],
    ["usecaseDiagram\nactor u\nu --> (Login)", "usecase"],
    ["orgchart\nA -> B", "org"],
  ])("%j", (dsl, id) => {
    expect(idOf(dsl)).toBe(id);
  });

  it("headerless PlantUML / bare sequence cannot be typed from the first line: unknown, not a crash", () => {
    expect(idOf("' c\n@startuml\nA -> B : x\n@enduml")).toBeUndefined();
    expect(idOf("actor u\nu -> s : ping")).toBeUndefined();
  });
});

describe("@pin warning follows the aligned header reader", () => {
  it("fires behind frontmatter and for dialect headers of non-2D types, stays quiet for 2D dialects", () => {
    expect(unsupportedPinLines(lines("---\ntitle: t\n---\nsequence\n@pin A (1, 2)"))).toEqual({ id: "sequence", lines: [4] });
    expect(unsupportedPinLines(lines("' c\nstateDiagram-v2\n@pin a (1,2)"))).toBeUndefined();
    expect(unsupportedPinLines(lines("fishbone-beta\n@pin a (1,2)"))?.id).toBe("fishbone");
    expect(unsupportedPinLines(lines("flowchart:\n@pin a (1,2)"))).toBeUndefined();
    expect(unsupportedPinLines(lines("c4-model\n@pin a (1,2)"))).toBeUndefined();
  });
});
