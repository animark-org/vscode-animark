// chord: 统计一级子模块之间的 import 引用频次, 生成耦合弦图, 高亮双向 / 环路耦合模块。
import type { GeneratorInput, OfflineResult } from "../types";
import { GeneratorError } from "../types";
import { IdAllocator, findCycles, label } from "../dsl-util";
import { buildImportEdges } from "../import-graph";
import { selectMainPath, PARTICLES } from "../main-path";

const MAX_MODULES = 16;

export function generateChord(input: GeneratorInput): OfflineResult {
  const code = input.scan.files.filter((f) => f.kind === "code");
  // 去掉所有代码文件共有的目录前缀 (如 src/), 模块 = 前缀之后的一级子目录
  const dirs = code.map((f) => f.rel.split("/").slice(0, -1));
  let prefix = dirs[0] ?? [];
  for (const d of dirs) {
    let i = 0;
    while (i < prefix.length && i < d.length && prefix[i] === d[i]) i++;
    prefix = prefix.slice(0, i);
  }
  const modOf = (rel: string): string => rel.split("/").slice(prefix.length, -1)[0] ?? "(root)";
  const edges = buildImportEdges(code);
  const weight = new Map<string, number>();
  for (const e of edges) {
    const a = modOf(e.from);
    const b = modOf(e.to);
    if (a !== b) weight.set(`${a}\u0000${b}`, (weight.get(`${a}\u0000${b}`) ?? 0) + 1);
  }
  if (weight.size === 0) throw new GeneratorError("No cross-module imports found: select a parent folder whose sub-folders import each other.");

  const throughput = new Map<string, number>();
  for (const [k, w] of weight) for (const m of k.split("\u0000")) throughput.set(m, (throughput.get(m) ?? 0) + w);
  const mods = [...throughput.keys()].sort((a, b) => throughput.get(b)! - throughput.get(a)! || a.localeCompare(b)).slice(0, MAX_MODULES);
  const keep = new Set(mods);

  const adj = new Map<string, Set<string>>();
  for (const k of weight.keys()) {
    const [a, b] = k.split("\u0000");
    if (!keep.has(a) || !keep.has(b)) continue;
    if (!adj.has(a)) adj.set(a, new Set());
    adj.get(a)!.add(b);
  }
  const hot = new Set(findCycles(mods, adj).flat());

  const ids = new IdAllocator();
  const lines = ["chord", `title ${label(input.targetName)} 模块耦合`];
  for (const m of mods) lines.push(`node ${ids.get(m)} [${label(m, 24)}]${hot.has(m) ? " { critical: true }" : ""}`);
  const shown = [...weight].sort().map(([k, w]) => ({ a: k.split("\u0000")[0], b: k.split("\u0000")[1], w })).filter((e) => keep.has(e.a) && keep.has(e.b));
  const main = selectMainPath(shown, (e) => (e.w >= 3 ? e.w : 0));
  for (const e of shown) lines.push(`${ids.get(e.a)} -> ${ids.get(e.b)}: ${e.w}${main.has(e) ? PARTICLES : ""}`);
  return { dsl: lines.join("\n") + "\n", notes: hot.size ? [`${hot.size} modules are in bidirectional / cyclic coupling (marked critical).`] : [] };
}
