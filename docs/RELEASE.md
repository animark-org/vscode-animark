# Release checklist

Pushing a `v*` tag that matches `package.json` runs `.github/workflows/release.yml`: it checks and packages, then creates the GitHub release and publishes to the VS Code Marketplace and Open VSX.

**The run waits for approval only if the `release` environment has required reviewers (step 3). Without them, pushing the tag publishes immediately.** Comments in the workflow that mention approval assume that setting.

Steps 1 to 3 are one-time setup. For each release, do steps 4 to 6 (with the new version number).

The extension ID is `animark-org.animark-vscode` (`publisher` + `name` in `package.json`). **It cannot be changed after the first publish**, on either store. `tests/package-identity.spec.ts` and `scripts/check-release.mjs` fail if either value changes.

Nothing here stores a registry token in GitHub. Both stores use trusted publishing (OIDC): the workflow proves who it is with a short-lived GitHub identity token, and each store exchanges it for a short-lived publishing token.

> Where a store's web page is described below, the field names are my best reading of the store's CLI and docs; I could not open your publisher pages. If a label differs, the values to enter are the same.

## 1. VS Code Marketplace: publisher and trusted publisher

1. Sign in at <https://marketplace.visualstudio.com/manage> with the Microsoft account that will own the publisher.
2. Create a publisher with ID **`animark-org`** (if it does not exist yet). The ID must match `publisher` in `package.json` exactly.
3. Open the publisher's management page and add a **trusted publisher** (federated credential) for GitHub Actions with:

   | Field | Value |
   | --- | --- |
   | Provider | GitHub Actions |
   | Repository | `animark-org/vscode-animark` |
   | Workflow file | `release.yml` |
   | Environment | `release` (see step 3; the publish jobs run in it) |
   | Branch or tag | If the policy asks for a ref, use the tag pattern `refs/tags/v*`. Leave it empty if it only offers an environment. |

   Because the job declares `environment: release`, GitHub's identity token names the environment in its subject (`repo:animark-org/vscode-animark:environment:release`), not the tag. If the policy matches on the subject, use that value.
4. The workflow publishes with `vsce publish --oidc` and the audience `marketplace.visualstudio.com`. No `VSCE_PAT` secret is needed; delete it if one exists.

**If the first `--oidc` publish fails** (for example because the extension does not exist yet, or the trust policy is refused), upload by hand instead; I could not confirm which case applies:

1. Download `animark-vscode-0.3.0.vsix` from the failed run's `vsix` artifact (or from the GitHub release, or build it with `npx vsce package`).
2. On <https://marketplace.visualstudio.com/manage/publishers/animark-org> choose **New extension > Visual Studio Code** and upload the file.
3. Wait for verification to finish and check the listing (step 6).
4. Re-run only what is still needed; do not re-run `publish-vscode` for 0.3.0, a version can be published once.
5. Fix the trust policy before the next version so 0.3.1 goes through the workflow.

## 2. Open VSX: namespace and trusted publisher

The trusted publisher must be registered, or `publish-ovsx` fails with *No trusted publisher matches the presented token* (the v0.3.1 run did).

Open VSX supports trusted publishing too (`open-vsx.org/api/version` reports a `trustedPublishingAudience`, and `ovsx` 1.5 has `--trusted-publishing`), so `OVSX_PAT` is not used.

1. Sign in at <https://open-vsx.org> with GitHub, link your Eclipse Foundation account and sign the **Publisher Agreement** (profile page).
2. Create the namespace **`animark-org`**. This is the only step that needs your personal access token, and it is done by hand on your machine, once:

   - create the token at <https://open-vsx.org/user-settings/tokens>;
   - run `npx ovsx create-namespace animark-org -p <token>` in a terminal (not in the repository: do not write the token into any file, and do not add it to GitHub secrets);
   - delete the token on the same page afterwards.

   Optionally claim the namespace (ownership verification) from the namespace page.
3. At <https://open-vsx.org/user-settings/trusted-publishers> register a trusted publisher:

   | Field | Value |
   | --- | --- |
   | Namespace | `animark-org` |
   | Extension | `animark-vscode` |
   | Provider | GitHub Actions |
   | Repository | `animark-org/vscode-animark` |
   | Workflow file | `release.yml` |
   | Environment | `release` |

   Only after that, the workflow publishes with trusted publishing; no token is stored anywhere.

   **If the first trusted publish fails** (for example because a trusted publisher cannot be registered before the extension exists, or is refused), upload by hand instead; I could not confirm which case applies:

   1. Download `animark-vscode-0.3.0.vsix` from the failed run's `vsix` artifact (or the GitHub release).
   2. Create a short-lived token as in step 2, then run `npx ovsx publish animark-vscode-0.3.0.vsix -p <token>` on your machine, or upload the file on <https://open-vsx.org/user-settings/extensions>.
   3. Delete the token, register the trusted publisher (table above) now that the extension exists, and check the listing (step 6).
   4. Do not re-run `publish-ovsx` for 0.3.0. 0.3.1 and later go through the workflow.

## 3. GitHub: the `release` environment

In `animark-org/vscode-animark`: **Settings > Environments > New environment**, name **`release`** (exactly; the workflow and both trust policies use it).

- **Required reviewers**: add yourself and anyone else who may approve a release. Leave *Prevent self-review* off if you are the only reviewer, otherwise you cannot approve your own run.
- **Deployment branches and tags**: choose *Selected branches and tags* and add the tag rule `v*`, so only a version tag can reach the secrets-free publish jobs.
- **Secrets**: none. Do not add `VSCE_PAT` or `OVSX_PAT`.

Optional but worthwhile: a tag ruleset on `v*` (Settings > Rules) so only maintainers can create or move release tags.

All three jobs after packaging (`github-release`, `publish-vscode`, `publish-ovsx`) run in the environment. With required reviewers, nothing is created or uploaded until one of them approves; with no protection rules, all three start as soon as `package` succeeds. The GitHub release does not depend on either store succeeding.

## 4. Before tagging

With the version PR (`package.json`, lock file, `## <version>` in `CHANGELOG.md`) merged into `main`:

```bash
git switch main && git pull --ff-only
npm ci
npm run typecheck && npm test
npm run check-capabilities:live
npx vsce package
node scripts/check-release.mjs --tag v0.3.2
node scripts/check-release.mjs --vsix animark-vscode-0.3.2.vsix
```

`check-capabilities:live` compares the bundled snapshot with the live service; if it fails, run `npm run sync-capabilities`. Also try the `.vsix` in a clean profile: open a `.animark` file, preview, and run **Animark: Check API Key**.

## 5. Tag and release

```bash
git tag -a v0.3.2 -m "Animark for VS Code 0.3.2"
git push origin v0.3.2
```

Then, in the Actions tab, open the run:

1. `package` runs the checks and builds the `.vsix`.
2. If the environment has required reviewers, `github-release`, `publish-vscode` and `publish-ovsx` stop at *Waiting for review*: approve them. Otherwise they run at once.
3. If one store fails, fix the cause and use **Re-run failed jobs**; the other is not affected. A version number can be published only once per store, so a problem found after upload needs a new version.

## 6. Check after publishing

On both stores:

- [ ] The page exists at `animark-org.animark-vscode` and shows the new version.
- [ ] Display name *Animark*, the new icon, categories, and the publisher name `animark-org`.
- [ ] README renders, both Paper screenshots load (they are loaded from `raw.githubusercontent.com` on `main`, so they appear once the 0.3.0 changes are pushed to `main`), and the *Simplified Chinese* anchor works.
- [ ] CHANGELOG tab shows the entry for the new version.
- [ ] License (MIT), repository and issue links open.
- [ ] Marketplace: install from the Extensions view in a clean profile, preview a diagram, run **Set API Key**.
- [ ] Open VSX: install in an editor that uses it (VSCodium or Cursor), same check.
- [ ] The GitHub release has the `.vsix`, and its checksum matches what you tested in step 4.

## 7. After the release

- Send the animark-web changes in `docs/animark-web-14d-suggestions.md` (the docs still say the extension is in closed beta). Do this once both listings are live.
- Rotate any API key that used to live in `settings.json` and was synced or committed anywhere (see the 0.3.0 *Security* notes).
