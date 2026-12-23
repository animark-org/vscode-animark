import { readFileSync } from "node:fs";
import path from "node:path";
import { describe, expect, it } from "vitest";

const root = path.resolve(__dirname, "..");
const manifest = JSON.parse(readFileSync(path.join(root, "package.json"), "utf8"));
const props = manifest.contributes.configuration.properties;

describe("key commands and deprecated settings", () => {
  it("contributes the three key commands under the Animark category", () => {
    const cmds = Object.fromEntries(manifest.contributes.commands.map((c: { command: string; title: string; category: string }) => [c.command, c]));
    expect(cmds["animark.setApiKey"]).toMatchObject({ title: "Set API Key", category: "Animark" });
    expect(cmds["animark.setAiApiKey"]).toMatchObject({ title: "Set AI API Key", category: "Animark" });
    expect(cmds["animark.clearApiKeys"]).toMatchObject({ title: "Clear API Keys", category: "Animark" });
  });

  it("registers them at activation and wires the secret store into the client", () => {
    const ext = readFileSync(path.join(root, "src/extension.ts"), "utf8");
    const keys = readFileSync(path.join(root, "src/key-commands.ts"), "utf8");
    for (const id of ["animark.setApiKey", "animark.setAiApiKey", "animark.clearApiKeys", "animark.checkApiKey"]) expect(keys).toContain(`"${id}"`);
    expect(ext).toContain("registerKeyCommands(keys, client)");
    expect(ext).toContain("createClient(keys)");
    expect(readFileSync(path.join(root, "src/service.ts"), "utf8")).not.toMatch(/get<string>\("apiKey"\)/);
  });

  it("marks both plain-text settings deprecated and still machine-scoped", () => {
    for (const k of ["animark.apiKey", "animark.ai.apiKey"]) {
      expect(props[k].deprecationMessage, k).toMatch(/Deprecated/);
      expect(props[k].markdownDeprecationMessage, k).toMatch(/Deprecated/);
      expect(props[k].scope, k).toBe("machine");
    }
  });

  it("no longer defaults the output folder to docs/diagrams", () => {
    expect(props["animark.outputDirectory"].default).toBe("");
    expect(props["animark.outputDirectory"].markdownDescription).toMatch(/diagrams\//);
  });
});
