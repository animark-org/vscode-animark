// er: 离线解析 Prisma schema / SQL DDL / TypeORM + JPA 实体, 生成表结构与主外键基数关系。
import type { GeneratorInput, OfflineResult } from "../types";
import { GeneratorError } from "../types";
import { IdAllocator, label } from "../dsl-util";

interface Column { name: string; type: string; pk: boolean; fk: boolean; uk: boolean }
interface Table { name: string; columns: Column[] }
interface Rel { parent: string; child: string; label: string; oneToOne?: boolean }

const MAX_TABLES = 30;
const tok = (t: string): string => t.replace(/\s+/g, "").replace(/[{}"`,]/g, "").slice(0, 24) || "string";

function parsePrisma(src: string, tables: Table[], rels: Rel[]): void {
  const models = new Map<string, string[]>();
  for (const m of src.matchAll(/^\s*model\s+(\w+)\s*\{([\s\S]*?)^\s*\}/gm)) models.set(m[1], m[2].split("\n"));
  for (const [name, lines] of models) {
    const t: Table = { name, columns: [] };
    for (const raw of lines) {
      const l = raw.replace(/\/\/.*$/, "").trim();
      const f = /^(\w+)\s+(\w+)(\[\])?(\?)?\s*(.*)$/.exec(l);
      if (!f || l.startsWith("@@")) continue;
      const [, fname, ftype, isList, , attrs] = f;
      if (models.has(ftype)) {
        // 关系字段: 持有 fields:[...] 的一侧是外键方 (子表)
        if (/@relation\([^)]*fields:\s*\[/.test(attrs)) rels.push({ parent: ftype, child: name, label: fname, oneToOne: /@unique/.test(attrs) });
        void isList;
        continue;
      }
      t.columns.push({ name: fname, type: tok(ftype), pk: /@id\b/.test(attrs), fk: false, uk: /@unique\b/.test(attrs) });
    }
    tables.push(t);
  }
  // 外键列标注
  for (const r of rels) {
    const src2 = models.get(r.child) ?? [];
    for (const l of src2) {
      const m = /@relation\([^)]*fields:\s*\[([^\]]+)\]/.exec(l);
      if (m && new RegExp(`^\\s*${r.label}\\b`).test(l)) {
        const tbl = tables.find((t) => t.name === r.child);
        for (const fk of m[1].split(",").map((s) => s.trim())) {
          const col = tbl?.columns.find((c) => c.name === fk);
          if (col) col.fk = true;
        }
      }
    }
  }
}

function splitTopLevel(body: string): string[] {
  const parts: string[] = [];
  let depth = 0;
  let cur = "";
  for (const ch of body) {
    if (ch === "(") depth++;
    if (ch === ")") depth--;
    if (ch === "," && depth === 0) (parts.push(cur.trim()), (cur = ""));
    else cur += ch;
  }
  if (cur.trim()) parts.push(cur.trim());
  return parts;
}

function parseSql(src: string, tables: Table[], rels: Rel[]): void {
  const clean = src.replace(/--.*$/gm, "").replace(/\/\*[\s\S]*?\*\//g, "");
  for (const m of clean.matchAll(/create\s+table\s+(?:if\s+not\s+exists\s+)?[`"[]?(?:\w+[`"\]]?\.)?[`"[]?(\w+)[`"\]]?\s*\(/gi)) {
    let depth = 1;
    let i = (m.index ?? 0) + m[0].length;
    const start = i;
    for (; i < clean.length && depth > 0; i++) {
      if (clean[i] === "(") depth++;
      else if (clean[i] === ")") depth--;
    }
    const t: Table = { name: m[1], columns: [] };
    const pkCols = new Set<string>();
    const fkCols = new Set<string>();
    for (const part of splitTopLevel(clean.slice(start, i - 1))) {
      const pkm = /^(?:constraint\s+\S+\s+)?primary\s+key\s*\(([^)]+)\)/i.exec(part);
      if (pkm) {
        pkm[1].split(",").forEach((c) => pkCols.add(c.replace(/[`"\s]/g, "")));
        continue;
      }
      const fkm = /^(?:constraint\s+\S+\s+)?foreign\s+key\s*\(([^)]+)\)\s*references\s+[`"]?(?:\w+\.)?[`"]?(\w+)[`"]?/i.exec(part);
      if (fkm) {
        const col = fkm[1].split(",")[0].replace(/[`"\s]/g, "");
        fkCols.add(col);
        rels.push({ parent: fkm[2], child: t.name, label: col });
        continue;
      }
      if (/^(unique|key|index|constraint|check)\b/i.test(part)) continue;
      const cm = /^[`"[]?(\w+)[`"\]]?\s+([A-Za-z]+(?:\s*\([^)]*\))?)(.*)$/s.exec(part);
      if (!cm) continue;
      const rest = cm[3];
      const col: Column = { name: cm[1], type: tok(cm[2]), pk: /primary\s+key/i.test(rest), fk: false, uk: /\bunique\b/i.test(rest) };
      const inline = /references\s+[`"]?(?:\w+\.)?[`"]?(\w+)[`"]?/i.exec(rest);
      if (inline) {
        col.fk = true;
        rels.push({ parent: inline[1], child: t.name, label: col.name });
      }
      t.columns.push(col);
    }
    for (const c of t.columns) {
      if (pkCols.has(c.name)) c.pk = true;
      if (fkCols.has(c.name)) c.fk = true;
    }
    tables.push(t);
  }
}

/** TypeORM (@Entity / @PrimaryGeneratedColumn / @ManyToOne) 与 JPA (@Entity / @Id / @ManyToOne) */
function parseOrm(src: string, java: boolean, tables: Table[], rels: Rel[]): void {
  for (const m of src.matchAll(/@Entity\b[^\n]*\n(?:\s*@\w+(?:\([^)]*\))?\s*\n)*\s*(?:export\s+)?(?:public\s+)?(?:abstract\s+)?class\s+(\w+)[^{]*\{/g)) {
    let depth = 0;
    let end = (m.index ?? 0) + m[0].length - 1;
    for (let i = end; i < src.length; i++) {
      if (src[i] === "{") depth++;
      else if (src[i] === "}" && --depth === 0) { end = i; break; }
    }
    const body = src.slice((m.index ?? 0) + m[0].length, end);
    const t: Table = { name: m[1], columns: [] };
    let pending: string[] = [];
    for (const raw of body.split("\n")) {
      const l = raw.trim();
      if (l.startsWith("@")) { pending.push(l); continue; }
      const decl = java ? /^(?:(?:private|public|protected)\s+)?([\w<>.]+)\s+(\w+)\s*(?:=.*)?;$/.exec(l) : /^(?:(?:public|private|readonly)\s+)*(\w+)[!?]?\s*:\s*([\w<>\[\]. |]+?)\s*(?:=.*)?;?$/.exec(l);
      if (decl) {
        const [fname, ftype] = java ? [decl[2], decl[1]] : [decl[1], decl[2]];
        const ann = pending.join(" ");
        const rel = /@(ManyToOne|OneToOne)\b/.exec(ann);
        if (rel) {
          const target = /(?:\(\s*\(\)\s*=>\s*|targetEntity\s*=\s*)(\w+)/.exec(ann)?.[1] ?? ftype.replace(/[<>\[\]]/g, "");
          rels.push({ parent: target, child: t.name, label: fname, oneToOne: rel[1] === "OneToOne" });
          t.columns.push({ name: `${fname}_id`, type: "int", pk: false, fk: true, uk: false });
        } else if (!/@(OneToMany|ManyToMany)\b/.test(ann)) {
          t.columns.push({ name: fname, type: tok(ftype), pk: /@(PrimaryGeneratedColumn|PrimaryColumn|Id)\b/.test(ann), fk: false, uk: /unique/.test(ann) });
        }
      }
      pending = [];
    }
    tables.push(t);
  }
}

export function generateEr(input: GeneratorInput): OfflineResult {
  const tables: Table[] = [];
  const rels: Rel[] = [];
  for (const f of input.scan.files) {
    if (f.kind === "prisma") parsePrisma(f.content, tables, rels);
    else if (f.kind === "sql") parseSql(f.content, tables, rels);
    else if (f.kind === "code" && /@Entity\b/.test(f.content)) parseOrm(f.content, f.ext === ".java", tables, rels);
  }
  const uniq = new Map<string, Table>();
  for (const t of tables) if (!uniq.has(t.name)) uniq.set(t.name, t);
  if (uniq.size === 0) throw new GeneratorError("No tables or entities found (.prisma, .sql with CREATE TABLE, or @Entity classes).");

  const degree = new Map<string, number>();
  for (const r of rels) (degree.set(r.parent, (degree.get(r.parent) ?? 0) + 1), degree.set(r.child, (degree.get(r.child) ?? 0) + 1));
  const chosen = [...uniq.values()].sort((a, b) => (degree.get(b.name) ?? 0) - (degree.get(a.name) ?? 0)).slice(0, MAX_TABLES);
  const keep = new Set(chosen.map((t) => t.name));
  const ordered = [...uniq.values()].filter((t) => keep.has(t.name));

  const ids = new IdAllocator();
  const lines = ["er", `title ${label(input.targetName)} 数据模型`, ""];
  for (const t of ordered) {
    lines.push(`node ${ids.get(t.name)} : ${label(t.name)} {`);
    const cols = t.columns.length ? t.columns : [{ name: "id", type: "string", pk: true, fk: false, uk: false }];
    for (const c of cols.slice(0, 14)) lines.push(`    ${c.type} ${c.name.replace(/[^\w]/g, "_")}${c.pk ? " PK" : ""}${c.fk ? " FK" : ""}${c.uk && !c.pk ? " UK" : ""}`);
    lines.push("}");
  }
  lines.push("");
  const seen = new Set<string>();
  for (const r of rels) {
    if (!keep.has(r.parent) || !keep.has(r.child) || r.parent === r.child) continue;
    const key = `${r.parent}>${r.child}>${r.label}`;
    if (seen.has(key)) continue;
    seen.add(key);
    lines.push(`${ids.get(r.parent)} ||--${r.oneToOne ? "||" : "o<"} ${ids.get(r.child)} : ${label(r.label, 24)}`);
  }
  return { dsl: lines.join("\n") + "\n", notes: uniq.size > MAX_TABLES ? [`Showing ${MAX_TABLES} of ${uniq.size} tables.`] : [] };
}
