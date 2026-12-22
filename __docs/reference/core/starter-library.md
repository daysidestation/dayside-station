# Starter Library

Optional packs of reviewed media and lessons that install into a station and then work offline. The code is in `__capabilities/starter-library/`, composed by `__backend/src/5_composition/starterLibrary.mjs`.

A station that configures nothing and has never installed a pack mounts no library routes and does no extra file checks.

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

There is no Admin page for packs yet, and no public release exists.
