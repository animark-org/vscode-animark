import path from "node:path";
import { describe, expect, it, vi } from "vitest";
import { resolveOutputDir, toSettingValue, type OutputDirDeps } from "../src/generators/output-dir";

const BASE = path.join(path.sep, "ws");

function deps(over: Partial<OutputDirDeps> & { dirs?: string[]; pick?: string | undefined; confirm?: boolean } = {}) {
  const dirs = new Set(over.dirs ?? []);
  const pick = vi.fn(async () => ("pick" in over ? over.pick : "diagrams"));
  const confirmCreate = vi.fn(async () => over.confirm ?? true);
  const mkdir = vi.fn(async (d: string) => void dirs.add(d));
  const remember = vi.fn(async () => {});
  const d: OutputDirDeps = {
    explicit: undefined,
    base: BASE,
    canRemember: true,
    exists: async (p) => dirs.has(p),
    mkdir,
    remember,
    ui: { pick, confirmCreate },
    ...over,
  };
  return { d, pick, confirmCreate, mkdir, remember };
}

describe("output directory", () => {
  it("first run: asks (suggesting diagrams/), confirms creation, then remembers the choice", async () => {
    const t = deps();
    expect(await resolveOutputDir(t.d)).toBe(path.join(BASE, "diagrams"));
    expect(t.pick).toHaveBeenCalledWith({ suggested: "diagrams", existing: [] });
    expect(t.confirmCreate).toHaveBeenCalledWith(path.join(BASE, "diagrams"));
    expect(t.mkdir).toHaveBeenCalledOnce();
    expect(t.remember).toHaveBeenCalledWith("diagrams");
  });

  it("offers folders that already exist, and does not ask to create a folder that is there", async () => {
    const t = deps({ dirs: [path.join(BASE, "docs", "diagrams"), path.join(BASE, "docs")], pick: "docs/diagrams" });
    expect(await resolveOutputDir(t.d)).toBe(path.join(BASE, "docs", "diagrams"));
    expect(t.pick).toHaveBeenCalledWith({ suggested: "diagrams", existing: ["docs/diagrams", "docs"] });
    expect(t.confirmCreate).not.toHaveBeenCalled();
    expect(t.mkdir).not.toHaveBeenCalled();
    expect(t.remember).toHaveBeenCalledWith("docs/diagrams");
  });

  it("an explicitly configured directory is used as before: no question, nothing re-saved", async () => {
    const t = deps({ explicit: "docs/diagrams", dirs: [path.join(BASE, "docs", "diagrams")] });
    expect(await resolveOutputDir(t.d)).toBe(path.join(BASE, "docs", "diagrams"));
    expect(t.pick).not.toHaveBeenCalled();
    expect(t.remember).not.toHaveBeenCalled();
  });

  it("an absolute configured directory is honoured", async () => {
    const abs = path.join(path.sep, "elsewhere", "out");
    const t = deps({ explicit: abs, dirs: [abs] });
    expect(await resolveOutputDir(t.d)).toBe(abs);
  });

  it("never creates a missing directory silently, even a configured one", async () => {
    const t = deps({ explicit: "a/b/c", confirm: false });
    expect(await resolveOutputDir(t.d)).toBeUndefined();
    expect(t.confirmCreate).toHaveBeenCalledWith(path.join(BASE, "a", "b", "c"));
    expect(t.mkdir).not.toHaveBeenCalled();
    expect(t.remember).not.toHaveBeenCalled();
  });

  it("cancelling the picker aborts and remembers nothing", async () => {
    const t = deps({ pick: undefined });
    expect(await resolveOutputDir(t.d)).toBeUndefined();
    expect(t.mkdir).not.toHaveBeenCalled();
    expect(t.remember).not.toHaveBeenCalled();
  });

  it("declining to create the folder does not save the choice", async () => {
    const t = deps({ confirm: false });
    expect(await resolveOutputDir(t.d)).toBeUndefined();
    expect(t.remember).not.toHaveBeenCalled();
  });

  it("without a workspace the choice is used once but not saved; a failing save does not block the run", async () => {
    const t = deps({ canRemember: false });
    expect(await resolveOutputDir(t.d)).toBe(path.join(BASE, "diagrams"));
    expect(t.remember).not.toHaveBeenCalled();
    const u = deps();
    u.remember.mockRejectedValueOnce(new Error("read-only workspace"));
    expect(await resolveOutputDir(u.d)).toBe(path.join(BASE, "diagrams"));
  });

  it("stores workspace-relative choices with forward slashes, outside paths as absolute", () => {
    expect(toSettingValue(path.join(BASE, "docs", "diagrams"), BASE)).toBe("docs/diagrams");
    expect(toSettingValue(path.join(path.sep, "other", "x"), BASE)).toBe(path.join(path.sep, "other", "x"));
    expect(toSettingValue(BASE, BASE)).toBe(BASE);
    expect(toSettingValue("/x", undefined)).toBe("/x");
  });
});
