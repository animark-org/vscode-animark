// DSL 文本拼装的通用小工具: 标识符清洗、标签清洗、唯一 id 分配。

/** 标签 (冒号 / 方括号后的人类可读文本): 去掉会破坏解析的字符, 压缩空白, 截断 */
export function label(text: string, max = 48): string {
  const t = String(text ?? "")
    .replace(/[\r\n\t]+/g, " ")
    .replace(/[{}\[\]"`<>]/g, "")
    .replace(/\s+/g, " ")
    .trim();
  const out = t.length > max ? t.slice(0, max - 1).trimEnd() + "…" : t;
  return out || "?";
}

/** 标识符: 只保留 [A-Za-z0-9_], 不以数字开头 */
export function ident(name: string): string {
  const s = String(name ?? "").replace(/[^A-Za-z0-9_]+/g, "_").replace(/^_+|_+$/g, "");
  if (!s) return "n";
  return /^[0-9]/.test(s) ? `n_${s}` : s;
}

/** 为一组名称分配互不重复的标识符 (保持首次出现的稳定映射) */
export class IdAllocator {
  private readonly byKey = new Map<string, string>();
  private readonly used = new Set<string>();
  constructor(private readonly reserved: readonly string[] = []) {
    for (const r of reserved) this.used.add(r.toLowerCase());
  }
  get(key: string, hint = key): string {
    const hit = this.byKey.get(key);
    if (hit) return hit;
    const base = ident(hint);
    let id = base;
    for (let i = 2; this.used.has(id.toLowerCase()); i++) id = `${base}_${i}`;
    this.used.add(id.toLowerCase());
    this.byKey.set(key, id);
    return id;
  }
  has(key: string): boolean {
    return this.byKey.has(key);
  }
}

export function stripExt(name: string): string {
  return name.replace(/\.[^./\\]+$/, "");
}

export function toPosix(p: string): string {
  return p.split("\\").join("/");
}

/** Tarjan 强连通分量 (返回规模 ≥ 2 的分量, 用于循环依赖检测) */
export function findCycles(nodes: readonly string[], edges: ReadonlyMap<string, ReadonlySet<string>>): string[][] {
  let index = 0;
  const idx = new Map<string, number>();
  const low = new Map<string, number>();
  const on = new Set<string>();
  const stack: string[] = [];
  const out: string[][] = [];
  const visit = (v: string): void => {
    idx.set(v, index);
    low.set(v, index);
    index++;
    stack.push(v);
    on.add(v);
    for (const w of edges.get(v) ?? []) {
      if (!idx.has(w)) {
        visit(w);
        low.set(v, Math.min(low.get(v)!, low.get(w)!));
      } else if (on.has(w)) low.set(v, Math.min(low.get(v)!, idx.get(w)!));
    }
    if (low.get(v) === idx.get(v)) {
      const comp: string[] = [];
      let w: string;
      do {
        w = stack.pop()!;
        on.delete(w);
        comp.push(w);
      } while (w !== v);
      if (comp.length > 1) out.push(comp);
    }
  };
  for (const n of nodes) if (!idx.has(n)) visit(n);
  return out;
}
