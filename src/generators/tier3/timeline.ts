// timeline: 从 CHANGELOG / 里程碑文档提取版本号、日期与关键事件。
import type { GeneratorInput, OfflineResult } from "../types";
import { GeneratorError } from "../types";
import { label } from "../dsl-util";
import { parseMarkdown } from "./md-util";

const VER = /\[?v?(\d+\.\d+(?:\.\d+)?(?:[-+][\w.]+)?)\]?/i;
const DATE = /(\d{4}-\d{2}-\d{2})/;

export function generateTimeline(input: GeneratorInput): OfflineResult {
  const rel: Array<{ ver: string; date: string; events: string[] }> = [];
  for (const f of input.scan.files) {
    if (f.kind !== "markdown" && f.kind !== "changelog") continue;
    for (const s of parseMarkdown(f.content).sections) {
      if (s.level < 2 || s.level > 3) continue;
      const v = VER.exec(s.title);
      const d = DATE.exec(s.title);
      if (!v || !d) continue;
      const events = (s.items.length ? s.items.map((i) => i.text) : s.lines).map((t) => t.replace(/\s*\([^)]*\)\s*$/, "").replace(/[:：]/g, " -")).filter(Boolean);
      rel.push({ ver: v[1], date: d[1], events });
    }
    if (rel.length === 0) {
      // 退化形式: 列表项 "2024-05-01: 事件"
      for (const s of parseMarkdown(f.content).sections) for (const it of s.items) {
        const m = /^(\d{4}-\d{2}-\d{2})\s*[:：—–-]\s*(.+)$/.exec(it.text);
        if (m) rel.push({ ver: "", date: m[1], events: [m[2]] });
      }
    }
  }
  if (rel.length === 0) throw new GeneratorError("No dated releases or milestones found (e.g. '## [1.2.0] - 2024-05-01').");
  rel.sort((a, b) => a.date.localeCompare(b.date));
  const shown = rel.slice(-24);
  const lines = ["timeline", `title ${label(input.targetName)} 演进时间线`, ""];
  let year = "";
  shown.forEach((r, i) => {
    const y = r.date.slice(0, 4);
    if (y !== year) { lines.push(`section ${y}`); year = y; }
    const head = r.ver ? `v${r.ver.replace(/^v/i, "")}` : r.date;
    const evs = r.events.slice(0, 3).map((e) => label(e, 40).replace(/[:{}]/g, " "));
    const major = /\.0\.0$/.test(r.ver) || r.events.some((e) => /breaking/i.test(e));
    const props = i === shown.length - 1 ? " { current: true }" : major ? " { critical: true }" : "";
    lines.push(`    ${r.date.slice(0, 7)} ${head} : ${evs.length ? evs.join(" : ") : "Release"}${props}`);
  });
  return { dsl: lines.join("\n") + "\n", notes: rel.length > 24 ? ["Showing the latest 24 releases."] : [] };
}
