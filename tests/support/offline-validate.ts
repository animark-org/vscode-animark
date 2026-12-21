// Offline stand-in for the Animark service in unit tests. It checks structure (known diagram header, balanced brackets)
// and the semantic rules the service enforces with `style: true`, plus the three the extension adds locally. Real parsing
// and rendering happen server-side and are not tested here.
import { SNAPSHOT } from "../../src/capabilities";
import { diagramIdOf, headerIndex } from "../../src/dsl-language";
import { semanticIssues } from "../../src/semantic-lint";
import { isTruthy, lineKindOf, parseProps, propertyBlocks } from "../../src/semantics";

export interface OfflineIssue {
  line?: number;
  code?: string;
  message: string;
}

export interface OfflineVerdict {
  valid: boolean;
  errors: OfflineIssue[];
  /** semantic warnings: legacy keys, literal colours, flags the diagram type does not draw, a second `current`, and the extension's three local rules */
  warnings?: OfflineIssue[];
}

const COLOR_KEYS = new Set(["fill", "stroke", "color"]);

function semanticWarnings(lines: string[]): OfflineIssue[] {
  const head = headerIndex(lines);
  if (head < 0) return [];
  const type = SNAPSHOT.byId.get(diagramIdOf(lines) ?? "");
  const out: OfflineIssue[] = semanticIssues(lines, SNAPSHOT).map((i) => ({ line: i.line, code: i.code, message: i.message }));
  let current = 0;
  for (let i = head + 1; i < lines.length; i++) {
    const kind = lineKindOf(lines[i].slice(0, lines[i].indexOf("{") < 0 ? undefined : lines[i].indexOf("{")));
    for (const b of propertyBlocks(lines[i])) {
      for (const p of parseProps(b.body, b.start)) {
        const key = p.key.toLowerCase();
        const at = { line: i + 1 };
        if (key === "isactive" || key === "iscrit") out.push({ ...at, code: "legacy-semantic", message: `\`${p.key}\` is the old spelling; write current / critical` });
        if (COLOR_KEYS.has(key)) out.push({ ...at, code: "no-literal-color", message: `Hard-coded colour \`${p.key}: ${p.value}\`` });
        if (!type || !isTruthy(p.value)) continue;
        if (key === "current" || key === "critical") {
          const t = type.semantic[key];
          if (!(t === "b" || t === (kind === "edge" ? "e" : "n"))) out.push({ ...at, code: "unsupported-semantic", message: `\`${key}\` is not drawn on a ${kind} in ${type.id} diagrams` });
          if (key === "current" && ++current > 1) out.push({ ...at, code: "multiple-current", message: "`current` marks the one element the story is about; at most once per diagram" });
        }
        if (key === "particles" && !type.semantic.particles && !type.semantic.autoFlow) out.push({ ...at, code: "unsupported-semantic", message: `\`particles\` is not drawn in ${type.id} diagrams` });
      }
    }
  }
  return out;
}

export function validateDslOffline(dsl: string): OfflineVerdict {
  const lines = dsl.split("\n");
  const code = lines
    .filter((l) => !/^\s*(\/\/|%%)/.test(l))
    .join("\n")
    .replace(/"[^"\n]*"/g, '""');
  const errors: OfflineVerdict["errors"] = [];

  if (!diagramIdOf(lines)) errors.push({ message: `Unknown diagram header "${lines[Math.max(0, headerIndex(lines))]?.trim() ?? ""}"` });

  const open: string[] = [];
  const pairs: Record<string, string> = { "}": "{", "]": "[", ")": "(" };
  // ER crow's feet (`||--o{`) and sequence arrows (`-)`) contain brackets that do not pair up
  for (const c of code.replace(/[|}o{]{2}(--|\.\.)[|}o{]{2}/g, "--").replace(/-{1,2}\)/g, "->")) {
    if ("{[(".includes(c)) open.push(c);
    else if (c in pairs && open.pop() !== pairs[c]) {
      errors.push({ message: `Unbalanced "${c}"` });
      break;
    }
  }
  if (!errors.length && open.length) errors.push({ message: `Unclosed "${open.at(-1)}"` });

  return { valid: errors.length === 0, errors, warnings: errors.length ? [] : semanticWarnings(lines) };
}
