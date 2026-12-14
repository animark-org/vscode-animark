// kanban: 按状态标题 (Todo / In Progress / Done) 及 - [ ] / - [x] 任务项提取看板列与卡片。
import type { GeneratorInput, OfflineResult } from "../types";
import { GeneratorError } from "../types";
import { IdAllocator, label } from "../dsl-util";
import { parseMarkdown } from "./md-util";

const STATUS = /^(todo|to do|backlog|doing|in progress|in-progress|wip|review|in review|testing|blocked|done|completed|finished|待办|待处理|进行中|开发中|评审|测试中|已完成|完成)$/i;

export function generateKanban(input: GeneratorInput): OfflineResult {
  const columns = new Map<string, string[]>();
  const loose = { todo: [] as string[], done: [] as string[] };
  for (const f of input.scan.files) {
    if (f.kind !== "markdown" && f.kind !== "changelog") continue;
    for (const s of parseMarkdown(f.content).sections) {
      if (s.level >= 2 && STATUS.test(s.title.replace(/[*_`:：]/g, "").trim())) {
        const key = s.title.replace(/[*_`:：]/g, "").trim();
        columns.set(key, [...(columns.get(key) ?? []), ...s.items.filter((i) => i.indent < 2).map((i) => i.text)]);
      } else for (const it of s.items) if (it.checked !== undefined) (it.checked ? loose.done : loose.todo).push(it.text);
    }
  }
  if (columns.size === 0 && (loose.todo.length || loose.done.length)) {
    if (loose.todo.length) columns.set("Todo", loose.todo);
    if (loose.done.length) columns.set("Done", loose.done);
  }
  const cards = [...columns.values()].reduce((n, c) => n + c.length, 0);
  if (columns.size === 0 || cards === 0) throw new GeneratorError("No kanban structure found (status headings like Todo / In Progress / Done, or - [ ] / - [x] tasks).");

  const ids = new IdAllocator();
  const lines = ["kanban", `title ${label(input.targetName)} 看板`, ""];
  for (const [name, items] of columns) {
    lines.push(`column ${ids.get(`c:${name}`, `col_${name}`)} : ${label(name, 24)} {`);
    for (const t of items.slice(0, 20)) lines.push(`    card ${ids.get(`k:${name}:${t}`, `card_${name}_${t}`.slice(0, 40))} : ${label(t, 56)}`);
    lines.push("}");
  }
  return { dsl: lines.join("\n") + "\n" };
}
