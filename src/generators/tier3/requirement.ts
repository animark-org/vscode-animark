// requirement: 识别 REQ-001 / FR-1 等需求编号及其引用关系, 生成需求追溯图。
import type { GeneratorInput, OfflineResult } from "../types";
import { GeneratorError } from "../types";
import { IdAllocator, label } from "../dsl-util";
import { parseMarkdown } from "./md-util";

const ID = "(?:REQ|FR|NFR|SRS|SR|UC|US|BR)-?\\d+(?:\\.\\d+)*";
const LINE = new RegExp(`^\\W{0,6}\\[?(${ID})\\]?\\s*[:：.)\\-–—|]*\\s*(.+)$`, "i");
const REF = new RegExp(`\\b(${ID})\\b`, "gi");
const norm = (s: string): string => s.toUpperCase();

export function generateRequirement(input: GeneratorInput): OfflineResult {
  const reqs = new Map<string, { text: string; refs: string[] }>();
  for (const f of input.scan.files) {
    if (f.kind !== "markdown" && f.kind !== "changelog") continue;
    const { sections } = parseMarkdown(f.content);
    const rows: string[] = [];
    for (const s of sections) {
      if (s.title) rows.push(s.title);
      rows.push(...s.items.map((i) => i.text), ...s.lines);
    }
    for (const row of rows) {
      const cells = row.startsWith("|") ? row.split("|").map((c) => c.trim()).filter(Boolean) : [row];
      const m = LINE.exec(cells.join(" : ")) ?? LINE.exec(row);
      if (!m) continue;
      const id = norm(m[1]);
      const text = m[2];
      const refs = [...text.matchAll(REF)].map((r) => norm(r[1])).filter((r) => r !== id);
      const clean = text.replace(REF, "").replace(/\((?:derives?|refines?|depends?|verified|traces?)[^)]*\)/gi, "").replace(/\s*(?:derives? from|refines|depends on|verified by|traces? to|由|依赖|验证)[:：\s]*$/i, "").trim() || id;
      const prev = reqs.get(id);
      reqs.set(id, { text: prev?.text ?? clean, refs: [...(prev?.refs ?? []), ...refs] });
    }
  }
  if (reqs.size === 0) throw new GeneratorError("No requirement IDs (REQ-001, FR-1, NFR-2 …) found.");
  const ids = new IdAllocator();
  const lines = ["requirement", `title ${label(input.targetName)} 需求追溯`, ""];
  const risk = (t: string): string => (/\b(must|shall|critical|必须|严禁)\b/i.test(t) ? "High" : /\b(should|应)\b/i.test(t) ? "Medium" : "Low");
  const method = (id: string): string => (/^N?FR|^REQ/i.test(id) ? "Test" : "Inspection");
  for (const [id, r] of [...reqs].slice(0, 60)) lines.push(`requirement ${ids.get(id, id)} : ${label(r.text, 70).replace(/[,:]/g, " ")} {\n    id: ${id}, risk: ${risk(r.text)}, verifyMethod: ${method(id)}\n}`);
  lines.push("");
  const seen = new Set<string>();
  for (const [id, r] of reqs) for (const ref of r.refs) {
    if (!reqs.has(ref) || !ids.has(id) || !ids.has(ref) || seen.has(`${id}>${ref}`)) continue;
    seen.add(`${id}>${ref}`);
    lines.push(`${ids.get(id)} -> ${ids.get(ref)}`);
  }
  return { dsl: lines.join("\n") + "\n" };
}
