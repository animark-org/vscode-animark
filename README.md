# Animark for VS Code & Cursor

**English** | [简体中文](#简体中文)

Write diagrams as text in `.animark` / `.amk` files or Markdown, preview them beside your code, and catch architecture problems while you type. Works in VS Code and compatible editors (VS Code API `^1.85.0`).

> **Network use.** This extension is a thin client. Diagrams are rendered, validated and linted by the Animark service, so their text is sent over HTTPS to `animark.apiUrl` (default `https://www.animark.org/api/mcp`). This happens when you preview, export or lint, and automatically for open `.animark` files and `animark` Markdown blocks while diagnostics are enabled. Use a private endpoint, or set `animark.diagnostics.enabled` to `false`, if that is not acceptable for your content.

![Checkout request trace, Paper Light theme](https://raw.githubusercontent.com/animark-org/vscode-animark/main/docs/screenshots/readme/preview-paper-light.png)

![Checkout request trace, Paper Dark theme](https://raw.githubusercontent.com/animark-org/vscode-animark/main/docs/screenshots/readme/preview-paper-dark.png)

*The same diagram in the Paper theme, light and dark, which the preview shares with the web Studio. Its source is [`sample.animark`](docs/screenshots/readme/sample.animark).* Full documentation: [animark.org/docs](https://www.animark.org/docs), and [this extension's page](https://www.animark.org/docs/integrations/vscode-extension).

## Install

In VS Code, search for `Animark` in the Extensions view, use the [Marketplace page](https://marketplace.visualstudio.com/items?itemName=animark-org.animark-vscode), or run:

```bash
code --install-extension animark-org.animark-vscode
```

In Cursor, search for `Animark` in the Extensions panel (it is served from Open VSX). If it does not show up, download the `.vsix` attached to the [latest release](https://github.com/animark-org/vscode-animark/releases/latest) and run **Extensions: Install from VSIX...** from the Command Palette.

## Features

- **Live side preview** of 40 diagram types, refreshed 300 ms after you stop typing. Zoom, pan, fit-to-center, and the same Paper theme as the web Studio: **Theme** in the preview toolbar cycles *Auto* (follows your IDE's light/dark), *Paper Light* and *Paper Dark*. The last good frame stays on screen while the code is temporarily invalid or the service is unreachable.
- **Completion and hover for semantic highlighting**: inside `{ }` the editor offers `role`, `status`, `current`, `critical`, `particles` and `style`, limited to what the diagram type draws; `status:` lists only the values that type accepts. Hovering a key explains it, says whether this diagram type supports it, and links to *Theme colours & semantic highlighting* in the docs. The diagram list, aliases, `@pin` support, status values and limits come from the service (`list_diagram_types`) and fall back to a bundled snapshot.
- **Architecture diagnostics**: syntax errors and warnings as squiggles and Problems entries. `architecture`, `c4`, `deployment`, `flowchart` and `component` diagrams are also checked for anti-patterns such as direct database access from entry points and synchronous dependency cycles. With `animark.diagnostics.style` on, style findings from the service are shown too (hard-coded colours, shapes, routing, `particles` limit, `current` / `critical` on diagram types that do not draw them). The extension adds three warnings of its own: an invalid `status` value, more connectors with `particles: true` than the limit, and `critical` together with `status: error`.
- **Markdown support**: a `▶ Preview in Animark` CodeLens above every ```` ```animark ```` block in `.md` / `.mdx`.
- **Language support**: syntax highlighting for headers, keywords, node properties, edge arrows, comments and layout hints, plus a minimal snippet for each of the 40 diagram types: `amk-<type>` (for example `amk-gantt`, `amk-kanban`), and the short forms `amk-flow`, `amk-seq`, `amk-arch` and `amk-blast`.
- **Export** to SVG or 2x PNG. Both match the web Studio's export, including the footnote that lists the full text of collapsed edge labels. See [Export](#export).
- **Open in Web Studio** for the animated, interactive view.
- **Generate from your code**: right-click files or folders and choose **Generate Diagram from Selection...**.

## Commands

| Command | Description |
| --- | --- |
| `Animark: Open Preview to the Side` | Live preview (`Cmd+K V` / `Ctrl+K V`) |
| `Animark: Lint Architecture` | Check the active file now and report the results |
| `Animark: Export SVG / PNG` | Save the diagram as an image |
| `Animark: Open in Web Studio` | Open the current diagram in the browser |
| `Animark: Set API Key` | Store the service token in VS Code's secret storage |
| `Animark: Set AI API Key` | Store the key for `animark.ai.endpoint` in secret storage |
| `Animark: Clear API Keys` | Remove both keys (and any plain-text copy left in settings) |
| `Animark: Check API Key` | Say whether the service accepts your token and what its request limit is |
| `Animark: Generate Diagram from Selection...` | Build a diagram from files or folders |

## Settings

| Setting | Default | Description |
| --- | --- | --- |
| `animark.apiUrl` | `https://www.animark.org/api/mcp` | Service endpoint. `https` only; no credentials, query string or fragment |
| `animark.apiKey` | empty | **Deprecated.** Use `Animark: Set API Key`. A value left here is moved to secret storage on startup |
| `animark.studioUrl` | `https://www.animark.org` | Web Studio used by *Open in Web Studio* |
| `animark.diagnostics.enabled` | `true` | Check diagrams as you type |
| `animark.diagnostics.style` | `true` | Also ask the service for style findings (`validate_dsl` with `style: true`). Style findings are requested only on save or after 2 seconds without typing, never on every keystroke, and are cached per endpoint and diagram text, so unchanged text is not sent again. The same response also refreshes the syntax diagnostics. Endpoints that do not know the option are detected automatically |
| `animark.outputDirectory` | empty | Where generated diagrams are saved. Empty = ask the first time you generate (suggested `diagrams/`) and remember the answer for the workspace |
| `animark.ai.endpoint` | empty | Fallback model for AI generators (OpenAI-compatible, Ollama or Anthropic) |
| `animark.ai.apiKey` | empty | **Deprecated.** Use `Animark: Set AI API Key` |
| `animark.ai.model` | empty | Model name |

The endpoint and Studio URL settings are machine-scoped: a workspace cannot override them and redirect your token.

There is no setting for the preview theme: use the **Theme** button in the preview toolbar (the choice is remembered per user).

### API keys

Keys are stored with VS Code's `SecretStorage` (the OS keychain where available), not in `settings.json`, so they do not end up in settings sync, dotfile repositories or screenshots. Set them with `Animark: Set API Key` and `Animark: Set AI API Key`; `Animark: Clear API Keys` removes both.

If an earlier version left a key in `animark.apiKey` or `animark.ai.apiKey`, it is copied into secret storage when the extension starts, and a notification offers **Remove from settings.json** to delete the plain-text copy from your user settings. If the copy fails, the setting keeps working as before. An existing secret is never overwritten by an old setting. Both settings are deprecated and will be removed in a future release.

### Output folder

The first time you run **Generate Diagram from Selection...** in a workspace, you pick where files go (suggested: `diagrams/`, or any other folder). The choice is saved to the workspace's `animark.outputDirectory`. If you have set that setting yourself it is used as is. A folder that does not exist is created only after you confirm.

## Self-hosted and enterprise setup

By default the extension talks to `https://www.animark.org/api/mcp`. To keep diagrams in-house, run the self-hosted `animark-runner` (available to Enterprise customers), which serves the same `/api/mcp` tools, and point your user settings at it:

```json
{
  "animark.apiUrl": "https://animark.example.internal/api/mcp"
}
```

Then run `Animark: Set API Key` and paste your token; it is kept in secret storage rather than in this file.

- The extension only accepts `https`. The runner listens on plain HTTP, so put a TLS-terminating reverse proxy in front of it, with a certificate your editor trusts.
- If the runner is started with `ANIMARK_RUNNER_TOKEN`, run `Animark: Set API Key` and enter that value.
- `animark.apiUrl` does not change *Open in Web Studio*, which follows `animark.studioUrl` (default `https://www.animark.org`).

### `SSO_REQUIRED`

If you see *"Organization enforces SSO…"*, your organization requires SAML single sign-on. Sign in through your organization's SSO, generate a new API token, and enter it with `Animark: Set API Key`. Any other 401 or 403 means the token itself was rejected.

## Data and privacy

| What | Sent to | When |
| --- | --- | --- |
| Diagram text | `animark.apiUrl` | Preview, export, lint, validating a generated diagram, and automatically for open diagrams while diagnostics are enabled: a syntax check 300 ms after you stop typing (reusing the preview's render when possible), and, if `animark.diagnostics.style` is on, one style check on save or after 2 seconds of quiet (not repeated for unchanged text) |
| Nothing from your files (`list_diagram_types`) | `animark.apiUrl` | Once per endpoint, the first time a `.animark` / `.amk` file is open: fetches the diagram list and capabilities |
| API token | `animark.apiUrl` | With each of those requests, if set (kept in secret storage, not in settings) |
| Diagram text, compressed into the link | `animark.studioUrl` | Only when you run *Open in Web Studio* |
| Summary of the selected source files | The editor's language model, or `animark.ai.endpoint` | Only when you run an AI generator |

The extension contains no telemetry or analytics code. To stop automatic requests, set `animark.diagnostics.enabled` to `false`. What a service does with the data is governed by whoever operates it.

## Export

`Animark: Export SVG / PNG` (or the toolbar buttons) saves what the preview shows.

- **Language of built-in text.** The extension asks the service to draw the canvas's own text (legend, footnote heading and similar) in the editor's display language: `zh-CN` when it starts with `zh` (zh-cn, zh-tw, …), otherwise `en`. An older self-hosted runner that does not know the parameter is asked again without it, and the extension remembers that for the session.
- **SVG** is the service's SVG, unchanged apart from a Chinese font fallback list. It carries the same footnote as the Studio export (collapsed edge labels become numbered badges, with their full text listed at the bottom left). The SVG does not embed fonts, so text is drawn with the fonts of the machine that opens it; the added fallback list (PingFang SC, Microsoft YaHei, Noto Sans CJK SC and others) keeps Chinese labels on a proper Chinese face.
- **PNG** is rasterised in the preview at 2x the diagram's size, on the Paper canvas colour for the theme the service returned. Because it is drawn locally, it uses the fonts installed on your machine. The service has no PNG export tool; the PNG attached to its chat previews is capped at 2 MiB and depends on fonts on the server, so it is not used.

## Generating diagrams

Deterministic generators (class, ER, package, dependency, chord, tree, gitGraph, deployment, architecture, pipeline, tracing from Jaeger / OTLP JSON, sankey, quadrant, use case, requirement, gantt, timeline, kanban, WBS) read your files locally and need no AI model. The result is then validated by the Animark service; if the service is unreachable the file is still saved and marked as not validated.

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

Capabilities (the 40 diagram types, aliases and dialect headers, `@pin`, semantic keys, `status` values, the particle limit and the header rules) are read from the service's `list_diagram_types` and cached per `animark.apiUrl`. Offline, on an older self-hosted runner, or when the response has an unknown `schemaVersion`, the extension uses `src/capabilities.snapshot.json`. Refresh the snapshot with `npm run sync-capabilities` (reads animark-web's `origin/main` with `git archive`; it never touches that checkout; set `ANIMARK_WEB_DIR` / `ANIMARK_WEB_REF` to change the source). `npm run check-capabilities` verifies it is up to date. Never edit the snapshot by hand.

Use `npm run watch` while developing. To release, update `version` and `CHANGELOG.md`, then follow [docs/RELEASE.md](docs/RELEASE.md).

## License

[MIT](LICENSE). Bundled third-party software is listed in `ThirdPartyNotices.txt`.

## 简体中文

用文本编写图表（`.animark` / `.amk` 文件或 Markdown 代码块），在编辑器旁实时预览，并在输入时发现架构问题。支持 VS Code 及兼容编辑器（`^1.85.0`）。文档：[animark.org/docs](https://www.animark.org/docs)，以及[本扩展的文档页](https://www.animark.org/docs/integrations/vscode-extension)。

> **网络使用。** 本扩展是瘦客户端：图表由 Animark 服务渲染、校验和检查，所以图表文本会通过 HTTPS 发送到 `animark.apiUrl`（默认 `https://www.animark.org/api/mcp`）。预览、导出、检查时会发送；诊断开启时，打开的 `.animark` 文件和 Markdown 里的 `animark` 代码块也会自动发送。内容不能外发时，请使用私有端点，或把 `animark.diagnostics.enabled` 设为 `false`。

### 安装

在 VS Code 的扩展视图里搜索 `Animark`，或打开 [Marketplace 页面](https://marketplace.visualstudio.com/items?itemName=animark-org.animark-vscode)，或运行：

```bash
code --install-extension animark-org.animark-vscode
```

在 Cursor 里，打开扩展面板搜索 `Animark`（来自 Open VSX）。搜不到时，下载[最新 Release](https://github.com/animark-org/vscode-animark/releases/latest) 附带的 `.vsix` 文件，在命令面板运行 **Extensions: Install from VSIX...** 安装。

### 功能

- **语法高亮与代码片段**：TextMate 语法，支持 Markdown 内嵌代码块；40 种图表类型各有一个最小片段 `amk-<type>`。
- **侧边实时预览**：40 种图表类型的静态 SVG，停止输入 300 ms 后刷新，支持缩放、平移；预览工具栏的 **Theme** 按钮在 Auto（跟随 IDE 明暗）/ Paper Light / Paper Dark 之间切换，与 Web Studio 同一套 Paper 主题。代码暂时无效或服务不可达时，保留上一张有效画面。
- **语义键补全与悬停**：在 `{ }` 里补全 `role`、`status`、`current`、`critical`、`particles`、`style`，只列该图型支持的键；`status:` 后只列该图型合法的取值。悬停可看含义、本图型是否支持，并链接到文档站「主题配色与语义高亮」。图表列表、别名、`@pin` 支持、取值与上限来自服务（`list_diagram_types`），离线时用内置快照。
- **架构诊断**：语法错误与架构反模式以波浪线和「问题」面板呈现。开启 `animark.diagnostics.style`（默认开）后，还会显示服务端的样式检查结果（写死的颜色、形状、走线、`particles` 上限、在不画它们的图型里使用 `current` / `critical`）。扩展自己另补三条警告：`status` 取值非法、带 `particles: true` 的连线超过上限、`critical` 与 `status: error` 同时出现。
- **Markdown 支持**：`.md` / `.mdx` 里每个 ```` ```animark ```` 代码块上方有 `▶ Preview in Animark`。
- **导出**：SVG 或 2 倍 PNG，与 Studio 导出一样带折叠标签的脚注，并为中文补充字体回退；画布内置文字跟随编辑器显示语言（`zh*` → 中文，其余英文，旧版 runner 自动回退）。SVG 不内嵌字体，文字用打开它的机器上的字体；PNG 在本机光栅化，底色为所用主题的 Paper 画布色。
- **在 Web Studio 中打开**：查看动画与交互视图。
- **从代码生成图表**：右键文件或文件夹，选择 **Generate Diagram from Selection...**。确定性生成器在本地读取文件，不需要 AI 模型；AI 生成器会把所选代码的摘要发给编辑器的语言模型或 `animark.ai.endpoint`。
- **快捷键**：`Cmd+K V` / `Ctrl+K V` 打开侧边预览（仅在 `.animark` 文件里生效）。

### 命令

| 命令 | 说明 |
| --- | --- |
| `Animark: Open Preview to the Side` | 实时预览（`Cmd+K V` / `Ctrl+K V`） |
| `Animark: Lint Architecture` | 立即检查当前文件并报告结果 |
| `Animark: Export SVG / PNG` | 把图表保存为图片 |
| `Animark: Open in Web Studio` | 在浏览器中打开当前图表 |
| `Animark: Set API Key` | 把服务令牌存入 VS Code 的密钥存储 |
| `Animark: Set AI API Key` | 把 `animark.ai.endpoint` 的密钥存入密钥存储 |
| `Animark: Clear API Keys` | 清除两个密钥（以及 settings 里残留的明文） |
| `Animark: Check API Key` | 查看服务是否认可你的令牌，以及当前的请求额度 |
| `Animark: Generate Diagram from Selection...` | 从文件或文件夹生成图表 |

### 设置

设置项与英文表格相同：`animark.apiUrl`、`animark.studioUrl`、`animark.diagnostics.enabled`、`animark.diagnostics.style`、`animark.outputDirectory`、`animark.ai.endpoint`、`animark.ai.model`，以及已弃用的 `animark.apiKey`、`animark.ai.apiKey`。端点与 Studio 地址是机器级设置，工作区不能覆盖，避免令牌被重定向。样式检查只在保存时或停止输入 2 秒后请求，不会每次按键都发，并按「端点 + 图表文本」缓存。预览主题没有设置项，用预览工具栏的 **Theme** 按钮（按用户记住）。

### 私有部署

将 `animark.apiUrl` 指向自托管的 `animark-runner`（企业版），仅接受 `https`，需在前面配置 TLS 反向代理。*Open in Web Studio* 使用的是 `animark.studioUrl`，需单独设置。

**`SSO_REQUIRED`**：组织强制使用 SSO。请通过组织的 SAML SSO 登录并生成新的 API Token，用命令 `Animark: Set API Key` 保存。

### 密钥

API Token 与 AI 密钥保存在 VS Code 的 SecretStorage（有系统钥匙串时用钥匙串），不再写入 `settings.json`，所以不会进入设置同步、dotfiles 仓库或截图。用 `Animark: Set API Key` / `Animark: Set AI API Key` 设置，`Animark: Clear API Keys` 清除。旧设置项 `animark.apiKey`、`animark.ai.apiKey` 已弃用：启动时会把用户设置里的值搬进 SecretStorage（已有的密钥不会被覆盖），并提示你一键删除 settings 里的明文；搬迁失败时旧设置仍可继续使用。

### 输出目录

首次生成时会询问存放位置（建议 `diagrams/`），并记到工作区设置 `animark.outputDirectory`；你自己设置过的值会原样使用。目录不存在时会先征求确认，不会悄悄创建。

### 数据与隐私

| 内容 | 发送到 | 时机 |
| --- | --- | --- |
| 图表文本 | `animark.apiUrl` | 预览、导出、检查、校验生成的图表；诊断开启时，打开的图表会自动发送：停止输入 300 ms 后做语法检查，开启样式检查时再在保存或安静 2 秒后做一次样式检查（文本不变不重复发送） |
| 不含你的文件内容（`list_diagram_types`） | `animark.apiUrl` | 每个端点一次，首次打开 `.animark` / `.amk` 文件时，用于获取图表列表与能力数据 |
| API 令牌 | `animark.apiUrl` | 随上述请求发送（如已设置；保存在密钥存储里，不在 settings 里） |
| 压缩进链接的图表文本 | `animark.studioUrl` | 仅在你运行 *Open in Web Studio* 时 |
| 所选源文件的摘要 | 编辑器的语言模型，或 `animark.ai.endpoint` | 仅在你运行 AI 生成器时 |

扩展本身不含遥测或统计代码。要停止自动请求，把 `animark.diagnostics.enabled` 设为 `false`。服务如何处理数据，由运营该服务的一方决定。

### 限制

- 每张图表最多 100,000 个字符。托管端点有限流，扩展会等待并重试。
- 预览是静态图片，动画与交互请用 Web Studio。
- Markdown 的诊断只覆盖一个文档里的前 10 个 `animark` 代码块。
