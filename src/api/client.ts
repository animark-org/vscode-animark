// Animark 远端服务的无状态客户端: 一次工具调用 = 一次 JSON-RPC `tools/call` POST。解析与渲染全部在服务端完成。
import { classifyQuota, serverNote, unauthorizedMessage, withServerNote, type KeyCheck } from "./auth";
import { resolveServiceConfig, type ServiceConfig } from "./config";
import { isUnauthorized, RemoteError } from "./errors";

export const MAX_DSL_CHARS = 100_000;
const TIMEOUT_MS = 20_000;
const CACHE_ENTRIES = 40;
const DEFAULT_RETRY_AFTER_MS = 30_000;
const SSO_REQUIRED_MESSAGE = "Organization enforces SSO. Please sign in via your organization's SAML SSO and generate a new API token.";

export type Theme = "light" | "dark";
export type RenderLocale = "zh-CN" | "en";

/** IDE 界面语言 → 画布内置文字语言: zh 开头 (zh-cn / zh-tw / zh-hk …) 一律 zh-CN, 其余 en */
export function renderLocaleOf(language: string | undefined): RenderLocale {
  return /^zh(\b|[-_])/i.test((language ?? "").trim()) ? "zh-CN" : "en";
}

export interface DslIssue {
  line?: number;
  column?: number;
  code?: string;
  message: string;
  /** 样式规则 (validate_dsl style: true) 的严重度 / 修复建议 / 说明页 */
  severity?: string;
  fix?: string;
  docs?: string;
}

export interface ValidationResult {
  valid: boolean;
  diagramType?: string;
  errors: DslIssue[];
  warnings?: DslIssue[];
}

export interface RenderResult extends ValidationResult {
  svg?: string;
  width?: number;
  height?: number;
  theme?: Theme;
}

export interface LintDiagnostic {
  ruleId: string;
  severity: "error" | "warning" | "info";
  message: string;
  line?: number;
  remediation?: string;
}

export interface LintResult {
  supported: boolean;
  diagnostics: LintDiagnostic[];
}

export interface DiagramTypeInfo {
  id: string;
  skeleton: string;
}

export interface RpcRequest {
  url: string;
  init: { method: "POST"; headers: Record<string, string>; body: string; redirect: "error" };
}

export function buildRpcRequest(config: ServiceConfig, id: number, tool: string, args: Record<string, unknown>): RpcRequest {
  return rpcRequest(config, id, "tools/call", { name: tool, arguments: args });
}

function rpcRequest(config: ServiceConfig, id: number, method: string, params?: Record<string, unknown>): RpcRequest {
  const headers: Record<string, string> = {
    Accept: "application/json, text/event-stream",
    "Content-Type": "application/json",
    "User-Agent": "animark-vscode",
  };
  if (config.apiKey) headers.Authorization = `Bearer ${config.apiKey}`;
  return {
    url: config.apiUrl,
    init: { method: "POST", headers, redirect: "error", body: JSON.stringify({ jsonrpc: "2.0", id, method, ...(params ? { params } : {}) }) },
  };
}

function parseJson(text: string): unknown {
  try {
    return JSON.parse(text);
  } catch {
    return null;
  }
}

/** 响应可能是 application/json, 也可能是 text/event-stream (私有部署 / 网关) */
function rpcMessage(text: string, contentType: string, id: number): unknown {
  if (!contentType.includes("text/event-stream")) return parseJson(text);
  for (const event of text.split(/\r?\n\r?\n/)) {
    const data = event.split(/\r?\n/).filter((l) => l.startsWith("data:")).map((l) => l.slice(5).trim()).join("\n");
    const message = parseJson(data) as { id?: unknown } | null;
    if (message?.id === id) return message;
  }
  return null;
}

const issues = (v: unknown): DslIssue[] => (Array.isArray(v) ? v.filter((i): i is DslIssue => typeof (i as DslIssue)?.message === "string") : []);

export class AnimarkClient {
  private nextId = 1;
  private readonly cache = new Map<string, Promise<Record<string, unknown>>>();
  private readonly cooldown = new Map<string, number>();
  /** 不认识 locale 参数的端点 (旧版 runner): 之后不再带 locale */
  private readonly noLocale = new Set<string>();
  /** 不认识 style 参数的端点 (旧版 runner): 之后不再带 style */
  private readonly noStyle = new Set<string>();
  /** style: true 的校验结果, 键 = apiUrl + DSL; 内容没变就不再请求 */
  private readonly styleCache = new Map<string, ValidationResult>();

  constructor(
    private readonly settings: () => { apiUrl?: string; apiKey?: string },
    private readonly fetchImpl: typeof fetch = (...a) => fetch(...a),
    private readonly now: () => number = Date.now,
    /** 返回要请求的画布语言; 缺省则不发 locale */
    private readonly locale: () => RenderLocale | undefined = () => undefined,
    /** 任何请求收到 401 时调用 (包括结果被静默丢弃的能力数据请求) */
    private readonly onUnauthorized: (message: string) => void = () => {},
  ) {}

  /** 发一次 tools/list, 从状态码与 RateLimit-Limit 判断令牌; 不走缓存与冷却, 也不触发 onUnauthorized (调用方自己展示结果) */
  async checkKey(): Promise<KeyCheck> {
    const config = resolveServiceConfig(this.settings());
    const id = this.nextId++;
    const { res, text } = await this.post(config, rpcRequest(config, id, "tools/list"));
    if (res.status === 401 && !text.includes("SSO_REQUIRED")) return { outcome: "invalid", message: unauthorizedMessage(config, text, this.locale()) };
    const limit = res.headers.get("ratelimit-limit");
    // 429 带额度头时照样能判断令牌
    if (!(res.status === 429 && limit !== null)) {
      this.refuse(config, res, text);
      const rpc = rpcMessage(text, res.headers.get("content-type") ?? "", id) as { result?: unknown } | null;
      if (!rpc?.result) throw new RemoteError("bad-response", "The endpoint did not return an MCP tool list.");
    }
    return classifyQuota(config, limit, res.status === 429);
  }

  private async post(config: ServiceConfig, request: RpcRequest): Promise<{ res: Response; text: string }> {
    try {
      const res = await this.fetchImpl(request.url, { ...request.init, signal: AbortSignal.timeout(TIMEOUT_MS) });
      return { res, text: await res.text() };
    } catch (e) {
      const cause = (e as { cause?: { code?: string } }).cause?.code ?? (e instanceof Error ? e.message : String(e));
      throw new RemoteError("network", `Cannot reach ${config.apiUrl} (${cause}).`);
    }
  }

  /** 非 2xx 响应 → RemoteError */
  private refuse(config: ServiceConfig, res: Response, text: string): void {
    if (res.status === 429) {
      const seconds = Number(res.headers.get("retry-after"));
      const ms = seconds > 0 ? seconds * 1000 : DEFAULT_RETRY_AFTER_MS;
      this.cooldown.set(config.apiUrl, this.now() + ms);
      throw new RemoteError("rate-limit", `Rate limited by the Animark service; retrying in ${Math.ceil(ms / 1000)}s.`, ms);
    }
    // the code may arrive as a JSON field, inside a JSON-RPC error or as plain text from a gateway
    if ((res.status === 401 || res.status === 403) && text.includes("SSO_REQUIRED")) throw new RemoteError("auth", SSO_REQUIRED_MESSAGE, undefined, false, res.status === 401 ? 401 : 403);
    if (res.status === 401) throw new RemoteError("auth", unauthorizedMessage(config, text, this.locale()), undefined, false, 401);
    if (res.status === 403) throw new RemoteError("auth", withServerNote("The service rejected the request (HTTP 403). Run “Animark: Set API Key” to update it.", serverNote(text), "en"), undefined, false, 403);
    if (!res.ok) throw new RemoteError("server", `The Animark service returned HTTP ${res.status}.`);
  }

  /** 该端点是否已知不支持 locale */
  localeUnsupported(): boolean {
    return this.noLocale.has(resolveServiceConfig(this.settings()).apiUrl);
  }

  private renderArgs(dsl: string, theme: Theme, withLocale: boolean): Record<string, unknown> {
    const locale = withLocale ? this.locale() : undefined;
    return locale ? { dsl, theme, locale } : { dsl, theme };
  }

  async render(dsl: string, theme: Theme): Promise<RenderResult> {
    const url = resolveServiceConfig(this.settings()).apiUrl;
    const withLocale = !this.noLocale.has(url);
    let d: Record<string, unknown>;
    try {
      d = await this.call("render_diagram", this.renderArgs(dsl, theme, withLocale));
    } catch (e) {
      // 旧版 runner 的参数校验拒绝了 locale: 去掉后重试一次, 并记住这个端点不支持
      if (!(withLocale && this.locale() && e instanceof RemoteError && e.invalidParams)) throw e;
      this.noLocale.add(url);
      d = await this.call("render_diagram", this.renderArgs(dsl, theme, false));
    }
    const valid = d.valid === true;
    if (valid && !(typeof d.svg === "string" && d.svg.startsWith("<svg"))) throw new RemoteError("bad-response", "The service returned no SVG.");
    return {
      ...this.validationOf(d),
      ...(valid ? { svg: d.svg as string, width: Number(d.width), height: Number(d.height), theme: d.theme === "dark" ? "dark" : "light" } : {}),
    };
  }

  /**
   * 同一份 DSL 已经请求过渲染时直接复用其校验结论, 省一次限流额度。
   * style: true 时改走 validate_dsl (渲染结果不含样式规则的 warning); 端点不认识 style 参数 (旧 runner) 时去掉重试一次并记住。
   */
  async validate(dsl: string, options: { style?: boolean } = {}): Promise<ValidationResult> {
    const config = resolveServiceConfig(this.settings());
    const style = options.style === true && !this.noStyle.has(config.apiUrl);
    if (!style) {
      for (const theme of ["light", "dark"] as const) {
        for (const withLocale of [true, false]) {
          const hit = this.cache.get(this.key(config, "render_diagram", this.renderArgs(dsl, theme, withLocale)));
          if (hit) return this.validationOf(await hit);
        }
      }
      return this.validationOf(await this.call("validate_dsl", { dsl }));
    }
    const key = JSON.stringify([config.apiUrl, dsl]);
    const hit = this.styleCache.get(key);
    if (hit) return hit;
    try {
      const result = this.validationOf(await this.call("validate_dsl", { dsl, style: true }));
      this.styleCache.set(key, result);
      if (this.styleCache.size > CACHE_ENTRIES) this.styleCache.delete(this.styleCache.keys().next().value as string);
      return result;
    } catch (e) {
      if (!(e instanceof RemoteError && e.invalidParams)) throw e;
      this.noStyle.add(config.apiUrl);
      return this.validate(dsl);
    }
  }

  /** 这份 DSL 已有的 style 校验结果 (语法诊断直接用它, 不再单独请求); 没有则 undefined */
  cachedStyle(dsl: string): ValidationResult | undefined {
    return this.styleCache.get(JSON.stringify([resolveServiceConfig(this.settings()).apiUrl, dsl]));
  }

  /** 该端点是否已知不支持 style (此时扩展本地补语义 warning) */
  styleUnsupported(): boolean {
    return this.noStyle.has(resolveServiceConfig(this.settings()).apiUrl);
  }

  async lint(dsl: string): Promise<LintResult> {
    const d = await this.call("lint_architecture", { dsl });
    if (!Array.isArray(d.diagnostics)) throw new RemoteError("bad-response", "The service returned no lint diagnostics.");
    return { supported: d.supported !== false, diagnostics: d.diagnostics as LintDiagnostic[] };
  }

  async listTypes(): Promise<DiagramTypeInfo[]> {
    const d = await this.call("list_diagram_types", {});
    return Array.isArray(d.types) ? (d.types as DiagramTypeInfo[]) : [];
  }

  /** list_diagram_types 的完整响应 (类型 + capabilities), 由 capabilities.ts 校验后采用; 与 listTypes 共用同一份缓存 */
  listCapabilities(): Promise<Record<string, unknown>> {
    return this.call("list_diagram_types", {});
  }

  /** 当前端点的规范地址 (能力数据按它缓存); 配置不合法时抛 RemoteError */
  endpoint(): string {
    return resolveServiceConfig(this.settings()).apiUrl;
  }

  private validationOf(d: Record<string, unknown>): ValidationResult {
    if (typeof d.valid !== "boolean") throw new RemoteError("bad-response", "The service returned no validation verdict.");
    const warnings = issues(d.warnings);
    return { valid: d.valid, ...(typeof d.diagramType === "string" ? { diagramType: d.diagramType } : {}), errors: issues(d.errors), ...(warnings.length ? { warnings } : {}) };
  }

  private key(config: ServiceConfig, tool: string, args: Record<string, unknown>): string {
    return JSON.stringify([config.apiUrl, config.apiKey ?? "", tool, args]);
  }

  /** LRU + 进行中请求合并; 失败结果不缓存 */
  private call(tool: string, args: Record<string, unknown>): Promise<Record<string, unknown>> {
    let config: ServiceConfig;
    try {
      config = resolveServiceConfig(this.settings());
    } catch (e) {
      return Promise.reject(e);
    }
    const key = this.key(config, tool, args);
    const hit = this.cache.get(key);
    if (hit) {
      this.cache.delete(key);
      this.cache.set(key, hit);
      return hit;
    }
    const wait = (this.cooldown.get(config.apiUrl) ?? 0) - this.now();
    if (wait > 0) return Promise.reject(new RemoteError("rate-limit", `Rate limited by the Animark service; retrying in ${Math.ceil(wait / 1000)}s.`, wait));
    const p = this.send(config, tool, args);
    this.cache.set(key, p);
    if (this.cache.size > CACHE_ENTRIES) this.cache.delete(this.cache.keys().next().value as string);
    p.catch(() => this.cache.delete(key));
    return p;
  }

  private async send(config: ServiceConfig, tool: string, args: Record<string, unknown>): Promise<Record<string, unknown>> {
    if (typeof args.dsl === "string" && args.dsl.length > MAX_DSL_CHARS) throw new RemoteError("config", `The diagram exceeds ${MAX_DSL_CHARS} characters.`);
    const id = this.nextId++;
    const { res, text } = await this.post(config, buildRpcRequest(config, id, tool, args));
    try {
      this.refuse(config, res, text);
    } catch (e) {
      if (isUnauthorized(e)) this.onUnauthorized(e.message);
      throw e;
    }
    const rpc = rpcMessage(text, res.headers.get("content-type") ?? "", id) as
      | { result?: { structuredContent?: Record<string, unknown>; isError?: boolean }; error?: { code?: number; message?: string } }
      | null;
    if (rpc?.error) throw new RemoteError("server", `The Animark service reported: ${rpc.error.message ?? "unknown error"}`, undefined, rpc.error.code === -32602);
    const data = rpc?.result?.structuredContent;
    if (!data) throw new RemoteError("bad-response", "The endpoint did not return an MCP tool result.");
    if (rpc?.result?.isError) throw new RemoteError("server", "The Animark service could not process the diagram.");
    return data;
  }
}
