// 右键提取生成器的公共类型 (纯 TS, 不依赖 vscode, 可单测)。

export const GENERATOR_IDS = [
  // 第一梯队: 离线确定性
  "class", "er", "package", "dependency", "chord", "tree", "gitgraph", "deployment", "architecture", "pipeline",
  // 第二梯队: 语义推理 (tracing 混合双模)
  "tracing", "sequence", "flowchart", "decision", "state", "c4", "component", "contextmap", "lineage", "blastradius",
  // 第三梯队: 非代码资产
  "sankey", "quadrant", "usecase", "requirement", "gantt", "timeline", "kanban", "wbs",
] as const;
export type GeneratorId = (typeof GENERATOR_IDS)[number];

export type FileKind =
  | "code" | "prisma" | "sql" | "compose" | "k8s" | "dockerfile" | "terraform" | "ci"
  | "manifest" | "trace" | "markdown" | "csv" | "json" | "yaml" | "changelog" | "other";

export interface ScannedFile {
  /** 相对公共根目录的 POSIX 路径 */
  rel: string;
  abs: string;
  /** 小写扩展名 (含点), 无扩展名为 "" */
  ext: string;
  base: string;
  size: number;
  kind: FileKind;
  content: string;
}

export interface ScanResult {
  files: ScannedFile[];
  /** 触达 150 文件上限 */
  truncated: boolean;
  /** 因超过 512KB 被跳过的文件 */
  skipped: string[];
  /** 公共根目录 (绝对路径) */
  root: string;
  /** 用户选中的绝对路径 */
  selected: string[];
  inGit: boolean;
  /** 选中项里是否包含目录 */
  hasDirectory: boolean;
}

export interface Fingerprint {
  counts: Record<FileKind, number>;
  /** 语言扩展名计数 (.ts/.java/...) */
  exts: Record<string, number>;
  inGit: boolean;
  hasDirectory: boolean;
  total: number;
}

export interface GeneratorInput {
  scan: ScanResult;
  /** 输出文件名与标题使用的目标名 */
  targetName: string;
  /** 注入 git 执行器 (测试可替换) */
  runGit?: GitRunner;
}

export type GitRunner = (args: string[], cwd: string) => Promise<string>;

export interface OfflineResult {
  dsl: string;
  /** 友好提示 (如截断、跳过) */
  notes?: string[];
}

export type GeneratorMode = "offline" | "ai" | "hybrid";

export interface GeneratorMeta {
  id: GeneratorId;
  label: string;
  tier: 1 | 2 | 3;
  mode: GeneratorMode;
  /** 推荐权重, 0 表示不相关 */
  score(fp: Fingerprint): number;
}

export class GeneratorError extends Error {
  constructor(message: string, readonly detail?: unknown) {
    super(message);
    this.name = "GeneratorError";
  }
}

/** 模型回答「做不到」(animark-unchanged): 不输出勉强凑出来的图, 把原因如实告诉用户 */
export class CannotGenerateError extends GeneratorError {
  constructor(readonly reason: string, readonly suggestions: string[] = []) {
    super(`无法生成 (Cannot generate): ${reason}${suggestions.length ? ` — ${suggestions.join(" / ")}` : ""}`);
    this.name = "CannotGenerateError";
  }
}
