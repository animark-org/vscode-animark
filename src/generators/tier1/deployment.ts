// deployment: 解析 docker-compose / Kubernetes YAML / Dockerfile, 生成网络区域、容器节点、副本与端口转发拓扑。
import { parse, parseAllDocuments } from "yaml";
import type { GeneratorInput, OfflineResult } from "../types";
import { GeneratorError } from "../types";
import { IdAllocator, label } from "../dsl-util";
import { selectMainPath, PARTICLES } from "../main-path";

type Obj = Record<string, unknown>;
const isObj = (v: unknown): v is Obj => typeof v === "object" && v !== null && !Array.isArray(v);
const arr = (v: unknown): unknown[] => (Array.isArray(v) ? v : v === undefined || v === null ? [] : [v]);
const DB_IMAGE = /(postgres|mysql|mariadb|mongo|redis|cassandra|elasticsearch|clickhouse|memcached|sqlite|cockroach|influx)/i;

interface Svc { id: string; name: string; image?: string; ports: string[]; replicas?: number; isDb: boolean; deps: string[]; zone: string }
interface Link { from: string; to: string; label?: string }

function composeServices(content: string, zoneName: string): Svc[] {
  let doc: unknown;
  try { doc = parse(content); } catch { return []; }
  if (!isObj(doc) || !isObj(doc.services)) return [];
  return Object.entries(doc.services).map(([name, raw]) => {
    const s = isObj(raw) ? raw : {};
    const image = typeof s.image === "string" ? s.image : isObj(s.build) || typeof s.build === "string" ? "build" : undefined;
    const deps = isObj(s.depends_on) ? Object.keys(s.depends_on) : arr(s.depends_on).map(String);
    const replicas = isObj(s.deploy) && typeof s.deploy.replicas === "number" ? s.deploy.replicas : undefined;
    const nets = isObj(s.networks) ? Object.keys(s.networks) : arr(s.networks).map(String);
    return { id: name, name, image, ports: arr(s.ports).map((p) => String(isObj(p) ? `${p.published ?? ""}:${p.target ?? ""}` : p)), replicas, isDb: DB_IMAGE.test(image ?? name), deps, zone: nets[0] ?? zoneName };
  });
}

function k8s(content: string): { svcs: Svc[]; links: Link[]; ingress: Array<{ host: string; svcs: string[] }> } {
  const svcs: Svc[] = [];
  const links: Link[] = [];
  const ingress: Array<{ host: string; svcs: string[] }> = [];
  const services: Array<{ name: string; ns: string; selector: Obj; ports: string[] }> = [];
  for (const d of parseAllDocuments(content)) {
    const o = d.toJS() as unknown;
    if (!isObj(o) || typeof o.kind !== "string" || !isObj(o.metadata)) continue;
    const name = String(o.metadata.name ?? "unnamed");
    const ns = typeof o.metadata.namespace === "string" ? o.metadata.namespace : "default";
    const spec = isObj(o.spec) ? o.spec : {};
    if (["Deployment", "StatefulSet", "DaemonSet"].includes(o.kind)) {
      const tpl = isObj(spec.template) ? spec.template : {};
      const tspec = isObj(tpl.spec) ? tpl.spec : {};
      const cs = arr(tspec.containers).filter(isObj);
      const image = typeof cs[0]?.image === "string" ? cs[0].image : undefined;
      const ports = cs.flatMap((c) => arr(c.ports).filter(isObj).map((p) => String(p.containerPort ?? "")));
      const labels = isObj(tpl.metadata) && isObj(tpl.metadata.labels) ? tpl.metadata.labels : {};
      svcs.push({ id: `${ns}/${name}`, name: `${name} (${o.kind})`, image, ports, replicas: typeof spec.replicas === "number" ? spec.replicas : o.kind === "DaemonSet" ? undefined : 1, isDb: o.kind === "StatefulSet" || DB_IMAGE.test(image ?? name), deps: [], zone: ns });
      (svcs[svcs.length - 1] as Svc & { labels?: Obj }).labels = labels;
    } else if (o.kind === "Service") {
      services.push({ name, ns, selector: isObj(spec.selector) ? spec.selector : {}, ports: arr(spec.ports).filter(isObj).map((p) => `${p.port ?? ""}${p.targetPort ? `→${p.targetPort}` : ""}`) });
    } else if (o.kind === "Ingress") {
      for (const r of arr(spec.rules).filter(isObj)) {
        const http = isObj(r.http) ? r.http : {};
        const backs = arr(http.paths).filter(isObj).map((p) => (isObj(p.backend) && isObj(p.backend.service) ? `${ns}/${String(p.backend.service.name)}` : ""));
        ingress.push({ host: String(r.host ?? name), svcs: backs.filter(Boolean) });
      }
    }
  }
  for (const s of services) {
    const id = `svc:${s.ns}/${s.name}`;
    svcs.push({ id, name: `${s.name} (Service)`, ports: s.ports, isDb: false, deps: [], zone: s.ns });
    for (const w of svcs) {
      const l = (w as Svc & { labels?: Obj }).labels;
      if (l && w.zone === s.ns && Object.keys(s.selector).length > 0 && Object.entries(s.selector).every(([k, v]) => l[k] === v)) links.push({ from: id, to: w.id });
    }
  }
  return { svcs, links, ingress };
}

export function generateDeployment(input: GeneratorInput): OfflineResult {
  const all: Svc[] = [];
  const links: Link[] = [];
  const ingress: Array<{ host: string; svcs: string[] }> = [];
  for (const f of input.scan.files) {
    if (f.kind === "compose") {
      for (const s of composeServices(f.content, "compose")) {
        all.push({ ...s, id: `c:${s.id}` });
        for (const d of s.deps) links.push({ from: `c:${s.id}`, to: `c:${d}` });
      }
    } else if (f.kind === "k8s") {
      const r = k8s(f.content);
      all.push(...r.svcs);
      links.push(...r.links);
      ingress.push(...r.ingress);
    } else if (f.kind === "dockerfile") {
      const from = [...f.content.matchAll(/^FROM\s+(\S+)/gim)].map((m) => m[1]).pop();
      const exposed = [...f.content.matchAll(/^EXPOSE\s+(.+)$/gim)].flatMap((m) => m[1].trim().split(/\s+/));
      const dir = f.rel.split("/").slice(0, -1).pop() || input.targetName;
      all.push({ id: `d:${f.rel}`, name: dir, image: from, ports: exposed, isDb: false, deps: [], zone: "dockerfile" });
    }
  }
  if (all.length === 0) throw new GeneratorError("No docker-compose, Kubernetes YAML or Dockerfile found in the selection.");

  const ids = new IdAllocator(["user", "ingress"]);
  const known = new Set(all.map((s) => s.id));
  const zones = new Map<string, Svc[]>();
  for (const s of all) zones.set(s.zone, [...(zones.get(s.zone) ?? []), s]);

  const lines = ["deployment", `title ${label(input.targetName)} 部署拓扑`, ""];
  const published = all.filter((s) => s.ports.some((p) => /^\d+:\d+/.test(p)));
  const hasEntry = ingress.length > 0 || published.length > 0;
  if (hasEntry) lines.push("node user : 用户 { shape: circle }");
  for (const [zone, members] of zones) {
    lines.push(`box ${ids.get(`zone:${zone}`, `zone_${zone}`)} : ${label(zone)} {`);
    for (const s of members) {
      const bits = [s.image && s.image !== "build" ? s.image : "", s.replicas && s.replicas > 1 ? `x${s.replicas}` : "", s.ports.filter(Boolean).slice(0, 2).join(" ")].filter(Boolean);
      lines.push(`    node ${ids.get(s.id, s.name)} : ${label(s.name.replace(/\s*\(.*\)$/, "") + (bits.length ? ` · ${bits.join(" ")}` : ""), 52)}${s.isDb ? " { shape: database }" : ""}`);
    }
    lines.push("}");
  }
  for (const ing of ingress) lines.push(`node ${ids.get(`ing:${ing.host}`, `ingress_${ing.host}`)} : Ingress ${label(ing.host, 30)} { shape: pill }`);
  lines.push("");
  // 入口连线才是主路径 (用户进入系统的那一跳); 数量受 particles 上限约束, 路由越多的入口越重要
  const entries: Array<{ at: number; weight: number }> = [];
  for (const ing of ingress) {
    const iid = ids.get(`ing:${ing.host}`);
    entries.push({ at: lines.length, weight: 1 + ing.svcs.length });
    lines.push(`user -> ${iid} : HTTPS`);
    for (const b of ing.svcs) {
      const target = all.find((s) => s.id === `svc:${b}`) ?? all.find((s) => s.id === b);
      if (target) lines.push(`${iid} -> ${ids.get(target.id)} : route`);
    }
  }
  for (const p of published) {
    if (ingress.length > 0) continue;
    entries.push({ at: lines.length, weight: 1 + p.deps.length });
    lines.push(`user -> ${ids.get(p.id)} : ${label(p.ports.find((x) => /^\d+:\d+/.test(x)) ?? "", 16)}`);
  }
  for (const e of selectMainPath(entries, (x) => x.weight)) lines[e.at] += PARTICLES;
  const seen = new Set<string>();
  for (const l of links) {
    if (!known.has(l.from) || !known.has(l.to) || l.from === l.to) continue;
    const k = `${l.from}>${l.to}`;
    if (seen.has(k)) continue;
    seen.add(k);
    lines.push(`${ids.get(l.from)} -> ${ids.get(l.to)}`);
  }
  return { dsl: lines.join("\n") + "\n" };
}
