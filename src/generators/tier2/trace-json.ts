// tracing: 离线解析 Jaeger / OpenTelemetry (OTLP JSON) / 扁平 spans JSON, 秒出瀑布图 (零 Token)。
import type { GeneratorInput, OfflineResult } from "../types";
import { GeneratorError } from "../types";
import { IdAllocator, label } from "../dsl-util";

export interface NormSpan { id: string; parent?: string; service: string; name: string; startMs: number; durMs: number; error: boolean }
type O = Record<string, unknown>;
const isO = (v: unknown): v is O => typeof v === "object" && v !== null && !Array.isArray(v);
const num = (v: unknown): number => (typeof v === "number" ? v : typeof v === "string" && v.trim() !== "" ? Number(v) : NaN);
const str = (v: unknown): string => (typeof v === "string" ? v : "");

function attr(list: unknown, key: string): string | undefined {
  for (const a of Array.isArray(list) ? list : []) {
    if (isO(a) && a.key === key && isO(a.value)) return String(a.value.stringValue ?? a.value.intValue ?? a.value.boolValue ?? "");
  }
  return undefined;
}

function fromJaeger(trace: O): NormSpan[] {
  const procs = isO(trace.processes) ? trace.processes : {};
  const spans = (trace.spans as O[]).filter(isO);
  return spans.map((s) => {
    const ref = (Array.isArray(s.references) ? s.references : []).find((r) => isO(r) && (r.refType === "CHILD_OF" || r.refType === undefined)) as O | undefined;
    const proc = isO(procs[str(s.processID)]) ? (procs[str(s.processID)] as O) : {};
    const tags = Array.isArray(s.tags) ? s.tags : [];
    return {
      id: str(s.spanID), parent: ref ? str(ref.spanID) : s.parentSpanID ? str(s.parentSpanID) : undefined,
      service: str(proc.serviceName) || str((s as O).serviceName) || "service", name: str(s.operationName) || str(s.name) || "span",
      startMs: num(s.startTime) / 1000, durMs: num(s.duration) / 1000,
      error: tags.some((t) => isO(t) && t.key === "error" && (t.value === true || t.value === "true")),
    };
  });
}

function fromOtlp(doc: O): NormSpan[] {
  const out: NormSpan[] = [];
  for (const rs of (doc.resourceSpans as unknown[]) ?? []) {
    if (!isO(rs)) continue;
    const service = attr(isO(rs.resource) ? rs.resource.attributes : [], "service.name") ?? "service";
    for (const ss of ((rs.scopeSpans ?? rs.instrumentationLibrarySpans) as unknown[]) ?? []) {
      if (!isO(ss)) continue;
      for (const s of (ss.spans as unknown[]) ?? []) {
        if (!isO(s)) continue;
        const start = num(s.startTimeUnixNano);
        const end = num(s.endTimeUnixNano);
        out.push({
          id: str(s.spanId), parent: str(s.parentSpanId) || undefined, service, name: str(s.name) || "span",
          startMs: start / 1e6, durMs: (end - start) / 1e6, error: isO(s.status) && (s.status.code === 2 || s.status.code === "STATUS_CODE_ERROR"),
        });
      }
    }
  }
  return out;
}

function fromFlat(spans: O[]): NormSpan[] {
  return spans.filter(isO).map((s) => {
    const nano = s.startTimeUnixNano !== undefined;
    const start = num(s.startTimeUnixNano ?? s.startTime ?? s.start ?? s.timestamp);
    // 单位推断: 纳秒 / 微秒 / 毫秒
    const scale = nano || start > 1e17 ? 1e6 : start > 1e14 ? 1e3 : 1;
    let dur = num(s.duration ?? s.durationMs);
    if (!Number.isFinite(dur) && s.endTimeUnixNano !== undefined) dur = num(s.endTimeUnixNano) - num(s.startTimeUnixNano);
    return {
      id: str(s.spanID ?? s.spanId ?? s.id), parent: str(s.parentSpanID ?? s.parentSpanId ?? s.parentId ?? s.parent) || undefined,
      service: str(s.serviceName ?? s.service ?? (isO(s.process) ? s.process.serviceName : "")) || "service", name: str(s.operationName ?? s.name ?? s.operation) || "span",
      startMs: start / scale, durMs: dur / (s.durationMs !== undefined ? 1 : scale), error: s.error === true || s.status === "error" || s.status === "ERROR",
    };
  });
}

export function parseTraceJson(content: string): NormSpan[] {
  let j: unknown;
  try { j = JSON.parse(content); } catch { return []; }
  let spans: NormSpan[] = [];
  if (isO(j) && Array.isArray(j.resourceSpans)) spans = fromOtlp(j);
  else if (isO(j) && Array.isArray(j.data)) spans = (j.data as unknown[]).filter(isO).filter((t) => Array.isArray(t.spans)).flatMap((t) => fromJaeger(t));
  else if (isO(j) && Array.isArray(j.spans)) spans = fromFlat(j.spans as O[]);
  else if (isO(j) && Array.isArray(j.traces)) spans = (j.traces as unknown[]).filter(isO).flatMap((t) => (Array.isArray(t.spans) ? fromFlat(t.spans as O[]) : []));
  else if (Array.isArray(j)) spans = fromFlat(j as O[]);
  return spans.filter((s) => s.id && Number.isFinite(s.startMs) && Number.isFinite(s.durMs) && s.durMs >= 0);
}

export const MAX_SPANS = 60;
const fmt = (ms: number): string => `${Math.max(0, Math.round(ms * 100) / 100)}ms`;

export function spansToDsl(spans: NormSpan[], title: string): string {
  const byId = new Map(spans.map((s) => [s.id, s]));
  const t0 = Math.min(...spans.map((s) => s.startMs));
  const end = Math.max(...spans.map((s) => s.startMs + s.durMs));
  const kids = new Map<string, NormSpan[]>();
  const roots: NormSpan[] = [];
  for (const s of [...spans].sort((a, b) => a.startMs - b.startMs)) {
    if (s.parent && byId.has(s.parent)) kids.set(s.parent, [...(kids.get(s.parent) ?? []), s]);
    else roots.push(s);
  }
  // BFS 取前 MAX_SPANS 个, 保证父在子前
  const order: NormSpan[] = [];
  const queue = [...roots];
  while (queue.length && order.length < MAX_SPANS) {
    const s = queue.shift()!;
    order.push(s);
    queue.push(...(kids.get(s.id) ?? []));
  }
  const keep = new Set(order.map((s) => s.id));
  const ids = new IdAllocator();
  const lines = ["tracing", `title ${label(title)}`, `trace ${fmt(end - t0)}`];
  const rootId = roots[0]?.id;
  for (const s of order) {
    const hasParent = s.parent && keep.has(s.parent);
    const props = [s.id === rootId ? "current: true" : "", s.error ? "status: error" : ""].filter(Boolean);
    lines.push(`span ${ids.get(s.id, `s_${s.id}`)}(${ids.get(`svc:${s.service}`, s.service).replace(/^n$/, "svc")})[${label(s.name, 40).replace(/[()]/g, " ")}] [${fmt(s.startMs - t0)}, ${fmt(s.durMs)}]${hasParent ? ` parent: ${ids.get(s.parent!)}` : ""}${props.length ? ` { ${props.join(", ")} }` : ""}`);
  }
  return lines.join("\n") + "\n";
}

export function generateTraceOffline(input: GeneratorInput): OfflineResult {
  const spans = input.scan.files.filter((f) => f.kind === "trace").flatMap((f) => parseTraceJson(f.content));
  if (spans.length === 0) throw new GeneratorError("No spans found in the trace JSON (expected Jaeger, OTLP or a flat spans array).");
  return { dsl: spansToDsl(spans, `${input.targetName} trace`), notes: spans.length > MAX_SPANS ? [`Showing ${MAX_SPANS} of ${spans.length} spans.`] : [] };
}
