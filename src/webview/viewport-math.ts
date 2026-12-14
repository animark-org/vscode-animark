// 视口缩放 / 平移 / 居中的纯数学 (坐标系与引擎一致: screen = offset + world * scale, 单位 CSS 像素)。

export const MIN_ZOOM = 0.25;
export const MAX_ZOOM = 3;
export const ZOOM_STEP = 1.25;
export const ENGINE_MIN_SCALE = 0.1;

export interface View {
  scale: number;
  ox: number;
  oy: number;
}

export const clampZoom = (z: number): number => (Number.isFinite(z) ? Math.min(MAX_ZOOM, Math.max(MIN_ZOOM, z)) : 1);

/** 适配: 整图居中放入容器, 默认不放大超过 100% */
export function fitView(cw: number, ch: number, lw: number, lh: number, pad = 16, maxScale = 1): View {
  if (!(cw > 0 && ch > 0 && lw > 0 && lh > 0)) return { scale: 1, ox: 0, oy: 0 };
  // 适配允许低于 25% (超大图也能完整看到); 下限为引擎渲染器的 10%
  const scale = Math.min(maxScale, Math.max(ENGINE_MIN_SCALE, Math.min((cw - pad * 2) / lw, (ch - pad * 2) / lh)));
  return { scale, ox: (cw - lw * scale) / 2, oy: (ch - lh * scale) / 2 };
}

/** 以屏幕点 (px, py) 为锚点缩放, 锚点下的图元位置保持不动 */
export function zoomAt(v: View, nextScale: number, px: number, py: number): View {
  // 适配产生的 <25% 倍率下继续缩小不应反向放大
  const scale = nextScale < v.scale ? Math.min(v.scale, clampZoom(nextScale)) : clampZoom(nextScale);
  const k = scale / v.scale;
  return { scale, ox: px - (px - v.ox) * k, oy: py - (py - v.oy) * k };
}

/** 平移后夹紧: 至少保留 keep 像素的图表留在可视区内, 避免拖丢 */
export function clampPan(v: View, cw: number, ch: number, lw: number, lh: number, keep = 48): View {
  const w = lw * v.scale;
  const h = lh * v.scale;
  const ox = Math.min(cw - keep, Math.max(keep - w, v.ox));
  const oy = Math.min(ch - keep, Math.max(keep - h, v.oy));
  return { scale: v.scale, ox, oy };
}

export const percent = (scale: number): string => `${Math.round(scale * 100)}%`;
