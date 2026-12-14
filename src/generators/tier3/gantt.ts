// gantt: 从 Markdown 任务列表提取日期区间 (YYYY-MM-DD) 或工期, 生成甘特排期图。
import type { GeneratorInput, OfflineResult } from "../types";
import { GeneratorError } from "../types";
import { IdAllocator, label } from "../dsl-util";
import { parseMarkdown } from "./md-util";

const D = "(\\d{4}-\\d{2}-\\d{2})";
const RANGE = new RegExp(`${D}\\s*(?:~|–|—|-{1,2}>?|→|to|至|到|until)\\s*${D}`, "i");
const START_DUR = new RegExp(`${D}[^\\d]{0,12}?(\\d+)\\s*(d|day|days|w|wk|weeks?|天|周)\\b`, "i");
const DUR = /\b(\d+)\s*(d|days?|w|wk|weeks?|天|周)\b/i;

const days = (a: string, b: string): number => Math.max(1, Math.round((Date.parse(b) - Date.parse(a)) / 86400000) + 1);
const toDays = (n: number, unit: string): number => (/^(w|wk|week|weeks|周)$/i.test(unit) ? n * 7 : n);

interface Task { name: string; start?: string; dur: number; section: string }

export function generateGantt(input: GeneratorInput): OfflineResult {
  const tasks: Task[] = [];
  for (const f of input.scan.files) {
    if (f.kind !== "markdown" && f.kind !== "changelog") continue;
    const { sections } = parseMarkdown(f.content);
    for (const s of sections) {
      for (const it of s.items) {
        const r = RANGE.exec(it.text);
        const sd = START_DUR.exec(it.text);
        const d = DUR.exec(it.text);
        const strip = (t: string): string => t.replace(RANGE, "").replace(START_DUR, "").replace(DUR, "").replace(/\d{4}-\d{2}-\d{2}/g, "").replace(/[()（）\[\]:：,，~–—-]+\s*$/g, "").replace(/^[:：\s-]+|[\s:：-]+$/g, "").trim();
        if (r) tasks.push({ name: strip(it.text), start: r[1], dur: days(r[1], r[2]), section: s.title });
        else if (sd) tasks.push({ name: strip(it.text), start: sd[1], dur: toDays(Number(sd[2]), sd[3]), section: s.title });
        else if (d) tasks.push({ name: strip(it.text), dur: toDays(Number(d[1]), d[2]), section: s.title });
      }
      // 表格行: | 任务 | 开始 | 结束 |
      for (const l of s.lines) {
        if (!l.startsWith("|")) continue;
        const cells = l.split("|").map((c) => c.trim()).filter(Boolean);
        const dates = cells.filter((c) => /^\d{4}-\d{2}-\d{2}$/.test(c));
        if (dates.length >= 2 && cells[0] && !/^\d{4}/.test(cells[0])) tasks.push({ name: cells[0], start: dates[0], dur: days(dates[0], dates[1]), section: s.title });
      }
    }
  }
  const valid = tasks.filter((t) => t.name);
  if (valid.length === 0 || !valid.some((t) => t.start)) throw new GeneratorError("No tasks with dates (YYYY-MM-DD) or durations (5d, 2w) found.");

  const ids = new IdAllocator();
  const lines = ["gantt", `title ${label(input.targetName)} 排期`, ""];
  const groups = new Map<string, Task[]>();
  for (const t of valid.slice(0, 60)) groups.set(t.section || "Tasks", [...(groups.get(t.section || "Tasks") ?? []), t]);
  let prev: string | undefined;
  let firstStart = valid.find((t) => t.start)!.start!;
  for (const [sec, ts] of groups) {
    lines.push(`box ${ids.get(`s:${sec}`, `phase_${sec}`)} : ${label(sec)} {`);
    for (const t of ts) {
      const id = ids.get(`t:${t.name}`, `t_${t.name}`);
      const clean = label(t.name, 40).replace(/[,:]/g, " ");
      if (t.start) { lines.push(`    ${id} : ${clean}, ${t.start}, ${t.dur}d`); firstStart = t.start; }
      else if (prev) lines.push(`    ${id} : ${clean}, after ${prev}, ${t.dur}d`);
      else lines.push(`    ${id} : ${clean}, ${firstStart}, ${t.dur}d`);
      prev = id;
    }
    lines.push("}");
  }
  return { dsl: lines.join("\n") + "\n" };
}
