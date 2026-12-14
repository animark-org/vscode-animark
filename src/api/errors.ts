export type RemoteErrorKind = "config" | "network" | "auth" | "rate-limit" | "server" | "bad-response";

export class RemoteError extends Error {
  constructor(
    readonly kind: RemoteErrorKind,
    message: string,
    /** 仅 rate-limit: 建议的重试等待 */
    readonly retryAfterMs?: number,
  ) {
    super(message);
    this.name = "RemoteError";
  }
}
