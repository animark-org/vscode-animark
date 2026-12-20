# Batch 14d: release preparation for 0.3.0

Branch `redesign/batch-14d-release` (from `main` @ `1f47196`, which already contains 14b and 14c). Not pushed, no PR opened, no tag, nothing published, no repository settings changed.

Inputs read first: `docs/ALIGN_AUDIT.md` (14a), `docs/batch-14b-pr.md`, `docs/batch-14c-pr.md`; all three are in `main`.

## What changes

### 1. Release workflow (`.github/workflows/release.yml`)
- **VS Code Marketplace**: `vsce publish --oidc`, job has `permissions: id-token: write`, `VSCE_PAT` is gone.
- **Open VSX**: it *does* support the same mechanism, so I used it instead of the `OVSX_PAT` fallback you described. Evidence: `https://open-vsx.org/api/version` reports `trustedPublishingAudience`, and `ovsx` 1.5.0 (already our dev dependency) has `--trusted-publishing`. The job runs `ovsx publish --trusted-publishing`, also with `id-token: write`. No registry token is stored anywhere. If you would rather keep `OVSX_PAT`, it is a two-line change in `publish-ovsx`.
- Both publish jobs run in the GitHub Environment **`release`** (required reviewers; you create it, see `docs/RELEASE.md` step 3). With an environment, GitHub's identity token carries the environment in its subject, so the trust policies on both stores name the environment `release`.
- The `github-release` job is deliberately not in the environment: the GitHub release (with the `.vsix`) appears right after packaging, and only the two store uploads wait for approval. Say if you want it gated too.
- Pre-publish gate, new `scripts/check-release.mjs`, run in the `package` job:
  - before building: `name` is `animark-vscode`, `publisher` is `animark-org`, version is plain `MAJOR.MINOR.PATCH`, the tag equals `v<version>`, and `CHANGELOG.md` has a non-empty `## <version>` section (`## Unreleased` does not count);
  - after `vsce package`: the file is named `animark-vscode-<version>.vsix`, and both `vsce ls` and the `.vsix` contents equal an explicit list (`PACKAGED_FILES`, also checked against `.vscodeignore` by a test). `vsce` renames `README.md`, `CHANGELOG.md` and `LICENSE` to `readme.md`, `changelog.md` and `LICENSE.txt` inside the archive; the check knows.
- The artifact upload and the release/publish steps match `animark-vscode-*.vsix` and the exact `animark-vscode-<version>.vsix`; no `*.vsix`.
- `npm run publish:vscode` / `publish:ovsx` are no longer used by the workflow; I left the scripts in `package.json`.

### 2. README
- Two new Paper renders (light and dark) of a sample diagram, `docs/screenshots/readme/`. The diagram text is committed next to them (`sample.animark`); they were rendered by the hosted service (`render_diagram`, `locale: en`, no API key) and rasterised at 2x. The images are not in the `.vsix`; `vsce` rewrites the relative links to the repository, so they show on the store pages once the repository is public and the branch is pushed.
- Commands, settings and behaviour re-read against `package.json` and 14b / 14c; SecretStorage is described under *API keys*, in *Commands*, and in the privacy table (already there from 14c; checked).
- The Chinese section is now a full counterpart of the English one: network note, features, commands, settings, self-hosted / SSO, keys, output folder, privacy table, limits.
- Links: every `https` link returns 200 (`animark.org`, `/docs`, `/docs/integrations/vscode-extension`, `/docs/reference/themes-and-layout`, the repository and its issues); every relative link and in-page anchor resolves. **One real bug found and fixed**: the hover links to `/docs/reference/themes-and-layout#<Chinese anchor>`, which does not exist on the (default, English) page. It is now `#support-by-diagram-type` (`src/semantics.ts`).

### 3. Version
- `package.json` and `package-lock.json`: `0.3.0`.
- `CHANGELOG.md`: `## 0.3.0` with Added / Changed / Fixed / Security. The *Security* section says what upgrading means: the user-level value is copied into SecretStorage on first start, never overwrites an existing secret, a notification offers to delete the plain-text copy, values anywhere else (such as a workspace file) are not touched, synced or committed copies still exist (rotate the key), and shared team `settings.json` files should move to **Set API Key**.

### 4. `docs/RELEASE.md`
The ordered list of what only you can do: Marketplace publisher and trusted publisher (values to enter), Open VSX namespace, agreement, token (one time, for `create-namespace`) and trusted publisher, the `release` environment, pre-flight commands, the tag command, approving the run, and a post-publish checklist for both stores. Where I could not see a store's page or could not confirm a behaviour (whether a trusted publisher can be registered before the extension exists), it says so and gives the manual first-upload fallback.

### 5. Test
`tests/package-identity.spec.ts`: `name` is `animark-vscode`, `publisher` is `animark-org`, the lock file agrees, the gate pins the same values, the current version has a CHANGELOG entry, and the gate's unit cases (renamed extension, pre-release version, wrong tag, empty changelog section, unexpected or missing package files, wrong `.vsix` name). One existing assertion changed on purpose: `package-security.spec.ts` pinned version `0.2.0`.

### 6. animark-web
`docs/animark-web-14d-suggestions.md`: the 14a §5 items re-checked against 0.3.0 (items 1, 8, 11 and 12 changed), split into "can change now" and "after both listings are live" (the docs correctly say *closed beta* until then). animark-web was only read.

## Verification
- `tsc --noEmit` clean; `vitest run`: 28 files, 499 tests, all passing.
- `npx vsce package` → `animark-vscode-0.3.0.vsix` (15 files, 124.38 KB); `npx vsce ls` lists the 13 expected files.
- `node scripts/check-release.mjs --tag v0.3.0` and `--vsix animark-vscode-0.3.0.vsix` pass.
- `actionlint` (Docker image `rhysd/actionlint:latest`) on `release.yml`: no findings.
- Not run, by design: any publish, tag, push. The OIDC exchanges and the `release` environment can only be exercised by a real run, so the first tag is the real test; `docs/RELEASE.md` has the fallbacks.

## Open points for you
1. Open VSX: trusted publishing instead of `OVSX_PAT` (above). Confirm.
2. Whether `github-release` should also wait for approval.
3. Cursor / Windsurf / Antigravity: the README promises only "VS Code and compatible editors". Which of them actually get the extension depends on which marketplace they read; check after listing.
