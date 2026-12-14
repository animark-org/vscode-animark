// 文件特征指纹 → 推荐权重 → QuickPick 分组 (纯函数)。
import type { Fingerprint, GeneratorMeta } from "./types";

export interface RankedGenerator {
  meta: GeneratorMeta;
  score: number;
  /** 描述列标签 */
  mode: "Offline AST/Config" | "AI Semantic";
}

export interface Ranking {
  recommended: RankedGenerator[];
  all: RankedGenerator[];
}

export function modeLabel(meta: GeneratorMeta, fp: Fingerprint): RankedGenerator["mode"] {
  if (meta.mode === "offline") return "Offline AST/Config";
  if (meta.mode === "hybrid" && fp.counts.trace > 0) return "Offline AST/Config";
  return "AI Semantic";
}

export function rankGenerators(metas: readonly GeneratorMeta[], fp: Fingerprint, maxRecommended = 5): Ranking {
  const ranked = metas.map((meta) => ({ meta, score: Math.max(0, meta.score(fp)), mode: modeLabel(meta, fp) }));
  const byScore = [...ranked].sort((a, b) => b.score - a.score || a.meta.tier - b.meta.tier || a.meta.label.localeCompare(b.meta.label));
  const recommended = byScore.filter((r) => r.score > 0).slice(0, maxRecommended);
  const recIds = new Set(recommended.map((r) => r.meta.id));
  // 全量分组保持稳定的分梯队顺序, 推荐项也保留 (仍可在 All 组里找到)
  const all = [...ranked].sort((a, b) => a.meta.tier - b.meta.tier || metas.indexOf(a.meta) - metas.indexOf(b.meta));
  void recIds;
  return { recommended, all };
}
