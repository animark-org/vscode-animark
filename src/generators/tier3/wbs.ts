// wbs: 解析 Markdown 多级标题 (# ~ ####) 或嵌套无序列表缩进层级, 生成 WBS 分解树。
import type { GeneratorInput, OfflineResult } from "../types";
import { GeneratorError } from "../types";
import { IdAllocator, label } from "../dsl-util";
import { parseMarkdown } from "./md-util";

interface N { text: string; level: number }

export function generateWbs(input: GeneratorInput): OfflineResult {
  const nodes: N[] = [];
  for (const f of input.scan.files) {
    if (f.kind !== "markdown" && f.kind !== "changelog") continue;
    const { sections } = parseMarkdown(f.content);
    const headed = sections.filter((s) => s.level >= 1 && s.level <= 4);
    const base = headed.length ? Math.min(...headed.map((s) => s.level)) : 1;
    for (const s of sections) {
      if (s.level >= 1 && s.level <= 4) nodes.push({ text: s.title, level: s.level - base });
      const stepSize = Math.max(1, Math.min(...s.items.filter((i) => i.indent > 0).map((i) => i.indent), 4));
      for (const it of s.items) nodes.push({ text: it.text, level: (s.level >= 1 ? s.level - base + 1 : 0) + Math.floor(it.indent / stepSize) });
    }
  }
  const usable = nodes.filter((n) => n.text && n.level >= 0 && n.level <= 5);
  if (usable.length < 2) throw new GeneratorError("No heading or nested list hierarchy found for a WBS.");

  // 保证单根: 多个顶层节点时用目标名作根
  const tops = usable.filter((n) => n.level === 0);
  const list = tops.length === 1 && usable[0].level === 0 ? usable : [{ text: input.targetName, level: 0 }, ...usable.map((n) => ({ ...n, level: n.level + 1 }))];
  const ids = new IdAllocator();
  const counters: number[] = [];
  const lines = ["wbs", `title ${label(input.targetName)} 工作分解`, ""];
  let prevLevel = -1;
  for (const n of list.slice(0, 80)) {
    const level = Math.min(n.level, prevLevel + 1); // 禁止跳级
    counters.length = level + 1;
    counters[level] = (counters[level] ?? 0) + 1;
    for (let i = 0; i < level; i++) counters[i] ||= 1;
    const code = level === 0 ? "1.0" : counters.slice(0, level + 1).join(".");
    lines.push(`${"    ".repeat(level)}${ids.get(`${code}:${n.text}`, `w_${code}`)} : ${code} ${label(n.text, 40).replace(/:/g, " ")}`);
    prevLevel = level;
  }
  return { dsl: lines.join("\n") + "\n" };
}
