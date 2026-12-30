# Releasing a version

Users install the add-on from a zip, so each version is a **GitHub release with the zip attached**. Pushing a version tag does the work: [`.github/workflows/release.yml`](../.github/workflows/release.yml) checks the version, runs the type check and tests, builds the zip with `pnpm bundle`, and publishes the release.

## Version numbers

`MAJOR.MINOR.PATCH` ([semantic versioning](https://semver.org)), kept the same in `package.json` and `manifest.json`. Wealthfolio reads the version from `manifest.json`; `pnpm bundle` refuses to package when the two differ, and the release workflow refuses when the tag doesn't match them.

- **From 1.0.0** (Phase 1 complete: design spec, "Testing, phasing and risks"), published as full releases:
  - Bump the major for a change that needs anything from users beyond installing the new zip, such as a storage change that can't convert their saved details automatically.
  - Bump the minor for a new feature.
  - Bump the patch for fixes only.
- **0.x** versions came before Phase 1 was complete, and were published as pre-releases.
- **Release candidates:** a tag like `v1.1.0-rc.1` publishes a pre-release for testing.

The add-on's ID (`au-investor-toolkit` in `manifest.json`) never changes. Wealthfolio files saved details under it, so a new ID would leave them behind. (It was `au-tax` in 0.1.0, before the rename from Australian Tax Tracker.)

## Steps

1. On a branch, set the new version in **both** `package.json` and `manifest.json`.
2. If saved data changed shape since the last release, check it still loads (a release can't ask users to re-enter details). Update `RULES_REVIEWED` in `src/ui/shared/bits.tsx` if the tax rules were reviewed.
3. Review [`README.md`](../README.md) against what has changed since the last release: features, limitations, install and first steps, and the dates and figures still to come. Retake any screenshot in [`docs/images/`](images/) whose screen now looks different, using made-up data only.
4. Run `pnpm type-check`, `pnpm test` and `pnpm bundle`. Install the zip in a Wealthfolio dev profile (**Settings → Add-ons → Install from file**) over the previous version, and check your saved details are still there.
5. Open a pull request and merge it into `main`.
6. Tag the merged commit and push the tag:

   ```sh
   git checkout main && git pull
   git tag -a vX.Y.Z -m vX.Y.Z   # the version from step 1, as an annotated tag
   git push origin vX.Y.Z
   ```

7. Watch the **Release** workflow under the repo's Actions tab. When it finishes, the release is on the Releases page, titled with its tag (such as `v1.0.0`), with the zip attached and notes generated from the merged pull requests. Edit the notes to say what users will notice.

If the workflow fails, fix the problem on a branch and merge it. Then delete the tag (`git push origin :refs/tags/vX.Y.Z` and `git tag -d vX.Y.Z`) and tag the new commit.

## What users do

Download the zip from the release, then **Settings → Add-ons → Install from file**. Installing over an older version keeps their saved details; uninstalling deletes them (see the README).
