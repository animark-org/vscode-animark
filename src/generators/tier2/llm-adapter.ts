// 双通道模型适配器: A) 宿主原生模型 (vscode.lm)  B) animark.ai.* 自定义兼容接口  C) 复制结构化 Prompt 到剪贴板。
export type Complete = (prompt: string) => Promise<string>;

export interface AiConfig { endpoint?: string; apiKey?: string; model?: string }

export interface AdapterDeps {
  /** 通道 A: 返回宿主可用的补全函数, 不可用时返回 undefined (如 Cursor / Windsurf / Antigravity 未暴露 vscode.lm) */
  hostComplete?: () => Promise<Complete | undefined>;
  config: AiConfig;
  fetchImpl?: typeof fetch;
}

export class NoModelAvailableError extends Error {
  constructor(readonly prompt: string) {
    super("No language model is available: the host does not expose vscode.lm and animark.ai.endpoint is not configured.");
    this.name = "NoModelAvailableError";
  }
}

type Flavor = { kind: "openai" | "anthropic"; url: string };

/** 由 endpoint 推断请求格式: .../messages → Anthropic; 其余按 OpenAI /v1/chat/completions (兼容 Ollama) */
export function resolveEndpoint(endpoint: string): Flavor {
  const u = endpoint.trim().replace(/\/+$/, "");
  if (/\/messages$/.test(u)) return { kind: "anthropic", url: u };
  if (/anthropic\.com$/i.test(u) || /anthropic\.com\/v1$/i.test(u)) return { kind: "anthropic", url: u.replace(/\/v1$/, "") + "/v1/messages" };
  if (/\/chat\/completions$/.test(u)) return { kind: "openai", url: u };
  if (/\/v1$/.test(u)) return { kind: "openai", url: `${u}/chat/completions` };
  return { kind: "openai", url: /^https?:\/\/[^/]+$/.test(u) ? `${u}/v1/chat/completions` : u };
}

export async function completeViaEndpoint(prompt: string, cfg: Required<Pick<AiConfig, "endpoint">> & AiConfig, fetchImpl: typeof fetch = fetch): Promise<string> {
  const f = resolveEndpoint(cfg.endpoint);
  const headers: Record<string, string> = { "content-type": "application/json" };
  let body: unknown;
  if (f.kind === "anthropic") {
    if (cfg.apiKey) headers["x-api-key"] = cfg.apiKey;
    headers["anthropic-version"] = "2023-06-01";
    body = { model: cfg.model, max_tokens: 4096, messages: [{ role: "user", content: prompt }] };
  } else {
    if (cfg.apiKey) headers.authorization = `Bearer ${cfg.apiKey}`;
    body = { model: cfg.model, messages: [{ role: "user", content: prompt }], temperature: 0.2 };
  }
  const res = await fetchImpl(f.url, { method: "POST", headers, body: JSON.stringify(body), signal: AbortSignal.timeout(120_000) });
  if (!res.ok) throw new Error(`Model endpoint returned HTTP ${res.status}: ${(await res.text().catch(() => "")).slice(0, 200)}`);
  const j = (await res.json()) as { choices?: Array<{ message?: { content?: string } }>; content?: Array<{ text?: string }> };
  const text = f.kind === "anthropic" ? (j.content ?? []).map((c) => c.text ?? "").join("") : j.choices?.[0]?.message?.content;
  if (!text) throw new Error("Model endpoint returned an empty response.");
  return text;
}

/** 选择可用通道; 全部不可用时抛 NoModelAvailableError (携带可复制的结构化 Prompt) */
export async function selectChannel(deps: AdapterDeps, promptForFallback: string): Promise<{ channel: "host" | "custom"; complete: Complete }> {
  const host = await deps.hostComplete?.().catch(() => undefined);
  if (host) return { channel: "host", complete: host };
  const { endpoint, apiKey, model } = deps.config;
  if (endpoint && endpoint.trim()) {
    return { channel: "custom", complete: (p) => completeViaEndpoint(p, { endpoint, apiKey, model }, deps.fetchImpl) };
  }
  throw new NoModelAvailableError(promptForFallback);
}
