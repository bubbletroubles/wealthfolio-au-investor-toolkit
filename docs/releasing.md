# Releasing a version

Users install the add-on from a zip, so each version is a **GitHub release with the zip attached**. Pushing a version tag does the work: [`.github/workflows/release.yml`](../.github/workflows/release.yml) checks the version, runs the type check and tests, builds the zip with `pnpm bundle`, and publishes the release.

## Version numbers

`MAJOR.MINOR.PATCH` ([semantic versioning](https://semver.org)), kept the same in `package.json` and `manifest.json`. Wealthfolio reads the version from `manifest.json`; `pnpm bundle` refuses to package when the two differ, and the release workflow refuses when the tag doesn't match them.

- **0.x while the add-on isn't ready to rely on for a return.** Releases starting `0.` are published as pre-releases.
  - New feature, or a change to saved data: bump the minor (`0.1.0` → `0.2.0`).
  - Fixes only: bump the patch (`0.2.0` → `0.2.1`).
- **1.0.0 when Phase 1 is complete** (design spec, "Testing, phasing and risks"), and then:
  - Bump the major for a change that needs anything from users beyond installing the new zip, such as a storage change that can't convert their saved details automatically.
  - Bump the minor for a new feature.
  - Bump the patch for fixes only.
- **Release candidates:** a tag like `v0.2.0-rc.1` publishes a pre-release for testing.

The add-on's ID (`au-investor-toolkit` in `manifest.json`) never changes. Wealthfolio files saved details under it, so a new ID would leave them behind. (It was `au-tax` until the rename from Australian Tax Tracker, before any public release.)

## Steps

1. On a branch, set the new version in **both** `package.json` and `manifest.json`.
2. If saved data changed shape since the last release, check it still loads (a release can't ask users to re-enter details). Update `RULES_REVIEWED` in `src/ui/shared/bits.tsx` if the tax rules were reviewed.
3. Run `pnpm type-check`, `pnpm test` and `pnpm bundle`. Install the zip in a Wealthfolio dev profile (**Settings → Add-ons → Install from file**) over the previous version, and check your saved details are still there.
4. Open a pull request and merge it into `main`.
5. Tag the merged commit and push the tag:

   ```sh
   git checkout main && git pull
   git tag v0.2.0
   git push origin v0.2.0
   ```

6. Watch the **Release** workflow under the repo's Actions tab. When it finishes, the release is on the Releases page with the zip attached and notes generated from the merged pull requests. Edit the notes to say what users will notice.

If the workflow fails, fix the problem on a branch and merge it. Then delete the tag (`git push origin :refs/tags/v0.2.0` and `git tag -d v0.2.0`) and tag the new commit.

## What users do

Download the zip from the release, then **Settings → Add-ons → Install from file**. Installing over an older version keeps their saved details; uninstalling deletes them (see the README).
