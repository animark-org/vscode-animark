import { describe, expect, it } from "vitest";
import { bannerText } from "../src/webview/banner";

describe("preview banner", () => {
  it("appends the line number only when the message does not already name it", () => {
    expect(bannerText("Span parent cycle (line 4)", 4)).toBe("⚠ Span parent cycle (line 4) — click to jump");
    expect(bannerText("第 3 行语法错误: 行 3", 3)).toBe("⚠ 第 3 行语法错误: 行 3 — click to jump");
    expect(bannerText("Unexpected end", 2)).toBe("⚠ Unexpected end (line 2) — click to jump");
    expect(bannerText("see line 12", 1)).toBe("⚠ see line 12 (line 1) — click to jump");
    expect(bannerText("Cannot reach service")).toBe("⚠ Cannot reach service");
  });
});
