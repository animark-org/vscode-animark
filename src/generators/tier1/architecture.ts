// architecture: 解析 Terraform / Serverless / CDK 资源声明, 按 VPC / 子网分组构建云架构拓扑。
import { parse } from "yaml";
import type { GeneratorInput, OfflineResult } from "../types";
import { GeneratorError } from "../types";
import { IdAllocator, label } from "../dsl-util";

interface Res { type: string; name: string; body: string; icon: string; kind: "service" | "group" }
interface Edge { from: string; to: string; label?: string }

/** Terraform 资源类型 → 架构图标 (仅使用 ArchIconRegistry 里存在的图标) */
const TF_ICONS: Array<[RegExp, string]> = [
  [/^aws_(lambda_function)$/, "aws-lambda"], [/^aws_(s3_bucket)$/, "aws-s3"], [/^aws_(db_instance|rds_cluster)/, "aws-rds"],
  [/^aws_dynamodb_table$/, "aws-dynamodb"], [/^aws_elasticache/, "aws-elasticache"], [/^aws_(lb|alb)$/, "aws-alb"], [/^aws_elb$/, "aws-elb"],
  [/^aws_cloudfront_distribution$/, "aws-cloudfront"], [/^aws_route53_(zone|record)$/, "aws-route53"], [/^aws_(api_gateway_|apigatewayv2_)/, "aws-apigateway"],
  [/^aws_waf/, "aws-waf"], [/^aws_sqs_queue$/, "aws-sqs"], [/^aws_sns_topic$/, "aws-sns"], [/^aws_(cloudwatch_event_rule|eventbridge)/, "aws-eventbridge"],
  [/^aws_(instance|launch_template|autoscaling_group)$/, "aws-ec2"], [/^aws_(ecs_service|ecs_cluster)$/, "aws-ecs"], [/^aws_eks_cluster$/, "aws-eks"],
  [/^google_compute_instance/, "gcp-compute"], [/^google_container_cluster$/, "gcp-gke"], [/^google_storage_bucket$/, "gcp-storage"],
  [/^google_sql_database_instance$/, "gcp-sql"], [/^google_pubsub_topic$/, "gcp-pubsub"], [/^google_cloudfunctions/, "gcp-functions"],
  [/^aws_(kinesis|sfn)/, "aws-eventbridge"],
];

function tfBlocks(src: string): Res[] {
  const out: Res[] = [];
  for (const m of src.matchAll(/^\s*resource\s+"([\w-]+)"\s+"([\w-]+)"\s*\{/gm)) {
    let depth = 0;
    let end = src.length;
    for (let i = (m.index ?? 0) + m[0].length - 1; i < src.length; i++) {
      if (src[i] === "{") depth++;
      else if (src[i] === "}" && --depth === 0) { end = i; break; }
    }
    const body = src.slice((m.index ?? 0) + m[0].length, end);
    const type = m[1];
    if (type === "aws_vpc" || type === "google_compute_network") out.push({ type, name: m[2], body, icon: "cloud", kind: "group" });
    else if (type === "aws_subnet" || type === "google_compute_subnetwork") out.push({ type, name: m[2], body, icon: "server", kind: "group" });
    else {
      const icon = TF_ICONS.find(([re]) => re.test(type))?.[1];
      if (icon) out.push({ type, name: m[2], body, icon, kind: "service" });
    }
  }
  return out;
}

const key = (r: Res): string => `${r.type}.${r.name}`;

function terraform(files: string[], ids: IdAllocator, lines: string[], edges: Edge[]): number {
  const all = files.flatMap(tfBlocks);
  if (all.length === 0) return 0;
  const byKey = new Map(all.map((r) => [key(r), r]));
  const refs = (r: Res): string[] =>
    [...r.body.matchAll(/\b((?:aws|google)_[a-z0-9_]+)\.([\w-]+)/g)].map((m) => `${m[1]}.${m[2]}`).filter((k) => k !== key(r) && byKey.has(k));
  const parentGroup = (r: Res): string | undefined => {
    const rs = refs(r);
    const subnet = rs.find((k) => byKey.get(k)!.type.includes("subnet") && byKey.get(k)!.kind === "group");
    if (subnet) return subnet;
    return rs.find((k) => byKey.get(k)!.kind === "group");
  };
  const groups = all.filter((r) => r.kind === "group");
  const groupParent = new Map<string, string | undefined>();
  for (const g of groups) groupParent.set(key(g), g.type.includes("subnet") ? refs(g).find((k) => byKey.get(k)!.type.endsWith("vpc") || byKey.get(k)!.type.endsWith("network")) : undefined);
  const emitted = new Set<string>();
  const emitGroup = (g: Res): void => {
    if (emitted.has(key(g))) return;
    const p = groupParent.get(key(g));
    if (p && byKey.has(p)) emitGroup(byKey.get(p)!);
    emitted.add(key(g));
    lines.push(`group ${ids.get(key(g), g.name)}(${g.icon})[${label(g.name)}]${p && byKey.has(p) ? ` in ${ids.get(p)}` : ""}`);
  };
  groups.forEach(emitGroup);
  const services = all.filter((r) => r.kind === "service");
  for (const s of services) {
    const g = parentGroup(s);
    lines.push(`service ${ids.get(key(s), s.name)}(${s.icon})[${label(s.name)}]${g ? ` in ${ids.get(g)}` : ""}`);
  }
  const sset = new Set(services.map(key));
  for (const s of services) for (const k of refs(s)) if (sset.has(k)) edges.push({ from: key(s), to: k });
  return services.length;
}

function serverless(content: string, ids: IdAllocator, lines: string[], edges: Edge[]): number {
  let doc: unknown;
  try { doc = parse(content); } catch { return 0; }
  const d = doc as { functions?: Record<string, { events?: Array<Record<string, unknown>> }> } | null;
  if (!d || typeof d !== "object" || !d.functions) return 0;
  let n = 0;
  let api = false;
  for (const [name, fn] of Object.entries(d.functions)) {
    lines.push(`service ${ids.get(`fn:${name}`, name)}(aws-lambda)[${label(name)}]`);
    n++;
    for (const ev of fn?.events ?? []) {
      const kind = Object.keys(ev)[0];
      if ((kind === "http" || kind === "httpApi") && !api) { lines.push(`service ${ids.get("apigw", "api_gateway")}(aws-apigateway)[API Gateway]`); api = true; }
      const src = kind === "http" || kind === "httpApi" ? "apigw" : kind === "sqs" ? "sqs" : kind === "sns" ? "sns" : kind === "s3" ? "s3" : kind === "schedule" ? "sched" : undefined;
      if (!src) continue;
      if (!ids.has(src)) {
        const icon = { sqs: "aws-sqs", sns: "aws-sns", s3: "aws-s3", sched: "aws-eventbridge" }[src as "sqs"];
        if (icon) lines.push(`service ${ids.get(src, src)}(${icon})[${src === "sched" ? "Schedule" : src.toUpperCase()}]`);
      }
      edges.push({ from: src, to: `fn:${name}` });
    }
  }
  return n;
}

const CDK_ICONS: Array<[RegExp, string]> = [
  [/^Function$|Lambda/, "aws-lambda"], [/^Bucket$/, "aws-s3"], [/^Table$/, "aws-dynamodb"], [/^Queue$/, "aws-sqs"], [/^Topic$/, "aws-sns"],
  [/RestApi|HttpApi|LambdaRestApi/, "aws-apigateway"], [/DatabaseInstance|DatabaseCluster/, "aws-rds"], [/Distribution/, "aws-cloudfront"],
  [/ApplicationLoadBalancer/, "aws-alb"], [/^Cluster$/, "aws-ecs"], [/FargateService|Ec2Service/, "aws-fargate"], [/^Instance$/, "aws-ec2"],
];

function cdk(content: string, ids: IdAllocator, lines: string[]): number {
  let n = 0;
  for (const m of content.matchAll(/new\s+(?:[\w]+\.)?(\w+)\(\s*this\s*,\s*['"`]([\w-]+)['"`]/g)) {
    const icon = CDK_ICONS.find(([re]) => re.test(m[1]))?.[1];
    if (!icon) continue;
    lines.push(`service ${ids.get(`cdk:${m[2]}`, m[2])}(${icon})[${label(m[2])}]`);
    n++;
  }
  return n;
}

export function generateArchitecture(input: GeneratorInput): OfflineResult {
  const ids = new IdAllocator();
  const lines = ["architecture", `title ${label(input.targetName)} 云架构`, ""];
  const edges: Edge[] = [];
  let count = terraform(input.scan.files.filter((f) => f.kind === "terraform").map((f) => f.content), ids, lines, edges);
  for (const f of input.scan.files) {
    if (f.kind === "yaml" && /^functions:/m.test(f.content) && /^(service|provider):/m.test(f.content)) count += serverless(f.content, ids, lines, edges);
    else if (f.kind === "code" && /aws-cdk-lib|@aws-cdk|constructs/.test(f.content)) count += cdk(f.content, ids, lines);
  }
  if (count === 0) throw new GeneratorError("No Terraform / Serverless / CDK cloud resources found in the selection.");
  lines.push("");
  const seen = new Set<string>();
  for (const e of edges) {
    if (!ids.has(e.from) || !ids.has(e.to)) continue;
    const k = `${e.from}>${e.to}`;
    if (seen.has(k)) continue;
    seen.add(k);
    lines.push(`${ids.get(e.from)}:R --> L:${ids.get(e.to)} [uses]`);
  }
  return { dsl: lines.join("\n") + "\n" };
}
