# Starter Library

Optional packs of reviewed media and lessons that install into a station and then work offline. The code is in `__capabilities/starter-library/`, composed by `__backend/src/5_composition/starterLibrary.mjs`.

A station that configures nothing and has never installed a pack does no extra file checks. `GET /api/v1/starter-library/items` answers an empty list there; no other library route is mounted.

## Trust

- A **release** is a directory with `catalog.json`, `catalog.sig` and `review.json`. The catalog is signed (Ed25519) and pins every file by size and SHA-256.
- A pack is offered only when every file in it, and in the packs it requires, has a review that allows redistribution in the station's territory.
- **Review updates** are signed separately and only move forward. A withdrawal applies to installed copies at once and survives a restore of the household data, because the policy folder is outside it.
- Keys come from the operator's settings. A key inside a release is ignored.

## Settings

Environment variables, all prefixed `DAYLIGHT_STARTER_LIBRARY_`:

| Name | Purpose |
|---|---|
| `RELEASE_DIR` | Directory holding the release |
| `PUBLIC_KEY` | PEM public key that signed the catalog |
| `REVIEW_PUBLIC_KEY` | PEM key for review updates; defaults to `PUBLIC_KEY` |
| `POLICY_ROOT` | Private folder (mode 0700) for accepted reviews, outside the data and media folders. Packs stay unavailable without it. |
| `ARTIFACT_ORIGIN` | HTTPS address that pack files download from |
| `REVIEW_URL` | HTTPS address for `review/refresh` |
| `TERRITORY` | Territory code; without it only worldwide grants count |
| `READER_VERSIONS` | JSON map that limits reader versions |

## Storage

Files install under `.daylight-starter/` in the media folder, and the index under `system/starter-library/` in the data folder. The general media routes refuse both, including through symbolic and hard links, so a withdrawn or disabled pack cannot be reached through another address. An interrupted install leaves the previous version active.

## Routes

| Route (`/api/v1`) | Purpose |
|---|---|
| `GET /starter-library/items`, `/items/:id` | Installed items with their credits |
| `GET /starter-library/assets/:id/:digest` | One file, with byte ranges |
| `GET /admin/starter-library/packs` | Packs on offer |
| `POST /admin/starter-library/packs/preview`, `/install` | Review a selection, then install exactly what was reviewed |
| `GET /admin/starter-library/packs/:id`, `/plan`; `POST .../install`, `/disable`, `/rollback` | One pack |
| `POST /admin/starter-library/review/import`, `/refresh` | Apply a signed review update |

Admin routes follow the ordinary Admin rule. A signed-in person's session and role are read again before an install is published, because a download can outlast them.

No public release exists yet.

## Films, television, music and books

Installed items play through the normal player and queue as `starter:` content.

- **Films and episodes** use the pack's own poster and captions. Only digest-addressed library URLs are attached.
- **Television** is an ordered work: a series or season starts at the episode heard last, moves on when it is finished, and starts again from the top when all are finished. Progress is the household's, as for any other show.
- **Albums** keep their track order and appear after the Plex libraries in the audio library list.
- **Books** open in the paged reader. It checks the book again every five seconds and closes the page if the book is disabled or withdrawn. A check that gets no answer leaves the open page up.
- **Credits** show while a film or track is paused, and always under a book page. They are never shown in blackout mode. Each work, author, source and licence appears once, with any changes in plain words. The full record of each file, with its edition id and digest, is in `GET /starter-library/items/:id`.

- **Piano scores** appear under Starter scores in Sheet Music. A score opens only with its reviewed practice passages; household settings cannot replace them. An open score is checked again every 5 seconds. It closes when the station refuses it (withdrawn, forbidden, a changed edition or bytes that do not match) and stays open when there is no answer, such as a slow network or a restart.
- **Introduction to Piano** appears above the course wall in Piano > Courses, behind the same daily cap and lesson gate as every other course. It plays by touch or MIDI and gives no course or School credit. It rechecks the library when the window regains focus.
- **The easy bike ride** appears in Fitness > Exercises. It brings its own instructions, so it also runs without the exercise library. It writes no strength log. A household workout with the same id wins.
- **Workout shows** (installed shows whose id starts with `starter:fitness/`) appear in Fitness beside the household's own Plex or folder shows, and work when neither is set up. They follow the household's shows in the menu that lists the whole Fitness library. The menu id `starter:fitness` lists only them; add it to a menu group's `collection_ids` to include them there. They are always in Fitness scope, because an administrator installed them; switching menus off still hides them, and other starter content is refused. They keep their `starter:` id in links and history, are never cached, and leave Fitness as soon as their pack is disabled or withdrawn. They carry no labels, so rules that go by label, resuming part-way included, do not apply to them.
- **Artwork** shows on art screens when the household has no artwork of its own, or when a screen's `art` widget sets `collection: starter` (a household collection with that name wins). The works take turns, always start uncropped, and carry a Credits panel. The screen rechecks each work while it is up, takes a withdrawn one down (a check that gets no answer leaves it up), and asks again every 30 seconds until something can replace it.
- **Count to five** is a School lesson: a page to read, a short video on the lesson screen with one question stop, and a recorded result. It appears in the School catalog for a learner who is assigned the unit `starter-count-five`. The learner starts it there with Start assigned lesson, and it opens only when it is the next work School offers. Clearing the question stop and finishing the video is the whole assessment, so nothing prints. That rule (`checkpointAssessment`) is reserved for installed content. If the result cannot be saved, the screen offers Try saving again. The answer key is never served. A withdrawn lesson closes at once, mid-video included, and records nothing further.

Packs are installed and turned off in Admin > Household > Starter Library. Every install is reviewed first: the packs it adds, the download size and the credits. `dscli packs` does the same from a terminal: `list`, `preview`, `install`, `disable`, `rollback`.

`__capabilities/starter-library/packs/` holds the pack proposals. A proposal whose rights review is pending cannot be released. The proposals are left out of `git archive` output and the server image.

## Proposed activity book

**Four things to try today** is an optional five-page book proposed as `first-activities@1` (`starter:book/first-activities`). Its four solo activities are a room hunt, a five-minute tidy, an imaginary ten-coin budget and a private reflection. They need no equipment, account or payment. The installed books reader displays pictures, transcripts, descriptions and credits offline. Opening it records no scores, chores, transactions or journal entries. It adds no native app integrations.

The book remains outside the first release. All 16 files await rights grants and signed review. The proposed CC BY 4.0 terms and synthetic rehearsal records confer no permission. The text, visual descriptions, illustrations and page layout are original. The font has separate OFL 1.1 evidence in the proposal.

To reproduce the proposal locally, create an empty folder under the operator’s external `media/img/` and set `OUTPUT_ROOT` to its path. Run from the checkout with locked dependencies. This verifies the generated files against the proposal and leaves them in that folder for inspection. A different native Canvas build may produce different PNG bytes. Investigate any mismatch before review.

```sh
node --input-type=module <<'JS'
import { readFile } from 'node:fs/promises';
import { buildActivityBook } from './tools/scripts/starter-library/first-activities.mjs';
import { readProposals } from './tools/scripts/starter-library/sign-release.mjs';

const source = JSON.parse(await readFile('__capabilities/starter-library/packs/first-activities/source.json'));
const outputRoot = process.env.OUTPUT_ROOT;
const fontPath = '__backend/assets/fonts/atkinson-hyperlegible/AtkinsonHyperlegible-Regular.ttf';
await buildActivityBook(source, { outputRoot, fontPath });
await readProposals(outputRoot, ['first-activities']);
JS
```

## Release tools

Release tools live in `tools/scripts/starter-library/`. They build a signed release, check it from an empty station and publish it only to a destination someone has approved. Nothing is published by default. See [verify a release](../../runbooks/starter-library-publication.md).

## Portable references

A content reference identifies an item in the signed catalog. The catalog maps that item to its assets. The release builder and installer use the same logical key for each asset, for example `fitness-foundations/1/workout/easy-ride.json`. Keys use forward slashes on every operating system. Drive letters, backslashes, parent segments, reserved device names and trailing dots are invalid.

No symbolic links need to be created to resolve these references. The HTTPS origin and the simulated origin receive the same keys. Only the local storage adapter converts a validated key to a host path and checks the file inside the configured root. An unexpected link in the artifact tree is rejected.
