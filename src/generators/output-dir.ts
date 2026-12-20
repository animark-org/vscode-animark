// 输出目录策略 (不依赖 vscode, 可单测):
//  - 用户显式配置过 animark.outputDirectory → 照旧使用;
//  - 否则第一次生成时让用户选 (建议 diagrams/), 并记住到工作区设置;
//  - 目录不存在时先确认, 不再悄悄创建多级目录。
import path from "node:path";

export const SUGGESTED_DIR = "diagrams";
export const LEGACY_DEFAULT_DIR = "docs/diagrams";

export interface OutputDirUi {
  /** 返回用户选的目录 (相对工作区或绝对路径); 取消返回 undefined */
  pick(choices: { suggested: string; existing: string[] }): Promise<string | undefined>;
  /** 目录不存在时确认创建 */
  confirmCreate(absDir: string): Promise<boolean>;
}

export interface OutputDirDeps {
  /** animark.outputDirectory 在任一作用域的显式值; 都没有时为 undefined */
  explicit: string | undefined;
  /** 工作区根目录 (相对路径的基准); 没有工作区时用所选文件所在目录 */
  base: string;
  /** 是否有可写入设置的工作区 */
  canRemember: boolean;
  remember(dir: string): Promise<void>;
  exists(absDir: string): Promise<boolean>;
  mkdir(absDir: string): Promise<void>;
  ui: OutputDirUi;
}

export const absoluteOf = (dir: string, base: string): string => (path.isAbsolute(dir) ? dir : path.join(base, dir));

/** 在 base 下已存在的候选目录, 供选择列表展示 */
export async function existingCandidates(base: string, exists: (p: string) => Promise<boolean>): Promise<string[]> {
  const found: string[] = [];
  for (const c of [LEGACY_DEFAULT_DIR, "docs", "doc"]) if (await exists(path.join(base, c))) found.push(c);
  return found;
}

/** 返回可写入的绝对目录; 用户取消 (选择或创建确认) 返回 undefined */
export async function resolveOutputDir(d: OutputDirDeps): Promise<string | undefined> {
  const configured = d.explicit?.trim();
  let dir = configured;
  if (!dir) {
    dir = await d.ui.pick({ suggested: SUGGESTED_DIR, existing: await existingCandidates(d.base, d.exists) });
    if (!dir) return undefined;
  }
  const abs = absoluteOf(dir, d.base);
  if (!(await d.exists(abs))) {
    if (!(await d.ui.confirmCreate(abs))) return undefined;
    await d.mkdir(abs);
  }
  // 只有用户这次亲自选的才记住; 目录创建被拒绝时不记
  if (!configured && d.canRemember) await d.remember(dir).catch(() => undefined);
  return abs;
}

/** 相对工作区根的路径用 / 分隔存储 (跨平台共享设置); 在根之外的保持绝对路径 */
export function toSettingValue(absDir: string, workspaceRoot: string | undefined): string {
  if (!workspaceRoot) return absDir;
  const rel = path.relative(workspaceRoot, absDir);
  if (!rel || rel.startsWith("..") || path.isAbsolute(rel)) return absDir;
  return rel.split(path.sep).join("/");
}
