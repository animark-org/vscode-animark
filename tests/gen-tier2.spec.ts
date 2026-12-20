import { afterAll, describe, expect, it, vi } from "vitest";
import { SNAPSHOT } from "../src/capabilities";
import { cleanupFixtures, expectValid, headlessValidate, inputFor } from "./gen-fixture";
import { generateTraceOffline, parseTraceJson } from "../src/generators/tier2/trace-json";
import { MAX_CONTEXT_CHARS, summarizeContext } from "../src/generators/tier2/context-summarizer";
import { completeViaEndpoint, NoModelAvailableError, resolveEndpoint, selectChannel } from "../src/generators/tier2/llm-adapter";
import { AI_SPECS, buildPrompt, extractDsl, normalizeSkeleton } from "../src/generators/tier2/prompts";
import { generateWithLlm } from "../src/generators/tier2/ai-generator";
import { runGenerator } from "../src/generators/run";
import type { GeneratorId } from "../src/generators/types";

afterAll(cleanupFixtures);

const DIAGRAM_CATALOG = SNAPSHOT.types;

const jaeger = JSON.stringify({
  data: [{
    traceID: "t1",
    processes: { p1: { serviceName: "gateway" }, p2: { serviceName: "order-db" } },
    spans: [
      { spanID: "a1", operationName: "GET /orders", startTime: 1_700_000_000_000_000, duration: 320_000, processID: "p1", references: [] },
      { spanID: "b2", operationName: "SELECT orders", startTime: 1_700_000_000_060_000, duration: 230_000, processID: "p2", references: [{ refType: "CHILD_OF", spanID: "a1" }], tags: [{ key: "error", value: true }] },
    ],
  }],
});
const otlp = JSON.stringify({
  resourceSpans: [{
    resource: { attributes: [{ key: "service.name", value: { stringValue: "api" } }] },
    scopeSpans: [{ spans: [
      { spanId: "r", name: "root", startTimeUnixNano: "1700000000000000000", endTimeUnixNano: "1700000000100000000" },
      { spanId: "c", parentSpanId: "r", name: "child", startTimeUnixNano: "1700000000020000000", endTimeUnixNano: "1700000000050000000", status: { code: 2 } },
    ] }],
  }],
});
const flat = JSON.stringify({ spans: [{ spanId: "1", name: "root", startTime: 1000, duration: 50 }, { spanId: "2", parentSpanId: "1", name: "kid", startTime: 1010, duration: 20 }] });

describe("tracing: deterministic Trace JSON (zero tokens)", () => {
  it.each([["Jaeger", jaeger, 2], ["OTLP", otlp, 2], ["flat spans", flat, 2]])("%s → valid waterfall", async (_n, json, n) => {
    const spans = parseTraceJson(json);
    expect(spans).toHaveLength(n);
    const input = await inputFor({ "trace.json": json });
    expect(input.scan.files[0].kind).toBe("trace");
    const { dsl } = generateTraceOffline(input);
    expect(dsl).toMatch(/^tracing/);
    expect(dsl).toMatch(/current: true/);
    expect(dsl).toMatch(/parent: /);
    await expectValid(dsl);
  });

  it("normalises Jaeger microseconds to ms and flags errors", () => {
    const [root, child] = parseTraceJson(jaeger);
    expect(root.durMs).toBe(320);
    expect(child.startMs - root.startMs).toBe(60);
    expect(child.error).toBe(true);
    expect(generateTraceOffline({ scan: { files: [{ kind: "trace", content: jaeger }] } as never, targetName: "x" }).dsl).toMatch(/status: error/);
  });

  it("caps very large traces at 60 spans while keeping parents before children", async () => {
    const spans = Array.from({ length: 100 }, (_, i) => ({ spanId: `s${i}`, parentSpanId: i === 0 ? undefined : `s${Math.floor((i - 1) / 3)}`, name: `op${i}`, startTime: i * 10, duration: 5 }));
    const out = generateTraceOffline(await inputFor({ "big.json": JSON.stringify({ spans }) }));
    expect(out.dsl.match(/^span /gm)).toHaveLength(60);
    expect(out.notes?.[0]).toMatch(/60 of 100/);
    await expectValid(out.dsl);
  });

  it("reports unusable trace JSON", () => {
    expect(() => generateTraceOffline({ scan: { files: [{ kind: "trace", content: "{}" }] } as never, targetName: "x" })).toThrow(/No spans/);
  });
});

describe("context summarizer", () => {
  it("compresses a big codebase under the budget and keeps routes, enums and DB ops", async () => {
    const files: Record<string, string> = {
      "src/routes.ts": `app.get('/api/orders', h);\napp.post('/api/orders', h);\nexport class OrderService { create() {} }\nexport enum OrderState { NEW, PAID, SHIPPED }\nawait prisma.order.create({});\nproducer.send({});`,
    };
    for (let i = 0; i < 100; i++) files[`src/mod${i}/file.ts`] = `import { x } from "../routes";\nexport function fn${i}(a: number) { return ${"a + 1;".repeat(200)} }\n`;
    const ctx = summarizeContext((await inputFor(files)).scan);
    expect(ctx.length).toBeLessThanOrEqual(MAX_CONTEXT_CHARS);
    expect(ctx).toMatch(/## DIRECTORY TREE/);
    expect(ctx).toMatch(/GET \/api\/orders/);
    expect(ctx).toMatch(/OrderState: NEW, PAID, SHIPPED/);
    expect(ctx).toMatch(/prisma\.order\.create/);
    expect(ctx).toMatch(/OrderService/);
  });
});

describe("LLM adapter channels", () => {
  const cfg = { endpoint: "http://localhost:11434/v1/chat/completions", apiKey: "k", model: "m" };

  it("channel A: prefers the host model when available", async () => {
    const host = vi.fn(async () => async (p: string) => `host:${p}`);
    const ch = await selectChannel({ hostComplete: host, config: cfg, fetchImpl: vi.fn() as never }, "prompt");
    expect(ch.channel).toBe("host");
    expect(await ch.complete("x")).toBe("host:x");
  });

  it("channel B: falls back to an OpenAI-compatible endpoint (Ollama style)", async () => {
    const fetchImpl = vi.fn(async (_u: string, init: RequestInit) => new Response(JSON.stringify({ choices: [{ message: { content: "dsl" } }] }), { status: 200 })) as unknown as typeof fetch;
    const ch = await selectChannel({ hostComplete: async () => undefined, config: cfg, fetchImpl }, "prompt");
    expect(ch.channel).toBe("custom");
    expect(await ch.complete("hi")).toBe("dsl");
    const [url, init] = (fetchImpl as unknown as { mock: { calls: Array<[string, RequestInit]> } }).mock.calls[0];
    expect(url).toBe("http://localhost:11434/v1/chat/completions");
    expect((init.headers as Record<string, string>).authorization).toBe("Bearer k");
    expect(JSON.parse(init.body as string)).toMatchObject({ model: "m", messages: [{ role: "user", content: "hi" }] });
  });

  it("channel B: speaks the Anthropic messages format", async () => {
    const fetchImpl = vi.fn(async () => new Response(JSON.stringify({ content: [{ text: "a" }, { text: "b" }] }), { status: 200 })) as unknown as typeof fetch;
    const out = await completeViaEndpoint("p", { endpoint: "https://api.anthropic.com/v1/messages", apiKey: "k", model: "m" }, fetchImpl);
    expect(out).toBe("ab");
    const init = (fetchImpl as unknown as { mock: { calls: Array<[string, RequestInit]> } }).mock.calls[0][1];
    expect((init.headers as Record<string, string>)["x-api-key"]).toBe("k");
  });

  it("resolves endpoint shapes", () => {
    expect(resolveEndpoint("http://localhost:11434")).toEqual({ kind: "openai", url: "http://localhost:11434/v1/chat/completions" });
    expect(resolveEndpoint("https://x.com/v1")).toEqual({ kind: "openai", url: "https://x.com/v1/chat/completions" });
    expect(resolveEndpoint("https://api.anthropic.com").kind).toBe("anthropic");
  });

  it("surfaces HTTP failures", async () => {
    const fetchImpl = vi.fn(async () => new Response("nope", { status: 401 })) as unknown as typeof fetch;
    await expect(completeViaEndpoint("p", { endpoint: "http://x/v1/chat/completions" }, fetchImpl)).rejects.toThrow(/HTTP 401/);
  });

  it("zero-config fallback: throws NoModelAvailableError carrying the copyable prompt", async () => {
    await expect(selectChannel({ hostComplete: async () => undefined, config: {} }, "THE PROMPT")).rejects.toMatchObject({ name: "NoModelAvailableError", prompt: "THE PROMPT" });
    await expect(selectChannel({ config: { endpoint: "  " } }, "p")).rejects.toBeInstanceOf(NoModelAvailableError);
  });

  it("a throwing host channel degrades to the custom endpoint", async () => {
    const fetchImpl = vi.fn(async () => new Response(JSON.stringify({ choices: [{ message: { content: "ok" } }] }), { status: 200 })) as unknown as typeof fetch;
    const ch = await selectChannel({ hostComplete: async () => { throw new Error("lm gone"); }, config: cfg, fetchImpl }, "p");
    expect(ch.channel).toBe("custom");
  });
});

describe("prompts", () => {
  const ids: GeneratorId[] = ["tracing", "sequence", "flowchart", "decision", "state", "c4", "component", "contextmap", "lineage", "blastradius"];
  it("covers exactly the 10 semantic generators and injects the official skeleton", () => {
    expect(Object.keys(AI_SPECS).sort()).toEqual([...ids].sort());
    for (const id of ids) {
      const p = buildPrompt(AI_SPECS[id], "CTX", "demo", DIAGRAM_CATALOG.find((e) => e.id === id)!.skeleton);
      const skeleton = DIAGRAM_CATALOG.find((e) => e.id === id)!.skeleton;
      expect(p, id).toContain(skeleton.split("\n")[0]);
      expect(p).toContain("CTX");
    }
  });
  it("teaches one semantic vocabulary for every diagram type, with no old / new split and no version label", () => {
    for (const id of ids) {
      const p = buildPrompt(AI_SPECS[id], "", "d");
      expect(p, id).not.toMatch(/V3\.2|legacy keywords|Use the legacy|Do NOT use `current:`|isActive: true|isCrit: true/);
      expect(p, id).toContain("Never write colours or emphasis");
      expect(p, id).toContain("no fill, stroke, color, weight, isActive or isCrit");
      expect(p, id).toContain("Do not write a `version` line.");
      expect(p, id).toContain("`shape: diamond` is only for decisions or gates");
      expect(p, id).toContain("at most once per diagram");
      expect(p, id).toContain("Never put it together with `status: error`");
      expect(p, id).toContain(`at most ${SNAPSHOT.maxParticleEdges} per diagram`);
    }
  });
  it("states what this diagram type draws, from the capability data", () => {
    const p = buildPrompt(AI_SPECS.blastradius, "", "d");
    expect(p).toContain("In `blastradius` diagrams: `current` on nodes only; `critical` on nodes only; `particles` supported on connectors; `status:` only fatal | degraded | healthy | tripped");
    expect(buildPrompt(AI_SPECS.sequence, "", "d")).toContain("`particles` NOT drawn (never write it)");
    expect(buildPrompt(AI_SPECS.tracing, "", "d")).toContain("`particles` flows by itself");
    // a service that raised the limit changes the prompt, nothing is hard-coded
    const bigger = { ...SNAPSHOT, maxParticleEdges: 9 };
    expect(buildPrompt(AI_SPECS.flowchart, "", "d", "", bigger)).toContain("at most 9 per diagram");
  });
  it("normalises an old-style skeleton before it goes into the prompt", () => {
    const old = "timeline\nversion 3.0.0\nsection a\n    2025 : x { isCrit: true }\n    2026 : y { isActive: true }";
    const p = buildPrompt(AI_SPECS.flowchart, "", "d", old);
    expect(p).toContain("2025 : x { critical: true }");
    expect(p).toContain("2026 : y { current: true }");
    expect(p).not.toMatch(/^version 3/m);
    expect(normalizeSkeleton(old)).not.toMatch(/isCrit|isActive|version/);
  });
  it("no task text asks for colours or the old keys", () => {
    for (const spec of Object.values(AI_SPECS)) expect(spec.task, spec.id).not.toMatch(/isActive|isCrit|stroke|fill|colou?r:/);
  });
  it("extracts fenced DSL from chatty replies", () => {
    expect(extractDsl("Sure!\n```animark\nflowchart\nnode a : A\n```\nEnjoy")).toBe("flowchart\nnode a : A\n");
    expect(extractDsl("flowchart\nnode a : A")).toBe("flowchart\nnode a : A\n");
  });
});

describe("AI generation, validation and self-repair", () => {
  const good = (id: string) => DIAGRAM_CATALOG.find((e) => e.id === id)!.skeleton;
  const deps = (complete: (p: string) => Promise<string>) => ({ hostComplete: async () => complete, config: {} });

  it.each(["tracing", "sequence", "flowchart", "decision", "state", "c4", "component", "contextmap", "lineage", "blastradius"] as const)("%s: model output is validated and accepted", async (id) => {
    const input = await inputFor({ "src/a.ts": "export class A { run() {} }" });
    // tracing 在没有 trace JSON 时走 AI
    const out = await runGenerator(id, input, { validate: headlessValidate, llm: deps(async () => "```animark\n" + good(id) + "```") });
    expect(out.via).toBe("ai");
    expect(out.text).toMatch(/\n\/\/ AniMark/);
    await expectValid(out.text);
  });

  // Stubbed service verdicts: these tests cover the repair loop, not the service's parser.
  const rejectHeaderOnly = async (dsl: string) => ({ errors: dsl.trim() === "flowchart" ? [{ message: "Empty diagram" }] : [], warnings: [] });

  it("feeds validation errors back once and accepts the repaired DSL", async () => {
    const input = await inputFor({ "a.ts": "export const a = 1;" });
    const calls: string[] = [];
    const complete = vi.fn(async (p: string) => {
      calls.push(p);
      return calls.length === 1 ? "```animark\nflowchart\n```" : "```animark\n" + good("flowchart") + "```";
    });
    const out = await generateWithLlm("flowchart", input, { hostComplete: async () => complete, config: {} }, rejectHeaderOnly);
    expect(complete).toHaveBeenCalledTimes(2);
    expect(calls[1]).toMatch(/failed validation/);
    expect(calls[1]).toMatch(/ERRORS:/);
    expect(out.notes?.[0]).toMatch(/repaired automatically/);
  });

  it("gives up after exactly one repair attempt", async () => {
    const input = await inputFor({ "a.ts": "export const a = 1;" });
    const complete = vi.fn(async () => "```animark\nflowchart\n```");
    await expect(generateWithLlm("flowchart", input, { hostComplete: async () => complete, config: {} }, rejectHeaderOnly)).rejects.toThrow(/after one self-repair/);
    expect(complete).toHaveBeenCalledTimes(2);
  });

  it("keeps non-fatal warnings as header comments", async () => {
    const input = await inputFor({ "a.ts": "export const a = 1;" });
    const wardley = "chord\nnode a [A]\nnode b [B]\na -> b: 3\nb -> a: 2\n";
    const out = await generateWithLlm("blastradius", input, deps(async () => wardley) as never, async () => ({ errors: [], warnings: [{ code: "CIRCULAR_DEPENDENCY_DETECTED", message: "a <-> b" }] }));
    expect(out.notes?.join("\n")).toMatch(/CIRCULAR/i);
  });

  it("tracing is hybrid: Trace JSON never touches the model", async () => {
    const complete = vi.fn(async () => "unused");
    const out = await runGenerator("tracing", await inputFor({ "t.json": jaeger }), { validate: headlessValidate, llm: deps(complete) });
    expect(out.via).toBe("offline");
    expect(complete).not.toHaveBeenCalled();
  });

  it("still produces the file, marked unvalidated, when the service is unreachable", async () => {
    const out = await runGenerator("tracing", await inputFor({ "t.json": jaeger }), { validate: async () => { throw new Error("Cannot reach service"); }, llm: { config: {} } });
    expect(out.text).toMatch(/^tracing\n/);
    expect(out.notes.join("\n")).toMatch(/Not validated: Cannot reach service/);
  });

  it("without any model, the zero-config fallback error carries the full prompt", async () => {
    const input = await inputFor({ "src/a.ts": "export class Svc {}" });
    const err = await runGenerator("sequence", input, { validate: headlessValidate, skeleton: async () => "sequence", llm: { config: {} } }).catch((e) => e);
    expect(err).toBeInstanceOf(NoModelAvailableError);
    expect(err.prompt).toMatch(/OFFICIAL SYNTAX SKELETON/);
    expect(err.prompt).toMatch(/CODE CONTEXT/);
  });
});
