// 受控代码上下文压缩器: 把选中代码压缩成紧凑的架构摘要 (目录树 / 导出签名 / 路由 / 调用点 / 状态枚举 / DB·MQ 操作), ≈12,000 字符以内。
import type { ScannedFile, ScanResult } from "../types";

export const MAX_CONTEXT_CHARS = 12_000;

const ROUTE = [
  /\b(?:app|router|server|api)\.(get|post|put|patch|delete|all|use)\(\s*['"`]([^'"`]+)['"`]/g,
  /@(Get|Post|Put|Patch|Delete|Request)Mapping\(\s*(?:value\s*=\s*)?['"]([^'"]*)['"]/g,
  /@(Get|Post|Put|Patch|Delete)\(\s*['"`]([^'"`]*)['"`]/g,
  /\b(?:http\.HandleFunc|r\.(?:GET|POST|PUT|DELETE)|e\.(?:GET|POST|PUT|DELETE))\(\s*"([^"]+)"/g,
  /@(?:app|router|bp)\.(get|post|put|delete|route)\(\s*['"]([^'"]+)['"]/g,
];
const DB_MQ = /\b(prisma\.\w+\.\w+|(?:db|knex|sequelize|repo\w*|repository)\.\w+\(|SELECT\s|INSERT\s+INTO|UPDATE\s+\w+\s+SET|DELETE\s+FROM|redis\.\w+|kafka\.\w+|producer\.send|consumer\.\w+|channel\.(?:publish|consume|sendToQueue)|sqs\.\w+|sns\.\w+|\.publish\(|\.emit\()/gi;
const ENUM = /(?:enum\s+(\w+)\s*\{([^}]*)\}|type\s+(\w*(?:State|Status)\w*)\s*=\s*((?:\s*\|?\s*['"][\w-]+['"])+))/g;
const SIG = [
  /^\s*export\s+(?:default\s+)?(?:async\s+)?(?:abstract\s+)?(?:class|interface|function|const|enum|type)\s+\w+[^{=\n]*/gm,
  /^\s*(?:public\s+)?(?:class|interface)\s+\w+[^{\n]*/gm,
  /^func\s+(?:\([^)]*\)\s*)?[A-Z]\w*\([^)]*\)[^{\n]*/gm,
  /^(?:async\s+)?def\s+[a-z]\w*\([^)]*\)[^:\n]*/gm,
  /^class\s+\w+[^:\n]*/gm,
];

function uniq<T>(a: T[]): T[] {
  return [...new Set(a)];
}

function dirTree(files: ScannedFile[]): string {
  const dirs = new Map<string, number>();
  for (const f of files) {
    const d = f.rel.split("/").slice(0, -1).slice(0, 3).join("/") || ".";
    dirs.set(d, (dirs.get(d) ?? 0) + 1);
  }
  return [...dirs].slice(0, 40).map(([d, n]) => `${d}/ (${n})`).join("\n");
}

export function summarizeContext(scan: ScanResult, budget = MAX_CONTEXT_CHARS): string {
  // 重要文件优先 (含类 / 路由 / 枚举 / DB·MQ 操作 / 被引用多的文件), 避免预算被琐碎文件占满
  const inbound = new Map<string, number>();
  for (const f of scan.files) for (const m of f.content.matchAll(/(?:from\s+|require\(\s*)['"]\.[^'"]*?([\w-]+)['"]/g)) inbound.set(m[1], (inbound.get(m[1]) ?? 0) + 1);
  const importance = (f: ScannedFile): number => {
    const stem = f.base.replace(/\.[^.]+$/, "");
    return (f.content.match(/\b(?:class|interface)\s+\w+/g)?.length ?? 0) * 3 + ROUTE.reduce((n, re) => n + (f.content.match(re)?.length ?? 0), 0) * 2 + (f.content.match(ENUM)?.length ?? 0) * 2 + (f.content.match(DB_MQ)?.length ?? 0) + (inbound.get(stem) ?? 0);
  };
  const code = scan.files.filter((f) => f.kind === "code").sort((a, b) => importance(b) - importance(a) || a.rel.localeCompare(b.rel));
  const other = scan.files.filter((f) => f.kind !== "code" && f.kind !== "other");
  const sections: Array<{ title: string; body: string; cap: number }> = [];

  sections.push({ title: "DIRECTORY TREE", body: dirTree(scan.files), cap: 1200 });

  const sigs = code.map((f) => `# ${f.rel}\n${uniq(SIG.flatMap((re) => [...f.content.matchAll(re)].map((m) => m[0].trim().replace(/\s+/g, " ").slice(0, 110)))).slice(0, 14).join("\n")}`).filter((s) => s.includes("\n"));
  sections.push({ title: "EXPORTED CLASSES / FUNCTIONS", body: sigs.join("\n"), cap: 4500 });

  const routes = code.flatMap((f) => ROUTE.flatMap((re) => [...f.content.matchAll(re)].map((m) => `${(m[2] ? m[1] : "ROUTE").toUpperCase()} ${m[2] ?? m[1]}  (${f.rel})`)));
  sections.push({ title: "ROUTES / ENDPOINTS", body: uniq(routes).slice(0, 40).join("\n"), cap: 1500 });

  const calls = code.map((f) => {
    const imports = uniq([...f.content.matchAll(/(?:from\s+|require\(\s*)['"](\.[^'"]+)['"]/g)].map((m) => m[1])).slice(0, 8);
    return imports.length ? `${f.rel} -> ${imports.join(", ")}` : "";
  }).filter(Boolean);
  sections.push({ title: "CROSS-FILE DEPENDENCIES", body: calls.slice(0, 40).join("\n"), cap: 1800 });

  const enums = code.flatMap((f) => [...f.content.matchAll(ENUM)].map((m) => `${m[1] ?? m[3]}: ${(m[2] ?? m[4]).replace(/\s+/g, " ").trim().slice(0, 140)}  (${f.rel})`));
  sections.push({ title: "STATE ENUMS", body: uniq(enums).slice(0, 20).join("\n"), cap: 1200 });

  const io = code.flatMap((f) => uniq([...f.content.matchAll(DB_MQ)].map((m) => m[0].trim().slice(0, 40))).slice(0, 5).map((x) => `${f.rel}: ${x}`));
  sections.push({ title: "DB / MQ / CACHE OPERATIONS", body: io.slice(0, 40).join("\n"), cap: 1500 });

  sections.push({ title: "CONFIG / DOCS", body: other.slice(0, 12).map((f) => `# ${f.rel}\n${f.content.slice(0, 300).replace(/\s+\n/g, "\n")}`).join("\n"), cap: 1800 });

  const out: string[] = [];
  let used = 0;
  for (const s of sections) {
    if (!s.body.trim()) continue;
    const room = Math.min(s.cap, budget - used - s.title.length - 8);
    if (room < 80) continue;
    const body = s.body.length > room ? s.body.slice(0, room - 1) + "…" : s.body;
    const block = `## ${s.title}\n${body}`;
    out.push(block);
    used += block.length + 2;
  }
  return out.join("\n\n").slice(0, budget);
}
