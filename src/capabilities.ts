// 图型能力数据 (图型清单、别名、@pin、语义键、status 取值、上限、图头规则), 纯 TS, 不依赖 vscode。
// 来源优先级: 服务端 list_diagram_types (按 apiUrl 缓存) → 打包快照 capabilities.snapshot.json (scripts/sync-capabilities.mjs 生成)。
// 只有 capabilities.schemaVersion 等于本扩展认识的版本且结构完整时才采用远端数据, 否则一律用快照。
import snapshotJson from "./capabilities.snapshot.json";

export const SUPPORTED_SCHEMA_VERSION = 1;

/** n = 仅节点, e = 仅连线, b = 节点与连线, "" = 不画 */
export type SemanticTarget = "n" | "e" | "b" | "";

export interface TypeSemantics {
  current: SemanticTarget;
  critical: SemanticTarget;
  /** 连线写 particles: true 才流动 */
  particles: boolean;
  /** 不写也自己流动 (tracing) */
  autoFlow: boolean;
}

export interface StatusValues {
  /** enum = 只认 values; aliased = values + aliases; generic = 只吃通用层 (values 是该图型的额外取值, 如 decision 的 warning) */
  kind: "enum" | "aliased" | "generic";
  values: string[];
  aliases?: Record<string, string>;
  /** 写了不认识的值时: error = 解析错误; fallback = 静默回退; ignore = 不报也无效果 */
  onInvalid: "error" | "fallback" | "ignore";
}

export interface TypeCapabilities {
  id: string;
  label: string;
  useCase: string;
  skeleton: string;
  aliases: string[];
  category: string;
  pinMode: "2d" | "none";
  edgeStyle: "curved" | "orthogonal" | null;
  chaosMode: "graph" | "sequence" | "none";
  semantic: TypeSemantics;
  statusValues: StatusValues;
}

export interface HeaderRules {
  skipLinePrefixes: string[];
  skipFrontmatter: boolean;
  allowTrailingColon: boolean;
  allowedPrefix: string;
  directionSuffixes: string[];
  caseInsensitive: boolean;
}

export interface Capabilities {
  source: "server" | "snapshot";
  /** 快照来源提交 (仅 snapshot) */
  commit?: string;
  maxParticleEdges: number;
  maxDslChars: number;
  genericStatus: { error: string[]; inactive: string[] };
  headerRules: HeaderRules;
  types: TypeCapabilities[];
  byId: ReadonlyMap<string, TypeCapabilities>;
}

const isObj = (v: unknown): v is Record<string, unknown> => typeof v === "object" && v !== null && !Array.isArray(v);
const strings = (v: unknown): string[] | undefined => (Array.isArray(v) && v.every((s) => typeof s === "string") ? (v as string[]) : undefined);
const targets: ReadonlySet<unknown> = new Set(["n", "e", "b", ""]);

function parseType(raw: unknown): TypeCapabilities | undefined {
  if (!isObj(raw) || typeof raw.id !== "string" || !raw.id) return undefined;
  const aliases = strings(raw.aliases);
  const s = raw.semantic;
  const sv = raw.statusValues;
  if (!aliases || !isObj(s) || !isObj(sv)) return undefined;
  if (!targets.has(s.current) || !targets.has(s.critical) || typeof s.particles !== "boolean") return undefined;
  const values = strings(sv.values);
  if (!values || !["enum", "aliased", "generic"].includes(sv.kind as string) || !["error", "fallback", "ignore"].includes(sv.onInvalid as string)) return undefined;
  if (raw.pinMode !== "2d" && raw.pinMode !== "none") return undefined;
  return {
    id: raw.id,
    label: typeof raw.label === "string" ? raw.label : raw.id,
    useCase: typeof raw.useCase === "string" ? raw.useCase : "",
    skeleton: typeof raw.skeleton === "string" ? raw.skeleton : "",
    aliases,
    category: typeof raw.category === "string" ? raw.category : "",
    pinMode: raw.pinMode,
    edgeStyle: raw.edgeStyle === "curved" || raw.edgeStyle === "orthogonal" ? raw.edgeStyle : null,
    chaosMode: raw.chaosMode === "graph" || raw.chaosMode === "sequence" ? raw.chaosMode : "none",
    semantic: { current: s.current as SemanticTarget, critical: s.critical as SemanticTarget, particles: s.particles, autoFlow: s.autoFlow === true },
    statusValues: {
      kind: sv.kind as StatusValues["kind"],
      values,
      ...(isObj(sv.aliases) ? { aliases: Object.fromEntries(Object.entries(sv.aliases).filter((e): e is [string, string] => typeof e[1] === "string")) } : {}),
      onInvalid: sv.onInvalid as StatusValues["onInvalid"],
    },
  };
}

/** 解析 list_diagram_types 的 structuredContent; schemaVersion 不认识或结构不完整返回 undefined (调用方退回快照) */
export function parseCapabilities(raw: unknown, source: Capabilities["source"], commit?: string): Capabilities | undefined {
  if (!isObj(raw) || !isObj(raw.capabilities) || !Array.isArray(raw.types)) return undefined;
  const c = raw.capabilities;
  if (c.schemaVersion !== SUPPORTED_SCHEMA_VERSION) return undefined;
  const types = raw.types.map(parseType);
  if (types.length === 0 || types.some((t) => !t)) return undefined;
  const list = types as TypeCapabilities[];
  const ids = new Set(list.map((t) => t.id));
  const gs = isObj(c.genericStatus) ? c.genericStatus : undefined;
  const hr = isObj(c.headerRules) ? c.headerRules : undefined;
  const error = strings(gs?.error);
  const inactive = strings(gs?.inactive);
  const skip = strings(hr?.skipLinePrefixes);
  const dirs = strings(hr?.directionSuffixes);
  if (ids.size !== list.length || !error || !inactive || !skip || !dirs || !hr) return undefined;
  if (typeof c.maxParticleEdges !== "number" || !(c.maxParticleEdges >= 1) || typeof c.maxDslChars !== "number") return undefined;
  return {
    source,
    ...(commit ? { commit } : {}),
    maxParticleEdges: c.maxParticleEdges,
    maxDslChars: c.maxDslChars,
    genericStatus: { error, inactive },
    headerRules: {
      skipLinePrefixes: skip,
      skipFrontmatter: hr.skipFrontmatter === true,
      allowTrailingColon: hr.allowTrailingColon === true,
      allowedPrefix: typeof hr.allowedPrefix === "string" ? hr.allowedPrefix : "animark",
      directionSuffixes: dirs,
      caseInsensitive: hr.caseInsensitive !== false,
    },
    types: list,
    byId: new Map(list.map((t) => [t.id, t])),
  };
}

const snapshotCommit = isObj(snapshotJson.source) && typeof snapshotJson.source.commit === "string" ? snapshotJson.source.commit : undefined;

/** 打包快照 (构建期断言一定可解析) */
export const SNAPSHOT: Capabilities = (() => {
  const parsed = parseCapabilities(snapshotJson, "snapshot", snapshotCommit);
  if (!parsed) throw new Error("capabilities.snapshot.json is not a valid list_diagram_types snapshot");
  return parsed;
})();

/** 按 apiUrl 缓存的远端能力数据 + 当前生效的那一份。纯内存, 失败时不缓存 */
export class CapabilityStore {
  private readonly byUrl = new Map<string, Capabilities>();
  private active: Capabilities = SNAPSHOT;

  current(): Capabilities {
    return this.active;
  }

  /** 切到某个端点: 有缓存用缓存, 没有就退回快照; 返回是否已有该端点的缓存 */
  use(apiUrl: string | undefined): boolean {
    const hit = apiUrl ? this.byUrl.get(apiUrl) : undefined;
    this.active = hit ?? SNAPSHOT;
    return hit !== undefined;
  }

  /** 取远端数据 (只在该端点没有缓存时请求); 请求失败 / 响应不可用时保持快照并返回 false, 不抛 */
  async refresh(apiUrl: string, fetchRaw: () => Promise<unknown>): Promise<boolean> {
    if (this.use(apiUrl)) return true;
    try {
      const parsed = parseCapabilities(await fetchRaw(), "server");
      if (!parsed) return false;
      this.byUrl.set(apiUrl, parsed);
      this.active = parsed;
      return true;
    } catch {
      return false;
    }
  }

  /** 测试用: 直接指定当前数据 */
  set(caps: Capabilities | undefined): void {
    this.active = caps ?? SNAPSHOT;
  }
}

export const capabilityStore = new CapabilityStore();
export const currentCapabilities = (): Capabilities => capabilityStore.current();
