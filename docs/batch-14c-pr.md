# Batch 14c: secrets, defaults and export

Branch `redesign/batch-14c-secrets-export` (from `main` @ `d4f5dc3`). Not pushed, no PR opened, no tag, nothing published.

Decisions follow `docs/ALIGN_AUDIT.md` from batch 14a (branch `redesign/batch-14a-audit`, not yet merged into `main`, so the file is not in this branch).

## What changes

### 1. API keys live in SecretStorage
- New commands **Animark: Set API Key**, **Set AI API Key**, **Clear API Keys** (`src/key-commands.ts`; logic in the vscode-free `src/secrets.ts`).
- Requests read the key from `KeyStore` (loaded before activation finishes, kept fresh through `secrets.onDidChange`; a key changed in another window re-triggers preview and diagnostics).
- Migration on startup: a plain-text value in user settings is copied into SecretStorage and a notification offers **Remove from settings.json** (removes the user-level value). Rules:
  - an existing secret is never overwritten by an old setting;
  - if the copy fails, the setting keeps working (`KeyStore.get` falls back to it) and nothing is shown or thrown;
  - **Clear API Keys** also removes a leftover plain-text value, otherwise the next start would migrate it straight back; if that removal fails, the key is still treated as cleared.
- `animark.apiKey` and `animark.ai.apiKey` carry `deprecationMessage` / `markdownDeprecationMessage`; still `scope: machine`. README rewritten (commands, settings, API keys, enterprise setup, privacy table, Chinese section).

### 2. Output folder
- `animark.outputDirectory` default is now empty (was `docs/diagrams`).
- First generation without an explicit value: pick **diagrams/** (suggested), an existing `docs/diagrams` / `docs` / `doc`, or **Choose another folder…**; the answer is saved to the workspace settings (workspace-folder scope in multi-root; not saved when no folder is open). Asked *before* generating, so cancelling costs no model call.
- An explicit value in any scope is used as before.
- A folder that does not exist is created only after a modal confirmation, for configured values as well. Declining aborts and saves nothing.
- Logic is in `src/generators/output-dir.ts` (UI injected, unit-tested).

### 3. Theme
- 14a §1.1: the service already renders `light` / `dark` with Paper, and legacy cannot be requested. So the wire values stay `light` / `dark`. (`paper` / `paper-dark` render identically but are rejected by runners older than the enum; not worth the risk.)
- The toolbar button cycles **Auto → Paper Light → Paper Dark**; Auto follows the IDE. Background and PNG base colour use the theme the service *returned*, since a `theme` line in the DSL overrides the request.
- No new setting (14a open question 2): the choice stays in `globalState`; the README now says where it lives.

### 4. Export
- 14a §1.2: there is no server-side PNG tool (the PNG attached to `render_diagram` is a ≤2 MiB chat preview, optional `sharp`, server fonts), so PNG stays local.
- The 8c.3 footnote is written into the service's SVG by `composeDiagramSvg`, so saving that SVG, or rasterising it, already carries it. Nothing to re-implement; tests pin it.
- Fonts (14a open question 1): the SVG embeds none. Embedding a CJK font means shipping or subsetting ~10 MB of glyphs, so instead `withCjkFonts` (`src/export.ts`) appends PingFang SC / Hiragino Sans GB / Microsoft YaHei / Noto Sans CJK SC / Source Han Sans SC / WenQuanYi Micro Hei before the generic family, and adds `xml:lang="zh-CN"` when the text has Han characters and no kana/hangul. It is applied once, so the preview, the SVG file and the PNG show the same thing. Text and geometry are untouched; it is idempotent.
- PNG: size is `pngExportSize` (2x, lowered only to stay under the 16 000 px canvas limit) and the canvas is filled with the Paper canvas colour (`#FAF8F5` / `#0F0E0D`) instead of staying transparent.

## Tests
`tsc --noEmit` clean; `vitest run`: 20 files, 261 tests, all passing (4 of the files are new). New: `secrets.spec.ts` (migration, no-overwrite, failed copy, removal failure, set, clear, cross-window refresh, request headers with no key / a key / after clear), `output-dir.spec.ts`, `export.spec.ts` (a real service SVG with a footnote is exported with the footnote text and CJK chain; export equals what the preview shows with no extra request; 2x size; PNG bytes), `key-settings-manifest.spec.ts`. Two existing assertions changed on purpose: default of `animark.outputDirectory`, and the 403 hint text.

`npx vsce package` → `animark-vscode-0.2.0.vsix` (15 files, 103.7 KB).

## Real-browser check (screenshots in `docs/screenshots/14c/`)
The same diagram (`tests/fixtures/footnote-zh.animark`, rendered by animark-web `renderSvgHeadless` at `33708e37`) exported two ways, both with the footnote **①**:

| | size | note |
| --- | --- | --- |
| Extension: built `dist/webview.js` in Chromium, click *Export PNG* | 2024 × 1396 (SVG is 1012 × 698) | exactly 2x |
| Studio: `next dev`, *Export → PNG image*, devicePixelRatio 2 | 1896 × 1307 | canvas viewport × DPR, not tied to the diagram |

`png-export-extension-vs-studio-{light,dark}.png` are the side-by-side images; `extension-preview-*.png` show the toolbar. Dark is visually the same. In light, Studio's PNG background is a cool grey while the extension's is Paper warm white.

## Notes for the reviewer
- **Studio inconsistency (not changed here).** `src/features/studio/lib/export.ts` `withStage` fills the PNG with `themeBackground()` (legacy standard colour), while its SVG / MCP / headless exports use `exportBackground()` = Paper canvas. This branch follows 14a (Paper canvas); if Studio is meant to be Paper in PNG too, that is a one-line fix on the web side.
- The Studio PNG has no fixed scale (viewport × DPR); "same as Studio" can only mean same content, footnote, fonts and background logic, not identical pixels.
- `main` has uncommitted changes to `package.json` and `media/icon.png` in the primary checkout; this branch edits `package.json` (commands, deprecations, one default), so expect to merge those by hand.
- `preview.ts` and `diagnostics.ts` get a small optional constructor / argument (`onKeysChanged`) and `extension.ts`/`service.ts` change shape; if batch 14b touches those files, resolve by keeping both.
- Not done: embedding a font in the SVG; `colorMode` pass-through; a `animark.theme` setting.

## Follow-up: locale
- `render_diagram` now sends `locale`: `zh-CN` if `vscode.env.language` starts with `zh` (zh-cn, zh-tw, …), else `en` (`renderLocaleOf`, `src/api/client.ts`).
- Older runners: if the response is JSON-RPC `-32602` (parameter validation) while a locale was sent, the request is repeated once without it and the endpoint URL is remembered as not supporting `locale` (in memory, per client; a different `animark.apiUrl` is tried afresh). Any other error is not retried. A runner that silently ignores unknown keys needs no fallback.
- `validate()` finds a cached render with or without locale, so it still costs no extra request.
- Tests: `tests/locale.spec.ts` (zh-cn, zh-tw, en, ja, plus zh / ZH-HK / empty; request bodies; fallback, memory, per-URL scope, no retry on other errors).
