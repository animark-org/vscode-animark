// 令牌相关的文案与判定 (纯函数): 401 提示与 Check API Key 的结果, 中英文。
import type { ServiceConfig } from "./config";

export const TOKENS_URL = "https://www.animark.org/settings/tokens";
/** 匿名请求每分钟的额度; 带令牌仍返回这个数, 说明令牌没有被识别 */
export const ANONYMOUS_LIMIT = 60;
/** 服务端说明最多保留这么长: 整条提示要放得进预览横幅 (500 字符) */
const MAX_NOTE = 160;

export type MessageLocale = "zh-CN" | "en" | undefined;

/** 官方云端; 其他地址是私有部署 / runner, 令牌不在网页上新建 */
export function isOfficialEndpoint(apiUrl: string): boolean {
  const host = new URL(apiUrl).hostname;
  return host === "www.animark.org" || host === "animark.org";
}

/** 响应体里服务端给出的说明: 顶层 message 或 JSON-RPC error.message */
export function serverNote(body: string): string | undefined {
  let data: { message?: unknown; error?: { message?: unknown } } | null;
  try {
    data = JSON.parse(body);
  } catch {
    return undefined;
  }
  const raw = typeof data?.message === "string" ? data.message : data?.error?.message;
  if (typeof raw !== "string") return undefined;
  const text = raw.replace(/[\u0000-\u001f\u007f]+/g, " ").trim();
  if (!text) return undefined;
  return text.length > MAX_NOTE ? `${text.slice(0, MAX_NOTE - 1)}…` : text;
}

export function withServerNote(message: string, note: string | undefined, locale: MessageLocale): string {
  if (!note) return message;
  return locale === "zh-CN" ? `${message}服务端说明: ${note}` : `${message} Server: ${note}`;
}

/** HTTP 401 的提示 */
export function unauthorizedMessage(config: ServiceConfig, body: string, locale: MessageLocale): string {
  const zh = locale === "zh-CN";
  let message: string;
  if (!isOfficialEndpoint(config.apiUrl)) {
    message = zh
      ? `该端点${config.apiKey ? "拒绝了令牌 (HTTP 401): 令牌无效、已过期或已吊销" : "要求提供令牌 (HTTP 401)"}。自托管 runner 请核对 ANIMARK_RUNNER_TOKEN, 再运行「Animark: Set API Key」。`
      : `${config.apiKey ? "The endpoint rejected the token (HTTP 401): it is invalid, expired or revoked." : "The endpoint requires a token (HTTP 401)."} For a self-hosted runner check ANIMARK_RUNNER_TOKEN, then run “Animark: Set API Key”.`;
  } else {
    message = zh
      ? `Animark API 令牌无效、已过期或已吊销 (HTTP 401)。请在头像菜单 → API Token 新建 (${TOKENS_URL}), 然后运行「Animark: Set API Key」。`
      : `Your Animark API token is invalid, expired or revoked (HTTP 401). Create a new one from the avatar menu → API Token (${TOKENS_URL}), then run “Animark: Set API Key”.`;
  }
  return withServerNote(message, serverNote(body), locale);
}

export type KeyCheck =
  /** 令牌被识别 */
  | { outcome: "valid"; limit: number; exhausted: boolean }
  /** 没有设置令牌, 按匿名计 */
  | { outcome: "anonymous"; limit: number }
  /** 带了令牌但按匿名计 */
  | { outcome: "unrecognized"; limit: number }
  /** 401 */
  | { outcome: "invalid"; message: string }
  /** 端点不返回额度响应头, 或不是官方云端: 无法判断 */
  | { outcome: "unknown"; hasKey: boolean; limit?: number };

export function classifyQuota(config: ServiceConfig, header: string | null, exhausted: boolean): KeyCheck {
  const limit = header === null ? NaN : Number.parseInt(header, 10);
  const hasKey = config.apiKey !== undefined;
  if (!Number.isFinite(limit)) return { outcome: "unknown", hasKey };
  if (!isOfficialEndpoint(config.apiUrl)) return { outcome: "unknown", hasKey, limit };
  if (!hasKey) return { outcome: "anonymous", limit };
  return limit <= ANONYMOUS_LIMIT ? { outcome: "unrecognized", limit } : { outcome: "valid", limit, exhausted };
}

export interface KeyCheckReport {
  level: "info" | "warning" | "error";
  message: string;
  /** 是否附「Set API Key」与令牌页按钮 */
  offerKey: boolean;
}

export function describeKeyCheck(r: KeyCheck, locale: MessageLocale): KeyCheckReport {
  const zh = locale === "zh-CN";
  switch (r.outcome) {
    case "valid":
      return {
        level: "info",
        offerKey: false,
        message: zh
          ? `API 令牌有效: 额度为每分钟 ${r.limit} 次请求${r.exhausted ? " (本分钟已用完)" : ""}。`
          : `The API token is valid: ${r.limit} requests per minute${r.exhausted ? " (used up for this minute)" : ""}.`,
      };
    case "anonymous":
      return {
        level: "info",
        offerKey: true,
        message: zh
          ? `未设置 API 令牌: 请求按匿名计, 每个 IP 每分钟 ${r.limit} 次。可在头像菜单 → API Token 新建 (${TOKENS_URL})。`
          : `No API token is set: requests count as anonymous, ${r.limit} per minute per IP. Create a token from the avatar menu → API Token (${TOKENS_URL}).`,
      };
    case "unrecognized":
      return {
        level: "warning",
        offerKey: true,
        message: zh
          ? `API 令牌没有被识别: 请求仍按匿名计, 每分钟 ${r.limit} 次。请在头像菜单 → API Token 新建 (${TOKENS_URL})。`
          : `The API token was not recognised: requests still count as anonymous, ${r.limit} per minute. Create a token from the avatar menu → API Token (${TOKENS_URL}).`,
      };
    case "invalid":
      return { level: "error", offerKey: true, message: r.message };
    case "unknown": {
      const quota = r.limit === undefined ? (zh ? "没有返回 RateLimit-Limit 响应头" : "sends no RateLimit-Limit header") : zh ? `返回的额度是每分钟 ${r.limit} 次` : `reports ${r.limit} requests per minute`;
      return {
        level: "info",
        offerKey: false,
        message: zh
          ? `无法判断: 该端点${quota}${r.hasKey ? ", 请求没有被拒绝, 但不能确认令牌是否经过校验" : ", 当前未设置令牌"}。`
          : `Cannot tell: this endpoint ${quota}. ${r.hasKey ? "The request was not rejected, but that does not prove the token was checked." : "No token is set."}`,
      };
    }
  }
}
