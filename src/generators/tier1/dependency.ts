// dependency: 解析 package.json / go.mod / pom.xml / Cargo.toml, 生成项目依赖拓扑。
import path from "node:path";
import type { GeneratorInput, OfflineResult, ScannedFile } from "../types";
import { GeneratorError } from "../types";
import { IdAllocator, label } from "../dsl-util";

interface Dep { name: string; version?: string; dev: boolean }
interface Project { name: string; deps: Dep[] }

const MAX_DEPS = 40;

function parsePackageJson(f: ScannedFile): Project | undefined {
  try {
    const j = JSON.parse(f.content) as Record<string, unknown>;
    const toDeps = (o: unknown, dev: boolean): Dep[] =>
      o && typeof o === "object" ? Object.entries(o as Record<string, string>).map(([name, version]) => ({ name, version: String(version), dev })) : [];
    return { name: typeof j.name === "string" ? j.name : path.posix.dirname(f.rel), deps: [...toDeps(j.dependencies, false), ...toDeps(j.devDependencies, true)] };
  } catch {
    return undefined;
  }
}

function parseGoMod(f: ScannedFile): Project {
  const name = /^module\s+(\S+)/m.exec(f.content)?.[1] ?? path.posix.dirname(f.rel);
  const deps: Dep[] = [];
  const block = [...f.content.matchAll(/require\s*\(([\s\S]*?)\)/g)].map((m) => m[1]).join("\n");
  const single = [...f.content.matchAll(/^require\s+(\S+)\s+(\S+)/gm)].map((m) => `${m[1]} ${m[2]}`).join("\n");
  for (const l of `${block}\n${single}`.split("\n")) {
    const m = /^\s*(\S+)\s+(v[\w.+-]+)(\s*\/\/\s*indirect)?/.exec(l);
    if (m) deps.push({ name: m[1], version: m[2], dev: Boolean(m[3]) });
  }
  return { name, deps };
}

function parsePom(f: ScannedFile): Project {
  const noDm = f.content.replace(/<dependencyManagement>[\s\S]*?<\/dependencyManagement>/g, "").replace(/<parent>[\s\S]*?<\/parent>/g, "");
  const name = /<artifactId>([^<]+)<\/artifactId>/.exec(f.content.replace(/<parent>[\s\S]*?<\/parent>/g, ""))?.[1] ?? path.posix.dirname(f.rel);
  const deps: Dep[] = [];
  for (const m of noDm.matchAll(/<dependency>([\s\S]*?)<\/dependency>/g)) {
    const a = /<artifactId>([^<]+)<\/artifactId>/.exec(m[1])?.[1];
    if (a) deps.push({ name: a, version: /<version>([^<]+)<\/version>/.exec(m[1])?.[1], dev: /<scope>test<\/scope>/.test(m[1]) });
  }
  return { name, deps };
}

function parseCargo(f: ScannedFile): Project {
  const name = /^\s*name\s*=\s*"([^"]+)"/m.exec(f.content)?.[1] ?? path.posix.dirname(f.rel);
  const deps: Dep[] = [];
  let section = "";
  for (const raw of f.content.split("\n")) {
    const l = raw.trim();
    const s = /^\[([^\]]+)\]$/.exec(l);
    if (s) { section = s[1]; continue; }
    const tbl = /^dependencies\.([\w-]+)$/.exec(section) ?? /^dev-dependencies\.([\w-]+)$/.exec(section);
    if (tbl) { if (!deps.some((d) => d.name === tbl[1])) deps.push({ name: tbl[1], dev: section.startsWith("dev-") }); continue; }
    if (section === "dependencies" || section === "dev-dependencies") {
      const m = /^([\w-]+)\s*=\s*(?:"([^"]+)"|\{[^}]*version\s*=\s*"([^"]+)")?/.exec(l);
      if (m) deps.push({ name: m[1], version: m[2] ?? m[3], dev: section === "dev-dependencies" });
    }
  }
  return { name, deps };
}

export function generateDependency(input: GeneratorInput): OfflineResult {
  const projects: Project[] = [];
  for (const f of input.scan.files) {
    if (f.kind !== "manifest") continue;
    const b = f.base.toLowerCase();
    const p = b === "package.json" ? parsePackageJson(f) : b === "go.mod" ? parseGoMod(f) : b === "pom.xml" ? parsePom(f) : parseCargo(f);
    if (p) projects.push(p);
  }
  if (projects.length === 0) throw new GeneratorError("No package.json / go.mod / pom.xml / Cargo.toml found in the selection.");

  const ids = new IdAllocator(["root"]);
  const lines = ["dependency", `title ${label(input.targetName)} 依赖拓扑`, ""];
  const edges: string[] = [];
  const notes: string[] = [];
  let budget = MAX_DEPS;
  const shared = new Map<string, string>();
  for (const p of projects) {
    const pid = ids.get(`project:${p.name}`, p.name);
    lines.push(`node ${pid} : ${label(p.name)} { layer: 1, shape: rect }`);
    const ordered = [...p.deps.filter((d) => !d.dev), ...p.deps.filter((d) => d.dev)];
    if (ordered.length > budget) notes.push(`${p.name}: showing ${budget} of ${ordered.length} dependencies.`);
    for (const d of ordered.slice(0, Math.max(0, budget))) {
      const key = `dep:${d.name}`;
      let did = shared.get(key);
      if (!did) {
        did = ids.get(key, d.name);
        shared.set(key, did);
        const ver = d.version ? ` ${d.version.replace(/[\^~>=<*{}:]/g, "").trim().slice(0, 12)}` : "";
        lines.push(`node ${did} : ${label(d.name + ver, 40)} { layer: ${d.dev ? 3 : 2} }`);
        budget--;
      }
      edges.push(`${pid} -> ${did}${d.dev ? " : dev { style: dashed }" : ""}`);
    }
  }
  return { dsl: [...lines, "", ...edges].join("\n") + "\n", notes };
}
