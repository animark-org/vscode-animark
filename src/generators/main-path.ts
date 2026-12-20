// particles 标出「故事所走的主路径」: 一张图里带 particles: true 的连线不得超过服务端的上限 (能力数据的 maxParticleEdges)。
// 所有生成器都经过这个函数选边, 不各写各的阈值。
import { currentCapabilities } from "../capabilities";

/** 从候选里选出最重要的至多 `limit` 个 (权重降序, 同权重保持原顺序); 权重 ≤ 0 的不参选 */
export function selectMainPath<T>(items: readonly T[], weight: (item: T) => number, limit: number = currentCapabilities().maxParticleEdges): Set<T> {
  return new Set(
    items
      .map((item, index) => ({ item, index, w: weight(item) }))
      .filter((x) => x.w > 0)
      .sort((a, b) => b.w - a.w || a.index - b.index)
      .slice(0, Math.max(0, limit))
      .map((x) => x.item),
  );
}

export const PARTICLES = " { particles: true }";
