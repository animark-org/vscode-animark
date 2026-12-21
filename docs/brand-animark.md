# Brand spelling: Animark (batch 21a)

User-visible text is spelled **Animark**. Not changed: environment variables, package names, extension id, setting keys, language ids, file extensions, code identifiers, URLs, trademark terms.

## Result of `git grep -n 'AniMark'`

On `origin/main` (223d0fc) there are **0** matches. Commit 2fe399f ("rename AniMark to Animark across the project", released in 0.3.1) already converted every occurrence (22 files, 115 lines). This batch therefore changes no source text.

| Class | Meaning | Count now | Notes |
|---|---|---|---|
| A | User-visible text (to change) | 0 | Done in 2fe399f / cd0995e |
| B | Exceptions (identifiers, URLs, ids) | 0 spelled `AniMark` | Lowercase `animark` is kept on purpose: package name `animark-vscode`, setting keys `animark.*`, language id, `.animark` files, `animark.org` URLs, vsix file name |
| C | Strings matched by programs | 0 | See below |

## Class C checks (this repository)

- `package.json`: `displayName`, command `category`, configuration `title` and descriptions are all `Animark`. Commands are matched by id (`animark.*`), not by title.
- `keywords`: `animark`, `diagram`, `architecture`, `mermaid`, `dsl`, `preview`. The keyword never contained the `AniMark` spelling (lowercase only), and marketplace search is case-insensitive, so no old-spelling keyword was added.
- Tests that assert on text already use `Animark` (updated in 2fe399f); all 506 pass unchanged.
- `github-action` and `runner` (PR comment matching, `action.yml` name, CLI help, Docker labels) are separate repositories and are not part of this repository, so they are not touched here.

## Images that may contain the old spelling (list only, not inspected for text)

- `media/icon.png`
- `docs/screenshots/readme/preview-paper-dark.png`, `preview-paper-light.png`
- `docs/screenshots/14b/after-keys.png`, `after-status.png`, `before-keys.png`, `before-status.png`
- `docs/screenshots/14c/extension-preview-dark.png`, `extension-preview-light.png`, `png-export-extension-vs-studio-dark.png`, `png-export-extension-vs-studio-light.png`
