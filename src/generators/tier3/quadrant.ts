// quadrant: 解析含名称与 (x, y) 分值的 CSV / JSON, 自动兼容 [0,1] 与 [0,100]。
import type { GeneratorInput, OfflineResult } from "../types";
import { GeneratorError } from "../types";
import { label } from "../dsl-util";
import { readRows } from "./sankey";

export function generateQuadrant(input: GeneratorInput): OfflineResult {
  const pts: Array<{ name: string; x: number; y: number; tag?: string }> = [];
  let xName = "";
  let yName = "";
  for (const f of input.scan.files) {
    if (f.kind !== "csv" && f.kind !== "json") continue;
    for (const r of readRows(f)) {
      const name = r.name ?? r.label ?? r.item ?? r.title ?? r.id;
      const xk = ["x", "impact", "value", "effort", "cost", "complexity"].find((k) => r[k] !== undefined && r[k] !== "");
      const yk = ["y", "value", "impact", "priority", "score"].find((k) => k !== xk && r[k] !== undefined && r[k] !== "");
      if (!name || !xk || !yk) continue;
      const x = Number(r[xk]);
      const y = Number(r[yk]);
      if (!Number.isFinite(x) || !Number.isFinite(y)) continue;
      xName ||= xk;
      yName ||= yk;
      pts.push({ name, x, y, tag: r.tag || r.priority });
    }
  }
  if (pts.length === 0) throw new GeneratorError("No rows with a name and numeric (x, y) values found.");
  const pct = pts.some((p) => p.x > 1 || p.y > 1);
  const norm = (v: number): number => Math.min(1, Math.max(0, pct ? v / 100 : v));
  const cap = (s: string): string => s.charAt(0).toUpperCase() + s.slice(1);
  const lines = [
    "quadrant",
    `title ${label(input.targetName)} 四象限`,
    `x-axis Low ${cap(xName)} --> High ${cap(xName)}`,
    `y-axis Low ${cap(yName)} --> High ${cap(yName)}`,
    "quadrant-1 High / High",
    "quadrant-2 Low / High",
    "quadrant-3 Low / Low",
    "quadrant-4 High / Low",
    "",
  ];
  const seen = new Set<string>();
  const best = [...pts].sort((a, b) => norm(b.y) + norm(b.x) - (norm(a.y) + norm(a.x)))[0];
  for (const p of pts.slice(0, 60)) {
    let n = label(p.name, 32).replace(/[:]/g, " ");
    for (let i = 2; seen.has(n); i++) n = `${label(p.name, 28)} ${i}`;
    seen.add(n);
    const props = [p === best ? "critical: true" : "", p.tag && !/^\d+(\.\d+)?$/.test(p.tag) ? `tag: ${label(p.tag, 12).replace(/[,:]/g, " ")}` : ""].filter(Boolean);
    lines.push(`${n}: [${norm(p.x).toFixed(2)}, ${norm(p.y).toFixed(2)}]${props.length ? ` { ${props.join(", ")} }` : ""}`);
  }
  return { dsl: lines.join("\n") + "\n" };
}
