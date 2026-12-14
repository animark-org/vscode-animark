// 28 种生成器的注册表: 元数据 (梯队 / 模式 / 推荐权重) + 离线实现入口。
import type { Fingerprint, GeneratorId, GeneratorInput, GeneratorMeta, OfflineResult } from "./types";
import { generateClass } from "./tier1/class";
import { generateEr } from "./tier1/er";
import { generatePackage } from "./tier1/package";
import { generateDependency } from "./tier1/dependency";
import { generateChord } from "./tier1/chord";
import { generateTree } from "./tier1/tree";
import { generateGitGraph } from "./tier1/gitgraph";
import { generateDeployment } from "./tier1/deployment";
import { generateArchitecture } from "./tier1/architecture";
import { generatePipeline } from "./tier1/pipeline";
import { generateTraceOffline } from "./tier2/trace-json";
import { generateSankey } from "./tier3/sankey";
import { generateQuadrant } from "./tier3/quadrant";
import { generateUseCase } from "./tier3/usecase";
import { generateRequirement } from "./tier3/requirement";
import { generateGantt } from "./tier3/gantt";
import { generateTimeline } from "./tier3/timeline";
import { generateKanban } from "./tier3/kanban";
import { generateWbs } from "./tier3/wbs";

const c = (fp: Fingerprint, k: keyof Fingerprint["counts"]): number => fp.counts[k];
const code = (fp: Fingerprint): number => c(fp, "code");
const docs = (fp: Fingerprint): number => c(fp, "markdown") + c(fp, "changelog");
const data = (fp: Fingerprint): number => c(fp, "csv") + c(fp, "json");

export const GENERATORS: readonly GeneratorMeta[] = [
  { id: "class", label: "Class Diagram", tier: 1, mode: "offline", score: (f) => (code(f) > 0 ? 40 + Math.min(code(f), 20) : 0) },
  { id: "er", label: "ER Diagram", tier: 1, mode: "offline", score: (f) => (c(f, "prisma") + c(f, "sql") > 0 ? 110 : 0) },
  { id: "package", label: "Package Diagram", tier: 1, mode: "offline", score: (f) => (code(f) >= 3 && f.hasDirectory ? 50 : 0) },
  { id: "dependency", label: "Dependency Graph", tier: 1, mode: "offline", score: (f) => (c(f, "manifest") > 0 ? 80 : 0) },
  { id: "chord", label: "Chord (Module Coupling)", tier: 1, mode: "offline", score: (f) => (code(f) >= 3 && f.hasDirectory ? 45 : 0) },
  { id: "tree", label: "Tree Diagram", tier: 1, mode: "offline", score: (f) => (f.hasDirectory ? 30 : 0) },
  { id: "gitgraph", label: "Git Graph", tier: 1, mode: "offline", score: (f) => (f.inGit ? 35 : 0) },
  { id: "deployment", label: "Deployment Diagram", tier: 1, mode: "offline", score: (f) => (c(f, "compose") + c(f, "k8s") + c(f, "dockerfile") > 0 ? 100 : 0) },
  { id: "architecture", label: "Cloud Architecture", tier: 1, mode: "offline", score: (f) => (c(f, "terraform") > 0 ? 105 : 0) },
  { id: "pipeline", label: "CI/CD Pipeline", tier: 1, mode: "offline", score: (f) => (c(f, "ci") > 0 ? 100 : 0) },

  { id: "tracing", label: "Trace Waterfall", tier: 2, mode: "hybrid", score: (f) => (c(f, "trace") > 0 ? 130 : code(f) > 0 ? 22 : 0) },
  { id: "sequence", label: "Sequence Diagram", tier: 2, mode: "ai", score: (f) => (code(f) > 0 ? 38 : 0) },
  { id: "flowchart", label: "Flowchart", tier: 2, mode: "ai", score: (f) => (code(f) > 0 ? 34 : 0) },
  { id: "decision", label: "Decision Tree", tier: 2, mode: "ai", score: (f) => (code(f) > 0 ? 24 : 0) },
  { id: "state", label: "State Machine", tier: 2, mode: "ai", score: (f) => (code(f) > 0 ? 26 : 0) },
  { id: "c4", label: "C4 Model", tier: 2, mode: "ai", score: (f) => (code(f) >= 3 ? 33 : 0) },
  { id: "component", label: "Component Diagram", tier: 2, mode: "ai", score: (f) => (code(f) >= 3 ? 31 : 0) },
  { id: "contextmap", label: "DDD Context Map", tier: 2, mode: "ai", score: (f) => (code(f) >= 5 && f.hasDirectory ? 28 : 0) },
  { id: "lineage", label: "Data Lineage", tier: 2, mode: "ai", score: (f) => (code(f) > 0 && c(f, "sql") > 0 ? 36 : code(f) > 0 ? 18 : 0) },
  { id: "blastradius", label: "Blast Radius", tier: 2, mode: "ai", score: (f) => (code(f) >= 3 ? 20 : 0) },

  { id: "sankey", label: "Sankey Diagram", tier: 3, mode: "offline", score: (f) => (data(f) > 0 ? 62 : 0) },
  { id: "quadrant", label: "Quadrant Chart", tier: 3, mode: "offline", score: (f) => (data(f) > 0 ? 58 : 0) },
  { id: "usecase", label: "Use Case Diagram", tier: 3, mode: "offline", score: (f) => (docs(f) > 0 ? 40 : 0) },
  { id: "requirement", label: "Requirement Diagram", tier: 3, mode: "offline", score: (f) => (docs(f) > 0 ? 42 : 0) },
  { id: "gantt", label: "Gantt Chart", tier: 3, mode: "offline", score: (f) => (docs(f) > 0 ? 41 : 0) },
  { id: "timeline", label: "Timeline", tier: 3, mode: "offline", score: (f) => (c(f, "changelog") > 0 ? 115 : docs(f) > 0 ? 39 : 0) },
  { id: "kanban", label: "Kanban Board", tier: 3, mode: "offline", score: (f) => (docs(f) > 0 ? 43 : 0) },
  { id: "wbs", label: "Work Breakdown Structure", tier: 3, mode: "offline", score: (f) => (docs(f) > 0 ? 44 : 0) },
];

export type OfflineFn = (input: GeneratorInput) => OfflineResult | Promise<OfflineResult>;

export const OFFLINE: Partial<Record<GeneratorId, OfflineFn>> = {
  class: generateClass, er: generateEr, package: generatePackage, dependency: generateDependency, chord: generateChord,
  tree: generateTree, gitgraph: generateGitGraph, deployment: generateDeployment, architecture: generateArchitecture, pipeline: generatePipeline,
  tracing: generateTraceOffline,
  sankey: generateSankey, quadrant: generateQuadrant, usecase: generateUseCase, requirement: generateRequirement, gantt: generateGantt,
  timeline: generateTimeline, kanban: generateKanban, wbs: generateWbs,
};

export const AI_ONLY: readonly GeneratorId[] = ["tracing", "sequence", "flowchart", "decision", "state", "c4", "component", "contextmap", "lineage", "blastradius"];

export function metaOf(id: GeneratorId): GeneratorMeta {
  const m = GENERATORS.find((g) => g.id === id);
  if (!m) throw new Error(`Unknown generator ${id}`);
  return m;
}
