// tree: 遍历选中文件夹层级 (默认深度 4), 生成目录与核心模块结构树。
import path from "node:path";
import type { GeneratorInput, OfflineResult } from "../types";
import { GeneratorError } from "../types";
import { IdAllocator, label } from "../dsl-util";

export const MAX_DEPTH = 4;
const MAX_CHILDREN = 12;

interface N { name: string; dir: boolean; kids: Map<string, N> }

export function generateTree(input: GeneratorInput): OfflineResult {
  const { scan } = input;
  if (scan.files.length === 0) throw new GeneratorError("No readable text files found in the selection.");
  // 选中目录时以其为根; 否则以公共根目录为根
  const baseDir = scan.selected.length === 1 && scan.hasDirectory ? scan.selected[0] : scan.root;
  const rootName = path.basename(baseDir) || "root";
  const root: N = { name: rootName, dir: true, kids: new Map() };
  for (const f of scan.files) {
    const rel = path.relative(baseDir, f.abs).split(path.sep);
    if (rel[0] === "..") continue;
    let cur = root;
    rel.slice(0, MAX_DEPTH).forEach((seg, i, arr) => {
      const isDir = i < rel.length - 1;
      if (!cur.kids.has(seg)) cur.kids.set(seg, { name: seg, dir: isDir, kids: new Map() });
      cur = cur.kids.get(seg)!;
      void arr;
    });
  }
  const ids = new IdAllocator(["root"]);
  const lines = ["tree", `title ${label(rootName)} 目录结构`, "", `root ${label(rootName)} { shape: folder }`];
  let hidden = 0;
  const emit = (n: N, level: number, prefix: string): void => {
    const kids = [...n.kids.values()].sort((a, b) => Number(b.dir) - Number(a.dir) || a.name.localeCompare(b.name));
    for (const k of kids.slice(0, MAX_CHILDREN)) {
      lines.push(`${"  ".repeat(level)}node ${ids.get(`${prefix}/${k.name}`, k.name)} : ${label(k.name, 36)}${k.dir ? " { shape: folder }" : ""}`);
      emit(k, level + 1, `${prefix}/${k.name}`);
    }
    if (kids.length > MAX_CHILDREN) {
      hidden += kids.length - MAX_CHILDREN;
      lines.push(`${"  ".repeat(level)}node ${ids.get(`${prefix}/…`, "more")} : … ${kids.length - MAX_CHILDREN} more`);
    }
  };
  emit(root, 1, "");
  return { dsl: lines.join("\n") + "\n", notes: hidden ? [`${hidden} entries collapsed.`] : [] };
}
