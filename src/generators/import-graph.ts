// 代码文件之间的 import 依赖解析 (TS/JS 相对路径、Python 相对 import、Java 全限定名), 供 package / chord 复用。
import path from "node:path";
import type { ScannedFile } from "./types";

const JS_EXTS = [".ts", ".tsx", ".js", ".jsx", ".mjs", ".cjs"];

export function importSpecifiers(f: ScannedFile): string[] {
  const out: string[] = [];
  const c = f.content;
  if ([".ts", ".tsx", ".js", ".jsx", ".mjs", ".cjs"].includes(f.ext)) {
    for (const m of c.matchAll(/(?:import|export)\s[^'"`;]*?from\s*['"]([^'"]+)['"]/g)) out.push(m[1]);
    for (const m of c.matchAll(/(?:^|[^\w.])import\s*['"]([^'"]+)['"]/gm)) out.push(m[1]);
    for (const m of c.matchAll(/(?:require|import)\(\s*['"]([^'"]+)['"]\s*\)/g)) out.push(m[1]);
  } else if (f.ext === ".py") {
    for (const m of c.matchAll(/^\s*from\s+(\.+[\w.]*)\s+import\s+/gm)) out.push(m[1]);
    for (const m of c.matchAll(/^\s*(?:from|import)\s+([A-Za-z_][\w.]*)/gm)) out.push(m[1]);
  } else if (f.ext === ".java") {
    for (const m of c.matchAll(/^\s*import\s+(?:static\s+)?([\w.]+?)(?:\.\*)?\s*;/gm)) out.push(m[1]);
  }
  return out;
}

/** 将 import 解析为已扫描文件集合里的 rel 路径; 外部包返回 undefined */
export function resolveImport(from: ScannedFile, spec: string, byRel: ReadonlySet<string>): string | undefined {
  const dir = path.posix.dirname(from.rel);
  if ([".ts", ".tsx", ".js", ".jsx", ".mjs", ".cjs"].includes(from.ext)) {
    if (!spec.startsWith(".")) return undefined;
    const base = path.posix.normalize(path.posix.join(dir, spec));
    const stripped = base.replace(/\.(?:js|jsx|mjs|cjs)$/, "");
    const tries = [base, ...JS_EXTS.map((e) => base + e), ...JS_EXTS.map((e) => stripped + e), ...JS_EXTS.map((e) => `${base}/index${e}`)];
    return tries.find((t) => byRel.has(t));
  }
  if (from.ext === ".py") {
    const m = /^(\.+)([\w.]*)$/.exec(spec);
    if (m) {
      let d = dir;
      for (let i = 1; i < m[1].length; i++) d = path.posix.dirname(d);
      const tail = m[2].replace(/\./g, "/");
      const base = tail ? path.posix.join(d, tail) : d;
      return [`${base}.py`, `${base}/__init__.py`].find((t) => byRel.has(t));
    }
    const tail = spec.replace(/\./g, "/");
    return [...byRel].find((r) => r.endsWith(`${tail}.py`) || r.endsWith(`${tail}/__init__.py`));
  }
  if (from.ext === ".java") {
    const tail = spec.replace(/\./g, "/") + ".java";
    return [...byRel].find((r) => r === tail || r.endsWith("/" + tail));
  }
  return undefined;
}

export interface ImportEdge {
  from: string;
  to: string;
}

/** 文件级 import 边 (已去重, 排除自引用) */
export function buildImportEdges(files: readonly ScannedFile[]): ImportEdge[] {
  const code = files.filter((f) => f.kind === "code");
  const rels = new Set(code.map((f) => f.rel));
  const seen = new Set<string>();
  const out: ImportEdge[] = [];
  for (const f of code) {
    for (const spec of importSpecifiers(f)) {
      const to = resolveImport(f, spec, rels);
      if (!to || to === f.rel) continue;
      const k = `${f.rel}\u0000${to}`;
      if (seen.has(k)) continue;
      seen.add(k);
      out.push({ from: f.rel, to });
    }
  }
  return out;
}
