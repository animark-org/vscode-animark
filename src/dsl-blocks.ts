// 从 Markdown 文本提取 ```animark / ```amk 围栏代码块 (纯函数, 行号均为 0-based 文档行)。

export interface DslBlock {
  /** 文档内第几个 animark 块 (0-based), 用于文档变更后重新定位同一个块 */
  index: number;
  /** 开围栏所在行 */
  fenceLine: number;
  /** DSL 第 1 行所在的文档行 (= fenceLine + 1) */
  contentStartLine: number;
  dsl: string;
}

const OPEN = /^[ \t]{0,3}(`{3,}|~{3,})[ \t]*([^\s`{]*)(.*)$/;
const IS_ANIMARK = /^(?:animark|amk)$/i;

export function extractDslBlocks(text: string): DslBlock[] {
  const lines = text.split(/\r\n|\r|\n/);
  const blocks: DslBlock[] = [];
  for (let i = 0; i < lines.length; i++) {
    const m = OPEN.exec(lines[i]);
    if (!m || (m[1][0] === "`" && m[3].includes("`"))) continue;
    const fence = m[1];
    let end = lines.length;
    for (let j = i + 1; j < lines.length; j++) {
      const t = lines[j].trim();
      if (t.length >= fence.length && t[0] === fence[0] && /^(`+|~+)$/.test(t)) {
        end = j;
        break;
      }
    }
    if (IS_ANIMARK.test(m[2])) blocks.push({ index: blocks.length, fenceLine: i, contentStartLine: i + 1, dsl: lines.slice(i + 1, end).join("\n") });
    i = end;
  }
  return blocks;
}
