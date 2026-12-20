// 设置项 + SecretStorage → 共享客户端实例 (预览、诊断、生成器共用缓存与限流冷却)。
import * as vscode from "vscode";
import { AnimarkClient, renderLocaleOf } from "./api/client";
import type { KeyStore } from "./secrets";

export function createClient(keys: KeyStore): AnimarkClient {
  return new AnimarkClient(() => ({ apiUrl: vscode.workspace.getConfiguration("animark").get<string>("apiUrl"), apiKey: keys.get("api") }), undefined, undefined, () => renderLocaleOf(vscode.env.language));
}

/** 地址设置或密钥变化: 预览与诊断据此重发请求 (密钥变化来自 KeyStore.onDidChange) */
export const affectsService = (e: vscode.ConfigurationChangeEvent): boolean => e.affectsConfiguration("animark.apiUrl") || e.affectsConfiguration("animark.apiKey");
