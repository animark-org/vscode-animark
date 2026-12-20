# 批次 14a：VS Code 扩展与 animark-web 对齐核实

只读核实，没有改任何代码。

- **animark-web 基线**：`git fetch` 之后的 `origin/main` = `ece19f72`（2026-12-20，PR #29）。本地 `main` 与它同一提交。下文 `路径:行号` 都指这个提交。
- **扩展基线**：`vscode-animark` 的 `main` = `d4f5dc3`，版本 0.2.0。
- **没有做的事**：没有推送，没有开 PR，没有打 tag，没有运行 `vsce publish` / `ovsx publish`，没有连远程库，没有在 animark-web 起 dev server。
- **读的方式**：用 `git show` / `git archive` 取 origin/main 的文件，放在会话临时目录里读。
- **脚本验证**：扩展对图头的解析，是把 `src/dsl-language.ts` 用 esbuild 打包后跑出来的（第 3 节）。

---

## 1. MCP 工具（`/api/mcp`）

公开端点：`src/app/api/mcp/route.ts:10-12,35-36`。每次请求新建一个 `createPublicMcpServer`，`server version = "2.0.0"`（`src/server/mcp/public-server.ts:41`）。只有 5 个工具，都是纯内存计算：

- `list_diagram_types`（`:43-47`）
- `validate_dsl`（`:49-53`）
- `lint_architecture`（`:55-63`）
- `render_diagram`（`:65-99`）
- `sync_from_codebase`（`:101-118`）

自托管 runner 复用同一个 `createPublicMcpServer`（`packages/runner-server/src/mcp.ts:3,31`），所以下面的任何改动，老版本 runner 也不会有。

### 1.1 `render_diagram` 的 theme

**可选值。** `z.enum(DIAGRAM_THEME_NAMES)`（`public-server.ts:69`）。`DIAGRAM_THEME_NAMES = ["paper","paper-dark","light","dark"]`（`src/features/export/render-diagram.ts:64`）。

**四个值分别指什么。** `platformThemeOf`（`render-diagram.ts:66-70`）把它们归一成两种平台主题：

| 传入 | 归一 | 实际效果 |
| --- | --- | --- |
| `paper`、`light` | `light` | Paper 暖纸浅色 |
| `paper-dark`、`dark` | `dark` | Paper 暖黑深色 |

扩展现在发的是 `"light"` / `"dark"`（`src/api/client.ts` 的 `render`），所以**已经是 Paper**。

**旧主题请求不到。**

- 引擎里有 `'paper' | 'legacy'` 开关（`src/core/theme/PaperTheme.ts:174-175`），但它只给 Studio 和对比截图用。
- 无头出口的 `headlessPaperState` 只设平台主题和 `colorMode`（`render-diagram.ts:364-366`），MCP 没有任何参数能切到 `legacy`。
- 注释也说了：「Paper 是唯一的图表主题，浅/深由平台主题决定」（`render-diagram.ts:57-62`）。

**优先级。** DSL 里写了 `theme dark|light` 就以 DSL 为准，其次才是参数，默认 `light`（`render-diagram.ts:409`；`src/mcp/headless.ts:163`）。返回值的 `theme` 字段是最终生效的主题。

**还有两个可选参数。**

- `colorMode: semantic | literal`（`public-server.ts:69`）。默认 `semantic`，把色名按 Paper 语义重映射；`literal` 保留 DSL 原色。
- `locale: en | zh-CN`（`public-server.ts:69`；`render-diagram.ts:73`）。决定画布内置文字语言。
- 扩展这两个都没发。

**公开端点没有开放的参数。**

- `grid` 参数。本地版 `src/mcp/tools.ts:121` 有，公开版的 schema 里没有。
- `outputPath`。公开版明确不写盘（`public-server.ts:4`）。
- SVG 的 `lang`（汉字字形）。

### 1.2 SVG 字体与导出脚注（8c.3）

**字体没有内嵌。**

- SVG 里只有 `font-family="…"` 属性，没有 `<style>`、`@font-face`、`data:font`，也没有 `woff`。
- `src/features/export/render-diagram.ts` 里没有 `<style`；对 `src/features/export`、`src/core/proxies`、`src/mcp` 搜 `@font-face|data:font|woff` 也没有命中。
- 字体串来自设计 token：`-apple-system, BlinkMacSystemFont, 'Segoe UI', Roboto, 'Helvetica Neue', sans-serif`（`src/core/theme/ThemeManager.ts:187`），并被转义成单引号（`ThemeManager.ts:278-283`）。我在 `PaperTheme.ts` 里没找到另一套字体，所以 Paper 沿用这条。
- 所以字体取决于**看图的机器**。扩展把 SVG 放进 `<img>` 再画到 canvas 导出 PNG（`src/webview/main.ts:133-137`），用的就是本机系统字体，中文也落到系统回退字体。

**8c.3 脚注在服务端渲染里，不只在 Studio 导出里。**

- 脚注指批次 8c.3 补充的「标签折叠成编号圆标，全文列在画布左下角」。
- 逻辑在共享的 `composeDiagramSvg`：`collectLabelFootnotes`（`render-diagram.ts:241`）、`labelFootnote` 注入（`:256`）、追加脚注块（`:305-306`）。
- `renderSvgHeadless` → `createDiagramRenderer` → `composeDiagramSvg`（`src/mcp/headless.ts:213-230`），所以 MCP 返回的 SVG 已经带脚注。
- 来历见 `docs/redesign/batch-8c3-pr.md`，`BACKLOG.md:52-59`。

**服务端 PNG：没有独立工具，只有聊天预览。**

- `render_diagram` 在响应里附一张 `image/png`（`public-server.ts:80-81,96`），并给出 `pngIncluded`（`:94`）。
- 限制：超过 2 MiB 就省略（`:15`）；依赖可选原生包 `sharp`，不可用时返回 null（`src/mcp/png.ts:2,13-26`）；设 `ANIMARK_MCP_PNG=0` 关闭（`png.ts:10`）。
- 目标宽度约 1800 px，上限 4096 px（`png.ts:3,18`），底色用 Paper 画布色（`png.ts:20`）。
- 公开版没有 `export_png` 之类的工具，也没有倍率参数。
- 所以扩展的 PNG 只能继续在本地用 `<img>` + canvas 做。服务端 PNG 的字体也取决于服务器上装了什么字体，不可控。

### 1.3 `validate_dsl` 对语义误用的 warning

**目前没有。** `validateDsl` 只转发 `validateDslHeadless`（`src/mcp/tools.ts:61-64`）。warning 只有三类来源：

1. 引擎写进 IR 的 `severity=warning`（`src/core/pipeline/irIssues.ts` 的 `issuesFromIr`）。
2. `@pin` / `@link` 语法错误，代码 `PIN_SYNTAX` / `LINK_SYNTAX`（`headless.ts:102-103`）。
3. 渲染时被跳过的图元，代码 `ACTOR_RENDER_FAILED`（`headless.ts:231`）。

逐条对照你列的情形：

| 误用 | validate_dsl 现状 |
| --- | --- |
| `status` 非法值 | **blastradius**：解析错误 `INVALID_ATTRIBUTE`（`BlastRadiusParser.ts:147` 的 `requireEnum`），`valid:false`，是 **error 不是 warning**。**tracing**：同样是 `INVALID_ATTRIBUTE` error（`TracingParser.ts:175-176`）。**capabilitymap**：不认识就当 `healthy`，不报（`CapabilityMapSemantics.ts:73-79`）。**其余图型**：不校验，被忽略。 |
| 带 `particles: true` 的边超过 `MAX_PARTICLE_EDGES` | 不告警。这条规则只在 `packages/style-rules`（`rules.ts:181-185`），MCP 路径没有引用它。 |
| `critical` 与 `status: error` 叠用 | 不告警。`resolveNodeStatus` 把两者同时置真（`StatusStyle.ts:46-55`），渲染叠加。 |
| `current` / `critical` 用在不画它的图型 | 不告警。这条规则在 `unsupported-semantic`（`rules.ts:191-207`），同样不在 MCP 路径。 |

**这一块的主要缺口。** 旧的 `packages/vscode` 在本地跑 `lintStyle`（`packages/vscode/src/analyze.ts:4`、`diagnostics.ts:8`），现在的瘦客户端没有 `style-rules`，7 条视觉规则在扩展里一条都不存在。文档站还在写它存在（见 §5）。

**确认方式。** 在 origin/main 的 `src`、`packages/mcp`、`runner-*` 里搜 `style-rules`，引用只出现在 CLI 的 `style.ts`、导入器、AI 提示词、文档数据和脚本里，MCP 工具里没有。

### 1.4 `list_diagram_types` 现在返回什么

`src/mcp/tools.ts:43-49`：

```
{ count: 40,
  note: "DSL 首行即图表类型声明 …",
  types: [{ id, label, useCase, skeleton } × 40] }
```

- `id` 是小写 id（如 `blastradius`）。`label` 如 `Blast Radius`（`src/config/diagram-types.ts:40`）。`useCase` 是中文场景描述。`skeleton` 是最小合法 DSL（`src/mcp/diagram-catalog.ts:55-426`）。
- **没有** 别名、`pinMode`、`edgeStyle`、`chaosMode`、语义键、status 取值、粒子上限，也没有 schema 版本号。
- 这些数据都已经在仓库里，只是没暴露：
  - `src/diagrams/diagrams-manifest.json`（别名、`pinMode`、`edgeStyle`、`chaosMode`、`category`、`aiSummary`）。
  - `packages/style-rules/src/semantic-support.ts`（语义键）。
- `docs/mcp.md:75` 还写着「26 种图表类型」，已过期（`packages/mcp/README.md:13` 写的是 40）。

---

## 2. 语义能力

数据源：`packages/style-rules/src/semantic-support.ts`（`private: true`、无依赖，设计上要「打进 CLI 与 VS Code 扩展」，`:10`，`package.json`）。它的正确性由 `src/features/docs/__tests__/RenderedSupport.spec.ts` 对着引擎实测守住（`:2-3`）。

### 2.1 每种图型支持的语义键（`SEMANTIC_SUPPORT_TABLE`，`:26-67`）

`n` = 只节点，`e` = 只连线，`b` = 节点与连线，`-` = 不生效。`粒子` = 写 `particles: true` 才流动；`自动` = 不写也流动。

| 图型 | current | critical | 粒子 |
| --- | --- | --- | --- |
| flowchart、pipeline、swimlane、usecase、requirement、block | n | b | 是 |
| state、journey、decision、er、deployment、component、package、org、ibd、parametric、contextmap、eventstorming、c4、wardley | b | b | 是 |
| mindmap、lineage、consensus、blastradius、chord | n | n | 是 |
| sequence、kanban、wbs、tree、fishbone、gantt、capabilitymap、timeline | n | n | 否 |
| quadrant | b | b | 否 |
| dependency | - | - | 是 |
| class | - | e | 是 |
| architecture、sankey | - | - | 是 |
| gitgraph | - | - | 否 |
| tracing | n | n | 否，自动流动（`autoFlow`） |

- 表里**只有** `current` / `critical` / `particles` / `autoFlow` 四个键。
- **`status`、`role` 不在表里**，没有集中的数据源，见 §2.2。

### 2.2 合法的 `status` 取值

**通用层（任何节点都吃）：`src/core/theme/StatusStyle.ts`。**

- `error | failed | failure | fail` → 描边加斜纹（`:26`）。
- `inactive | legacy | inertia | deprecated`，或 `inertia / legacy / inactive: true` → 60% 透明加虚线（`:27,54`）。
- 其它值不报错，也没有效果。
- 甘特的任务条自己用颜色表达状态，设了 `statusAsColor`，不叠这层（`StatusStyle.ts:45`；`GanttExtractor.ts:229`）。

**有自己 status 枚举的图型：**

| 图型 | 取值 | 非法值的处理 |
| --- | --- | --- |
| blastradius | `fatal` / `degraded` / `healthy` / `tripped`（`BlastRadiusAst.ts:14,16`） | **解析错误**（`BlastRadiusParser.ts:147`） |
| tracing | `ok` / `error` / `slow`（`TracingAst.ts:16`；`TracingParser.ts:11,175-176`） | **解析错误** |
| capabilitymap | `core` / `healthy` / `modernize` / `risk` / `outsourced`；还接受别名，如 `strategic`、`stable`、`ok`、`refactor`、`debt`、`critical`、`saas`、`vendor`（`CapabilityMapSemantics.ts:14-15,65-79`） | 静默当 `healthy` |
| decision | `warning` / `warn` 换描边色（`DecisionNodeProxy.ts:62-64`） | 其它值忽略 |

**blastradius 各值的渲染。**

- `fatal` / `degraded` 走危险色（`BlastComponentProxy.ts:347`）。
- `tripped` 只对 `barrier` 节点有「已熔断」语义（`BlastRadiusExtractor.ts:167`），Paper 下用中性色（`BlastRadiusTheme.ts:342`）。
- `healthy` 没有特殊画法。
- 这条链路里，非法 status 在 blastradius / tracing 是**错误**而不是 warning。

**范围说明。**

- 我是用 `git grep` 在 `src/diagrams/**`（排除测试和主题文件）里找读取 `status` 的文件，只有 blastradius、capabilitymap、decision、gantt、tracing 五个图型读它。其余图型只吃通用层。
- `role:` 取值（`service | store | queue | external | actor | gate | terminal`，`RoleExpander.ts:12-17`）没有按图型逐一核对：它在解析前的文本层展开，且不在你这批的问题里。

### 2.3 `MAX_PARTICLE_EDGES`

- **值**：7（`packages/style-rules/src/rules.ts:19`）。取自内置模板的现状上限（architecture / chord 各 7 条，其余 ≤ 6），所以 40 个内置模板零告警（`:15-18`）。
- **超出时的行为**：`max-particle-edges` 规则给 **warning**，定位到第 8 条（`rules.ts:181-185`）。`particles: false/no/off/0` 不计数（`:188`）。
- **不是硬限制**：渲染照常，粒子照流。
- **只有 `animark lint --style` 会报**，MCP 的 `validate_dsl` 不会（见 §1.3）。
- **另一个上限**：导入器自己用 `min(4, 7) = 4`（`src/import/mainPath.ts:11-13`）。
- AI 提示词和 llms.txt 直接读这个常量（`src/server/ai/dsl-prompts.ts:3`）。

### 2.4 `isActive` / `isCrit` 现状：已废弃但兼容，不报错，也没有任何提示

- **规范名是 `current` / `critical`**（DSL v3.2）。
  - `src/core/parser/StatusAliases.ts:1-9`：在 `plugin.parse` 入口把 `critical: true` 改写成 `isCrit: true`、`current: true` 改写成 `isActive: true`，因为部分图型的提取器只读旧名。
  - 同一行已写了旧名时以旧名为准。
- **`critical` 的读取**：`flag(critical) || flag(isCrit)`（`StatusStyle.ts:52`）。
- **`current` 的读取**：只认声明态 `current`。`isActive` 在运行时同时是悬停 / 选中的交互高亮，会被 `InteractionManager` 反复清零（`StatusStyle.ts:49-51`；`InteractionManager.ts:306,454-461`）。声明态由 `markDeclaredStatus` 在 IR 载入时固化（`headless.ts:135`）。
- **旧名仍然有效的位置**：`ChipPlacement.ts:133-134`、`ChronologicalGrowth.ts:153`。
- **lint 不管旧名**：`unsupported-semantic` 只检查 `current` / `critical`（`rules.ts:187`），`isActive` / `isCrit` 既不报不支持，也没有「已废弃」提示。
- **结论**：仍可写，但文档、模板、AI 提示词都只教 `current` / `critical`，新代码不应再用旧名。

### 2.5 颜色类写法（`color` / `fill` / `stroke: red500`）：不推荐

- `no-literal-color` 规则按 `fill` / `stroke` / `color` 三个键触发（`rules.ts:21`）。严重度随范围变化：模板和示例 → warning，用户文档 → 只给 info（`rules.ts:98-101`）。
- 修复建议：删掉颜色，改用语义声明 `role:` 或 `status:` / `current` / `critical`（`rules.ts:62-63`）。
- 另有 `max-accent-colors`：一张图最多 3 种非中性色，`mindmap` / `sankey` / `chord` 放宽到 7（`rules.ts:10-13`）。
- 需要原色的场景用 `colorMode: "literal"`（`PaperTheme.ts:205`）。
- **扩展里还在用的地方（后续对齐项）：**
  - `src/generators/tier1/package.ts:94` 对循环依赖生成 `stroke: red500`，违反 `no-literal-color`。
  - `src/generators/tier3/timeline.ts:41` 生成 `isActive: true` / `isCrit: true`。
  - `src/generators/tier2/prompts.ts:8,28-29` 的提示词对「旧图表」教 `isActive` / `isCrit`，且写了「不要用 `current:` / `critical:`」。这与 web 的规范相反，而且 web 的解析器对两种写法都认，没有理由区别对待。

---

## 3. 图型目录对比

**比较范围。** web 一侧是 origin/main 的 `src/diagrams/diagrams-manifest.json`，加 `src/mcp/diagram-catalog.ts`、`src/diagrams/header-guard.ts`。扩展一侧是 `src/catalog.generated.ts`、`src/dsl-language.ts`、`tests/fixtures/diagram-catalog.json`。

### 3.1 一致的部分（已验证）

- `node scripts/sync-catalog.mjs --check`，对着 origin/main 的清单：`catalog is in sync with animark-web`。
- **40 个 id 完全一致**（清单 40，`DIAGRAM_CATALOG` 40，夹具 40）。
- **骨架逐字一致**：把 `diagram-catalog.ts` 的 `SKELETON` 与 `tests/fixtures/diagram-catalog.json` 逐条比对，0 差异。
- **2D `@pin` 16 个**：
  - 曲线 5：c4、contextmap、dependency、eventstorming、tree。
  - 正交 11：architecture、blastradius、block、class、deployment、er、flowchart、ibd、org、package、state。
- **Chaos Sim 17 个**：graph 16、sequence 1。

  断言来源：`src/diagrams/__tests__/DiagramsManifestExport.spec.ts`。
- **图头大小写和别名**：清单别名里有 `blastRadius`、`gitGraph`、`faultTree`、`workflowMesh`、`traceWaterfall`、`wardleyMap`、`dataLineage`、`chordDiagram`、`quadrantChart`、`context-map`、`capability-map`、`block-beta`、`architecture-beta`、`sankey-beta`、`c4model`、`graph`、`classDiagram`、`erDiagram` 等。扩展按小写匹配，这些全部正确归一（脚本实测）。
- 大小写不敏感，服务端同样。

### 3.2 差异

有差异：**扩展的图头识别比服务端窄。**

| # | 写法 | 服务端 | 扩展 `diagramIdOf` | 依据 |
| --- | --- | --- | --- | --- |
| 1 | 方言头：`c4-model`、`c4context`、`c4container`、`c4component`、`c4dynamic`、`c4deployment`、`classdiagram-v2`、`flowchart-elk`、`statediagram-v2`、`ishikawa-beta`、`fishbone-beta`、`treemap-beta`、`usecasediagram`、`componentdiagram`、`deploymentdiagram`、`packagediagram`、`orgchart`、`organization`、`decisiontree` | 放行（`DIALECT_HEADERS`，`src/diagrams/header-guard.ts:6-10`） | `undefined`（脚本实测） | 影响：这些文件没有悬停、补全、`@pin` 警告 |
| 2 | 头后带冒号：`flowchart:` | 放行（`BARE_HEADER`，`header-guard.ts:12`） | `undefined` | 同上 |
| 3 | 首行是 `'` 开头的注释 | 跳过（`header-guard.ts:19`） | 当成图头 → `undefined` | `isSkippable` 只认 `//` 和 `%%`（`src/dsl-language.ts:17-20`） |
| 4 | `---` frontmatter | 跳过（`header-guard.ts:13,16`） | `undefined` | 同上 |
| 5 | 清单里多词别名 `animark gantt`、`animark ibd`、`animark package`、`animark parametric`、`animark tree`、`animark usecase` | 取最后一个词 | 用「`animark ` 前缀」统一处理，所有图型都接受 | 扩展更宽松，不会漏 |

补充：

- 第 5 行说明扩展在这一点上比服务端清单更宽松（任何图型都接受 `animark <头>`）。服务端 `BARE_HEADER` 也是这样处理（`header-guard.ts:12`），所以实际一致，只是写法不同。
- 差异 1 到 4 不影响渲染和校验（那是服务端的事），只影响扩展本地的悬停、补全、`@pin` 警告。

### 3.3 其它

- **`unsupportedPinLines` 的前提**：图型能识别。差异 1 到 4 的文件，`@pin` 对不支持的图型不会被警告。
- **服务端自己报错时的清单**：`UNKNOWN_DIAGRAM_TYPE` 的提示（`src/mcp/headless.ts:51-54,112`）手写了一份 40 个头的字符串。它大小写混用（`blastRadius`、`gitGraph`、`contextmap`），与 `DIAGRAM_TYPE_IDS` 是两份独立数据，没有自动校验。我没发现不一致，但没有保证它不会漂移。

---

## 4. animark-web 里的扩展旧代码与 `vscode-v0.1.0`

**旧代码还在，而且还在被构建。**

- `packages/vscode/` 共 77 个文件，`package.json` 是 `animark-vscode` 0.2.0，publisher `animark-org`。
- 与 `vscode-animark` 的 0.2.0 同名同版本，且 `packages/vscode/src/` 保留了 `generators/`、`analyze.ts`、`diagnostics.ts` 等同一批源码。
- 仍被引用：
  - 根 `package.json:44-45`：`vscode:build`、`vscode:package`。
  - `scripts/build-vscode.mjs`（还允许打包 `../style-rules/src/`，`:28`）。
  - `tsconfig.json:23`、`vitest.config.ts:74` 把它纳入类型检查和测试。
  - 文档站 `changelog.ts:202` 的 `sources` 仍写 `changelog:packages/vscode/CHANGELOG.md#0.2.0`。
  - 文档站「从源码构建」仍教 `yarn vscode:package`（`vscode-extension.ts:86`）。
- 与新扩展的差别：旧代码**含** `style-rules` 的本地 lint（`analyze.ts:4`、`diagnostics.ts:8`），新扩展没有（§1.3）。
- 最近一次改动是 `0b7e7ab7`（2026-12-18，batch 8d），所以它不是死代码，还在被动地跟着 web 一起演进。

**`vscode-v0.1.0` 的来历。**

- 轻量 tag（`git cat-file -t` 为 commit），指向 `38e01310`，作者 Animark Ops，2026-12-12，提交信息 `chore(release): sync MCP 1.1.0 and VS Code 0.1.0 with core, default to https://www.animark.org`。
- 同批还有 `mcp-v1.1.0`、`runner-server-v1.1.0`。
- `origin/main` 包含它。
- `.github/workflows/` 只有 `ci.yml` 和 `diagram-visual-regression.yml`，没有按 `vscode-v*` 触发的发布工作流。
- 也就是说这个 tag 只是一个版本标记，没有自动发布与之绑定。
- 我没有去核对 Marketplace / Open VSX 上这个版本是否真的发布过：这需要访问外部站点，不在只读范围内。

**能不能删：** 能，但要分两步，且都不是这批的事。

1. 在 animark-web 开一个清理 PR：删 `packages/vscode/`、根脚本 `vscode:*`、`scripts/build-vscode.mjs`、`tsconfig` 和 `vitest` 里的引用。
2. 同一个 PR 里，`scripts/build-vscode.mjs:28` 的 `style-rules` 白名单也要清理，并把文档站的构建说明和 changelog 的 `sources` 改成指向 `vscode-animark`。

两个前提：

- 先决定 `style-rules` 要不要回到扩展里（§6.1）。
- `vscode-v0.1.0` tag 建议保留，它是历史版本标记，删除没有收益。

**我没有动任何东西。**

---

## 5. 文档站里的扩展页 vs 扩展 README

涉及的文件：`src/features/docs/data/pages/vscode-extension.ts`（以下简称「页面」）、`faq.ts`、`install.ts`、`changelog.ts`、`diagram-visual-spec.ts`。对照对象是 `README.md` 与 `package.json`。

### 5.1 与 README 不一致或缺失

| # | 页面里的说法 | README / package.json 实际 | 位置 |
| --- | --- | --- | --- |
| 1 | `animark.diagnostics.style` 是「VS Code 设置，开关编辑器里的波浪线」；`animark lint --style` 「与 VS Code 扩展同一套规则」 | **没有这个设置**，`package.json` 只有 8 个设置。新扩展也没有 `style-rules`。这句话现在是错的 | `diagram-visual-spec.ts:152,156`；`changelog.ts:162` |
| 2 | 从源码构建：`yarn vscode:package`，`code --install-extension packages/vscode/animark-vscode.vsix` | 扩展已是独立仓库，用 `npm ci` 和 `npm run package`，产物 `animark-vscode-<version>.vsix` | `vscode-extension.ts:86` |
| 3 | 设置只提到 `apiUrl`、`studioUrl`、`diagnostics.enabled` | 还有 `animark.apiKey`、`animark.outputDirectory`、`animark.ai.endpoint`、`animark.ai.apiKey`、`animark.ai.model`；`apiUrl` / `apiKey` / `studioUrl` 是机器级设置（工作区不能覆盖） | 页面 `:28,76` |
| 4 | 没有 API token、`SSO_REQUIRED`、自托管 runner 的说明 | README 有「Self-hosted and enterprise setup」「SSO_REQUIRED」，且 `apiUrl` 只接受 https | 页面全篇 |
| 5 | 没有「数据与隐私」表，也没提 AI 生成器会把所选代码摘要发给语言模型 | README 有隐私表和 AI 生成器说明 | 页面 `:28` 只提了诊断 |
| 6 | 快捷键只写 `Ctrl+K V` | `cmd+k v`（mac）和 `ctrl+k v`（`package.json` 的 `keybindings`），且仅在 `editorLangId == animark` 时生效 | 页面 `:51` |
| 7 | 「Markdown 里标 `animark` 的代码块提供预览入口」 | 是 CodeLens `▶ Preview in AniMark`，只在 `.md` / `.mdx`；诊断只覆盖前 10 个块；内部命令 `animark.previewBlock` 不对用户显示 | 页面 `:34` |
| 8 | 命令表 5 行 | 与 README 的 5 个命令一致。`package.json` 还有第 6 个 `Preview Block`，它被隐藏（`when: false`），所以这条没问题 | 页面 `:50-56` |
| 9 | 没有 100,000 字符上限、限流重试 | README 的 Limits 一节有 | — |
| 10 | 没提 0.2.0 新增的补全 / 悬停 / `@pin` 不支持图型的警告 | README 只有一小段，CHANGELOG 有完整说明 | 页面 `:42` |
| 11 | 「Closed beta，尚未上架」 | README 和 `package.json` 里没有这句话，也没有说上架。我**没有**核对 Marketplace，因为那要访问外部站点 | `vscode-extension.ts:9,16,23`；`install.ts:34`；`faq.ts:65-72` |
| 12 | 标题「VS Code / Cursor 扩展」，正文说适用于 VS Code、Cursor、Windsurf、Antigravity | README 只说「VS Code 及兼容编辑器（`^1.85.0`）」，没列具体编辑器 | 页面 `:8,16` |
| 13 | changelog 的 0.2.0 条目只列了命令合并、`Lint Architecture`、4 个片段 | 与 CHANGELOG 相比，漏了补全、悬停、高亮、`@pin` 警告、监听器泄漏修复等 | `changelog.ts:200-208` |

### 5.2 一致的部分

- 命令名和分类。
- 静态预览，无动画，需要动画用 `Open in Web Studio`。
- 拖拽不回写 `@pin`。
- 请求发往 `animark.apiUrl`，关闭诊断可停止自动发送。
- `studioUrl` 默认 `https://www.animark.org`。
- 导出 SVG 或 2x PNG。
- 保留上一帧。

### 5.3 一个值得单独注意的点

- README 写「theme that follows your IDE (or is pinned to light / dark)」，但 `package.json` 里没有主题设置项。
- 实际是预览工具栏里的开关，存在 `globalState`（`src/preview.ts:68-75`，`src/protocol.ts:10`）。
- 这不算矛盾，但用户找不到设置项，文档里最好写清楚它在预览面板里。

---

## 6. 结论与方案

### 6.1 能力数据从哪里拿

**推荐：扩充 `list_diagram_types`，扩展启动时取一次并缓存，离线退回打包快照。**

理由：

- 数据本来就在 web 仓库里（清单 JSON 加 `SEMANTIC_SUPPORT_TABLE`），不需要新工具，也不需要扩展自己去读文件。
- 现在扩展靠 `sync-catalog` 复制清单，只有「有人手动同步」才会更新。服务端一发版，扩展就落后（比如图型增减、`@pin` 范围变化）。
- 一个端点就能让官方站和自托管 runner 都给出与自己版本匹配的数据。这一点对 runner 尤其重要：runner 版本可能落后于官方站。
- `list_diagram_types` 已经在扩展的 `client.listTypes()` 里有调用点，且默认响应不变。

**扩展侧的处理：**

1. 启动或首次打开 `.animark` 文件时，调用一次 `list_diagram_types`，缓存到内存。
2. 失败、超时、响应里没有 `capabilities` 时，退回 `catalog.generated.ts`，也就是现在的打包快照。
3. 保留 `sync-catalog` 和 `check-catalog`，把它们变成「快照刷新」工具，CI 继续检查快照没漂移。
4. 只有当服务端 `schemaVersion` 等于扩展认识的版本时才采用远端数据，否则用快照。

### 6.2 需要改 animark-web：小 PR `chore/mcp-diagram-capabilities`

这一份是方案，**不做**，等你决定。

**接口（只加字段，不改已有字段）：** `list_diagram_types` 的 `structuredContent` 新增：

```jsonc
{
  "count": 40, "note": "…", "types": [ /* 每项保留 id/label/useCase/skeleton，新增： */
    { "id": "blastradius",
      "aliases": ["blastRadius", "faultTree"],
      "category": "…",
      "pinMode": "2d", "edgeStyle": "orthogonal",
      "chaosMode": "graph",
      "semantic": { "current": "n", "critical": "n", "particles": true, "autoFlow": false },
      "statusValues": { "kind": "enum", "values": ["fatal","degraded","healthy","tripped"], "onInvalid": "error" } } ],
  "capabilities": {
    "schemaVersion": 1,
    "maxParticleEdges": 7, "maxDslChars": 100000,
    "maxAccentColors": 3, "minFontPx": 10,
    "genericStatus": { "error": ["error","failed","failure","fail"],
                       "inactive": ["inactive","legacy","inertia","deprecated"] },
    "themes": ["paper","paper-dark","light","dark"], "locales": ["en","zh-CN"] }
}
```

`statusValues.kind` 取三种：`enum`（blastradius、tracing，非法值报错）、`aliased`（capabilitymap，非法值回退）、`generic`（其余，只吃 `genericStatus`）。`onInvalid` 取 `error` 或 `fallback` 或 `ignore`，这样客户端不用再硬编码「谁报错谁忽略」。

**数据来源，不手抄：**

- 清单：`DIAGRAM_MANIFESTS`（`src/diagrams/registry.ts`）的 `id` / `aliases` / `category`，加插件的 `pinMode` / `edgeStyle` / `chaosMode`，与 `DiagramsManifestExport.spec.ts` 同源。
- 语义：`SEMANTIC_SUPPORT_TABLE`。
- 上限：`MAX_PARTICLE_EDGES`、`MAX_ACCENT_COLORS`、`MIN_FONT_PX`、`MAX_DSL_CHARS`。
- status 取值：需要新增一个导出（例如各图型 AST 里已有的 `BLAST_STATUSES`、`TracingSpanStatus`、`STATUS_ORDER` 汇总到一张表），目前没有集中表。

**版本兼容：**

- 只加字段，旧客户端忽略未知字段，不用改 `name`。
- `public-server.ts:41` 的 `version` 从 `2.0.0` 升到 `2.1.0`。
- `capabilities.schemaVersion` 是给扩展用的开关，不跟 MCP 版本绑定。
- 默认响应变大：40 个类型每个多约 300 字节，总共多约 12 KB，可接受。如果担心，可以加可选参数 `include: ["capabilities"]`，不传则维持现状；我倾向不加参数。
- 自托管 runner 复用 `createPublicMcpServer`（`packages/runner-server/src/mcp.ts:3,31`），更新 runner 后自动带上；旧 runner 没有这些字段，扩展走快照。

**测试：**

1. `src/mcp/__tests__/mcp-tools.spec.ts`：`list_diagram_types` 的新字段与 `diagrams-manifest.json` 逐项相等。
2. 新增一条测试：`semantic` 与 `SEMANTIC_SUPPORT_TABLE` 一致；`statusValues.values` 与各图型 AST 导出的常量一致；`maxParticleEdges` 与规则包导出的常量一致。
3. 契约测试：旧的 4 个字段（`id` / `label` / `useCase` / `skeleton`）和 `count` / `note` 原样保留。
4. 对一份未知 `schemaVersion` 的响应，扩展侧有单测证明它退回快照（这条在扩展仓库里写）。

**顺手可以修的（不放进这个 PR，各自小改）：**

- `docs/mcp.md:75` 的「26 种」改成 40。
- `headless.ts:51-54` 的头列表改成从 `DIAGRAM_MANIFESTS` 生成。

### 6.3 `validate_dsl` 的语义 warning（可选，不属于上面那个 PR）

**要不要在服务端加。**

- 目前 `lintStyle` 只在 CLI 和导入器里跑。
- 如果希望扩展恢复 7 条视觉规则的波浪线，有两条路：
  - **A** 把 `packages/style-rules` 当成源码依赖打进扩展。它本来就是为「CLI 与 VS Code 扩展共用」设计的，无依赖、纯 TS。代价是又多一份需要同步的代码，且 `private: true`，需要决定怎么分发。
  - **B** 在服务端加一个 `lint_style` 工具，或让 `validate_dsl` 带一个 `style: true` 的参数。扩展不用带规则，也不会漂移，但每次诊断多一次请求，要算进限流。
- 我倾向 **B**，与「瘦客户端」的方向一致，但这是你要决定的产品选择，所以没有放进 6.2。

### 6.5 批次 14b 的补充：扩展本地的三条 warning，以后移到服务端

14b 之后，`validate_dsl` 带 `style: true` 就能返回规则包的 7 条样式规则（animark-web PR #34，`c42ebaae`），扩展用 `animark.diagnostics.style`（默认开）请求它们，并原样显示。规则包里**没有**下面三条，所以扩展在本地补了 `src/semantic-lint.ts`：

| 本地 code | 触发 | 服务端现状 | 建议移到服务端的做法 |
| --- | --- | --- | --- |
| `invalid-status` | `status:` 的值不在该图型的取值表里（`statusValues.kind` 为 `enum` 或 `aliased`） | blastradius / tracing 是解析错误 `INVALID_ATTRIBUTE`（扩展按同一行去重）；capabilitymap 静默回退 | 规则包加 `invalid-status`，读 `status-values.ts`；capabilitymap 给 warning |
| `max-particle-edges` | 带 `particles: true` 的连线超过 `maxParticleEdges` | **有**，但只在 `style: true` 时；旧 runner 没有 | 扩展只在服务端没报同名 code 时才本地补，所以不会重复；旧 runner 仍靠本地 |
| `critical-with-error` | 同一个元素上 `critical: true` 与 `status: error`（或 `failed` / `failure` / `fail`） | 不告警，渲染叠加 | 规则包加 `critical-with-error` |

移走之后，本地实现可以删掉：扩展已经按 code 去重，服务端一旦返回同名规则，本地那条自动不再出现。

### 6.4 导出和主题怎么做（供 14c 使用）

**主题：**

- 保持传 `"light"` / `"dark"`，不用改：它们就是 Paper 浅色和暗色（§1.1）。想写得更明确，可以改传 `"paper"` / `"paper-dark"`，结果相同，也更不容易被误读成旧主题。
- 预览里的主题开关（自动 / 浅 / 深）逻辑保留。
- 如果 DSL 自己写了 `theme`，服务端会覆盖参数，扩展已经读回 `d.theme`（`src/api/client.ts` 的 `render`），要继续用返回值而不是自己请求的值来决定背景色和导出底色。
- 可以加 `colorMode` 与 `locale` 的支持，但这属于功能，不是对齐：`locale` 决定画布内置文字，值得跟随 IDE 语言；`colorMode: literal` 目前没有用户诉求。

**导出：**

- **SVG**：直接保存服务端返回的字符串。脚注（8c.3）已经在里面，不需要扩展做什么。
- **PNG**：继续在 webview 里用 `<img>` + canvas 光栅化。服务端没有 PNG 工具，附带的预览图有 2 MiB 限制、依赖可选的 `sharp`、字体取决于服务器，不适合当导出。
- **字体风险**：SVG 没有内嵌字体（§1.2），导出的 SVG 在没有对应字体的机器上打开，字形会不同；PNG 由本机光栅化，所以 PNG 反而是稳定的。两个选择：
  1. 在文档里写清楚，SVG 使用系统字体，中文取决于机器。
  2. 推动 web 侧提供可选的 SVG 字体内嵌或轮廓化。这是 web 的改动，规模比 6.2 大，不建议这一批做。
- **PNG 底色**：服务端预览用 Paper 画布色（`png.ts:20`）。扩展导出时应该用返回的 `theme` 对应的 Paper 画布色填底，而不是透明。

**留给 14c 的明确问题：**

1. SVG 字体要不要内嵌？
2. 是否加 `animark.theme` 之类的显式设置，还是继续放在 `globalState`？
3. 是否加 `locale` 跟随。

---

## 附：这批没有核实的事项和原因

| 事项 | 原因 |
| --- | --- |
| Marketplace / Open VSX 上扩展是否已上架、`vscode-v0.1.0` 是否发布过 | 需要访问外部站点，超出这批「只读」范围。仓库里没有发布工作流与该 tag 绑定（§4） |
| `role:` 取值逐图型是否有效 | 不在你的问题里；它在解析前文本层展开（`RoleExpander.ts`），不是 status |
| Paper 是否另有字体覆盖 | 只在 `PaperTheme.ts` 里搜过 `font`，没有命中，所以认为沿用 `ThemeManager.ts:187`；没有运行渲染去看 SVG 实际输出 |
| 服务端 PNG 的字体表现 | 没有起服务，也没有调用 `sharp`，只从源码判断依赖服务器字体 |
