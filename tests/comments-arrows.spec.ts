import { readFileSync } from "node:fs";
import path from "node:path";
import { describe, expect, it } from "vitest";
import { semanticIssues } from "../src/semantic-lint";
import { completionContext, lineKindOf, propertyBlocks, stripTrailingComment } from "../src/semantics";

const grammar = JSON.parse(readFileSync(path.resolve(__dirname, "../syntaxes/animark.tmLanguage.json"), "utf8"));
const patterns = (name: string): RegExp[] => grammar.repository[name].patterns.map((p: { match: string }) => new RegExp(p.match));

describe("trailing comments", () => {
  it.each([
    ["a -> b // note", "a -> b"],
    ["a -> b %% note", "a -> b"],
    ["class A { // note", "class A {"],
    ["a -> b : see http://x.io", "a -> b : see http://x.io"],
    ['a -> b : "x // y"', 'a -> b : "x // y"'],
    ["a[x // y] -> b", "a[x // y] -> b"],
    ["a -> b { url: x // y }", "a -> b { url: x // y }"],
    ["User's data // note", "User's data"],
  ])("%s", (line, code) => expect(stripTrailingComment(line)).toBe(code));

  it("are not linted, completed or hovered", () => {
    expect(semanticIssues(["blastradius", "a -> b // was { status: bogus }", "c -> d %% { status: bogus }"])).toEqual([]);
    expect(completionContext("a -> b // { ")).toBeUndefined();
    expect(completionContext("a -> b { ")).toBeDefined();
    expect(propertyBlocks("a -> b // { particles: true }")).toEqual([]);
  });

  it("are highlighted after whitespace only", () => {
    const [slash, percent] = patterns("comments");
    expect(slash.exec("a -> b // note")?.[0]).toBe("// note");
    expect(percent.exec("a -> b %% note")?.[0]).toBe("%% note");
    expect(slash.test("see http://x.io")).toBe(false);
    expect(percent.test("100%%")).toBe(false);
  });
});

describe("sequence arrows", () => {
  it("do not count the `)` of `-)` as an unmatched bracket", () => {
    const manifest = JSON.parse(readFileSync(path.resolve(__dirname, "../package.json"), "utf8"));
    for (const g of manifest.contributes.grammars) expect(g.unbalancedBracketScopes).toContain("keyword.operator.arrow.animark");
  });

  it.each(["->>", "-->>", "->>+", "-->>-", "-)", "--)", "->", "-->"])("highlights %s as one operator", (arrow) => {
    expect(patterns("arrows")[1].exec(`a ${arrow} b : hi`)?.[0]).toBe(arrow);
    expect(lineKindOf(`a ${arrow} b `)).toBe("edge");
  });
});
