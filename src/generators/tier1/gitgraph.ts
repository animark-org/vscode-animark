// gitGraph: 安全调用 `git log` 还原分支分叉 / 合并 / Tag 历史。
import { execFile } from "node:child_process";
import path from "node:path";
import type { GeneratorInput, GitRunner, OfflineResult } from "../types";
import { GeneratorError } from "../types";

export const GIT_TIMEOUT_MS = 5000;
export const GIT_LOG_LIMIT = 35;

export const defaultGitRunner: GitRunner = (args, cwd) =>
  new Promise((resolve, reject) => {
    execFile("git", args, { cwd, timeout: GIT_TIMEOUT_MS, maxBuffer: 4 * 1024 * 1024, windowsHide: true }, (err, stdout, stderr) => {
      if (err) reject(Object.assign(new Error(String(stderr || err.message)), { code: (err as NodeJS.ErrnoException).code }));
      else resolve(stdout);
    });
  });

interface Commit { hash: string; parents: string[]; refs: string[]; subject: string }

export function parseGitLog(out: string): Commit[] {
  return out.split("\n").filter(Boolean).map((l) => {
    const [hash, parents, refs, ...subj] = l.split("|");
    return { hash, parents: parents ? parents.split(" ").filter(Boolean) : [], refs: refs ? refs.split(",").map((r) => r.trim()).filter(Boolean) : [], subject: subj.join("|") };
  });
}

const q = (s: string): string => s.replace(/["\\\n\r]/g, " ").replace(/\s+/g, " ").trim().slice(0, 40) || "commit";
const branchName = (s: string): string => s.replace(/[^\w/.-]+/g, "-").replace(/^-+|-+$/g, "") || "branch";

/** 提交列表 (新→旧) → gitGraph DSL */
export function buildGitGraph(commitsNewestFirst: Commit[], title: string): string {
  const commits = [...commitsNewestFirst].reverse(); // 旧 → 新
  const byHash = new Map(commits.map((c) => [c.hash, c]));
  const branchOf = new Map<string, string>();

  // 分支尖端: 本地分支优先 (去掉 origin/ 前缀), HEAD 所在分支其次
  const tips: Array<{ name: string; hash: string }> = [];
  for (const c of commitsNewestFirst) {
    for (const r of c.refs) {
      if (r.startsWith("tag:")) continue;
      const name = r.replace(/^HEAD -> /, "").replace(/^origin\//, "");
      if (name === "HEAD" || name.endsWith("/HEAD")) continue;
      if (!tips.some((t) => t.name === name)) tips.push({ name, hash: c.hash });
    }
  }
  const trunkRank = (n: string): number => (/^(main|master|trunk)$/.test(n) ? 0 : /^(develop|dev)$/.test(n) ? 1 : 2);
  tips.sort((a, b) => trunkRank(a.name) - trunkRank(b.name));
  for (const t of tips) {
    let cur: Commit | undefined = byHash.get(t.hash);
    while (cur && !branchOf.has(cur.hash)) {
      branchOf.set(cur.hash, t.name);
      cur = byHash.get(cur.parents[0]);
    }
  }
  const trunk = branchOf.get(commits[0].hash) ?? "main";
  for (const c of commits) if (!branchOf.has(c.hash)) branchOf.set(c.hash, trunk);

  const display = new Map<string, string>(); // 原分支名 → 图中分支名 (最老提交所在分支叫 main)
  display.set(trunk, "main");
  const nameOf = (b: string): string => {
    if (!display.has(b)) {
      let n = branchName(b);
      if (n.toLowerCase() === "main") n = `${n}-2`;
      display.set(b, n);
    }
    return display.get(b)!;
  };

  const lines = ["gitGraph", `title ${q(title)} Git 历史`, ""];
  const created = new Set<string>(["main"]);
  const usedIds = new Set<string>();
  let current = "main";
  const checkout = (b: string): void => {
    if (current !== b) (lines.push(`checkout ${b}`), (current = b));
  };
  for (const c of commits) {
    const b = nameOf(branchOf.get(c.hash)!);
    const tag = c.refs.find((r) => r.startsWith("tag:"))?.replace(/^tag:\s*/, "");
    let id = q(c.subject);
    if (usedIds.has(id)) id = `${id} ${c.hash.slice(0, 6)}`.slice(0, 48);
    usedIds.add(id);
    if (!created.has(b)) {
      const parentBranch = byHash.has(c.parents[0]) ? nameOf(branchOf.get(c.parents[0])!) : "main";
      checkout(created.has(parentBranch) ? parentBranch : "main");
      lines.push(`branch ${b}`);
      created.add(b);
    }
    checkout(b);
    const second = c.parents[1] ? byHash.get(c.parents[1]) : undefined;
    const secondBranch = second ? nameOf(branchOf.get(second.hash)!) : undefined;
    if (secondBranch && secondBranch !== b && created.has(secondBranch)) {
      lines.push(`merge ${secondBranch} id: "${id}"${tag ? ` tag: "${q(tag)}"` : ""}`);
    } else {
      lines.push(`commit id: "${id}"${tag ? ` tag: "${q(tag)}"` : ""}`);
    }
  }
  return lines.join("\n") + "\n";
}

export async function generateGitGraph(input: GeneratorInput): Promise<OfflineResult> {
  const run = input.runGit ?? defaultGitRunner;
  const { scan } = input;
  const cwd = scan.selected.length === 1 && scan.hasDirectory ? scan.selected[0] : scan.root;
  const paths = scan.selected.map((p) => path.resolve(p));
  let out: string;
  try {
    out = await run(
      ["log", "--all", "--topo-order", "--parents", "--decorate=short", "--pretty=format:%H|%P|%D|%s", "-n", String(GIT_LOG_LIMIT), "--", ...paths],
      cwd,
    );
  } catch (e) {
    const err = e as { code?: string | number; message?: string };
    if (err.code === "ENOENT") throw new GeneratorError("git was not found on PATH. Install git to generate a Git graph.");
    if (/not a git repository/i.test(err.message ?? "")) throw new GeneratorError("The selection is not inside a Git repository.");
    if (/timed out|ETIMEDOUT|killed/i.test(err.message ?? "") || err.code === "ETIMEDOUT") throw new GeneratorError("git log timed out after 5 seconds.");
    throw new GeneratorError(`git log failed: ${(err.message ?? "").split("\n")[0]}`);
  }
  const commits = parseGitLog(out);
  if (commits.length === 0) throw new GeneratorError("No commits found for the selected paths.");
  return { dsl: buildGitGraph(commits, input.targetName), notes: commits.length >= GIT_LOG_LIMIT ? [`Showing the latest ${GIT_LOG_LIMIT} commits.`] : [] };
}
