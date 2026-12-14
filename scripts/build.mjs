// Bundles the extension. No native modules; rendering and validation run in the remote service.
//   dist/extension.js      Extension Host (node18 / cjs, only `vscode` is external)
//   dist/webview.js + css  Webview client (es2022 / iife)
import { context } from "esbuild";
import { rmSync } from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..");
const watch = process.argv.includes("--watch");
const production = !process.argv.includes("--dev");

/** The .vsix is public: only extension sources and allow-listed libraries may enter the bundle. */
const ALLOWED = [/^src\//, /^node_modules\/yaml\//];
const selfContained = {
  name: "self-contained",
  setup(build) {
    build.onEnd(({ metafile }) => {
      const leaked = Object.keys(metafile?.inputs ?? {}).filter((f) => !ALLOWED.some((re) => re.test(f)));
      if (!leaked.length) return;
      rmSync(path.join(root, "dist"), { recursive: true, force: true });
      return { errors: [{ text: `Bundle pulls in files outside the allowlist: ${leaked.slice(0, 20).join(", ")}` }] };
    });
  },
};

const common = {
  absWorkingDir: root,
  bundle: true,
  minify: production,
  sourcemap: false,
  legalComments: "none",
  logLevel: "info",
  metafile: true,
  plugins: [selfContained],
  define: { "process.env.NODE_ENV": JSON.stringify(production ? "production" : "development") },
};

rmSync(path.join(root, "dist"), { recursive: true, force: true });

const targets = await Promise.all([
  context({ ...common, entryPoints: ["src/extension.ts"], outfile: "dist/extension.js", platform: "node", target: "node18", format: "cjs", external: ["vscode"] }),
  context({ ...common, entryPoints: ["src/webview/main.ts", "src/webview/webview.css"], outdir: "dist", entryNames: "webview", platform: "browser", target: "es2022", format: "iife" }),
]);

if (watch) {
  await Promise.all(targets.map((t) => t.watch()));
} else {
  try {
    await Promise.all(targets.map((t) => t.rebuild()));
  } finally {
    await Promise.all(targets.map((t) => t.dispose()));
  }
}
