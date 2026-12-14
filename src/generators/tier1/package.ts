// package: 按目录层级生成嵌套包容器, 以 import 依赖为边, 标注包级循环依赖。
import type { GeneratorInput, OfflineResult } from "../types";
import { GeneratorError } from "../types";
import { IdAllocator, findCycles, label } from "../dsl-util";
import { buildImportEdges } from "../import-graph";

const MAX_UNITS = 40;

interface Dir { path: string; children: Map<string, Dir>; files: number }

export function generatePackage(input: GeneratorInput): OfflineResult {
  const code = input.scan.files.filter((f) => f.kind === "code");
  if (code.length === 0) throw new GeneratorError("No source files found in the selection.");

  // 目录深度上限: 单元过多时逐级折叠
  let depth = 4;
  const pkgOf = (rel: string, d: number): string => {
    const segs = rel.split("/").slice(0, -1);
    return segs.slice(0, d).join("/");
  };
  while (depth > 1 && new Set(code.map((f) => pkgOf(f.rel, depth))).size > MAX_UNITS) depth--;
  const pkgs = code.map((f) => pkgOf(f.rel, depth));

  const rootName = input.targetName || "root";
  const root: Dir = { path: "", children: new Map(), files: 0 };
  const dirFor = (p: string): Dir => {
    let cur = root;
    let acc = "";
    for (const seg of p ? p.split("/") : []) {
      acc = acc ? `${acc}/${seg}` : seg;
      if (!cur.children.has(seg)) cur.children.set(seg, { path: acc, children: new Map(), files: 0 });
      cur = cur.children.get(seg)!;
    }
    return cur;
  };
  for (const p of pkgs) dirFor(p).files++;

  const ids = new IdAllocator(["root"]);
  const unitId = new Map<string, string>(); // 目录 path → 单元 id (box 或 node)
  const lines = ["package", `title ${label(rootName)} 包依赖`, ""];

  const emit = (d: Dir, indent: string, name: string): void => {
    const id = ids.get(d.path || "(root)", name);
    const hasKids = d.children.size > 0;
    if (!hasKids) {
      unitId.set(d.path, id);
      lines.push(`${indent}node ${id} : ${label(name)} (${d.files}) {`.replace(/ \{$/, ""));
      return;
    }
    unitId.set(d.path, id);
    lines.push(`${indent}box ${id} : ${label(name)} {`);
    if (d.files > 0) lines.push(`${indent}    node ${ids.get(`${d.path}#self`, `${name}_files`)} : ${label(name)} files (${d.files})`);
    for (const [seg, child] of [...d.children].sort((a, b) => a[0].localeCompare(b[0]))) emit(child, indent + "    ", seg);
    lines.push(`${indent}}`);
  };
  // 根目录: 只有一个顶层目录时直接展开其子目录, 避免多余的一层外壳
  const top = [...root.children];
  if (root.files > 0 || top.length !== 1) {
    if (root.children.size === 0) emit(root, "", rootName);
    else {
      for (const [seg, d] of top.sort((a, b) => a[0].localeCompare(b[0]))) emit(d, "", seg);
      if (root.files > 0) lines.push(`node ${ids.get("(root)#self", "root_files")} : ${label(rootName)} files (${root.files})`);
    }
  } else emit(top[0][1], "", top[0][0]);

  // 依赖边 (包 → 包)
  const rel2pkg = new Map(code.map((f, i) => [f.rel, pkgs[i]]));
  const agg = new Map<string, number>();
  for (const e of buildImportEdges(code)) {
    const a = rel2pkg.get(e.from)!;
    const b = rel2pkg.get(e.to)!;
    if (a === b) continue;
    agg.set(`${a}\u0000${b}`, (agg.get(`${a}\u0000${b}`) ?? 0) + 1);
  }
  const adj = new Map<string, Set<string>>();
  for (const k of agg.keys()) {
    const [a, b] = k.split("\u0000");
    if (!adj.has(a)) adj.set(a, new Set());
    adj.get(a)!.add(b);
  }
  const cycles = findCycles([...adj.keys()], adj);
  const inCycle = new Map<string, number>();
  cycles.forEach((c, i) => c.forEach((n) => inCycle.set(n, i)));

  lines.push("");
  let cyc = 0;
  for (const [k, n] of [...agg].sort()) {
    const [a, b] = k.split("\u0000");
    const ida = unitId.get(a);
    const idb = unitId.get(b);
    if (!ida || !idb) continue;
    const cyclic = inCycle.has(a) && inCycle.get(a) === inCycle.get(b);
    if (cyclic) cyc++;
    lines.push(`${ida} -> ${idb} : ${cyclic ? `cycle ${n} imports` : `${n} imports`} { style: dashed${cyclic ? ", stroke: red500, weight: bold" : ""} }`);
  }
  const notes = cyc > 0 ? [`${cycles.length} package-level circular dependenc${cycles.length === 1 ? "y" : "ies"} detected (red edges).`] : [];
  return { dsl: lines.join("\n") + "\n", notes };
}
