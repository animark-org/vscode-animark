import { afterAll, describe, expect, it } from "vitest";
import { cleanupFixtures, expectValid, inputFor } from "./gen-fixture";
import { generateSankey } from "../src/generators/tier3/sankey";
import { generateQuadrant } from "../src/generators/tier3/quadrant";
import { generateUseCase } from "../src/generators/tier3/usecase";
import { generateRequirement } from "../src/generators/tier3/requirement";
import { generateGantt } from "../src/generators/tier3/gantt";
import { generateTimeline } from "../src/generators/tier3/timeline";
import { generateKanban } from "../src/generators/tier3/kanban";
import { generateWbs } from "../src/generators/tier3/wbs";

afterAll(cleanupFixtures);

describe("sankey", () => {
  it("reads source,target,value CSV", async () => {
    const { dsl } = generateSankey(await inputFor({ "flow.csv": "source,target,value\nAds,Signup,600\nSignup,Paid,300\nSignup,Churn,700\n" }));
    expect(dsl).toMatch(/Ads -> Signup : 600/);
    expect(dsl).toMatch(/particles: true/);
    await expectValid(dsl);
  });
  it("reads from/to/weight JSON (array and wrapped)", async () => {
    const a = generateSankey(await inputFor({ "f.json": JSON.stringify([{ from: "A", to: "B", weight: 5 }, { from: "B", to: "C", weight: 2 }]) }));
    const b = generateSankey(await inputFor({ "f.json": JSON.stringify({ links: [{ source: "X", target: "Y", value: "3.5" }] }) }));
    await expectValid(a.dsl);
    await expectValid(b.dsl);
  });
  it("rejects data without the expected columns", async () => {
    expect(() => generateSankey({ scan: { files: [] } as never, targetName: "x" })).toThrow(/source,target,value/);
  });
});

describe("quadrant", () => {
  it("normalises [0,100] scores and marks the best item critical", async () => {
    const { dsl } = generateQuadrant(await inputFor({ "p.csv": "name,x,y\nCache,25,80\nSharding,85,90\nRewrite,30,20\n" }));
    expect(dsl).toMatch(/Cache: \[0\.25, 0\.80\]/);
    expect(dsl).toMatch(/Sharding: \[0\.85, 0\.90\] \{ critical: true \}/);
    await expectValid(dsl);
  });
  it("keeps [0,1] scores and handles JSON", async () => {
    const { dsl } = generateQuadrant(await inputFor({ "p.json": JSON.stringify([{ name: "A", x: 0.1, y: 0.9 }, { name: "B", x: 0.7, y: 0.2 }]) }));
    expect(dsl).toMatch(/A: \[0\.10, 0\.90\]/);
    await expectValid(dsl);
  });
});

describe("usecase", () => {
  it("extracts actors and use cases from user stories", async () => {
    const { dsl } = generateUseCase(await inputFor({
      "spec.md": "# Shop\n- As a buyer, I want to browse products so that I can choose.\n- As a buyer, I want to checkout.\n- As an admin, I want to manage stock.\n",
    }));
    expect(dsl).toMatch(/actor actor_Buyer : Buyer/);
    expect(dsl).toMatch(/usecase .* : browse products/);
    expect(dsl).toMatch(/actor_Buyer -> uc_checkout/);
    await expectValid(dsl);
  });
  it("extracts from Actors / Use cases sections", async () => {
    const { dsl } = generateUseCase(await inputFor({
      "uc.md": "## Actors\n- Customer\n- Support\n\n## Use Cases\n- Customer places order\n- Support refunds order (Support, Customer)\n",
    }));
    expect(dsl).toMatch(/actor_Customer -> /);
    await expectValid(dsl);
  });
});

describe("requirement", () => {
  it("builds a traceability graph from IDs and references", async () => {
    const { dsl } = generateRequirement(await inputFor({
      "srs.md": "# SRS\n- REQ-001: The system must respond within 1s.\n- REQ-002: Support 1000 users, derives from REQ-001\n- FR-3 Users should log in (verified by REQ-002)\n",
    }));
    expect(dsl).toMatch(/id: REQ-001, risk: High/);
    expect(dsl).toMatch(/REQ_002 -> REQ_001/);
    expect(dsl).toMatch(/FR_3 -> REQ_002/);
    await expectValid(dsl);
  });
  it("reads requirement tables", async () => {
    const { dsl } = generateRequirement(await inputFor({ "r.md": "| ID | Text |\n|---|---|\n| REQ-10 | Must log events |\n" }));
    expect(dsl).toMatch(/REQ_10/);
    await expectValid(dsl);
  });
});

describe("gantt", () => {
  it("parses date ranges, start+duration and chains duration-only tasks", async () => {
    const { dsl } = generateGantt(await inputFor({
      "plan.md": "## Phase 1\n- Design: 2026-06-01 ~ 2026-06-05\n- Build (2026-06-08, 10d)\n- Test 3d\n## Phase 2\n- Launch: 2026-07-01 to 2026-07-02\n",
    }));
    expect(dsl).toMatch(/Design, 2026-06-01, 5d/);
    expect(dsl).toMatch(/Build, 2026-06-08, 10d/);
    expect(dsl).toMatch(/Test, after .*, 3d/);
    await expectValid(dsl);
  });
  it("rejects documents without any date", async () => {
    expect(() => generateGantt({ scan: { files: [] } as never, targetName: "x" })).toThrow(/dates/);
  });
});

describe("timeline", () => {
  it("extracts versions and dates from a CHANGELOG", async () => {
    const { dsl } = generateTimeline(await inputFor({
      "CHANGELOG.md": "# Changelog\n## [2.0.0] - 2025-03-01\n- BREAKING: new API\n- Faster\n## [1.1.0] - 2024-05-01\n- Added x\n## [1.0.0] - 2024-01-10\n- First release\n",
    }));
    expect(dsl).toMatch(/section 2024/);
    expect(dsl).toMatch(/v1\.0\.0 : First release/);
    expect(dsl).toMatch(/v2\.0\.0 .*\{ isActive: true \}/);
    await expectValid(dsl);
  });
});

describe("kanban", () => {
  it("builds columns from status headings", async () => {
    const { dsl } = generateKanban(await inputFor({ "board.md": "## Todo\n- Write docs\n## In Progress\n- Build feature\n## Done\n- [x] Setup repo\n" }));
    expect(dsl).toMatch(/column col_Todo : Todo/);
    expect(dsl).toMatch(/card .* : Setup repo/);
    await expectValid(dsl);
  });
  it("falls back to checkboxes", async () => {
    const { dsl } = generateKanban(await inputFor({ "t.md": "# Tasks\n- [ ] one\n- [x] two\n" }));
    expect(dsl).toMatch(/column .* : Todo/);
    expect(dsl).toMatch(/column .* : Done/);
    await expectValid(dsl);
  });
});

describe("wbs", () => {
  it("decomposes headings into numbered nodes", async () => {
    const { dsl } = generateWbs(await inputFor({ "p.md": "# Project\n## Init\n### Kickoff\n## Build\n- Backend\n- Frontend\n" }));
    expect(dsl).toMatch(/: 1\.0 Project/);
    expect(dsl).toMatch(/: 1\.1 Init/);
    expect(dsl).toMatch(/: 1\.1\.1 Kickoff/);
    expect(dsl).toMatch(/: 1\.2 Build/);
    await expectValid(dsl);
  });
  it("decomposes nested bullet lists", async () => {
    const { dsl } = generateWbs(await inputFor({ "p.md": "- Launch\n  - Plan\n    - Budget\n  - Execute\n" }, undefined, "proj"));
    expect(dsl).toMatch(/Budget/);
    await expectValid(dsl);
  });
});
