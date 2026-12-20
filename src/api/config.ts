// 远端服务配置解析 (纯函数, 与 @animark-org/mcp 2.x 的规则一致: 仅 https, URL 内不得携带凭据 / query / fragment)。
import { RemoteError } from "./errors";

export const DEFAULT_API_URL = "https://www.animark.org/api/mcp";

export interface ServiceConfig {
  apiUrl: string;
  apiKey?: string;
}

export function resolveServiceConfig(raw: { apiUrl?: string; apiKey?: string }): ServiceConfig {
  const bad = (why: string) => new RemoteError("config", why);
  const configured = raw.apiUrl?.trim() || DEFAULT_API_URL;
  let url: URL;
  try {
    url = new URL(configured);
  } catch {
    throw bad("animark.apiUrl is not a valid URL.");
  }
  if (url.protocol !== "https:") throw bad("animark.apiUrl must use https.");
  if (url.username || url.password || url.search || url.hash) throw bad("animark.apiUrl must not contain credentials, a query string or a fragment.");
  const apiKey = raw.apiKey?.trim();
  if (apiKey && !/^[\x21-\x7e]+$/.test(apiKey)) throw bad("The API key contains spaces or non-ASCII characters. Run “Animark: Set API Key” to replace it.");
  return { apiUrl: url.toString().replace(/\/+$/, ""), ...(apiKey ? { apiKey } : {}) };
}
