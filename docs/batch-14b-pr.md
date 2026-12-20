# Batch 14b: align the extension's semantics with the service

Branch `redesign/batch-14b-semantics` (from `main` 68c498c). Not pushed, no PR opened, no tag, nothing published.

## What changed

1. **Capability data** (`src/capabilities.ts`). The diagram list, aliases and dialect headers, `@pin` support, semantic keys per type, `status` values, `maxParticleEdges` and the header rules come from the service's `list_diagram_types` (animark-web PR #34), cached in memory per `animark.apiUrl`. The request is made once per endpoint, the first time a `.animark` file is open, and carries no diagram text. If it fails, or the response has no `capabilities` or an unknown `schemaVersion`, the bundled `src/capabilities.snapshot.json` is used. `scripts/sync-capabilities.mjs` regenerates the snapshot from animark-web `origin/main` (read-only: `git archive` into a temp dir, then the real `listDiagramTypes()` is run there) and records the source commit (`4d63b09b`). `npm run check-capabilities` verifies it. `catalog.generated.ts`, `sync-catalog.mjs` and their test are removed. The snapshot was generated from animark-web `origin/main` at `4d63b09b`.
2. **Completion and hover.** Inside `{ }` the editor offers the semantic keys the diagram type draws on that kind of line (node or connector). `status:` lists only the values the type accepts. Hover on `current`, `critical`, `particles`, `status`, `role`, `style` explains the key, says whether this type supports it, and links to the docs page. `particles` states the limit (7) and that only marked connectors flow when playing.
3. **Diagnostics.** New setting `animark.diagnostics.style` (default on): validation requests carry `style: true`; the service's style findings are shown with their severity and fix. An endpoint that rejects the parameter (-32602) is asked again without it and remembered. The extension adds three warnings the service lacks: `invalid-status`, `max-particle-edges`, `critical-with-error`. They are skipped when the service already reported the same code (or an `INVALID_ATTRIBUTE` error on that line). Moving them to the service is listed in `docs/ALIGN_AUDIT.md` §6.5.
4. **Header recognition** matches the service (`header-guard.ts`): dialect headers, `flowchart:`, `'` comments, `---` frontmatter, `animark ` prefix, direction suffix. Tests use the cases from animark-web's `HeaderGuard.spec.ts` / `diagram-capabilities.spec.ts`. The TextMate header rule covers the same headers.
5. **AI prompts** (`generators/tier2/prompts.ts`): one semantic vocabulary, no old/new split, no "V3.2", no version line, diamonds only for decisions, `current` at most once and only when asked, `critical` never with `status: error`, `particles` on the main path within the limit. Per-type support and status values are read from the capability data. The skeleton comes from `list_diagram_types` (via the capability data); `isActive` / `isCrit` / `version` in a skeleton are normalised.
6. **Generators.** `package` marks cycles `critical: true` (no colour); `timeline` writes `current` / `critical`; `pipeline`, `deployment`, `chord`, `sankey` pick particle edges through `selectMainPath` (≤ limit, from the capability data). Every generator test now fails on any semantic warning (`tests/support/offline-validate.ts`).
7. **Snippets:** one minimal snippet per diagram type (40), semantic spelling only; the existing 12 prefixes are kept.

## Things to know

- animark-web `origin/main` does not contain a batch 13b prompt change yet (its prompt still shows `version 3.0.0` and `critical` + `status: error` in an example). The prompt rules here follow the rules given in the 14b brief; please compare with 13b when it lands.
- The service's own `timeline` skeleton still uses `isActive` / `isCrit`. The extension normalises it in prompts and its snippet is hand-fixed. Worth fixing in animark-web.
- Style checks are throttled: the syntax check keeps its 300 ms debounce and reuses the render verdict; a `style: true` validation is sent only on save or after 2 s without typing, its response also updates the syntax diagnostics (no separate validate), and results are cached per `apiUrl` + text. Tests: 10 rapid edits give 1 style request, a save gives 1, saving unchanged text gives none.

## Before / after

Extension Development Host, same files, `main` (68c498c) vs this branch. The service was set to an unreachable address, so the "after" uses the bundled snapshot and nothing was sent anywhere.

| | Before | After |
| --- | --- | --- |
| Cursor in `node pay : Payment { | }` (flowchart) | ![](screenshots/14b/before-keys.png) nothing offered | ![](screenshots/14b/after-keys.png) `critical`, `current`, `role`, `status`, `style` (no `particles` on a node) |
| `status: |` on a blastRadius component | ![](screenshots/14b/before-status.png) nothing offered | ![](screenshots/14b/after-status.png) `degraded`, `fatal`, `healthy`, `tripped` only |

All screenshots taken are in `/tmp/animark-14b-shots/` (8 files; four were copied into the repo). The hover and frontmatter-header captures did not render the hover popup when taken (the host window was not focused), so they are not in the repo and hover behaviour is covered by `tests/completion-hover.spec.ts` instead.

## Verification

- `npx tsc --noEmit`: clean. `npx vitest run`: all pass. `npm run build` and `vsce package` succeed (`animark-vscode-0.2.0.vsix`, 15 files).
- `npm run check-capabilities` passes against animark-web `4d63b09b`.
