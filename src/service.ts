// 设置项 + SecretStorage → 共享客户端实例 (预览、诊断、生成器共用缓存与限流冷却)。
import * as vscode from "vscode";
import { AnimarkClient, renderLocaleOf } from "./api/client";
import { authNotice } from "./auth-ui";
import { capabilityStore } from "./capabilities";
import type { KeyStore } from "./secrets";
import { isAnimarkDoc } from "./sources";

export function createClient(keys: KeyStore): AnimarkClient {
  return new AnimarkClient(() => ({ apiUrl: vscode.workspace.getConfiguration("animark").get<string>("apiUrl"), apiKey: keys.get("api") }), undefined, undefined, () => renderLocaleOf(vscode.env.language), (message) => authNotice.once(message));
}

/** 地址设置或密钥变化: 预览与诊断据此重发请求 (密钥变化来自 KeyStore.onDidChange) */
export const affectsService = (e: vscode.ConfigurationChangeEvent): boolean => e.affectsConfiguration("animark.apiUrl") || e.affectsConfiguration("animark.apiKey");

/**
 * 能力数据 (图型清单 / 别名 / 语义键 / status 取值 / 上限): 第一次出现 .animark 文档时向当前端点取一次 list_diagram_types (不含任何图表文本),
 * 按 apiUrl 缓存在内存; 失败、超时或 schemaVersion 不认识时继续用打包快照。地址或密钥变化时对新端点再取一次。
 * 返回的 onDidChange 在数据更新后触发, 诊断据此重跑。
 */
export function registerCapabilities(client: AnimarkClient, onKeysChanged?: (fn: () => void) => { dispose(): void }): vscode.Disposable & { onDidChange: vscode.Event<void> } {
  const changed = new vscode.EventEmitter<void>();
  let wanted = vscode.workspace.textDocuments.some(isAnimarkDoc);
  let running: Promise<void> | undefined;

  const refresh = (): void => {
    if (!wanted || running) return;
    let url: string;
    try {
      url = client.endpoint();
    } catch {
      capabilityStore.use(undefined);
      return;
    }
    const before = capabilityStore.current();
    running = capabilityStore.refresh(url, () => client.listCapabilities()).then(() => {
      if (capabilityStore.current() !== before) changed.fire();
    }).finally(() => { running = undefined; });
  };

  refresh();
  const disposable = vscode.Disposable.from(
    changed,
    vscode.workspace.onDidOpenTextDocument((doc) => {
      if (isAnimarkDoc(doc)) { wanted = true; refresh(); }
    }),
    vscode.workspace.onDidChangeConfiguration((e) => { if (affectsService(e)) refresh(); }),
    onKeysChanged?.(refresh) ?? { dispose() {} },
  );
  return Object.assign(disposable, { onDidChange: changed.event });
}
