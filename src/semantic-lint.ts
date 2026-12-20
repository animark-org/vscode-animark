// 扩展本地补的三条语义 warning (服务端 validate_dsl 没有的部分), 纯函数, 不依赖 vscode:
//   invalid-status      status 值不在该图型的取值表里 (enum: 服务端会报解析错误; aliased: 服务端静默回退)
//   max-particle-edges  带 particles: true 的连线超过上限 (服务端只在 style: true 时才有同名规则, 旧 runner 没有)
//   critical-with-error critical 与 status: error 叠在同一个元素上
// 以后这三条应移到服务端 (见 docs/ALIGN_AUDIT.md §6.5); 服务端有了之后, 这里按 code 去重, 不会出现两条。
import { currentCapabilities, type Capabilities } from "./capabilities";
import { diagramIdOf, headerIndex } from "./dsl-language";
import { isTruthy, parseProps, propertyBlocks, statusValuesFor } from "./semantics";

export interface SemanticIssue {
  /** DSL 内 1-based 行号 */
  line: number;
  /** 1-based 列 */
  column: number;
  code: "invalid-status" | "max-particle-edges" | "critical-with-error";
  message: string;
}

const norm = (v: string): string => v.trim().toLowerCase();

export function semanticIssues(lines: readonly string[], caps: Capabilities = currentCapabilities()): SemanticIssue[] {
  const head = headerIndex(lines, caps.headerRules);
  if (head < 0) return [];
  const id = diagramIdOf(lines, caps);
  const type = id ? caps.byId.get(id) : undefined;
  const out: SemanticIssue[] = [];
  const particleLines: Array<{ line: number; column: number }> = [];
  const errorWords = new Set(caps.genericStatus.error);

  for (let i = head + 1; i < lines.length; i++) {
    for (const b of propertyBlocks(lines[i])) {
      const props = parseProps(b.body, b.start);
      const get = (k: string) => props.find((p) => p.key.toLowerCase() === k);
      const particles = get("particles");
      if (particles && isTruthy(particles.value)) particleLines.push({ line: i + 1, column: particles.keyStart + 1 });

      const status = get("status");
      const sv = type?.statusValues;
      if (status && sv && sv.kind !== "generic") {
        const accepted = new Set(statusValuesFor(type, caps));
        if (status.value && !accepted.has(norm(status.value))) {
          const values = sv.values.map((v) => `\`${v}\``).join(", ");
          out.push({
            line: i + 1,
            column: status.valueStart + 1,
            code: "invalid-status",
            message: `\`status: ${status.value}\` is not a valid status in ${type!.id} diagrams (use ${values}). ${sv.onInvalid === "error" ? "The service rejects it." : "It is silently read as the default."}`,
          });
        }
      }

      const critical = get("critical");
      if (critical && isTruthy(critical.value) && status && errorWords.has(norm(status.value))) {
        out.push({
          line: i + 1,
          column: critical.keyStart + 1,
          code: "critical-with-error",
          message: "`critical: true` together with `status: error` marks the same element twice. Keep one: `status: error` for a failure, `critical` for the bottleneck. Fix: remove `critical`.",
        });
      }
    }
  }

  if (particleLines.length > caps.maxParticleEdges) {
    const at = particleLines[caps.maxParticleEdges];
    out.push({
      line: at.line,
      column: at.column,
      code: "max-particle-edges",
      message: `${particleLines.length} connectors carry \`particles: true\` (limit ${caps.maxParticleEdges}). Fix: keep particles on the main path only and remove them from the other connectors.`,
    });
  }
  return out.sort((a, b) => a.line - b.line || a.column - b.column);
}
