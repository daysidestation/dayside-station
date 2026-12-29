# Asset rights review

This inventory flags assets whose exact rights evidence is missing or incomplete.
`HOLD` means do not include the asset in public demo hosting, public recordings,
or a household seed pack until the listed evidence is complete. Source IDs and
visual modifications alone are not license grants. Keep the asset in the private
rehearsal build while replacements are prepared if the recording plan requires it.

## Verification and replacement list

| Area | Current source record | Status | Follow-up |
|---|---|---|---|
| School subject and control icons | [`MANIFEST.md`](../../__app_modules/learning/school/browser/home/icons/MANIFEST.md) | **HOLD** for the tracked SVG Repo set: creator, exact source page and license per asset are missing; some rows have only search-like descriptions. Generated Solar icons have CC BY 4.0 evidence and a repository notice. | Complete a row for every tracked SVG with exact source URL, creator, license and attribution terms; replace any item whose terms cannot be established. Include Solar credit in public recording descriptions. |
| Piano UI icons | [`MANIFEST.md`](../../__app_modules/learning/piano/browser/ui/icons/MANIFEST.md) | **HOLD** for SVG Repo-derived icons except the trumpet row, which records an MIT source claim but still needs evidence capture. Generated Solar icons have CC BY 4.0 evidence and a repository notice. | Verify IDs: 390025, 13825, 23347, 3260, 510290, 33972, 420929; also identify the exact source pages for loop-in, loop-1 and clear-circle. The SVG Repo game tile files `game-tetris.svg`, `game-side-scroller.svg`, `game-space-invaders.svg`, `game-flashcards.svg` and `game-hero.svg` have only platform provenance comments. Add creator/license/attribution evidence or replace. Include Solar credit in public recording descriptions. |
| Fitness UI icons | `__app_modules/wellness/fitness/browser/` | **HOLD** — code comments identify SVG Repo assets but not their licenses. | Verify IDs: 447602, 532129, 507709, 3532, 525430, 513445, 130068 and 532519. Identify the dumbbell/running assets and `power-off.svg` source. Record terms or replace. |
| Shared UI icons | `frontend/src/lib/icons/` | **HOLD** for assets without terms. | Verify fingerprint 471435 and the ticket icon; confirm source and rights for the owner-supplied flower. |
| ArtMode frame and plaque styling | Runtime frame image is not present in this checkout. | **HOLD** for frame, metallic texture and fasteners. The plaque faces now use the locally hosted Cormorant and EB Garamond files with SIL OFL 1.1 notices. | Inventory the remaining rendered frame assets separately with source and license; replace any unresolved item. |
| Runtime web fonts | `frontend/index.html` still requests IBM Plex Sans, Roboto Condensed, Inter and JetBrains Mono from Google Fonts. Cormorant Garamond and Cormorant SC were removed from that request; ArtMode and surround use local Cormorant/EB Garamond faces. | **HOLD for public release** — exact per-family license notices for the remaining app-wide CDN faces are not recorded here. With external requests blocked, the app loads but app-wide typography falls back. | Record each remaining family's source/version/license; bundle licensed files for airgapped use or verify and document the intended fallback. |
| Fitness Exercise Library corpus | Described in [`exercise-library.md`](../reference/fitness/exercise-library.md); corpus files are outside this checkout. | **HOLD** — the documented corpus includes 52 matched videos and 2,564 stills, but the files and item-level rights records are absent here. | Inventory each exercise image, animation and video with exact hash, source, creator and license; exclude unresolved items from public mounts and menus. |
| Piano MusicXML arrangements | Only test fixtures are in this checkout; the household arrangements live outside it. | **HOLD** — public-domain composition status does not establish rights to a specific arrangement or engraving. | Inventory each MusicXML/MXL file, arranger/edition, source and hash; record rights for the arrangement and any engraving separately. |
| B Lou worksheets | No worksheet assets are in this checkout. The owner stated in this project that they hold the copyright and authorize use. | **Owner clearance stated; asset inventory pending.** | Inventory exact worksheet files and hashes, then record the owner's grant for private recordings, public demo hosting and household distribution against those files. |
| Emulator ROMs | No `.nes`, `.sfc`, `.gb`, `.gba`, `.nds`, `.n64`, `.z64` or `.rom` files were found in the local app/public content trees; the media share was not searched. | **No ROM pack present in this checkout** | Source homebrew/public-domain demo ROMs with exact rights grants and checksums before adding any emulator demo files; keep commercial ROMs out. |
| Sound effects | Wii-derived sounds are not cleared for distribution. The owner reports the Pixabay sounds as licensed, but the exact terms are not recorded. The owner reports owning the generated sounds. Runtime audio files and the private replacement inventory are not present in this checkout. | **HOLD for public distribution; retain and flag in private rehearsal** per the recording requirement. | Keep the existing cue-to-file replacement list authoritative; record each cue's checksum and source/license, then find a licensed replacement for every unresolved cue before release. |
| Local UAT media browse | The page currently lists `Demo Videos`, `Sing-along` and `Read-along`; the video shelf shows `Carry the Lantern`, `amber-basin` and `blue-hour-inlet`. Media bytes and rights records are not in this checkout. | **HOLD** — visible listings are not provenance evidence, and the deployed UAT config has not been reconciled with the safe template. | Record exact file hashes, original sources and licenses from the dedicated demo media mount; remove from public hosting and recordings if unresolved. |
| Demo media, art and read/sing-along files | Content files and item-level records are not present in this checkout. | **HOLD** | Record exact file hashes, work/recording identity, creator, source, license evidence, attribution and permitted channels before adding shelves or seed files. |

## Evidence already recorded in source

- `BabyIcon.jsx` identifies the exact SVG Repo page, creator Konstantin Filatov,
  and a CC Attribution license link. Preserve the attribution and verify the
  applicable license version and notice requirements before release.
- `CoinIcon.jsx` identifies Twemoji, CC BY 4.0, and its license URL.
- `TomatoIcon.jsx` identifies Noto Emoji and Apache 2.0.
- The pinned `@iconify-json/solar` 1.2.13 lock entry records CC BY 4.0; installed
  package metadata names 480 Design. Keep that attribution with generated glyphs.
- `__docs/assets/integrations/SOURCES.md` records Dashboard Icons and the
  accompanying Apache 2.0 license file.

These records are better evidence than a platform name alone; they do not replace
checking the exact distributed file and required notices.
