import { mkdtempSync, mkdirSync, writeFileSync, rmSync } from "node:fs";
import os from "node:os";
import path from "node:path";
import { scanPaths } from "../src/generators/asset-scanner";
import type { GeneratorInput } from "../src/generators/types";
import { validateDslOffline } from "./support/offline-validate";

const made: string[] = [];

export function makeFixture(files: Record<string, string>): string {
  const root = mkdtempSync(path.join(os.tmpdir(), "animark-gen-"));
  made.push(root);
  for (const [rel, content] of Object.entries(files)) {
    const abs = path.join(root, rel);
    mkdirSync(path.dirname(abs), { recursive: true });
    writeFileSync(abs, content);
  }
  return root;
}

export function cleanupFixtures(): void {
  for (const d of made.splice(0)) rmSync(d, { recursive: true, force: true });
}

export async function inputFor(files: Record<string, string>, pick?: string[], name = "demo"): Promise<GeneratorInput> {
  const root = makeFixture(files);
  const selected = pick ? pick.map((p) => path.join(root, p)) : [root];
  return { scan: await scanPaths(selected), targetName: name };
}

/** 零错误断言: 返回告警供进一步检查 */
export async function expectValid(dsl: string): Promise<{ warnings: Array<{ code?: string; message: string }> }> {
  const out = validateDslOffline(dsl);
  if (!out.valid || out.errors.length) throw new Error(`DSL invalid: ${JSON.stringify(out.errors)}\n---\n${dsl}`);
  return { warnings: out.warnings ?? [] };
}

export const headlessValidate = async (dsl: string) => {
  const out = validateDslOffline(dsl);
  return { errors: out.errors, warnings: out.warnings ?? [] };
};
