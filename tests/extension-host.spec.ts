// 用最小的假 vscode 模块驱动预览与诊断: 防抖、保留上一帧、服务降级、DiagnosticCollection 映射。
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

const fake = vi.hoisted(() => {
  const listeners: Record<string, Array<(e: unknown) => void>> = {};
  const on = (name: string) => (fn: (e: unknown) => void) => {
    (listeners[name] ??= []).push(fn);
    return { dispose() {} };
  };
  return {
    listeners,
    on,
    posted: [] as Array<Record<string, unknown>>,
    diagnostics: new Map<string, Array<{ message: string; range: { line: number }; severity: number }>>(),
    status: [] as string[],
    docs: [] as unknown[],
    receive: undefined as ((m: unknown) => void) | undefined,
    fire: (name: string, e: unknown) => listeners[name]?.forEach((f) => f(e)),
  };
});

vi.mock("vscode", () => {
  class Range {
    constructor(readonly line: number) {}
  }
  class Diagnostic {
    constructor(readonly range: Range, readonly message: string, readonly severity: number) {}
  }
  const webview = {
    cspSource: "x",
    html: "",
    asWebviewUri: (u: unknown) => u,
    postMessage: (m: Record<string, unknown>) => fake.posted.push(m),
    onDidReceiveMessage: (fn: (m: unknown) => void) => ((fake.receive = fn), { dispose() {} }),
  };
  return {
    Range,
    Diagnostic,
    DiagnosticSeverity: { Error: 0, Warning: 1, Information: 2 },
    ColorThemeKind: { Light: 1, Dark: 2, HighContrastLight: 4 },
    ViewColumn: { One: 1, Beside: -2 },
    ProgressLocation: { Window: 10 },
    Uri: { joinPath: () => "uri" },
    Disposable: { from: () => ({ dispose() {} }) },
    commands: { registerCommand: () => ({ dispose() {} }) },
    languages: {
      createDiagnosticCollection: () => ({
        set: (uri: unknown, d: never) => fake.diagnostics.set(String(uri), d),
        delete: (uri: unknown) => fake.diagnostics.delete(String(uri)),
        get: (uri: unknown) => fake.diagnostics.get(String(uri)),
      }),
    },
    workspace: {
      get textDocuments() {
        return fake.docs;
      },
      openTextDocument: async () => fake.docs[0],
      getConfiguration: () => ({ get: (_k: string, d?: unknown) => d }),
      onDidChangeTextDocument: fake.on("change"),
      onDidOpenTextDocument: fake.on("open"),
      onDidCloseTextDocument: fake.on("close"),
      onDidSaveTextDocument: fake.on("save"),
      onDidChangeConfiguration: fake.on("config"),
    },
    window: {
      activeColorTheme: { kind: 2 },
      get activeTextEditor() {
        return { document: fake.docs[0] };
      },
      onDidChangeActiveTextEditor: fake.on("editor"),
      onDidChangeActiveColorTheme: fake.on("theme"),
      setStatusBarMessage: (m: string) => fake.status.push(m),
      createWebviewPanel: () => ({ webview, reveal() {}, onDidDispose: () => ({ dispose() {} }), dispose() {}, title: "" }),
    },
  };
});

import { AnimarkClient } from "../src/api/client";
import { RemoteError } from "../src/api/errors";
import { registerDiagnostics } from "../src/diagnostics";
import { PreviewManager } from "../src/preview";

const doc = {
  text: "flowchart\na -> b",
  uri: "file:///a.animark",
  languageId: "animark",
  version: 1,
  isClosed: false,
  get lineCount() {
    return this.text.split("\n").length;
  },
  getText() {
    return this.text;
  },
};
(doc as { uri: unknown }).uri = { path: "/a.animark", toString: () => "file:///a.animark" };

function type(text: string): void {
  doc.text = text;
  doc.version++;
  fake.fire("change", { document: doc });
}

beforeEach(() => {
  vi.useFakeTimers();
  for (const k of Object.keys(fake.listeners)) delete fake.listeners[k];
  fake.posted.length = 0;
  fake.status.length = 0;
  fake.diagnostics.clear();
  fake.docs = [doc];
  doc.text = "flowchart\na -> b";
});
afterEach(() => vi.useRealTimers());

const types = () => fake.posted.map((m) => m.type);

describe("live preview", () => {
  async function open(render: ReturnType<typeof vi.fn>) {
    const ctx = { extensionUri: "x", globalState: { get: (_k: string, d: unknown) => d, update: async () => {} } };
    new PreviewManager(ctx as never, { render } as never).openForActiveEditor();
    fake.receive!({ type: "ready" });
    await vi.advanceTimersByTimeAsync(0);
  }
  const ok = { valid: true, errors: [], svg: "<svg></svg>", theme: "dark" };

  it("debounces edits by 300ms into a single render request", async () => {
    const render = vi.fn(async () => ok);
    await open(render);
    render.mockClear();
    for (const t of ["flowchart\na", "flowchart\na ->", "flowchart\na -> c"]) {
      type(t);
      await vi.advanceTimersByTimeAsync(100);
    }
    expect(render).not.toHaveBeenCalled();
    await vi.advanceTimersByTimeAsync(300);
    expect(render.mock.calls).toEqual([["flowchart\na -> c", "dark"]]);
  });

  it("keeps the last frame on syntax errors and service failures, and retries after a rate limit", async () => {
    const render = vi.fn(async () => ok as unknown);
    await open(render);
    fake.posted.length = 0;

    render.mockResolvedValueOnce({ valid: false, errors: [{ line: 2, message: "boom" }] });
    type("flowchart\na -> {");
    await vi.advanceTimersByTimeAsync(300);
    expect(types()).toEqual(["diagnostic"]);

    fake.posted.length = 0;
    render.mockRejectedValueOnce(new RemoteError("rate-limit", "slow down", 2000));
    type("flowchart\na -> d");
    await vi.advanceTimersByTimeAsync(300);
    expect(types()).toEqual(["diagnostic"]);
    await vi.advanceTimersByTimeAsync(2000);
    expect(types()).toEqual(["diagnostic", "clearDiagnostic", "render"]);
  });

  it("explains itself when the service is unreachable and there is no frame yet", async () => {
    await open(vi.fn(async () => { throw new RemoteError("network", "Cannot reach service"); }));
    expect(fake.posted.at(-1)).toEqual({ type: "empty", message: "Cannot reach service" });
  });
});

describe("editor diagnostics", () => {
  it("publishes mapped diagnostics and keeps them when the service goes away", async () => {
    const service = {
      validate: vi.fn(async () => ({ valid: false, errors: [{ line: 2, message: "bad edge" }] })),
      lint: vi.fn(),
    };
    registerDiagnostics(service as never);
    await vi.advanceTimersByTimeAsync(300);
    const found = () => fake.diagnostics.get("file:///a.animark");
    expect(found()).toMatchObject([{ message: "bad edge", severity: 0, range: { line: 1 } }]);

    service.validate.mockRejectedValueOnce(new RemoteError("network", "offline"));
    type("flowchart\na -> e");
    await vi.advanceTimersByTimeAsync(300);
    expect(found()).toHaveLength(1);
    expect(fake.status.at(-1)).toContain("offline");
  });
});

describe("style check throttling", () => {
  const sent: Array<{ name: string; args: Record<string, unknown> }> = [];
  const fetchImpl = (async (_u: unknown, init: { body: string }) => {
    const { id, params } = JSON.parse(init.body);
    sent.push({ name: params.name, args: params.arguments });
    if (params.name === "lint_architecture") return Response.json({ jsonrpc: "2.0", id, result: { structuredContent: { supported: true, diagnostics: [] } } });
    const warnings = params.arguments.style ? [{ line: 2, code: "no-literal-color", message: "colour", severity: "info" }] : [];
    return Response.json({ jsonrpc: "2.0", id, result: { structuredContent: { valid: true, errors: [], warnings } } });
  }) as unknown as typeof fetch;
  const styleCalls = () => sent.filter((c) => c.args.style === true).length;
  const syntaxCalls = () => sent.filter((c) => c.name === "validate_dsl" && !c.args.style).length;
  const found = () => fake.diagnostics.get("file:///a.animark");

  async function start() {
    sent.length = 0;
    registerDiagnostics(new AnimarkClient(() => ({}), fetchImpl));
    await vi.advanceTimersByTimeAsync(300);
  }

  it("ten edits in a row make one style request, after 2 s of quiet; syntax checks stay on the 300 ms debounce", async () => {
    await start();
    sent.length = 0;
    for (let i = 0; i < 10; i++) {
      type(`flowchart\na -> b${i}`);
      await vi.advanceTimersByTimeAsync(400);
    }
    expect(styleCalls()).toBe(0); // still typing: only syntax checks so far
    expect(syntaxCalls()).toBeGreaterThan(0);
    await vi.advanceTimersByTimeAsync(2000);
    expect(styleCalls()).toBe(1);
    // the same response also refreshed the diagnostics: no separate validate for it
    await vi.waitFor(() => expect(found()).toMatchObject([{ message: "colour", severity: 2 }]));
  });

  it("a quick burst (edits within 300 ms) makes one syntax request and, 2 s later, one style request", async () => {
    await start();
    await vi.advanceTimersByTimeAsync(2500);
    sent.length = 0;
    for (let i = 0; i < 10; i++) {
      type(`flowchart\nx -> y${i}`);
      await vi.advanceTimersByTimeAsync(50);
    }
    await vi.advanceTimersByTimeAsync(300);
    expect(sent.filter((c) => c.name === "validate_dsl")).toHaveLength(1);
    await vi.advanceTimersByTimeAsync(2000);
    expect(styleCalls()).toBe(1);
  });

  it("saving triggers the style check at once; saving the same content again does not send another", async () => {
    await start();
    await vi.advanceTimersByTimeAsync(2500);
    sent.length = 0;
    type("flowchart\nsave -> me");
    fake.fire("save", doc);
    await vi.advanceTimersByTimeAsync(0);
    expect(styleCalls()).toBe(1);
    await vi.advanceTimersByTimeAsync(5000); // the idle timer was cancelled by the save
    expect(styleCalls()).toBe(1);
    fake.fire("save", doc);
    await vi.advanceTimersByTimeAsync(5000);
    expect(styleCalls()).toBe(1);
    // the plain syntax re-check after the style result reuses it instead of asking again
    type("flowchart\nsave -> me");
    await vi.advanceTimersByTimeAsync(5000);
    expect(styleCalls()).toBe(1);
    expect(syntaxCalls()).toBe(0);
  });
});
