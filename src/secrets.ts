// API 密钥: 存放于 SecretStorage, 不再写进 settings.json。
// 本模块不依赖 vscode 运行时 (只依赖下面的窄接口), 迁移 / 清除 / 回退逻辑可直接单测。

export type KeyKind = "api" | "ai";

export const KEY_INFO: Record<KeyKind, { secretId: string; setting: string; label: string }> = {
  api: { secretId: "animark.apiKey", setting: "animark.apiKey", label: "API key" },
  ai: { secretId: "animark.ai.apiKey", setting: "animark.ai.apiKey", label: "AI API key" },
};

const KINDS = Object.keys(KEY_INFO) as KeyKind[];

export interface SecretStoreLike {
  get(key: string): PromiseLike<string | undefined>;
  store(key: string, value: string): PromiseLike<void>;
  delete(key: string): PromiseLike<void>;
}

/** 旧的明文设置: 只关心用户级 (global) 的值与是否残留 */
export interface LegacySettingsLike {
  /** 读取旧设置在各作用域的值 (只要非空即视为残留) */
  read(setting: string): { global?: string; other?: string };
  /** 删除用户级设置; 失败时抛出 */
  removeGlobal(setting: string): PromiseLike<void>;
}

/** 与服务端配置校验保持一致: 可见 ASCII, 无空白 */
export function validateKey(value: string): string | undefined {
  const v = value.trim();
  if (!v) return undefined;
  return /^[\x21-\x7e]+$/.test(v) ? undefined : "Keys may only contain visible ASCII characters (no spaces).";
}

const clean = (v: string | undefined): string | undefined => {
  const t = v?.trim();
  return t ? t : undefined;
};

export interface MigrationReport {
  /** 已搬进 SecretStorage、但 settings 里仍有明文的项: 提示用户删除 */
  migrated: KeyKind[];
  /** 搬迁失败的项 (继续使用 settings 里的旧值) */
  failed: KeyKind[];
}

export class KeyStore {
  private readonly cache = new Map<KeyKind, string>();
  private readonly listeners = new Set<() => void>();
  /** 用户清除过、但旧设置没能删掉的项: 不再回退到旧设置 */
  private readonly suppressed = new Set<KeyKind>();

  constructor(private readonly secrets: SecretStoreLike, private readonly legacy: LegacySettingsLike) {}

  /** 同步读取 (请求路径用): SecretStorage 优先, 搬迁失败时回退到旧设置 */
  get(kind: KeyKind): string | undefined {
    const cached = this.cache.get(kind);
    if (cached || this.suppressed.has(kind)) return cached;
    const legacy = this.legacy.read(KEY_INFO[kind].setting);
    return clean(legacy.global) ?? clean(legacy.other);
  }

  /** 把 SecretStorage 中的值读进缓存; 读失败视为没有 */
  async load(): Promise<void> {
    for (const kind of KINDS) {
      const v = await Promise.resolve(this.secrets.get(KEY_INFO[kind].secretId)).catch(() => undefined);
      this.setCache(kind, clean(v));
    }
  }

  /** SecretStorage.onDidChange 触发时调用 (本窗口或其他窗口改了密钥) */
  async refresh(): Promise<void> {
    const before = KINDS.map((k) => this.cache.get(k));
    await this.load();
    if (KINDS.some((k, i) => this.cache.get(k) !== before[i])) this.fire();
  }

  onDidChange(fn: () => void): { dispose(): void } {
    this.listeners.add(fn);
    return { dispose: () => void this.listeners.delete(fn) };
  }

  async set(kind: KeyKind, value: string): Promise<void> {
    const v = value.trim();
    const bad = validateKey(v);
    if (!v || bad) throw new Error(bad ?? "The key is empty.");
    await this.secrets.store(KEY_INFO[kind].secretId, v);
    this.cache.set(kind, v);
    this.suppressed.delete(kind);
    this.fire();
  }

  /** 清除 SecretStorage 中的密钥, 以及仍残留在用户设置里的明文旧值 (否则下次启动又会被迁移回来) */
  async clearAll(): Promise<{ legacyRemoveFailed: KeyKind[] }> {
    const legacyRemoveFailed: KeyKind[] = [];
    for (const kind of KINDS) {
      const info = KEY_INFO[kind];
      await this.secrets.delete(info.secretId);
      this.cache.delete(kind);
      this.suppressed.add(kind);
      if (clean(this.legacy.read(info.setting).global)) {
        await Promise.resolve(this.legacy.removeGlobal(info.setting)).catch(() => legacyRemoveFailed.push(kind));
      }
    }
    this.fire();
    return { legacyRemoveFailed };
  }

  /**
   * 启动迁移: settings 里仍有明文值 → 写入 SecretStorage。
   * SecretStorage 里已有值时不覆盖 (用户可能已用命令设置过), 但仍视为"残留"让用户删掉旧设置。
   * 任何一步失败都不抛出: 该项继续用 settings 里的旧值。
   */
  async migrate(): Promise<MigrationReport> {
    const report: MigrationReport = { migrated: [], failed: [] };
    for (const kind of KINDS) {
      const info = KEY_INFO[kind];
      const legacy = clean(this.legacy.read(info.setting).global);
      if (!legacy) continue;
      try {
        if (!this.cache.get(kind)) {
          await this.secrets.store(info.secretId, legacy);
          this.cache.set(kind, legacy);
        }
        report.migrated.push(kind);
      } catch {
        report.failed.push(kind);
      }
    }
    if (report.migrated.length) this.fire();
    return report;
  }

  /** 迁移后的"删除旧设置"按钮 */
  async removeLegacy(kinds: KeyKind[]): Promise<KeyKind[]> {
    const failed: KeyKind[] = [];
    for (const kind of kinds) {
      await Promise.resolve(this.legacy.removeGlobal(KEY_INFO[kind].setting)).catch(() => failed.push(kind));
    }
    return failed;
  }

  private setCache(kind: KeyKind, v: string | undefined): void {
    if (v) this.cache.set(kind, v);
    else this.cache.delete(kind);
  }

  private fire(): void {
    for (const fn of [...this.listeners]) fn();
  }
}

export const settingNames = (kinds: KeyKind[]): string => kinds.map((k) => KEY_INFO[k].setting).join(" and ");
