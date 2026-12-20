// sankey: 解析含 source,target,value (或 from,to,weight) 的 CSV / JSON 数组。
import type { GeneratorInput, OfflineResult, ScannedFile } from "../types";
import { GeneratorError } from "../types";
import { label } from "../dsl-util";
import { selectMainPath, PARTICLES } from "../main-path";

export interface Row { [k: string]: string }

export function parseCsv(src: string): Row[] {
  const rows: string[][] = [];
  let cur: string[] = [];
  let cell = "";
  let q = false;
  const text = src.replace(/^﻿/, "");
  for (let i = 0; i < text.length; i++) {
    const c = text[i];
    if (q) {
      if (c === '"' && text[i + 1] === '"') (cell += '"', i++);
      else if (c === '"') q = false;
      else cell += c;
    } else if (c === '"') q = true;
    else if (c === "," || c === ";" || c === "\t") (cur.push(cell), (cell = ""));
    else if (c === "\n" || c === "\r") {
      if (c === "\r" && text[i + 1] === "\n") i++;
      cur.push(cell);
      cell = "";
      if (cur.some((x) => x.trim())) rows.push(cur);
      cur = [];
    } else cell += c;
  }
  cur.push(cell);
  if (cur.some((x) => x.trim())) rows.push(cur);
  if (rows.length < 2) return [];
  const head = rows[0].map((h) => h.trim().toLowerCase());
  return rows.slice(1).map((r) => Object.fromEntries(head.map((h, i) => [h, (r[i] ?? "").trim()])));
}

/** CSV 或 JSON (数组 / {links|data|nodes|items:[...]}) → 行记录 */
export function readRows(f: ScannedFile): Row[] {
  if (f.ext === ".csv") return parseCsv(f.content);
  try {
    const j = JSON.parse(f.content) as unknown;
    const arr = Array.isArray(j) ? j : j && typeof j === "object" ? Object.values(j as object).find(Array.isArray) : undefined;
    if (!Array.isArray(arr)) return [];
    return arr.filter((x): x is Record<string, unknown> => typeof x === "object" && x !== null).map((o) => Object.fromEntries(Object.entries(o).map(([k, v]) => [k.toLowerCase(), String(v)])));
  } catch {
    return [];
  }
}

const pick = (r: Row, names: string[]): string | undefined => names.map((n) => r[n]).find((v) => v !== undefined && v !== "");

export function generateSankey(input: GeneratorInput): OfflineResult {
  const links: Array<[string, string, number]> = [];
  for (const f of input.scan.files) {
    if (f.kind !== "csv" && f.kind !== "json") continue;
    for (const r of readRows(f)) {
      const s = pick(r, ["source", "from", "src", "origin"]);
      const t = pick(r, ["target", "to", "dst", "destination"]);
      const v = Number(pick(r, ["value", "weight", "flow", "amount", "count"]));
      if (s && t && Number.isFinite(v) && v > 0 && s !== t) links.push([s, t, v]);
    }
  }
  if (links.length === 0) throw new GeneratorError("No source,target,value rows found (columns: source/target/value or from/to/weight).");
  const lines = ["sankey", `title ${label(input.targetName)} 流量`, ""];
  const agg = new Map<string, number>();
  for (const [s, t, v] of links.slice(0, 80)) agg.set(`${label(s, 28)}\u0000${label(t, 28)}`, (agg.get(`${label(s, 28)}\u0000${label(t, 28)}`) ?? 0) + v);
  const max = Math.max(...agg.values());
  const flows = [...agg].map(([k, v]) => ({ s: k.split("\u0000")[0], t: k.split("\u0000")[1], v }));
  const main = selectMainPath(flows, (f) => (f.v >= max * 0.5 ? f.v : 0));
  for (const f of flows) lines.push(`${f.s.replace(/[:,]/g, " ")} -> ${f.t.replace(/[:,]/g, " ")} : ${Number(f.v.toFixed(2))}${main.has(f) ? PARTICLES : ""}`);
  return { dsl: lines.join("\n") + "\n", notes: links.length > 80 ? ["Showing the first 80 links."] : [] };
}
