# Changelog

## 0.3.2

### Added

- **Animark: Check API Key**: one `tools/list` request, then a notification (English or Chinese) saying whether the token is valid and its requests-per-minute limit, rejected (HTTP 401), not set (anonymous limit), or that the endpoint reports no quota.

### Changed

- A rejected token (HTTP 401) now says it is invalid, expired or revoked, where to create a new one, and keeps the server's explanation; one notification per session offers **Set API Key**. Preview, diagnostics, lint, export, generators and the capability fetch use the same message.
- The preview banner wraps instead of cutting a long message off.
- Hovering `particles` in a sequence diagram says its messages play in order by themselves. The bundled capability snapshot was regenerated (sequence `autoFlow`, timeline skeleton).
- README: in Cursor, install from the Extensions view; the `.vsix` is the fallback. New install section and screenshots of a request trace.
- 品牌写法统一为 Animark (brand spelling unified to Animark; no remaining `AniMark` in tracked text, see `docs/brand-animark.md`).

### Fixed

- A `%%` comment after code on the same line is highlighted; `//` inside a URL is no longer highlighted as a comment.
- Sequence arrows `->>`, `-->>`, `-)` and `--)` are highlighted whole; `a -) b` is completed as a connector line.
- Text in trailing comments no longer produces warnings or completions.

## 0.3.1

### Changed

- The product name is spelled **Animark** everywhere (display name, messages, diagnostics source, grammar name, documentation). Command IDs, settings keys and the `animark` fence/language ID are unchanged.
- This is the first version published to the stores; it includes everything listed under 0.3.0 below (0.3.0 was never released).

## 0.3.0

### Added

- Completion inside `{ }`: `role`, `status`, `current`, `critical`, `particles` and `style`, limited to what the diagram type draws (on nodes or on connectors). `status:` lists only the values that diagram type accepts (for example `fatal | degraded | healthy | tripped` for `blastradius`).
- Hovering `current`, `critical`, `particles`, `status`, `role` or `style` explains the key, says whether this diagram type supports it, and links to *Theme colours & semantic highlighting*. `particles` states the connector limit and that only connectors that carry it flow when the diagram plays.
- Setting `animark.diagnostics.style` (default on): validation requests carry `style: true` (only on save or after 2 seconds without typing; the result is cached per endpoint and text and also refreshes the syntax diagnostics), so the service's style findings (colours, shapes, routing, `particles` limit, unsupported `current` / `critical`) appear in the editor with their severity and fix. An endpoint that rejects the parameter is detected and asked again without it.
- Three warnings from the extension itself, shown when the service does not report them: invalid `status` value for the diagram type, more `particles: true` connectors than the limit, and `critical` together with `status: error`.
- A minimal snippet for each of the 40 diagram types (`amk-<type>`); every snippet uses only the semantic spelling.
- `src/capabilities.ts`: the diagram list, aliases, `@pin` support, semantic keys, `status` values, limits and header rules come from the service's `list_diagram_types` (cached per `animark.apiUrl`) and fall back to the bundled `src/capabilities.snapshot.json`, which `npm run sync-capabilities` regenerates from animark-web. These replace `src/catalog.generated.ts` and `npm run sync-catalog` / `check-catalog`.
- The first time a `.animark` file is open the extension makes one `list_diagram_types` request to `animark.apiUrl` (no diagram text).

### Changed

- The AI prompts of the semantic generators follow the web app's final rules (batch 13b): diamond only for decisions; a generator never writes `current` (and never more than one); `critical` is never combined with `status: error`; a diagram type that cannot show something says so instead of faking it; no `version` line; titles and labels follow the language of the code. The examples inside the prompt obey the same rules (no colours, no `current`, no `critical` over `error`). When the model declines (`animark-unchanged`), the generator reports "无法生成" with the reason and writes no file instead of a forced diagram.
- `animark.outputDirectory` no longer defaults to `docs/diagrams`. The first time you generate a diagram you choose the folder (suggested `diagrams/`) and the choice is saved to the workspace; an explicitly configured value is used as before.
- A missing output folder is created only after you confirm.
- The preview's Theme button reads **Auto / Paper Light / Paper Dark** (Auto follows the IDE). The service renders both themes with the Paper style used by the web Studio.
- PNG export fills the Paper canvas colour of the theme the service returned instead of leaving the background transparent.
- `render_diagram` requests carry `locale` (`zh-CN` when the editor language starts with `zh`, else `en`). If an older runner rejects the parameter (JSON-RPC -32602), the request is repeated without it and the endpoint is remembered as unsupported.
- Updated icon.
- README rewritten for this release: commands, settings, API keys, data and privacy, export and self-hosted setup match what the extension does now.

### Fixed

- The documentation link in semantic hovers now jumps to the *Support by diagram type* section; the anchor used before only exists in the Chinese interface.
- Exported SVG and PNG use a Chinese font fallback list (and `xml:lang="zh-CN"` for Chinese-only diagrams), so Chinese labels no longer depend on whichever font the viewer picks. Footnotes written by the service for collapsed edge labels are preserved in both formats.
- Diagram header recognition now matches the service: dialect headers (`c4-model`, `stateDiagram-v2`, `flowchart-elk`, `ishikawa-beta`, `orgchart`, …), a trailing colon (`flowchart:`), `'` comments and a leading `---` frontmatter block no longer hide the header, so hover, completion and the `@pin` warning work for those files. The syntax highlighter recognises the same headers.
- AI generators teach one semantic vocabulary (`role`, `status`, `current`, `critical`, `particles`) instead of separate old and new spellings, matching the web AI prompt: no version line, diamonds only for decisions, `current` at most once and only when asked for, `critical` never together with `status: error`, `particles` on the main path only and within the limit. Prompts use the service's own skeleton for the diagram type.
- Generated diagrams: circular dependencies in `package` diagrams are marked `critical: true` instead of a hard-coded colour; `timeline` writes `current` / `critical` instead of `isActive` / `isCrit`; `pipeline`, `deployment`, `chord` and `sankey` mark the most important connectors with `particles`, never more than the limit.

### Security

- API keys are stored in VS Code's secret storage (`SecretStorage`, the OS keychain where available) instead of `settings.json`, so they no longer end up in settings sync, dotfile repositories or screenshots. New commands: **Set API Key**, **Set AI API Key**, **Clear API Keys**.
- `animark.apiKey` and `animark.ai.apiKey` are deprecated and will be removed in a future release.

**What upgrading from 0.2.0 means for you if you have a key in settings**

- Nothing to do: on the first start of 0.3.0 the value in your *user* settings is copied into secret storage and keeps working. An existing secret is never overwritten by an old setting.
- A notification offers **Remove from settings.json**. Accept it to delete the plain-text copy from your *user* settings. Only the user-level setting is migrated and removed; a value kept anywhere else (such as a workspace file) is not touched, so remove it by hand.
- If the copy fails, the setting keeps working as before and nothing is shown.
- Anything that already synced the old value (Settings Sync, a dotfiles repository, an old backup) still holds it. If the key matters, rotate it.
- **Clear API Keys** also removes a leftover plain-text value; otherwise the next start would copy it back.
- Teams that distribute the key through a shared `settings.json` should switch to each person running **Set API Key**.

## 0.2.0

### Changed

- The extension is now a thin client of the Animark service (`animark.apiUrl`). Rendering, validation and linting no longer run inside the extension, and the package shrank accordingly. Diagram text is sent to the configured endpoint.
- The preview shows a static SVG. Particle animation, play / replay, click-to-source and cursor highlighting were removed; use **Open in Web Studio** for the interactive view.
- Commands are listed under the `Animark` category. The two export commands were merged into **Export SVG / PNG**.

### Added

- **Lint Architecture** command and architecture anti-pattern diagnostics.
- `animark.apiUrl` and `animark.apiKey` settings.
- A `403 SSO_REQUIRED` response now explains that the organization enforces SSO and that a new API token is needed.
- Completion for the 40 diagram names, `routing:` values and `@pin` (offered only for the 16 diagram types that support 2D pinning).
- Hover docs for the diagram header (all 40 types), `@pin` / `@link` lines (syntax, targets and per-type pin support) and `routing:`.
- Highlighting for `@pin` / `@link` directives and `orthogonal` / `curved` / `straight` routing values.
- A warning on `@pin` lines in diagram types that do not support 2D pinning (the directive has no effect there).
- Snippets `amk-flow`, `amk-seq`, `amk-er`, `amk-c4`, and highlighting for layout hints.

### Fixed

- Syntax highlighting now recognises the remaining header aliases (`graph`, `classDiagram`, `erDiagram`, `stateDiagram`, `sequenceDiagram`, `requirementDiagram`, `block-beta`, `c4model`, `context-map`, `event-storming`).
- Closing and reopening the preview no longer accumulates message listeners.

### Internal

- Diagram ids, aliases, categories, `@pin` and Chaos Sim support are generated from animark-web's `diagrams-manifest.json` (`npm run sync-catalog` / `check-catalog`) instead of being hand-maintained. Hover and completion reuse the manifest's category and summary.

### Security

- Endpoint, Studio URL and API key settings are machine-scoped.
- The Webview CSP now also sets `base-uri 'none'`.

## 0.1.0

- Initial version: preview, syntax highlighting, snippets, diagnostics, export and diagram generators.
