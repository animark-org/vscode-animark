# animark-web 修改建议（批次 14d，14a §5 的复核）

这份文件只是建议。**没有改 animark-web 的任何文件。**

- 对照基线：animark-web `origin/main` = `4d63b09b`（`git fetch` 之后），文档页源在 `src/features/docs/data/pages/`。
- 对照对象：本仓库 0.3.0 的 `README.md`、`package.json`、`CHANGELOG.md`（含 14b、14c 之后的行为）。
- 14a §5 的 13 条里，第 1、8、11、12 条的结论有变化，已在下表标出。行号是 `4d63b09b` 上的行号。

## 时机

扩展还没有上架。文档站现在写「内测、尚未上架」，在两个商店都能搜到 `animark-org.animark-vscode` 之前，这句话是对的，**不要提前改**。因此下面分两批：

- **A. 现在就能改**（与是否上架无关，只是写错或缺失）：1 到 9。
- **B. 两个商店上架并核对之后再改**：10、11。

## A. 现在就能改

### 1. `diagram-visual-spec.ts:153, 156`：`animark.diagnostics.style`

- 现状：「`animark lint --style` 与 VS Code 扩展同一套规则」；「`animark.diagnostics.style`：VS Code 设置，开关编辑器里的波浪线」。
- 实际（14b 起）：
  - 设置项存在，默认开，意思是「让校验请求带 `style: true`，显示服务端的样式检查结果」，需要 `animark.diagnostics.enabled` 也开着。
  - 它**不是**开关全部波浪线（那是 `animark.diagnostics.enabled`）。
  - 样式规则来自服务端（`validate_dsl` 的 `style: true`），与 CLI 同一份规则包，所以「同一套规则」现在成立。但扩展另外在本地补三条警告：`status` 取值非法、`particles: true` 的连线超过上限、`critical` 与 `status: error` 同时出现（服务端没报同名 code 时才补）。
  - 只在保存或停止输入 2 秒后请求，按「端点 + 文本」缓存。
- 建议：把 `meaning` 改成「VS Code 设置，默认开：诊断时同时向服务请求样式检查结果；只在保存或停止输入 2 秒后请求。需要 `animark.diagnostics.enabled`」。`:153` 加一句「扩展另有三条本地警告」，或删掉「同一套规则」。

### 2. `vscode-extension.ts:86`：从源码构建

- 现状：`yarn vscode:package`，`code --install-extension packages/vscode/animark-vscode.vsix`。
- 实际：扩展在独立仓库 `animark-org/vscode-animark`：`npm ci`，`npm run package`，产物 `animark-vscode-<version>.vsix`，再 `code --install-extension animark-vscode-<version>.vsix`。
- 同页 `:75-79`「仅适用于在 Animark 仓库内工作的开发者」要改成「克隆 vscode-animark 仓库」。
- 这一条依赖 14a §4：`packages/vscode` 还在 animark-web 里。在它被删除之前，两处说明会指向两份源码，所以建议和删除 `packages/vscode` 的清理 PR 一起做。

### 3. `vscode-extension.ts` 缺设置说明

- 现状：只提到 `animark.apiUrl`、`animark.studioUrl`、`animark.diagnostics.enabled`。
- 实际有：`apiUrl`、`studioUrl`（机器级，工作区不能覆盖）、`diagnostics.enabled`、`diagnostics.style`、`outputDirectory`（默认空，首次生成时询问，建议 `diagrams/`）、`ai.endpoint`、`ai.model`，以及两个已弃用的密钥设置。
- 建议：加一张设置表，内容照搬 README 的 *Settings*。

### 4. 缺 API Token、SecretStorage、SSO 与私有部署

- 现状：全篇没有提令牌。
- 实际：
  - 命令 **Set API Key**、**Set AI API Key**、**Clear API Keys**，密钥存在 VS Code 的 SecretStorage，不写入 `settings.json`。
  - `animark.apiKey`、`animark.ai.apiKey` 已弃用，启动时自动搬进 SecretStorage，并提示删除 settings 里的明文。
  - `apiUrl` 只接受 https；自托管 runner 前面要有 TLS 反向代理；`ANIMARK_RUNNER_TOKEN` 的值用 **Set API Key** 填。
  - 报 `SSO_REQUIRED` 时，先走组织 SSO，生成新令牌，再 **Set API Key**。
- 建议：新增一节「令牌与私有部署」，照搬 README 的 *API keys*、*Self-hosted and enterprise setup*、*SSO_REQUIRED*。`api-and-tokens.ts` 页可以加一句指向它。

### 5. 缺「数据与隐私」

- 现状：只有一个 warning callout（`:28`），说诊断会自动发送。
- 实际：README 有一张表，列出五类数据去向（图表文本、首次打开时的 `list_diagram_types` 请求、令牌、Open in Web Studio 的压缩链接、AI 生成器的源码摘要）以及「扩展不含遥测」。
- 建议：把这张表放进页面，callout 保留。

### 6. 快捷键与命令表

- 现状：`:51` 只写 `Ctrl+K V`；命令表 5 行。
- 实际：`Cmd+K V`（mac）/ `Ctrl+K V`，仅在 `.animark` 文件里生效；命令现在是 8 个（多了三个密钥命令）；`Preview Block` 是内部命令，不显示。
- 建议：补 mac 键位和三条密钥命令。

### 7. Markdown 里的预览入口

- 现状：「Markdown 里标 `animark` 的代码块提供预览入口」。
- 实际：`.md` / `.mdx` 里每个 ```` ```animark ```` 代码块上方有 CodeLens `▶ Preview in AniMark`；诊断只覆盖一个文档的前 10 个块。
- 建议：写出 CodeLens 的名字和 10 个块的限制。

### 8. 14a §5 第 8、9、10 条：能力与限制

- 补：每张图 100,000 字符上限，托管端点限流时扩展会等待重试。
- 补（0.2.0 起、0.3.0 扩充）：`{ }` 里补全 `role`、`status`、`current`、`critical`、`particles`、`style`，只列该图型支持的键；悬停解释并链回主题页；40 个图型各有一个 `amk-<type>` 片段；方言图头、`flowchart:`、`'` 注释、`---` frontmatter 都能识别。
- 补：预览主题按钮 **Auto / Paper Light / Paper Dark**。**没有**主题设置项，选择按用户记在 `globalState`。
- 补：导出。SVG 是服务返回的 SVG，只追加中文字体回退，不内嵌字体；PNG 在本机以 2 倍光栅化，底色是 Paper 画布色；画布内置文字语言跟随 IDE 显示语言（`zh*` 为中文，其余英文）。

### 9. 主题页锚点要保持稳定

- 扩展里的悬停链接指向 `/docs/reference/themes-and-layout#support-by-diagram-type`（14d 把它从中文锚点 `#各图型支持矩阵` 改成了这个，因为文档站默认英文，中文锚点在英文界面上找不到）。
- 现象：`themes-and-layout.ts:62` 的标题是 `l("Support by diagram type", "各图型支持矩阵")`，所以英文界面的 id 是 `support-by-diagram-type`，中文界面是另一个 id。
- 建议：不要改这个标题的英文文字；如果一定要改，先加一条别名 id，否则已发布的扩展里的链接会落到页首。
- 站内链接已经按语言分别用对了锚点（`diagram-visual-spec.ts:119,128` 的英文用 `#support-by-diagram-type`，`:120,129` 的中文用 `#各图型支持矩阵`），不用改。扩展的悬停链接只能选一个，所以选了默认的英文锚点；中文界面的用户会落在页首。如果想让两种界面都能定位，可以给该节加一个与语言无关的固定 id。

## B. 上架之后再改

### 10. 「内测、尚未上架」

出现的位置：`vscode-extension.ts:9, 16, 23`（摘要、Install 段、`access` 块的 `lead`），`install.ts:34`，`faq.ts:64-72`（`vscode-not-listed`）。上架后：

- 摘要去掉「Closed beta」。
- Install 段改成「在扩展视图搜索 **AniMark**，或运行 `ext install animark-org.animark-vscode`」，并写明 Open VSX 的安装方式（VSCodium、Cursor、Windsurf 等用 Open VSX 的编辑器）。
- `vscode-not-listed` 整条删除，或改成「Cursor / Windsurf 里搜不到」的说明（取决于它们各自用哪个市场，上架后实测）。
- 14a §5 第 12 条：标题写「VS Code / Cursor 扩展」、正文列了 Windsurf 与 Antigravity，而 README 只承诺「VS Code 及兼容编辑器（`^1.85.0`）」。建议只写已验证过的编辑器，其余写成「兼容 VS Code 扩展的编辑器」。

### 11. `changelog.ts:200-208`：0.2.0 条目与来源

- 现状：0.2.0 条目只列了命令合并、`Lint Architecture`、4 个片段；`sources` 写 `changelog:packages/vscode/CHANGELOG.md#0.2.0`。
- 建议：新增 0.3.0 条目，内容从本仓库 `CHANGELOG.md` 的 `## 0.3.0` 摘取（Added / Changed / Fixed / Security 四节，尤其是密钥迁移对用户的影响）；`sources` 改指向 `vscode-animark` 仓库的 `CHANGELOG.md`；顺手把 0.2.0 条目补全（补全、悬停、高亮、`@pin` 警告、监听器泄漏修复）。
- 如果 `packages/vscode` 已按 14a §4 删除，这里的 `sources` 必须同时改，否则指向一个不存在的文件。

## 不用改的

14a §5.2 列的几条依然一致：命令名与分类、静态预览与 `Open in Web Studio`、拖拽不回写 `@pin`、请求发往 `animark.apiUrl`、`studioUrl` 默认值、导出 SVG / 2x PNG、保留上一帧。

## 没有核对的

- 文档页的英文版是否与中文版逐条同步：只读了源文件里的 `l(en, zh)`，没有逐字对译。
- Cursor、Windsurf、Antigravity 实际用哪个市场：需要上架后实测。
