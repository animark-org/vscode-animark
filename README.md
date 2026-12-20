# AniMark for VS Code & Cursor

**English** | [简体中文](#简体中文)

Write diagrams as text in `.animark` / `.amk` files or Markdown, preview them beside your code, and catch architecture problems while you type. Works in VS Code and compatible editors (VS Code API `^1.85.0`).

> **Network use.** This extension is a thin client. Diagrams are rendered, validated and linted by the AniMark service, so their text is sent over HTTPS to `animark.apiUrl` (default `https://www.animark.org/api/mcp`). This happens when you preview, export or lint, and automatically for open `.animark` files and `animark` Markdown blocks while diagnostics are enabled. Use a private endpoint, or set `animark.diagnostics.enabled` to `false`, if that is not acceptable for your content.

## Features

- **Live side preview** of 40 diagram types, refreshed 300 ms after you stop typing. Zoom, pan, fit-to-center, and a theme that follows your IDE (or is pinned to light / dark). The last good frame stays on screen while the code is temporarily invalid or the service is unreachable.
- **Architecture diagnostics**: syntax errors and warnings as squiggles and Problems entries. `architecture`, `c4`, `deployment`, `flowchart` and `component` diagrams are also checked for anti-patterns such as direct database access from entry points and synchronous dependency cycles.
- **Markdown support**: a `▶ Preview in AniMark` CodeLens above every ```` ```animark ```` block in `.md` / `.mdx`.
- **Language support**: syntax highlighting for headers, keywords, node properties, edge arrows, comments and layout hints, plus snippets (`amk-flow`, `amk-seq`, `amk-arch`, `amk-c4`, `amk-er`, `amk-tracing`, `amk-blast`, `amk-lineage`, `amk-wardley`, `amk-consensus`, `amk-chord`, `amk-sankey`).
- **Export** to SVG or 2x PNG.
- **Open in Web Studio** for the animated, interactive view.
- **Generate from your code**: right-click files or folders and choose **Generate Diagram from Selection...**.

## Commands

| Command | Description |
| --- | --- |
| `Animark: Open Preview to the Side` | Live preview (`Cmd+K V` / `Ctrl+K V`) |
| `Animark: Lint Architecture` | Check the active file now and report the results |
| `Animark: Export SVG / PNG` | Save the diagram as an image |
| `Animark: Open in Web Studio` | Open the current diagram in the browser |
| `Animark: Generate Diagram from Selection...` | Build a diagram from files or folders |

## Settings

| Setting | Default | Description |
| --- | --- | --- |
| `animark.apiUrl` | `https://www.animark.org/api/mcp` | Service endpoint. `https` only; no credentials, query string or fragment |
| `animark.apiKey` | empty | Optional token sent as `Authorization: Bearer <token>` |
| `animark.studioUrl` | `https://www.animark.org` | Web Studio used by *Open in Web Studio* |
| `animark.diagnostics.enabled` | `true` | Check diagrams as you type |
| `animark.outputDirectory` | `docs/diagrams` | Where generated diagrams are saved |
| `animark.ai.endpoint` | empty | Fallback model for AI generators (OpenAI-compatible, Ollama or Anthropic) |
| `animark.ai.apiKey` | empty | API key for that model endpoint |
| `animark.ai.model` | empty | Model name |

The endpoint, Studio URL and key settings are machine-scoped: a workspace cannot override them and redirect your token. Settings are stored as plain text in your user settings file.

## Self-hosted and enterprise setup

By default the extension talks to `https://www.animark.org/api/mcp`. To keep diagrams in-house, run the self-hosted `animark-runner` (available to Enterprise customers), which serves the same `/api/mcp` tools, and point your user settings at it:

```json
{
  "animark.apiUrl": "https://animark.example.internal/api/mcp",
  "animark.apiKey": "<your token>"
}
```

- The extension only accepts `https`. The runner listens on plain HTTP, so put a TLS-terminating reverse proxy in front of it, with a certificate your editor trusts.
- If the runner is started with `ANIMARK_RUNNER_TOKEN`, use that value as `animark.apiKey`.
- `animark.apiUrl` does not change *Open in Web Studio*, which follows `animark.studioUrl` (default `https://www.animark.org`).

### `SSO_REQUIRED`

If you see *"Organization enforces SSO…"*, your organization requires SAML single sign-on. Sign in through your organization's SSO, generate a new API token, and put it in `animark.apiKey`. Any other 401 or 403 means the token itself was rejected.

## Data and privacy

| What | Sent to | When |
| --- | --- | --- |
| Diagram text | `animark.apiUrl` | Preview, export, lint, validating a generated diagram, and automatically for open diagrams while diagnostics are enabled |
| API token | `animark.apiUrl` | With each of those requests, if set |
| Diagram text, compressed into the link | `animark.studioUrl` | Only when you run *Open in Web Studio* |
| Summary of the selected source files | The editor's language model, or `animark.ai.endpoint` | Only when you run an AI generator |

The extension contains no telemetry or analytics code. To stop automatic requests, set `animark.diagnostics.enabled` to `false`. What a service does with the data is governed by whoever operates it.

## Generating diagrams

Deterministic generators (class, ER, package, dependency, chord, tree, gitGraph, deployment, architecture, pipeline, tracing from Jaeger / OTLP JSON, sankey, quadrant, use case, requirement, gantt, timeline, kanban, WBS) read your files locally and need no AI model. The result is then validated by the AniMark service; if the service is unreachable the file is still saved and marked as not validated.

AI generators (sequence, flowchart, decision, state, C4, component, context map, lineage, blast radius, tracing from source) send a compressed summary of the selected code to the editor's language model or to `animark.ai.endpoint`. With neither available, you can copy the prompt to the clipboard.

## Limits

- 100,000 characters per diagram. The hosted endpoint is rate limited; the extension waits and retries.
- The preview is a static image. Animation and interaction are available in the web Studio.
- Markdown diagnostics cover the first 10 `animark` blocks of a document.

## Contributing

Bugs and feature requests: [GitHub Issues](https://github.com/animark-org/vscode-animark/issues). Remove secrets and internal names from any snippet you attach.

```bash
npm ci
npm run typecheck
npm test          # offline; rendering and validation happen in the service and are not tested here
npm run package   # builds and writes animark-vscode-<version>.vsix
```

The diagram list, `@pin` support (16 types) and Chaos Sim support (17 types) are generated from animark-web's `diagrams-manifest.json` into `src/catalog.generated.ts`. After the manifest changes run `npm run sync-catalog` (reads `../animark-web`, or `ANIMARK_WEB_DIR`); `npm run check-catalog` verifies it is up to date. Never edit the generated file by hand.

Use `npm run watch` while developing. To release, update `version` and `CHANGELOG.md`, then push a matching `v<version>` tag.

## License

[MIT](LICENSE). Bundled third-party software is listed in `ThirdPartyNotices.txt`.

## 简体中文

用文本编写图表（`.animark` / `.amk` 文件或 Markdown 代码块），在编辑器旁实时预览，并在输入时发现架构问题。支持 VS Code 及兼容编辑器（`^1.85.0`）。

- **语法高亮与代码片段**：TextMate 语法，支持 Markdown 内嵌代码块。
- **侧边实时预览**：40 种图表类型的静态 SVG，支持缩放、平移与明暗主题。
- **架构诊断**：语法错误与架构反模式以波浪线和「问题」面板呈现。
- **导出**：SVG 或 2 倍 PNG；**在 Web Studio 中打开**可查看动画与交互视图。
- **从代码生成图表**：右键文件或文件夹。
- **快捷键**：`Cmd+K V` / `Ctrl+K V` 打开侧边预览。

**私有部署**：将 `animark.apiUrl` 指向自托管的 `animark-runner`（仅接受 `https`，需在前面配置 TLS 反向代理）。*Open in Web Studio* 使用的是 `animark.studioUrl`，需单独设置。

**`SSO_REQUIRED`**：组织强制使用 SSO。请通过组织的 SAML SSO 登录并生成新的 API Token，填入 `animark.apiKey`。

**数据与隐私**：默认连接 `https://www.animark.org/api/mcp`。预览、导出、诊断时图表文本会发送到该地址；AI 生成器会把所选代码的摘要发送给编辑器语言模型或 `animark.ai.endpoint`。扩展本身不含遥测代码。设置项见上方表格。
