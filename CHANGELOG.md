# Changelog

## 0.2.0

### Changed

- The extension is now a thin client of the AniMark service (`animark.apiUrl`). Rendering, validation and linting no longer run inside the extension, and the package shrank accordingly. Diagram text is sent to the configured endpoint.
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
