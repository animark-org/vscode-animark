// usecase: 从 Markdown 的角色 / 用例章节与 "As a … I want to …" 用户故事构建用例图。
import type { GeneratorInput, OfflineResult } from "../types";
import { GeneratorError } from "../types";
import { IdAllocator, label } from "../dsl-util";
import { parseMarkdown } from "./md-util";

const ACTOR_H = /actor|role|persona|参与者|角色|用户类型|干系人/i;
const UC_H = /use ?cases?|feature|capabilit|function|user stor|用例|功能|场景|需求/i;
const STORY = /\bas an?\s+([\w][\w\s-]{0,30}?),?\s+(?:i|we)\s+(?:want|can|need|would like|wish)\s+(?:to\s+)?(.+?)(?:,?\s+(?:so that|in order to)\b.*)?[.。]?$/i;
const STORY_ZH = /作为(?:一个|一名)?([^，,\s]{1,12})[，,]\s*(?:我)?(?:想要|希望|需要|可以|能够)(.+?)(?:[，,]\s*以便.*)?[。.]?$/;

export function generateUseCase(input: GeneratorInput): OfflineResult {
  const actors = new Map<string, string>(); // 小写 → 展示名
  const cases: string[] = [];
  const edges: Array<[string, string]> = [];
  const addActor = (n: string): string => {
    const t = n.trim().replace(/\s+/g, " ");
    const k = t.toLowerCase();
    if (!actors.has(k)) actors.set(k, t.charAt(0).toUpperCase() + t.slice(1));
    return k;
  };
  const addCase = (n: string): string => {
    const t = n.trim().replace(/[.。]$/, "");
    if (!cases.includes(t)) cases.push(t);
    return t;
  };
  for (const f of input.scan.files) {
    if (f.kind !== "markdown" && f.kind !== "changelog") continue;
    const { sections } = parseMarkdown(f.content);
    for (const s of sections) {
      for (const it of s.items) {
        const m = STORY.exec(it.text) ?? STORY_ZH.exec(it.text);
        if (m) edges.push([addActor(m[1]), addCase(m[2])]);
      }
      for (const l of s.lines) {
        const m = STORY.exec(l) ?? STORY_ZH.exec(l);
        if (m) edges.push([addActor(m[1]), addCase(m[2])]);
      }
    }
    // 章节法: Actors 章节列出角色, 用例章节 (或以角色命名的子标题) 列出用例
    const actorSecs = sections.filter((s) => ACTOR_H.test(s.title));
    for (const s of actorSecs) for (const it of s.items) addActor(it.text.split(/[:：—-]\s/)[0]);
    for (const [i, s] of sections.entries()) {
      const named = [...actors.keys()].find((a) => s.title.toLowerCase() === a || s.title.toLowerCase().replace(/s$/, "") === a);
      if (named && s.items.length) for (const it of s.items) edges.push([named, addCase(it.text.split(/[:：]\s/)[0])]);
      else if (UC_H.test(s.title)) {
        for (const it of s.items) {
          const c = addCase(it.text.split(/[:：]\s/)[0]);
          for (const [k, name] of actors) if (new RegExp(`\\b${name}\\b|${name}`, "i").test(it.text)) edges.push([k, c]);
        }
        void i;
      }
    }
  }
  if (actors.size === 0 || cases.length === 0) throw new GeneratorError("No actors and use cases found. Use an 'Actors' section plus a 'Use cases' section, or 'As a <actor>, I want to <goal>' stories.");

  const ids = new IdAllocator();
  const lines = ["usecase", `title ${label(input.targetName)} 用例图`, ""];
  for (const [k, n] of actors) lines.push(`actor ${ids.get(`a:${k}`, `actor_${n}`)} : ${label(n, 28)}`);
  lines.push(`box system : ${label(input.targetName)} {`);
  for (const c of cases.slice(0, 40)) lines.push(`    usecase ${ids.get(`u:${c}`, `uc_${c}`)} : ${label(c, 44)}`);
  lines.push("}", "");
  const seen = new Set<string>();
  for (const [a, c] of edges) {
    const k = `${a}>${c}`;
    if (seen.has(k) || !ids.has(`a:${a}`) || !ids.has(`u:${c}`)) continue;
    seen.add(k);
    lines.push(`${ids.get(`a:${a}`)} -> ${ids.get(`u:${c}`)}`);
  }
  return { dsl: lines.join("\n") + "\n" };
}
