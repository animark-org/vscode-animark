// class: 离线解析 TS/TSX/JS/Java/Go/Python 的类 / 接口 / 结构体、继承实现关系、属性与方法签名。
import type { GeneratorInput, OfflineResult, ScannedFile } from "../types";
import { GeneratorError } from "../types";
import { IdAllocator, label } from "../dsl-util";

export const MAX_CLASSES = 20;
const MAX_MEMBERS = 8;

export interface ParsedClass {
  name: string;
  kind: "class" | "interface" | "abstract" | "struct" | "enum";
  extendsNames: string[];
  implementsNames: string[];
  fields: string[];
  methods: string[];
}

/** 取 open 之后与之配对的 `}` 之前的文本 (open 为 `{` 的下标) */
function braceBody(src: string, open: number): string {
  let depth = 0;
  for (let i = open; i < src.length; i++) {
    const ch = src[i];
    if (ch === "{") depth++;
    else if (ch === "}" && --depth === 0) return src.slice(open + 1, i);
  }
  return src.slice(open + 1);
}

/** 仅保留一层缩进深度 (深度 0) 的行, 丢弃方法体 / 对象字面量等嵌套内容 */
function topLevelLines(body: string): string[] {
  const out: string[] = [];
  let depth = 0;
  let cur = "";
  for (const ch of body) {
    if (ch === "{") {
      if (depth === 0) {
        out.push(cur.trim() + " {");
        cur = "";
      }
      depth++;
    } else if (ch === "}") depth = Math.max(0, depth - 1);
    else if (depth === 0) {
      if (ch === "\n" || ch === ";") {
        if (cur.trim()) out.push(cur.trim());
        cur = "";
      } else cur += ch;
    }
  }
  if (cur.trim()) out.push(cur.trim());
  return out;
}

const vis = (mods: string): string => (/\bprivate\b/.test(mods) ? "-" : /\bprotected\b/.test(mods) ? "#" : "+");
const names = (s: string | undefined): string[] =>
  (s ?? "").split(",").map((x) => x.trim().replace(/<.*$/, "").replace(/^[\w.]*\./, "")).filter((x) => /^[A-Za-z_]\w*$/.test(x));
const cleanType = (t: string): string => t.replace(/[{}]/g, "").replace(/\s+/g, " ").trim().slice(0, 40);

function parseJsLike(src: string, java: boolean): ParsedClass[] {
  const out: ParsedClass[] = [];
  const re = java
    ? /(?:^|\n)[ \t]*(?:(?:public|protected|private|static|final|abstract|sealed)\s+)*(class|interface|enum)\s+(\w+)(?:<[^>{]*>)?(?:\s+extends\s+([\w.<>, ]+?))?(?:\s+implements\s+([\w.<>, ]+?))?\s*\{/g
    : /(?:^|\n)[ \t]*(?:export\s+)?(?:default\s+)?(abstract\s+class|class|interface|enum)\s+(\w+)(?:<[^>{]*>)?(?:\s+extends\s+([\w.<>, ]+?))?(?:\s+implements\s+([\w.<>, ]+?))?\s*\{/g;
  for (const m of src.matchAll(re)) {
    const kw = m[1].replace(/\s+/g, " ");
    const open = (m.index ?? 0) + m[0].length - 1;
    const body = braceBody(src, open);
    const cls: ParsedClass = {
      name: m[2],
      kind: kw === "interface" ? "interface" : kw === "enum" ? "enum" : kw.startsWith("abstract") ? "abstract" : "class",
      extendsNames: names(m[3]),
      implementsNames: names(m[4]),
      fields: [],
      methods: [],
    };
    if (cls.kind === "interface" && !java) {
      // TS interface 的 extends 可多个, 都视为继承
    }
    for (const line of topLevelLines(body)) {
      const l = line.replace(/^@\w+(\([^)]*\))?\s*/, "").replace(/\/\/.*$/, "").trim();
      if (!l || l.startsWith("*") || l.startsWith("/*") || l.startsWith("//")) continue;
      if (cls.kind === "enum") continue;
      const method = java
        ? /^((?:(?:public|protected|private|static|final|abstract|synchronized|default)\s+)*)([\w<>\[\],.? ]+?)\s+(\w+)\s*\(([^)]*)\)\s*(?:throws [\w., ]+)?\s*\{?$/.exec(l)
        : /^((?:(?:public|protected|private|static|async|abstract|readonly|get|set)\s+)*)(\w+)\s*(?:<[^>]*>)?\(([^)]*)\)\s*(?::\s*([^{]+?))?\s*\{?$/.exec(l);
      if (method && !/^(if|for|while|switch|return|new|constructor)\b/.test(l) && !(java && /^(return|new|throw|else)\b/.test(method[2]))) {
        if (java) {
          if (method[3] !== cls.name) cls.methods.push(`${vis(method[1])} ${method[3]}(${cleanType(method[4])}): ${cleanType(method[2])}`);
        } else if (method[2] !== "constructor") {
          cls.methods.push(`${vis(method[1])} ${method[2]}(${cleanType(method[3])})${method[4] ? `: ${cleanType(method[4])}` : ""}`);
        }
        continue;
      }
      const field = java
        ? /^((?:(?:public|protected|private|static|final|volatile|transient)\s+)*)([\w<>\[\],.? ]+?)\s+(\w+)\s*(?:=.*)?$/.exec(l)
        : /^((?:(?:public|protected|private|static|readonly|declare)\s+)*)(\w+)\??\s*(?::\s*([^=]+?))?\s*(?:=.*)?$/.exec(l);
      if (field && !/^(return|import|export|const|let|var|type)\b/.test(l)) {
        if (java) cls.fields.push(`${vis(field[1])} ${field[3]}: ${cleanType(field[2])}`);
        else cls.fields.push(`${vis(field[1])} ${field[2]}${field[3] ? `: ${cleanType(field[3])}` : ""}`);
      }
    }
    out.push(cls);
  }
  return out;
}

function parseGo(src: string): ParsedClass[] {
  const out: ParsedClass[] = [];
  for (const m of src.matchAll(/type\s+(\w+)\s+(struct|interface)\s*\{/g)) {
    const body = braceBody(src, (m.index ?? 0) + m[0].length - 1);
    const cls: ParsedClass = { name: m[1], kind: m[2] === "struct" ? "struct" : "interface", extendsNames: [], implementsNames: [], fields: [], methods: [] };
    for (const raw of body.split("\n")) {
      const l = raw.replace(/\/\/.*$/, "").trim();
      if (!l) continue;
      if (cls.kind === "interface") {
        const mm = /^(\w+)\(([^)]*)\)\s*(.*)$/.exec(l);
        if (mm) cls.methods.push(`+ ${mm[1]}(${cleanType(mm[2])})${mm[3] ? `: ${cleanType(mm[3])}` : ""}`);
        else if (/^\w+$/.test(l)) cls.extendsNames.push(l);
      } else if (/^\*?[A-Z]\w*$/.test(l)) cls.extendsNames.push(l.replace("*", "")); // 内嵌结构体 ≈ 组合/继承
      else {
        const mm = /^(\w+)\s+([^`]+?)(?:\s+`.*)?$/.exec(l);
        if (mm) cls.fields.push(`${/^[A-Z]/.test(mm[1]) ? "+" : "-"} ${mm[1]}: ${cleanType(mm[2])}`);
      }
    }
    out.push(cls);
  }
  // 方法接收者: func (r *T) Name(args) ret
  for (const m of src.matchAll(/func\s*\(\s*\w*\s*\*?(\w+)\s*\)\s*(\w+)\s*\(([^)]*)\)\s*([^{\n]*)/g)) {
    const owner = out.find((c) => c.name === m[1]);
    if (owner) owner.methods.push(`${/^[A-Z]/.test(m[2]) ? "+" : "-"} ${m[2]}(${cleanType(m[3])})${m[4].trim() ? `: ${cleanType(m[4])}` : ""}`);
  }
  return out;
}

function parsePython(src: string): ParsedClass[] {
  const out: ParsedClass[] = [];
  const lines = src.split(/\r?\n/);
  for (let i = 0; i < lines.length; i++) {
    const m = /^class\s+(\w+)\s*(?:\(([^)]*)\))?\s*:/.exec(lines[i]);
    if (!m) continue;
    const cls: ParsedClass = { name: m[1], kind: "class", extendsNames: names(m[2]).filter((n) => !["object", "ABC", "Protocol", "Enum"].includes(n)), implementsNames: [], fields: [], methods: [] };
    if (/\b(ABC|Protocol)\b/.test(m[2] ?? "")) cls.kind = "abstract";
    for (let j = i + 1; j < lines.length && (/^\s/.test(lines[j]) || lines[j].trim() === ""); j++) {
      const l = lines[j];
      const d = /^\s+def\s+(\w+)\s*\(([^)]*)\)\s*(?:->\s*([^:]+))?:/.exec(l);
      if (d) {
        const params = d[2].split(",").map((p) => p.trim().split(":")[0].split("=")[0].trim()).filter((p) => p && p !== "self" && p !== "cls");
        const nm = d[1];
        if (nm === "__init__" || !nm.startsWith("__")) cls.methods.push(`${nm.startsWith("_") ? "-" : "+"} ${nm}(${params.join(", ")})${d[3] ? `: ${cleanType(d[3])}` : ""}`);
      }
      const a = /^\s+self\.(\w+)\s*(?::\s*([^=]+?))?\s*=/.exec(l);
      if (a && !cls.fields.some((f) => f.includes(` ${a[1]}`))) cls.fields.push(`${a[1].startsWith("_") ? "-" : "+"} ${a[1]}${a[2] ? `: ${cleanType(a[2])}` : ""}`);
      const f = /^\s{4}(\w+)\s*:\s*([^=]+?)\s*(?:=.*)?$/.exec(l);
      if (f && !/^(def|class|return)$/.test(f[1])) cls.fields.push(`+ ${f[1]}: ${cleanType(f[2])}`);
    }
    out.push(cls);
  }
  return out;
}

export function parseClasses(file: ScannedFile): ParsedClass[] {
  switch (file.ext) {
    case ".ts": case ".tsx": case ".js": case ".jsx": case ".mjs": return parseJsLike(file.content, false);
    case ".java": return parseJsLike(file.content, true);
    case ".go": return parseGo(file.content);
    case ".py": return parsePython(file.content);
    default: return [];
  }
}

export function generateClass(input: GeneratorInput): OfflineResult {
  const all: ParsedClass[] = [];
  const seen = new Set<string>();
  for (const f of input.scan.files) {
    if (f.kind !== "code") continue;
    for (const c of parseClasses(f)) if (!seen.has(c.name)) (seen.add(c.name), all.push(c));
  }
  if (all.length === 0) throw new GeneratorError("No classes, interfaces or structs found in the selection.");

  // 核心类: 关系度数 + 成员数排序, 最多 20 个
  const degree = new Map<string, number>();
  for (const c of all) for (const p of [...c.extendsNames, ...c.implementsNames]) if (seen.has(p)) (degree.set(p, (degree.get(p) ?? 0) + 1), degree.set(c.name, (degree.get(c.name) ?? 0) + 1));
  const ranked = [...all].sort((a, b) => (degree.get(b.name) ?? 0) - (degree.get(a.name) ?? 0) || b.fields.length + b.methods.length - (a.fields.length + a.methods.length));
  const chosen = ranked.slice(0, MAX_CLASSES);
  const keep = new Set(chosen.map((c) => c.name));
  const order = all.filter((c) => keep.has(c.name));

  const ids = new IdAllocator();
  const lines = ["class", `title ${label(input.targetName)} 类图`, ""];
  const stereo: Record<string, string> = { interface: "<<interface>>", abstract: "<<abstract>>", enum: "<<enumeration>>", struct: "<<struct>>" };
  for (const c of order) {
    lines.push(`class ${ids.get(c.name)} {`);
    if (stereo[c.kind]) lines.push(`    ${stereo[c.kind]}`);
    for (const f of c.fields.slice(0, MAX_MEMBERS)) lines.push(`    ${f.replace(/[{}]/g, "")}`);
    for (const m of c.methods.slice(0, MAX_MEMBERS)) lines.push(`    ${m.replace(/[{}]/g, "")}`);
    lines.push("}");
  }
  lines.push("");
  for (const c of order) {
    for (const p of c.extendsNames) if (keep.has(p) && p !== c.name) lines.push(`${ids.get(p)} <|-- ${ids.get(c.name)}`);
    for (const p of c.implementsNames) if (keep.has(p) && p !== c.name) lines.push(`${ids.get(p)} <|.. ${ids.get(c.name)}`);
  }
  const notes = all.length > MAX_CLASSES ? [`Showing the ${MAX_CLASSES} most connected of ${all.length} classes.`] : [];
  return { dsl: lines.join("\n") + "\n", notes };
}
