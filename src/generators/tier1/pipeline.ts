// pipeline: 解析 GitHub Actions workflow / GitLab CI, 提取 jobs / stages、并行节点与 needs 依赖连线。
import { parse } from "yaml";
import type { GeneratorInput, OfflineResult } from "../types";
import { GeneratorError } from "../types";
import { selectMainPath, PARTICLES } from "../main-path";
import { IdAllocator, label } from "../dsl-util";

type Obj = Record<string, unknown>;
const isObj = (v: unknown): v is Obj => typeof v === "object" && v !== null && !Array.isArray(v);
const strs = (v: unknown): string[] => (Array.isArray(v) ? v.map((x) => (isObj(x) ? String(x.job ?? "") : String(x))).filter(Boolean) : typeof v === "string" ? [v] : []);

interface Job { key: string; name: string; needs: string[]; stage?: string }

function githubJobs(content: string): Job[] {
  let doc: unknown;
  try { doc = parse(content); } catch { return []; }
  if (!isObj(doc) || !isObj(doc.jobs)) return [];
  return Object.entries(doc.jobs).map(([key, raw]) => {
    const j = isObj(raw) ? raw : {};
    return { key, name: typeof j.name === "string" ? j.name : key, needs: strs(j.needs) };
  });
}

const GITLAB_RESERVED = new Set(["stages", "variables", "default", "include", "workflow", "image", "services", "cache", "before_script", "after_script"]);

function gitlabJobs(content: string): Job[] {
  let doc: unknown;
  try { doc = parse(content); } catch { return []; }
  if (!isObj(doc)) return [];
  const stages = strs(doc.stages).length ? strs(doc.stages) : ["build", "test", "deploy"];
  const jobs: Job[] = [];
  for (const [key, raw] of Object.entries(doc)) {
    if (GITLAB_RESERVED.has(key) || key.startsWith(".") || !isObj(raw)) continue;
    jobs.push({ key, name: key, needs: strs(raw.needs), stage: typeof raw.stage === "string" ? raw.stage : "test" });
  }
  // 无显式 needs 的作业依赖上一个 stage 的全部作业
  for (const j of jobs) {
    if (j.needs.length === 0 && j.stage) {
      const i = stages.indexOf(j.stage);
      if (i > 0) {
        for (let k = i - 1; k >= 0; k--) {
          const prev = jobs.filter((x) => x.stage === stages[k]);
          if (prev.length) { j.needs = prev.map((p) => p.key); break; }
        }
      }
    }
  }
  return jobs;
}

export function generatePipeline(input: GeneratorInput): OfflineResult {
  const ids = new IdAllocator();
  const lines = ["pipeline", `title ${label(input.targetName)} CI/CD 流水线`, ""];
  const edges: Array<{ text: string; weight: number }> = [];
  let count = 0;
  const notes: string[] = [];
  for (const f of input.scan.files) {
    if (f.kind !== "ci") continue;
    const gl = f.base.startsWith(".gitlab-ci");
    const jobs = gl ? gitlabJobs(f.content) : githubJobs(f.content);
    if (jobs.length === 0) continue;
    const ns = gl ? "gl" : f.base.replace(/\.ya?ml$/, "");
    const byKey = new Map(jobs.map((j) => [j.key, j]));
    const layer = new Map<string, number>();
    const depth = (k: string, stack: Set<string>): number => {
      if (layer.has(k)) return layer.get(k)!;
      if (stack.has(k)) return 1;
      stack.add(k);
      const j = byKey.get(k);
      const d = 1 + Math.max(0, ...(j?.needs ?? []).filter((n) => byKey.has(n)).map((n) => depth(n, stack)));
      stack.delete(k);
      layer.set(k, d);
      return d;
    };
    // 最长依赖链 (关键路径) 上的连线最重要; 其余按目标 job 的深度
    const succ = new Map<string, string[]>();
    for (const j of jobs) for (const n of j.needs) if (byKey.has(n)) succ.set(n, [...(succ.get(n) ?? []), j.key]);
    const heights = new Map<string, number>();
    const height = (k: string, stack: Set<string>): number => {
      if (heights.has(k)) return heights.get(k)!;
      if (stack.has(k)) return 1;
      stack.add(k);
      const h = 1 + Math.max(0, ...(succ.get(k) ?? []).map((x) => height(x, stack)));
      stack.delete(k);
      heights.set(k, h);
      return h;
    };
    const longest = Math.max(...jobs.map((j) => depth(j.key, new Set())));
    const onLongest = (k: string): boolean => depth(k, new Set()) + height(k, new Set()) - 1 === longest;
    const multi = input.scan.files.filter((x) => x.kind === "ci").length > 1;
    for (const j of jobs) {
      count++;
      const id = ids.get(`${ns}:${j.key}`, multi ? `${ns}_${j.key}` : j.key);
      lines.push(`node ${id} : ${label(multi ? `${ns} / ${j.name}` : j.name)} { layer: ${depth(j.key, new Set())}${j.stage ? "" : ""} }`);
    }
    for (const j of jobs) for (const n of j.needs) if (byKey.has(n)) edges.push({ text: `${ids.get(`${ns}:${n}`)} -> ${ids.get(`${ns}:${j.key}`)}${gl ? "" : " : needs"}`, weight: depth(j.key, new Set()) + (onLongest(n) && onLongest(j.key) ? 1000 : 0) });
  }
  if (count === 0) throw new GeneratorError("No GitHub Actions workflow or .gitlab-ci.yml jobs found in the selection.");
  const main = selectMainPath(edges, (e) => e.weight);
  return { dsl: [...lines, "", ...edges.map((e) => e.text + (main.has(e) ? PARTICLES : ""))].join("\n") + "\n", notes };
}
