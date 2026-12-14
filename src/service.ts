// 设置项 → 共享客户端实例 (预览、诊断、生成器共用缓存与限流冷却)。
import * as vscode from "vscode";
import { AnimarkClient } from "./api/client";

export function createClient(): AnimarkClient {
  return new AnimarkClient(() => {
    const cfg = vscode.workspace.getConfiguration("animark");
    return { apiUrl: cfg.get<string>("apiUrl"), apiKey: cfg.get<string>("apiKey") };
  });
}

export const affectsService = (e: vscode.ConfigurationChangeEvent): boolean => e.affectsConfiguration("animark.apiUrl") || e.affectsConfiguration("animark.apiKey");
