export type RemoteErrorKind = "config" | "network" | "auth" | "rate-limit" | "server" | "bad-response";

export class RemoteError extends Error {
  constructor(
    readonly kind: RemoteErrorKind,
    message: string,
    /** 仅 rate-limit: 建议的重试等待 */
    readonly retryAfterMs?: number,
    /** 服务端以 JSON-RPC -32602 拒绝了参数 (如旧版 runner 不认识新参数) */
    readonly invalidParams = false,
    /** 仅 auth: HTTP 状态码 */
    readonly status?: number,
  ) {
    super(message);
    this.name = "RemoteError";
  }
}

/** 令牌被 401 拒绝 */
export const isUnauthorized = (e: unknown): e is RemoteError => e instanceof RemoteError && e.status === 401;
