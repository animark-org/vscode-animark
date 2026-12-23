// 语义键 (role / status / current / critical / particles / style) 的补全上下文、可用取值与悬停说明。纯函数, 不依赖 vscode。
// 每种图型支持哪些键、status 取什么值、粒子上限, 全部读自能力数据 (capabilities.ts), 这里不写死图型清单。
import { currentCapabilities, type Capabilities, type SemanticTarget, type TypeCapabilities } from "./capabilities";

export const SEMANTIC_KEYS = ["role", "status", "current", "critical", "particles", "style"] as const;
export type SemanticKey = (typeof SEMANTIC_KEYS)[number];

/** 文档站「主题配色与语义高亮」页的「各图型支持矩阵」一节。锚点用文档站默认 (英文) 语言的 id; 中文界面的 id 不同, 此时仍会落在该页顶部。 */
export const THEME_DOCS_URL = "https://www.animark.org/docs/reference/themes-and-layout#support-by-diagram-type";
const DOCS_LINK = `[Theme colours & semantic highlighting · 主题配色与语义高亮](${THEME_DOCS_URL})`;

/** role 取值 (animark-web AI 提示词的 role 词表); 解析前在文本层展开, 与图型无关 */
export const ROLE_VALUES = ["service", "store", "queue", "external", "actor", "gate", "terminal"] as const;
export const STYLE_VALUES = ["solid", "dashed", "dotted"] as const;
export const FLAG_VALUES = ["true", "false"] as const;

export type LineKind = "node" | "edge";

/** 连线行: 带箭头 / 断开 / 关系符 (`->` `-->` `-x` `--|>` `||--o<` `..>`) */
const EDGE_SYNTAX = /->|-\)(?=\s)|-x(?=\s)|(?:--|\.\.)[|o<>x*)]|=>/;
export const lineKindOf = (head: string): LineKind => (EDGE_SYNTAX.test(head) ? "edge" : "node");

const COMMENT = /^\s*(?:\/\/|%%|')/;
export const isCommentLine = (line: string): boolean => COMMENT.test(line);

/** 引号只在能开始一段引文的位置生效, `User's data` 里的撇号不算 */
const opensQuote = (line: string, i: number): boolean => i === 0 || /[\s([{:=|,]/.test(line[i - 1]);

/**
 * 去掉行尾 `//` 与 `%%` 注释, 规则与服务端 (animark-web strict/lexical.ts) 一致: 前面必须有空白, 且不在引号、`{}`、`[]` 内
 * (`http://x` 不受影响); 紧跟在 `{` 后面的算注释。只截尾, 前面的列号不变。
 */
export function stripTrailingComment(line: string): string {
  let quote = "";
  let depth = 0;
  let previous = "";
  for (let i = 0; i < line.length; i++) {
    const c = line[i];
    const before = previous;
    if (c !== " " && c !== "\t") previous = c;
    if (quote) {
      if (c === quote) quote = "";
      continue;
    }
    if ((c === '"' || c === "'") && opensQuote(line, i)) {
      quote = c;
      continue;
    }
    if (c === "{" || c === "[") depth++;
    else if ((c === "}" || c === "]") && depth > 0) depth--;
    else if (i > 0 && (c === "/" || c === "%") && line[i + 1] === c && (line[i - 1] === " " || line[i - 1] === "\t") && (depth === 0 || before === "{")) {
      return line.slice(0, i).trimEnd();
    }
  }
  return line;
}

/** 这段文本 (整行, 或光标前的部分) 是否落进了注释 */
export const inComment = (text: string): boolean => isCommentLine(text) || stripTrailingComment(text) !== text;

/** `{ ... }` 属性块 (同一行内, 不含嵌套): 返回内容与内容在行内的起点 */
export function propertyBlocks(line: string): Array<{ body: string; start: number }> {
  if (isCommentLine(line)) return [];
  return [...stripTrailingComment(line).matchAll(/\{([^{}]*)\}/g)].map((m) => ({ body: m[1], start: (m.index ?? 0) + 1 }));
}

export interface Prop {
  key: string;
  value: string;
  /** 键 / 值在行内的起点 (0-based) */
  keyStart: number;
  valueStart: number;
}

/** 属性块 → 键值对 (逗号分隔, `key: value`); 引号值去掉引号 */
export function parseProps(body: string, offset: number): Prop[] {
  const out: Prop[] = [];
  let pos = 0;
  for (const part of body.split(",")) {
    const m = /^(\s*)([A-Za-z][\w-]*)\s*:\s*(.*?)\s*$/.exec(part);
    if (m) {
      const keyStart = offset + pos + m[1].length;
      const valueStart = offset + pos + part.indexOf(":") + 1 + (/^\s*/.exec(part.slice(part.indexOf(":") + 1))?.[0].length ?? 0);
      out.push({ key: m[2], value: m[3].replace(/^["']|["']$/g, ""), keyStart, valueStart });
    }
    pos += part.length + 1;
  }
  return out;
}

/** `particles: false/no/off/0` 不算数 (与服务端规则包一致) */
export const isTruthy = (v: string): boolean => !/^(?:false|no|off|0)$/i.test(v.trim());

const draws = (t: SemanticTarget, kind: LineKind): boolean => t === "b" || t === (kind === "edge" ? "e" : "n");

/** 该图型在节点行 / 连线行上能写的语义键 (图型未知时给全部) */
export function semanticKeysFor(type: TypeCapabilities | undefined, kind: LineKind): SemanticKey[] {
  if (!type) return kind === "edge" ? ["particles", "critical", "current", "style"] : ["role", "status", "current", "critical", "style"];
  const keys: SemanticKey[] = [];
  if (kind === "node") keys.push("role", "status");
  if (draws(type.semantic.current, kind)) keys.push("current");
  if (draws(type.semantic.critical, kind)) keys.push("critical");
  if (kind === "edge" && type.semantic.particles) keys.push("particles");
  keys.push("style");
  return keys;
}

/** 该图型 `status:` 后合法的取值 (非法值在 enum 图型里是解析错误, 所以不列通用的 error / inactive) */
export function statusValuesFor(type: TypeCapabilities | undefined, caps: Capabilities = currentCapabilities()): string[] {
  const generic = [...caps.genericStatus.error, ...caps.genericStatus.inactive];
  if (!type) return generic;
  const sv = type.statusValues;
  if (sv.kind === "enum") return [...sv.values];
  if (sv.kind === "aliased") return [...new Set([...sv.values, ...Object.keys(sv.aliases ?? {})])];
  return [...new Set([...generic, ...sv.values])];
}

export type CompletionContext =
  | { kind: "key"; line: LineKind; prefix: string }
  | { kind: "value"; key: string; prefix: string };

/** 光标前文本 → 补全上下文。必须在未闭合的 `{` 里: `{ cur|` / `{ a: b, cr|` 补键; `status: er|` 补值 */
export function completionContext(textBefore: string): CompletionContext | undefined {
  if (inComment(textBefore)) return undefined;
  const open = textBefore.lastIndexOf("{");
  if (open < 0 || open < textBefore.lastIndexOf("}")) return undefined;
  const inner = textBefore.slice(open + 1);
  const value = /(?:^|,)\s*([A-Za-z][\w-]*)\s*:\s*([\w-]*)$/.exec(inner);
  if (value) return { kind: "value", key: value[1].toLowerCase(), prefix: value[2] };
  const key = /(?:^|,)\s*([A-Za-z-]*)$/.exec(inner);
  return key ? { kind: "key", line: lineKindOf(textBefore.slice(0, open)), prefix: key[1] } : undefined;
}

/** 光标 (行内 0-based 列) 落在某个属性块的语义键上时返回该键 */
export function semanticKeyAt(line: string, char: number): { key: SemanticKey; start: number; end: number } | undefined {
  for (const b of propertyBlocks(line)) {
    for (const p of parseProps(b.body, b.start)) {
      const key = p.key.toLowerCase() as SemanticKey;
      if ((SEMANTIC_KEYS as readonly string[]).includes(key) && char >= p.keyStart && char <= p.keyStart + p.key.length) return { key, start: p.keyStart, end: p.keyStart + p.key.length };
    }
  }
  return undefined;
}

const where = (t: SemanticTarget): string => (t === "b" ? "nodes and connectors" : t === "n" ? "nodes only" : "connectors only");

/** 悬停语义键: 含义 + 本图型是否支持 (以及画在哪) + 文档链接 */
export function semanticKeyDoc(key: SemanticKey, type: TypeCapabilities | undefined, caps: Capabilities = currentCapabilities()): string {
  const name = type ? `\`${type.id}\`` : "this diagram type";
  const out: string[] = [];
  switch (key) {
    case "current":
      out.push("**`current: true`** — the ONE element the story is about (breathing halo). At most one per diagram; use it only when you want to point at something.");
      out.push("", !type ? "Support depends on the diagram type." : type.semantic.current ? `${name} draws it on ${where(type.semantic.current)}.` : `${name} does **not** draw \`current\`: it is silently ignored. Say it in the label or with \`status:\` instead.`);
      break;
    case "critical":
      out.push("**`critical: true`** — the bottleneck, failing or critical-path element (warning ring). Do not stack it with `status: error`: pick one.");
      out.push("", !type ? "Support depends on the diagram type." : type.semantic.critical ? `${name} draws it on ${where(type.semantic.critical)}.` : `${name} does **not** draw \`critical\`: it is silently ignored. Say it in the label or with \`status:\` instead.`);
      break;
    case "particles":
      out.push("**`particles: true`** — on a connector: moving dots while the diagram plays. It marks the main path.");
      if (type?.semantic.autoFlow) {
        out.push("", type.id === "sequence"
          ? `${name} diagrams play their messages in order by themselves: you do not need to write \`particles\`.`
          : `${name} animates its critical path by itself: nothing to write.`);
        break;
      }
      out.push("", `Only connectors that carry it flow when the diagram plays. At most **${caps.maxParticleEdges}** connectors per diagram may carry it; more is a warning.`);
      out.push("", !type ? "Support depends on the diagram type."
        : type.semantic.particles ? `${name} supports particles on connectors.` : `${name} does **not** draw particles: it is silently ignored.`);
      break;
    case "status": {
      out.push("**`status: <word>`** — says what state a part is in (a badge, plus a look for some words).");
      const sv = type?.statusValues;
      const values = statusValuesFor(type, caps);
      out.push("", sv?.kind === "enum" ? `${name} accepts only: ${values.map((v) => `\`${v}\``).join(", ")}. Any other value is a **parse error**.`
        : sv?.kind === "aliased" ? `${name} accepts: ${sv.values.map((v) => `\`${v}\``).join(", ")} (and aliases such as ${Object.keys(sv.aliases ?? {}).filter((a) => !sv.values.includes(a)).slice(0, 4).map((v) => `\`${v}\``).join(", ")}). Any other value is read as the default.`
        : `\`${caps.genericStatus.error.join(" | ")}\` strike the outline; \`${caps.genericStatus.inactive.join(" | ")}\` fade it. Other words are plain badges${sv?.values.length ? ` (${sv.values.map((v) => `\`${v}\``).join(", ")} change the outline of ${name})` : ""}.`);
      break;
    }
    case "role":
      out.push("**`role: <kind>`** — what kind of part a node is, instead of picking colours.", "", `One of ${ROLE_VALUES.map((v) => `\`${v}\``).join(", ")}.`);
      break;
    case "style":
      out.push("**`style: dashed | dotted`** — asynchronous, optional or exceptional connectors (or a dashed outline on a node).");
      break;
  }
  out.push("", DOCS_LINK);
  return out.join("\n");
}
