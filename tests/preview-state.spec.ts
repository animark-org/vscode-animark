import { describe, expect, it } from "vitest";
import { decideRender, type LastGoodState } from "../src/last-good";
import verdicts from "./fixtures/service-verdicts.json";
import { clampPan, clampZoom, fitView, MAX_ZOOM, MIN_ZOOM, zoomAt } from "../src/webview/viewport-math";

const ok = { errors: [] };
const bad = (line?: number) => ({ errors: [{ message: "Unexpected end", ...(line ? { line } : {}) }] });

describe("last-good-frame state machine", () => {
  it("renders valid DSL and remembers it", () => {
    const d = decideRender({}, "a", "flowchart\nnode a : A", ok);
    expect(d).toEqual({ action: "render", next: { key: "a", dsl: "flowchart\nnode a : A" } });
  });

  it("keeps the previous frame on a transient error in the same source (no render, only a diagnostic)", () => {
    const good: LastGoodState = { key: "a", dsl: "flowchart\nnode a : A" };
    const d = decideRender(good, "a", "flowchart\nnode a : A {", bad(2));
    expect(d.action).toBe("keep");
    if (d.action === "keep") expect(d.diagnostic).toEqual({ message: "Unexpected end", line: 2 });
    expect(d.next).toBe(good); // last-good 未被污染
  });

  it("survives a whole typing session: valid → broken → broken → fixed", () => {
    let st: LastGoodState = {};
    const steps: Array<[string, { errors: Array<{ message: string; line?: number }> }, string]> = [
      ["flowchart\nnode a : A", ok, "render"],
      ["flowchart\nnode a : A\nnode b : B {", bad(3), "keep"],
      ["flowchart\nnode a : A\nnode b : B { fill", bad(3), "keep"],
      ["flowchart\nnode a : A\nnode b : B { fill: blue100 }", ok, "render"],
      ["", { errors: [] }, "keep"],
    ];
    const seen: string[] = [];
    for (const [dsl, v, expected] of steps) {
      const d = decideRender(st, "k", dsl, v);
      st = d.next;
      seen.push(d.action);
      expect(d.action).toBe(expected);
    }
    expect(st.dsl).toContain("fill: blue100");
    expect(seen).toEqual(["render", "keep", "keep", "render", "keep"]);
  });

  it("empty documents keep the last frame with a friendly message", () => {
    const d = decideRender({ key: "a", dsl: "x" }, "a", "  \n", ok);
    expect(d.action).toBe("keep");
    if (d.action === "keep") expect(d.diagnostic.message).toMatch(/empty/i);
  });

  it("errors (clears) when there is no valid frame for that source", () => {
    expect(decideRender({}, "a", "flowchart\nnode", bad(2)).action).toBe("error");
    // 切换到另一个本身非法的文件: 不能展示上一个文件的画布
    const d = decideRender({ key: "a", dsl: "flowchart\nnode a : A" }, "b", "broken", bad(1));
    expect(d.action).toBe("error");
    expect(d.next.key).toBe("a");
  });

  it("works with recorded service verdicts for a brace being typed and then closed", () => {
    const { clean, unclosedBrace, closedBrace } = verdicts;
    let st = decideRender({}, "k", clean.dsl, clean).next;
    const d1 = decideRender(st, "k", unclosedBrace.dsl, unclosedBrace);
    if (unclosedBrace.errors.length > 0) expect(d1.action).toBe("keep");
    st = d1.next;
    expect(decideRender(st, "k", closedBrace.dsl, closedBrace).action).toBe("render");
  });
});

describe("viewport math (vector zoom / pan)", () => {
  it("fit centres the diagram and never upscales beyond 100%", () => {
    const v = fitView(1000, 600, 500, 200);
    expect(v.scale).toBe(1);
    expect(v.ox).toBe(250);
    expect(v.oy).toBe(200);
    const big = fitView(1000, 600, 4000, 2000);
    expect(big.scale).toBeCloseTo(Math.min(968 / 4000, 568 / 2000), 5); // 24.2% < 25%: 适配可低于缩放下限
    expect(zoomAt(big, big.scale / 1.25, 0, 0).scale).toBeLessThanOrEqual(big.scale);
    expect(fitView(0, 0, 10, 10)).toEqual({ scale: 1, ox: 0, oy: 0 });
  });

  it("zoom keeps the anchor point fixed and respects 25%–300%", () => {
    const v = { scale: 1, ox: 100, oy: 50 };
    const z = zoomAt(v, 2, 400, 300);
    // 锚点下的世界坐标不变: (400-100)/1 === (400-ox)/2
    expect((400 - z.ox) / z.scale).toBeCloseTo(300, 6);
    expect((300 - z.oy) / z.scale).toBeCloseTo(250, 6);
    expect(zoomAt(v, 100, 0, 0).scale).toBe(MAX_ZOOM);
    expect(zoomAt(v, 0.001, 0, 0).scale).toBe(MIN_ZOOM);
    expect(MIN_ZOOM).toBe(0.25);
    expect(MAX_ZOOM).toBe(3);
    expect(clampZoom(NaN)).toBe(1);
  });

  it("clamps panning so the diagram cannot be dragged out of sight", () => {
    const v = clampPan({ scale: 1, ox: -99999, oy: 99999 }, 800, 600, 500, 300);
    expect(v.ox).toBe(48 - 500);
    expect(v.oy).toBe(600 - 48);
  });
});
