import { describe, expect, it, vi } from "vitest";
import { AnimarkClient } from "../src/api/client";
import { KEY_INFO, KeyStore, validateKey, type LegacySettingsLike, type SecretStoreLike } from "../src/secrets";

function setup(initial: { secrets?: Record<string, string>; settings?: Record<string, string> } = {}) {
  const vault = new Map(Object.entries(initial.secrets ?? {}));
  const settings = new Map(Object.entries(initial.settings ?? {}));
  const secrets: SecretStoreLike & { failStore?: boolean } = {
    get: async (k) => vault.get(k),
    store: async (k, v) => {
      if (secrets.failStore) throw new Error("keychain locked");
      vault.set(k, v);
    },
    delete: async (k) => void vault.delete(k),
  };
  const legacy: LegacySettingsLike & { failRemove?: boolean } = {
    read: (s) => ({ global: settings.get(s) }),
    removeGlobal: async (s) => {
      if (legacy.failRemove) throw new Error("settings.json is read-only");
      settings.delete(s);
    },
  };
  return { vault, settings, secrets, legacy, keys: new KeyStore(secrets, legacy) };
}

describe("key migration", () => {
  it("moves plain-text settings into secret storage and reports what to delete", async () => {
    const t = setup({ settings: { "animark.apiKey": " tok_api ", "animark.ai.apiKey": "sk-ai" } });
    await t.keys.load();
    expect(await t.keys.migrate()).toEqual({ migrated: ["api", "ai"], failed: [] });
    expect(t.vault.get("animark.apiKey")).toBe("tok_api");
    expect(t.vault.get("animark.ai.apiKey")).toBe("sk-ai");
    expect(t.keys.get("api")).toBe("tok_api");
    // the plain-text copy stays until the user clicks the button
    expect(t.settings.size).toBe(2);
    expect(await t.keys.removeLegacy(["api", "ai"])).toEqual([]);
    expect(t.settings.size).toBe(0);
    expect(t.keys.get("api")).toBe("tok_api");
  });

  it("does nothing when settings hold no key (and ignores blank values)", async () => {
    const t = setup({ settings: { "animark.apiKey": "   " } });
    await t.keys.load();
    expect(await t.keys.migrate()).toEqual({ migrated: [], failed: [] });
    expect(t.vault.size).toBe(0);
  });

  it("never overwrites a key the user already stored, but still offers to delete the old copy", async () => {
    const t = setup({ secrets: { "animark.apiKey": "new" }, settings: { "animark.apiKey": "old" } });
    await t.keys.load();
    expect((await t.keys.migrate()).migrated).toEqual(["api"]);
    expect(t.vault.get("animark.apiKey")).toBe("new");
    expect(t.keys.get("api")).toBe("new");
  });

  it("a failed move does not break requests: the settings value keeps working", async () => {
    const t = setup({ settings: { "animark.apiKey": "tok_api" } });
    t.secrets.failStore = true;
    await t.keys.load();
    expect(await t.keys.migrate()).toEqual({ migrated: [], failed: ["api"] });
    expect(t.keys.get("api")).toBe("tok_api");
    expect(t.settings.get("animark.apiKey")).toBe("tok_api"); // untouched
  });

  it("reports removal failures instead of throwing", async () => {
    const t = setup({ settings: { "animark.apiKey": "tok" } });
    await t.keys.load();
    await t.keys.migrate();
    t.legacy.failRemove = true;
    expect(await t.keys.removeLegacy(["api"])).toEqual(["api"]);
  });
});

describe("set / clear", () => {
  it("stores a validated key and notifies listeners", async () => {
    const t = setup();
    const changed = vi.fn();
    t.keys.onDidChange(changed);
    await t.keys.set("ai", " sk-new ");
    expect(t.vault.get(KEY_INFO.ai.secretId)).toBe("sk-new");
    expect(t.keys.get("ai")).toBe("sk-new");
    expect(changed).toHaveBeenCalledTimes(1);
    await expect(t.keys.set("api", "has space")).rejects.toThrow(/ASCII/);
    await expect(t.keys.set("api", "   ")).rejects.toThrow();
    expect(validateKey("ok_token-1")).toBeUndefined();
    expect(validateKey("密钥")).toMatch(/ASCII/);
    expect(validateKey("")).toBeUndefined(); // empty means "no change" in the input box
  });

  it("Clear API Keys empties both secrets and the leftover plain-text settings", async () => {
    const t = setup({ secrets: { "animark.apiKey": "a", "animark.ai.apiKey": "b" }, settings: { "animark.apiKey": "a" } });
    await t.keys.load();
    const changed = vi.fn();
    t.keys.onDidChange(changed);
    expect(await t.keys.clearAll()).toEqual({ legacyRemoveFailed: [] });
    expect(t.vault.size).toBe(0);
    expect(t.settings.size).toBe(0);
    expect(t.keys.get("api")).toBeUndefined();
    expect(t.keys.get("ai")).toBeUndefined();
    expect(changed).toHaveBeenCalled();
    // not re-migrated at the next start
    await t.keys.load();
    expect((await t.keys.migrate()).migrated).toEqual([]);
  });

  it("a cleared key stays cleared even when the old setting could not be removed", async () => {
    const t = setup({ settings: { "animark.apiKey": "stuck" } });
    t.legacy.failRemove = true;
    await t.keys.load();
    expect(t.keys.get("api")).toBe("stuck");
    expect(await t.keys.clearAll()).toEqual({ legacyRemoveFailed: ["api"] });
    expect(t.keys.get("api")).toBeUndefined();
  });

  it("refresh() picks up a key changed in another window and fires once", async () => {
    const t = setup();
    await t.keys.load();
    const changed = vi.fn();
    t.keys.onDidChange(changed);
    t.vault.set("animark.apiKey", "from-other-window");
    await t.keys.refresh();
    await t.keys.refresh();
    expect(t.keys.get("api")).toBe("from-other-window");
    expect(changed).toHaveBeenCalledTimes(1);
  });
});

describe("request headers", () => {
  const valid = { valid: true, errors: [], svg: "<svg/>", width: 1, height: 1, theme: "light" };
  async function headersFor(keys: KeyStore): Promise<Record<string, string>> {
    let seen: Record<string, string> = {};
    const fetchImpl = (async (_u: unknown, init: { headers: Record<string, string>; body: string }) => {
      seen = init.headers;
      const { id } = JSON.parse(init.body) as { id: number };
      return new Response(JSON.stringify({ jsonrpc: "2.0", id, result: { structuredContent: valid } }), { headers: { "content-type": "application/json" } });
    }) as unknown as typeof fetch;
    await new AnimarkClient(() => ({ apiUrl: undefined, apiKey: keys.get("api") }), fetchImpl).render("flowchart\na -> b", "light");
    return seen;
  }

  it("sends no Authorization header when no key is stored anywhere", async () => {
    const t = setup();
    await t.keys.load();
    const h = await headersFor(t.keys);
    expect(h.Authorization).toBeUndefined();
    expect(Object.keys(h).sort()).toEqual(["Accept", "Content-Type", "User-Agent"]);
  });

  it("sends the stored key as a bearer token", async () => {
    const t = setup({ secrets: { "animark.apiKey": "tok_secret" } });
    await t.keys.load();
    expect((await headersFor(t.keys)).Authorization).toBe("Bearer tok_secret");
  });

  it("sends no header after Clear API Keys", async () => {
    const t = setup({ secrets: { "animark.apiKey": "tok_secret" } });
    await t.keys.load();
    await t.keys.clearAll();
    expect((await headersFor(t.keys)).Authorization).toBeUndefined();
  });
});
