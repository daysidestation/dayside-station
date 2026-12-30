# Releasing

Dayside Station develops on `main` and releases by tagging it. There is no
long-lived release branch. Each release tag publishes a server image to
`ghcr.io/daysidestation/dayside-station`, and a nightly job publishes `main`
to the beta channel. A push to `main` does not publish anything by itself.

## Versions and channels

Versions are calendar-based: `YYYY.M.PATCH`, with the month written without a
leading zero. The tag adds a `v`.

| Tag | Kind | Image tags published |
|---|---|---|
| `v2027.1.0-beta.1` | beta | `:2027.1.0-beta.1`, `:beta` |
| `v2027.1.0` | stable | `:2027.1.0`, `:2027.1`, `:stable`, `:latest`, `:beta` |
| `v2027.1.1` | stable patch | `:2027.1.1`, `:2027.1`, `:stable`, `:latest`, `:beta` |
| nightly, 09:30 UTC | beta build of `main` | `:nightly-YYYYMMDD`, `:beta` |

- **`:stable`** (alias `:latest`) is the newest stable release. Installs should
  use it.
- **`:beta`** is the newest build of any kind: a release, or `main` from the
  night before. The nightly job skips when `main` has not moved since the last
  nightly, so a release stays on `:beta` until `main` moves again. A stable
  release moves `:beta` too, so beta testers are never left on an old beta.
  A tag release and a nightly can both move `:beta`; the last to finish wins.
- **`:2027.1`** follows patches within one month's release, and
  **`:2027.1.0`** never moves.

The workflow is `.github/workflows/release-image.yml`. It rejects tags that do
not match `vYYYY.M.PATCH` or `vYYYY.M.PATCH-beta.N`. Run it by hand with an
empty tag to test-build a branch without pushing.

The first publish creates the package as private. Make it public once, under
the organization's **Packages → dayside-station → Package settings → Change
visibility**, or no one can pull it without signing in.

## Cut a beta

1. Check that `main` is green, and run the
   [saved games check on the real emulator cores](../reference/gaming/emulator-progress.md#check-on-the-real-cores).
   No automatic run does it. All six tests must pass. Then tag the commit:

   ```sh
   git tag -a v2027.1.0-beta.1 -m "Dayside Station 2027.1.0 beta 1"
   git push origin v2027.1.0-beta.1
   ```

2. Wait for the **Release image** workflow to finish. It publishes the image
   and opens a draft GitHub Release, marked as a pre-release, with
   `compose.yaml` attached.
3. Write the notes from the `feat(...)` and `fix(...)` commits since the last
   release, then publish the draft.

## Promote to stable

Tag the same commit (or a later one, after the same checks as for a beta) with the stable
version and push the tag.
The workflow drafts the stable GitHub Release; write the notes and publish it.

```sh
git tag -a v2027.1.0 -m "Dayside Station 2027.1.0"
git push origin v2027.1.0
```

## Patch a stable release

Fix the bug on `main` first, and make the same checks as for a beta. If `main` has moved on with changes that should
not ship yet, branch from the release tag, cherry-pick the fix, tag the patch,
and delete the branch once the tag is pushed:

```sh
git switch -c release/2027.1 v2027.1.0
git cherry-pick <fix-commit>
git tag -a v2027.1.1 -m "Dayside Station 2027.1.1"
git push origin v2027.1.1
git switch main && git branch -D release/2027.1
```

## Rebuild or test

- **Rebuild a release** (for example after a base-image security fix): run the
  workflow manually and give it the existing tag. It republishes the same tags.
- **Test the build** without publishing: run the workflow manually with the tag
  left empty. It builds the selected branch and pushes nothing.

## Installing a release

Installs need only `compose.yaml`, attached to every release. Download it into
the folder that holds `data` and `media`, then start it:

```sh
curl -fLO https://github.com/daysidestation/dayside-station/releases/latest/download/compose.yaml
docker compose up -d
```

`releases/latest` resolves to the newest stable release. Set
`DAYSIDE_CHANNEL=beta` in a `.env` file beside it to follow the beta channel.

## First release only

- GitHub creates the container package as private. After the first release
  publishes, open the package settings under the organization's **Packages**
  tab and set its visibility to **Public**.
- Point the installation guide's download step at
  `releases/latest/download/compose.yaml` instead of the file on `main`.
