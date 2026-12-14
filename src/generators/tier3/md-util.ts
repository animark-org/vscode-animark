// Markdown 轻量解析: 标题 / 列表项 / 段落, 供 tier3 提取器复用。
export interface MdItem { text: string; indent: number; checked?: boolean; line: number }
export interface MdSection { level: number; title: string; line: number; items: MdItem[]; lines: string[] }

export function parseMarkdown(src: string): { sections: MdSection[]; title?: string } {
  const sections: MdSection[] = [{ level: 0, title: "", line: 0, items: [], lines: [] }];
  let inFence = false;
  const rows = src.split(/\r?\n/);
  rows.forEach((raw, i) => {
    if (/^\s*(```|~~~)/.test(raw)) { inFence = !inFence; return; }
    if (inFence) return;
    const h = /^(#{1,6})\s+(.+?)\s*#*\s*$/.exec(raw);
    if (h) { sections.push({ level: h[1].length, title: h[2].trim(), line: i + 1, items: [], lines: [] }); return; }
    const cur = sections[sections.length - 1];
    const li = /^(\s*)(?:[-*+]|\d+[.)])\s+(?:\[([ xX])\]\s+)?(.+?)\s*$/.exec(raw);
    if (li) cur.items.push({ text: li[3].replace(/\*\*|__|`/g, ""), indent: li[1].replace(/\t/g, "    ").length, checked: li[2] === undefined ? undefined : li[2] !== " ", line: i + 1 });
    else if (raw.trim()) cur.lines.push(raw.trim());
  });
  const h1 = sections.find((s) => s.level === 1);
  return { sections, title: h1?.title };
}

export const DATE_RE = /\b(\d{4})-(\d{2})-(\d{2})\b/;
