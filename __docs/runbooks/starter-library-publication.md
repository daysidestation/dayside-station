# Verify a Starter Library release

This procedure is for the release operator. Household owners [install packs from Admin](../reference/core/starter-library.md) without running release tools. The station does not publish content or select an upload destination.

For a balanced release, [select titles and check the 9 GB budget](starter-library-selection.md) before staging.

## Public distribution policy

The public download is unrestricted by country. Require worldwide redistribution rights for every file in both the candidate and its tested update. Regional reviews are usable only for local rehearsals. Hold the affected pack if a decision is missing, disputed, withdrawn or limited to personal use.

The signed reviewer currently accepts documented public domain, CC0 1.0, CC BY 3.0 Unported and CC BY 4.0. Record the exact edition, digest, evidence, reviewer and date. Document the public-domain basis or the specific license and source. Preserve author credits, notices, license links and changes offline. A generic Creative Commons label, a free download or project authorship alone cannot clear a file. Keep other licenses on hold until their terms have been reviewed and the release and reader tools enforce them.

Check underlying works and derivatives independently, including performances, recordings, translations, images, captions and fonts. Require evidence of the rights holder's grant for project contributions. Review adaptation, public presentation and recorded use separately. A successful synthetic rehearsal grants no rights.

Draft packs are excluded from Docker and Git archives. A Git push still sends tracked content and history. Before publishing source, inspect the outgoing history and exclude uncleared material from the public branch and its ancestors.

## Prepare the candidate

1. Inventory the exact editions of the media, captions, covers, recordings and other dependencies. Include the permitted territory, credit text and modifications. Hold any file without a compatible grant or public-domain determination.
2. Supply the signed review bundle and separately provisioned catalog and review public keys. The operator keeps the signing keys outside the release tree. Use `buildRelease` in `tools/scripts/starter-library/build-release.mjs` to prepare immutable versioned files. Keep the latest signed withdrawals even when returning to older content.
3. Install the exact candidate into an empty temporary household using the ordinary pack selection flow. Verify each activity with the origin disconnected. Repeat after a selectively installed update from a separately signed release. Record its manifest digest and its own edition credits, plus file digests, saved progress, network counts and stale-policy and withdrawal results. The required activities are a workout, piano lesson, film, TV episode, album track, score, school lesson, artwork and book.
4. Keep that evidence outside the release. Mark observations from real reviewed content as `reviewed-staging`. The check sets this source itself when it runs on a signed set (see below). Fixture runs have source `synthetic` and only support a local rehearsal. Never relabel a fixture report.

## Prepare an illustrated book

For `books@1`, include a reviewed JSON manifest with the book title and an ordered `pages` array. Number entries from 1, provide each page label, and point `imageId`, `descriptionId` and optional `transcriptionId` to the edition's signed assets. The manifest lists every cover and page image as a child, and each image lists its plain-text description and spoken or printed text asset where present. The item metadata supplies the page count. Record rights and credits for the edition, illustrations, cover, descriptions, transcription and any translation separately. Keep the proposal on hold until every required asset has an approved record.

Installation checks the readable page order and linked text before activating the edition. If the installer reports `invalid_book_manifest`, correct the candidate and prepare a newly versioned release. An active edition stays available if the proposed update fails validation.

Open the book from the installed catalog with the origin disconnected. Turn from the first to the last page, open Credits and withdraw one of the listed page assets. Verify that the open reader clears the page and that reopening the title or requesting the old page URL fails.

## Rehearse the proposed files in the readers

Put the exact files in a folder as `packs/<pack id>/<asset path>`. The tests compare each file with its pack and stop at the first difference. They make their own review records and keys, marked as a rehearsal, and keep them out of the packs. The report has source `synthetic`, so it cannot authorize a public release.

```sh
export STARTER_LIBRARY_REAL_FILES="$FILES_FOLDER"
export STARTER_LIBRARY_EVIDENCE_DIRECTORY="$PICTURES_FOLDER"  # optional, must exist
BASE_URL=http://127.0.0.1:1 npx playwright test --project=chromium --workers=1 \
  --config tests/_infrastructure/config/playwright.browser-platform.config.mjs starter-offline-readers
npx vitest run --config tests/_infrastructure/config/vitest.config.mjs --max-workers=1 \
  tests/isolated/composition/starter-library/school-math-browser.test.mjs
```

`BASE_URL` only keeps the unrelated browser-platform page server from starting. Look at every picture yourself. The tests cannot tell a black frame or a repeated name from a good screen.

## Check a signed release

The offline check can run on a release that was signed elsewhere. It needs public keys only. Its report has source `reviewed-staging`.

1. Check the files and the review records first. This needs no keys. It stops at a file that is not the proposed one, and names every file whose record does not allow a worldwide release. `$FILES_FOLDER` holds `packs/<pack id>/<asset path>`.

```sh
node tools/scripts/starter-library/sign-release.mjs "$FILES_FOLDER" --review "$UNSIGNED_REVIEW" --check
```

2. The key holder signs into a new folder outside the repository. The two Ed25519 private keys (PKCS #8, PEM) come from `STARTER_LIBRARY_CATALOG_SIGNING_KEY` and `STARTER_LIBRARY_REVIEW_SIGNING_KEY`. Let the secret store set them for this one command, so that they are never in a file. They must be two different keys. Nothing is published.

```sh
node tools/scripts/starter-library/sign-release.mjs "$FILES_FOLDER" --review "$UNSIGNED_REVIEW" "$NEW_FOLDER"
```

   It signs four documents: the review, the staging withdrawal, and one catalog for each of the two versions. The set is in `$NEW_FOLDER/set`, and the public keys are beside it. The signed pointer belongs to publication and is not in the set.
3. Pass the folder and the two public keys. Get the keys from the key holder, not from the folder.

```sh
export STARTER_LIBRARY_SIGNED_RELEASE="$STAGING_SET_FOLDER"
export STARTER_LIBRARY_CATALOG_KEY="$CATALOG_PUBLIC_KEY_FILE"
export STARTER_LIBRARY_REVIEW_KEY="$REVIEW_PUBLIC_KEY_FILE"
export STARTER_LIBRARY_EVIDENCE_DIRECTORY="$PICTURES_FOLDER"  # optional, must exist
BASE_URL=http://127.0.0.1:1 npx playwright test --project=chromium --workers=1 \
  --config tests/_infrastructure/config/playwright.browser-platform.config.mjs starter-offline-readers
```

The report is `offline-browser.json` in the test output folder. The next test run clears that folder, so copy the report to the private release record.

`staging-withdrawal.bundle.json` is a valid signed review that withdraws a part of four titles, so that the check can watch them close. Never publish it or import it into a household station. Keep it with the signing records.

To rehearse this with throwaway keys, start the `reviewer` of each record with `REHEARSAL ONLY`. The mark is inside the signed review. The gate refuses `publish` for such a release, whatever its report says.

## Check a local version

Serve only the staged origin on an isolated numeric loopback port. This command installs the pinned version into a new temporary station, checks every object and removes the temporary station. Supply the version and paths for your own release.

```sh
node tools/scripts/starter-library/verify-release.mjs \
  http://127.0.0.1:8099/ 1 \
  --catalog-key "$CATALOG_PUBLIC_KEY_FILE" --review-key "$REVIEW_PUBLIC_KEY_FILE" \
  --expect-manifest "$MANIFEST_SHA256" --current-review "$CURRENT_REVIEW_BUNDLE"
```

The loopback command verifies a pinned version before it is advertised and reports the installation and verified bytes. Authorization and advertised-pointer verification happen separately during approved readback.

## Authorize one destination

The release operator uses `canPublishRelease(release, approval, policy)` and `publishApprovedRelease(release, approval, policy, destination)` from `tools/scripts/starter-library/release-approval.mjs`. No storage account or credentials are configured by this library. An adapter for Cloudflare R2 is described [below](#a-private-r2-bucket-behind-a-worker).

- Record all nine native reader actions and credits in clean browser profiles with the origin disconnected after both the install and the selective update. Confirm zero external HTTP or WebSocket requests and page errors. Show that a distinct held proposal with missing review is absent from search and catalog while an eligible title is visible in both. Save the film withdrawal result, both artwork links, current and older episode links after a caption withdrawal, proof of playback for the remaining episode and the status of every book page, cover, manifest and play link in the current and older pinned catalog. A withdrawn artwork must leave another approved work available. Match each reader run to its signed catalog and verify personal files and progress are preserved.
- Obtain a fresh operator decision for the exact canonical origin with a trailing slash, catalog version, manifest digest, review sequence, territory and SHA-256 of the canonical evidence JSON. The default territory is `WORLDWIDE`. Use `rehearse` with numeric HTTP loopback or `publish` with an explicitly approved HTTPS destination and worldwide clearance.
- Load the policy from the trusted operator environment. Provide `origin`, `trustRoot`, `currentReviewBundle`, `evidence`, `territory` and `updateRelease`, the independently signed `ReleaseArtifacts` for the update in the staging proof. The gate verifies both releases and validates each set of reader credits against its own catalog. Use one selected version per pack ID in each approved release. Supply `readCurrentReview()` for the latest signed policy and `signPointer(bytes)` for the exact signed pointer. Keep signer access separate from storage access.
- Configure the destination adapter for the approved origin. Its `read(key)` returns committed bytes or null. Its `beginStage(identity)` opens a private stage with `putIfAbsent(key, bytes)`, `read(key)`, `commit(...)` and `discard()`. Stage objects must be inaccessible by their eventual public keys throughout transfer. The publisher verifies the staged bytes and writes the inventory to the stage last.
- The stage's `commit({ expectedReviewBundle, expectedPointer, pointer, expectedFiles })` compares the exact current signed review and previous pointer, then verifies the complete staged set against the approved byte lengths and SHA-256 values and preserves existing immutable keys. The origin must serialize these checks and visibility of the complete object set and signed pointer with review advancement and other publications. Return `true` after commit or `false` only if no changes took effect. Raise an error if the acknowledgement is lost. `discard()` removes only the private stage. Expire abandoned private stages. Configure and exercise this transaction at the target origin before authorizing a public transfer.
- The independent reader authenticates `current.json` with the catalog public key and matches its origin, version, manifest digest and review sequence to the authorized release and current signed review. It checks the same pointer again after the offline exercise. The reader verifies the inventory and downloads the selected packs and dependencies directly from the approved reader URL. It starts with empty station directories and uses credential-free requests with redirects disabled. The verifier restarts the same installation with artifact and review fetching blocked. The trusted `exerciseOffline({ identity, runtime, installedLibrary, dataRoot, mediaRoot })` callback runs the nine native reader actions and checks their credit surfaces in a fresh browser profile served from this station. Block and count off-station HTTP and WebSocket attempts. Return the supplied identity and nine `readers` rows with `category`, `itemId`, `passed` and `credits` (`assetId`, `editionId`, `sha256`), plus `externalRequests` and `pageErrors`. The verifier checks the readback ID, catalog identity and installed credits and records the result under `offlineUse`. Keep the callback, profiles and evidence independent of the uploader and its credentials.

## A private R2 bucket behind a Worker

The files can live in an R2 bucket that is never public. The [download Worker](../../__capabilities/starter-library/services/download/Downloads.mjs) is the only way in.

| In the bucket | What it is |
| --- | --- |
| `blobs/<sha256>` | One file, stored once under its own digest. Nobody can ask for it by this name |
| `index.json` | The public names with the digest and size of each, the signed pointer, and the latest review |

The Worker answers only for a name in the index. Replacing the index publishes the files and the pointer together. The replacement names the index it was compared with, so of two publishers one wins and the other changes nothing.

`createR2Destination({ origin, store, reviewPublicKey })` in `tools/scripts/starter-library/r2-destination.mjs` is the destination for `publishApprovedRelease`. Its `store` comes from `createR2Store` in `r2-store.mjs`, with an R2 key that can write to this bucket only. Before the first release, and at every later withdrawal, call `advanceReview(bundle)` with the signed review. The Worker stops sending withdrawn media within 30 seconds. Use the destination's `readCurrentReview` in the policy.

**What it can cost.** One request reads the bucket at most twice. Keep the account on the free Workers plan: past its daily number of requests Cloudflare answers with an error until midnight UTC, so the reads stay inside R2's free allowance. On a paid plan nothing stops them, and you must set a spending limit first. One address may send 600 requests a minute at each Cloudflare location. Refused requests still count towards the day, so a determined person can use the day up. Stations that have the library are not affected.

`wrangler.toml` beside the Worker has no route on purpose. Add the approved address only after the owner has approved it. Give the route the fail mode "closed".

```sh
npm run test:file -- tests/isolated/composition/starter-library/r2-destination.test.mjs
```

## Interpret the result

| Result | Operator action |
| --- | --- |
| `held` | Correct the missing or mismatched authorization, trust material or evidence before making a request. |
| `stopped` | Investigate the failed check or write conflict. Check the current pointer and signed review before retrying. Staged keys stay private. |
| `readback_required` | Pause further writes. The complete release and pointer may already be visible. Check the latest signed review and repeat the independent offline readback with `verifyApprovedRelease(release, approval, policy)`. The verifier authenticates the pointer directly from the approved reader. Compare the result with the pointer in storage. |
| `rehearsed` | File the local receipt as a rehearsal only. |
| `published` | Record the exact origin, version, manifest digest, review sequence, verified metadata, artifact digests and offline-use receipt in the private release record. |

For recovery, verify the last available content against today's signed review bundle. A withdrawal still applies to a cached file or an older version. If the previous content must be advertised again, prepare a new version with the current review, repeat staging and obtain a new decision. Never overwrite immutable objects or roll back the review ledger.
