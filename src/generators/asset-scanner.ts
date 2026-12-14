// 安全资产扫描器: 递归遍历用户选中的路径, 忽略产物目录, 限制文件数与单文件体积, 并给每个文件打上特征类型。
import { promises as fsp } from "node:fs";
import path from "node:path";
import type { FileKind, Fingerprint, ScanResult, ScannedFile } from "./types";
import { toPosix } from "./dsl-util";

export const MAX_FILES = 150;
export const MAX_FILE_BYTES = 512 * 1024;
export const IGNORED_DIRS = new Set([
  "node_modules", ".git", "dist", "build", "coverage", ".next", ".turbo", "vendor", "out", "target", ".idea", ".vscode",
  "__pycache__", ".venv", "venv", ".gradle", ".terraform", ".cache", ".nuxt", ".svelte-kit", "bin", "obj",
]);

const TEXT_EXTS = new Set([
  ".ts", ".tsx", ".js", ".jsx", ".mjs", ".cjs", ".java", ".go", ".py", ".prisma", ".sql", ".yml", ".yaml", ".tf",
  ".json", ".md", ".mdx", ".csv", ".toml", ".xml", ".mod", ".kt", ".rs", ".txt",
]);
const CODE_EXTS = new Set([".ts", ".tsx", ".js", ".jsx", ".mjs", ".cjs", ".java", ".go", ".py"]);

const MANIFESTS = new Set(["package.json", "go.mod", "pom.xml", "cargo.toml"]);

export function classifyFile(rel: string, content: string): FileKind {
  const base = path.posix.basename(rel).toLowerCase();
  const ext = path.posix.extname(base);
  if (/^dockerfile(\.|$)/.test(base) || base.endsWith(".dockerfile")) return "dockerfile";
  if (MANIFESTS.has(base)) return "manifest";
  if (/^docker-compose.*\.ya?ml$/.test(base) || /^compose(\.[\w-]+)?\.ya?ml$/.test(base)) return "compose";
  if (ext === ".tf") return "terraform";
  if (ext === ".prisma") return "prisma";
  if (ext === ".sql") return "sql";
  if (/(^|\/)\.github\/workflows\/[^/]+\.ya?ml$/.test(rel) || base === ".gitlab-ci.yml" || base === ".gitlab-ci.yaml") return "ci";
  if (ext === ".yml" || ext === ".yaml") {
    return /^apiVersion:/m.test(content) && /^kind:/m.test(content) ? "k8s" : "yaml";
  }
  if (ext === ".json") {
    return /"spans"|"resourceSpans"|"traceID"|"traceId"/.test(content) ? "trace" : "json";
  }
  if (ext === ".md" || ext === ".mdx") return /^changelog/i.test(base) ? "changelog" : "markdown";
  if (ext === ".csv") return "csv";
  if (CODE_EXTS.has(ext)) return "code";
  return "other";
}

function isTextCandidate(name: string): boolean {
  const lower = name.toLowerCase();
  return TEXT_EXTS.has(path.extname(lower)) || /^dockerfile/.test(lower) || lower.endsWith(".dockerfile");
}

async function exists(p: string): Promise<boolean> {
  try {
    await fsp.stat(p);
    return true;
  } catch {
    return false;
  }
}

async function findGitRoot(start: string): Promise<boolean> {
  let dir = start;
  for (let i = 0; i < 40; i++) {
    if (await exists(path.join(dir, ".git"))) return true;
    const up = path.dirname(dir);
    if (up === dir) return false;
    dir = up;
  }
  return false;
}

function commonRoot(paths: string[], dirs: Set<string>): string {
  const parts = paths.map((p) => (dirs.has(p) ? p : path.dirname(p)).split(path.sep));
  let common = parts[0];
  for (const p of parts.slice(1)) {
    let i = 0;
    while (i < common.length && i < p.length && common[i] === p[i]) i++;
    common = common.slice(0, i);
  }
  return common.join(path.sep) || path.sep;
}

export async function scanPaths(selected: string[]): Promise<ScanResult> {
  const abs = [...new Set(selected.map((p) => path.resolve(p)))];
  const dirs = new Set<string>();
  const candidates: string[] = [];
  const skipped: string[] = [];
  let truncated = false;

  async function walk(dir: string): Promise<void> {
    let entries: import("node:fs").Dirent[];
    try {
      entries = await fsp.readdir(dir, { withFileTypes: true });
    } catch {
      return;
    }
    entries.sort((a, b) => a.name.localeCompare(b.name));
    for (const e of entries) {
      if (candidates.length >= MAX_FILES) {
        truncated = true;
        return;
      }
      const full = path.join(dir, e.name);
      if (e.isDirectory()) {
        if (!IGNORED_DIRS.has(e.name)) await walk(full);
      } else if (e.isFile() && isTextCandidate(e.name)) candidates.push(full);
    }
  }

  for (const p of abs) {
    let st;
    try {
      st = await fsp.stat(p);
    } catch {
      continue;
    }
    if (st.isDirectory()) {
      dirs.add(p);
      await walk(p);
    } else if (st.isFile() && isTextCandidate(path.basename(p))) {
      if (candidates.length >= MAX_FILES) truncated = true;
      else candidates.push(p);
    }
  }

  const uniq = [...new Set(candidates)];
  const root = commonRoot(abs.length ? abs : [process.cwd()], dirs);
  const files: ScannedFile[] = [];
  for (const f of uniq) {
    let st;
    try {
      st = await fsp.stat(f);
    } catch {
      continue;
    }
    if (st.size > MAX_FILE_BYTES) {
      skipped.push(toPosix(path.relative(root, f)));
      continue;
    }
    let content: string;
    try {
      content = await fsp.readFile(f, "utf8");
    } catch {
      continue;
    }
    if (content.includes("\u0000")) continue; // 二进制
    const rel = toPosix(path.relative(root, f));
    files.push({ rel, abs: f, ext: path.extname(f).toLowerCase(), base: path.basename(f), size: st.size, kind: classifyFile(rel, content), content });
  }
  files.sort((a, b) => a.rel.localeCompare(b.rel));
  return { files, truncated, skipped, root, selected: abs, inGit: await findGitRoot(root), hasDirectory: dirs.size > 0 };
}

const ALL_KINDS: FileKind[] = ["code", "prisma", "sql", "compose", "k8s", "dockerfile", "terraform", "ci", "manifest", "trace", "markdown", "csv", "json", "yaml", "changelog", "other"];

export function fingerprint(scan: ScanResult): Fingerprint {
  const counts = Object.fromEntries(ALL_KINDS.map((k) => [k, 0])) as Record<FileKind, number>;
  const exts: Record<string, number> = {};
  for (const f of scan.files) {
    counts[f.kind]++;
    if (f.ext) exts[f.ext] = (exts[f.ext] ?? 0) + 1;
  }
  return { counts, exts, inGit: scan.inGit, hasDirectory: scan.hasDirectory, total: scan.files.length };
}
