# Public demo asset rights and replacement register

This register records the provenance needed for public distribution and filming. **Unverified** means evidence is missing; it does not mean an asset is known to infringe. Keep flagged audio audible in private rehearsal and retain its replacement entry until a verified replacement is selected. Do not use unverified visual files in public/demo packages.

## ArtMode frame and plaques

The three original image files have no verified source or license record. Their exact original hashes are retained with the private UAT audit. The UAT now serves project-created geometric replacements.

| Use | UAT replacement | SHA-256 | Source and license | Status |
|---|---|---|---|---|
| Picture frame | `media/img/ui/artmode/frame.png served as /api/v1/static/img/ui/artmode/frame.png` | `292f5b760087bf1eb74dfabab14002f6e3aa9fcff848c82803a5448347eaa22a` | Generated from included `frame.svg`, an original geometric frame. Repository MIT license. | Copied to the UAT shadow media mount; exact static endpoint returned HTTP 200 and matching SHA-256. Source references target the static media API. Main merge and release packaging remain pending. |
| Brass plaque surface | `media/img/ui/artmode/brass.jpg served as /api/v1/static/img/ui/artmode/brass.jpg` | `a75a778da7805a48a8fde8d4ba737277d9571b28ac7c2899251b04fe9acc7ed1` | Generated from included `brass.svg`, an original gradient and line pattern. Repository MIT license. | Copied to the UAT shadow media mount; exact static endpoint returned HTTP 200 and matching SHA-256. Source references target the static media API. Main merge and release packaging remain pending. |
| Plaque screws | `media/img/ui/artmode/rivet.png served as /api/v1/static/img/ui/artmode/rivet.png` | `d7f6cb977b769f2332ad5ce53ef5649d654684312b93eeea6b41b43d6fe96f60` | Generated from included `rivet.svg`, an original geometric screw design. Repository MIT license. | Copied to the UAT shadow media mount; exact static endpoint returned HTTP 200 and matching SHA-256. Source references target the static media API. Main merge and release packaging remain pending. |

The original assets remain unverified and are held outside the UAT served media directory. No third-party artwork, texture, logo, or font outline is embedded in the replacements. The vendored Cormorant Garamond and EB Garamond files are separately cleared under SIL OFL 1.1, with license notices retained.

## UX sounds

| Group | Rights status | Required record |
|---|---|---|
| Wii-derived sounds | Not cleared for distribution | Keep the exact file, hash, and feature use in the replacement inventory; replace before public release. |
| Pixabay sounds | User reports licensed; exact-file terms not yet recorded here | Add the exact Pixabay page, creator, license, attribution requirement, file hash, and allowed uses. |
| Generated sounds | User reports ownership | Record the generation source and applicable terms for each packaged file. |

Keep unverified sounds audible in private rehearsal and flag them for replacement. Do not release them publicly until their rights are established or replacement files are installed.

## Icons and other visuals

SVG Repo and other third-party icon terms remain unverified until each exact icon has a source page, creator, license/version, attribution requirement, and SHA-256. A percentage change does not clear the original license. Use independently authored icons when the original terms cannot be established.

## Verification

On 2026-12-20, the candidate frontend build passed (14,715 modules; private studio enabled). UAT `/screen/museum-art` rendered in headless Chromium with DNS for `fonts.googleapis.com` and `fonts.gstatic.com` blocked; the DOM showed the ArtMode frame, plaque, and AIC artwork. The three ArtMode static-media endpoints returned HTTP 200 and their streamed bytes matched the replacement hashes above. ArtMode now uses locally tracked SIL OFL font files and has no Google Fonts import. `frontend/index.html` still requests five Google Fonts families, so network-font removal/packaging remains unresolved. This was a UAT candidate only; source changes remain unmerged and not release-packaged.

### Fingerprint icon replacement

| Item | Former file SHA-256 | Replacement file SHA-256 | Provenance | Status |
|---|---|---|---|---|
| FingerprintIcon JSX | b1b088b728017979d983cff024fc209f4b06b127d20eec3a9e3cf7c1d67fa246 | 2c1e4000aa7cc4668aedfea850671ec4b95815f56abfc06ecdf50eedb31f7b13 | Newly drawn Dayside Station nested-loop geometry; repository MIT. No third-party path retained. | Included in this candidate; visual/UAT verification pending. |

The former file identified SVG Repo asset 471435, but an exact asset page and license record were not verified. The source replacement is independent authored geometry, not a percentage modification of the old paths.

## Current main inventory follow-up — 2026-12-21

- TicketIcon: commit ba0b66cbc5 is in current main. It replaces the old SVG Repo path with independently authored geometry under repository MIT. The original source ID/license remains unverified; the original path is no longer in the component.
- Time module font: commit f36f12fa98 is in current main and removes the unused Droid Sans Mono Google Fonts import. No Google Fonts request remains in frontend/src/modules/Time.
- Remaining network fonts: frontend/index.html still requests IBM Plex Sans, Roboto Condensed, Inter, JetBrains Mono and Cormorant Garamond from Google Fonts. ArtMode previously imported Cormorant/EB Garamond from Google; this source review worktree replaces that import with the tracked local SIL OFL font faces. The global requests still need inventory, local packaging or an explicit decision before airgapped/release signoff.
- FingerprintIcon: the source review worktree has an independently drawn MIT replacement. It is not merged or UAT-verified yet.

## ArtMode painting provenance — UAT

- Work: Claude Monet, *Poppy Field (Giverny)*, 1890–91, AIC 1922.4465.
- Exact AIC artwork page: https://www.artic.edu/artworks/4783/poppy-field-giverny
- Exact API record: https://api.artic.edu/api/v1/artworks/4783; record ID 4783 reports `is_public_domain: true` and image ID `db94c894-a24c-c2e0-9db9-0506567a0152`.
- Exact image source: https://www.artic.edu/iiif/2/db94c894-a24c-c2e0-9db9-0506567a0152/full/843,/0/default.jpg. UAT image bytes SHA-256 `4c6e1f9e1207319b357a93e1a608f953f1e532d9d0af7d79654a3ef6538ec36b`, matching the fetched AIC IIIF bytes.
- AIC API documentation recommends using records tagged public domain and warns that not every IIIF image is public domain. It separately says API artwork data (excluding description) and image endpoint data are CC0 1.0. This register treats the artwork's AIC public-domain flag as the evidence for this image and does not generalize API-data CC0 into a blanket image license claim.
- Full local record: `/opt/daylight-coldinstall/media/img/art/demo/aic-4783/metadata.yaml`.

## Source commit gate note — 2026-12-20

The candidate production frontend build passed after the final ArtMode-local font import change (14,715 modules). UAT /screen/museum-art rendered with Google Fonts hostnames blocked and showed the local frame, plaque, and current painting; frame.png, brass.jpg, and rivet.png returned HTTP 200. This confirms the ArtMode screen/assets in the isolated UAT. FingerprintIcon still needs a screen-level visual check.

Repository pre-commit did not pass because whole-tree gates reported existing findings in unchanged main files: NfcTagManager.mjs imports node:crypto and uses timers; __backend/src/4_api/v1/routers/admin/nfc.mjs trips no-storage-paths; the playback files sessionTimeline.js and ClipBand.jsx import the private playback timeline; and School LessonMapping.jsx has eight existing native-control findings. The staged patch contains none of these files. Direct filesystem-import, parse, SCSS, and the changed-file UI checks passed. Commit/push uses the documented isolated exception only after verifying these exact blockers are unchanged from origin/main.
