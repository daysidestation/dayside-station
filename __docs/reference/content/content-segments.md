# Content Segments

Admin › Content › Content Segments (`/admin/content/segments`) edits where the pieces
of a surround recording start and end. You can also add pieces and group them.
It writes the recording's sidecar (`data/content/surround/<folder>/<file>.yml`) and its
work (`data/content/library/<domain>/…/<work>.yml`) together. Those files stay the single
source of truth: the Tabernacle Songs shuffle (`surround-segments` saved query) and the
surround playback store read them unchanged.

## Using it

- **The library.** Each sidecar folder is a shelf. A recording's row shows its year, its title, a bar of
  how its pieces were timed, and how many still lean on a guess ("6 to check"), or its read-only reason.
- **The cut in hand.** In the editor, select a row (or press Tab) to put a segment in hand. Its panel
  shows the name, the in and out points (with Set in / Set out), the length, and Play segment. It also
  has Mark as checked, Split at playhead, the kind, song and confidence fields, and Delete segment. The
  strip windows to the segment, with the waveform, its handles and its neighbours as bands.
- **How each time was found** shows as an icon, with a legend above the list:
  - checked by ear (`verified`);
  - one signal, such as a chapter mark or subtitles (`derived`);
  - guessed from order and length (`guessed`).

  A piece whose in or out you set by hand, or that you Mark as checked, becomes checked by ear and joins
  the shuffle.
- **New segments.**
  - Any uncovered stretch of 5 s or more shows as a "Nothing marked" row in the list and as a dashed
    "+" block on the timeline. Both offer Add segment, which fills the gap.
  - Add segment (A) at the list's top splits the segment under the playhead, or fills the gap the
    playhead is in.
  - Split at playhead (S) cuts the segment in hand in two.
  - I, then O, then Enter still marks a range by hand.
- **Right-click** a segment, in the list or on the timeline, for Play segment, Go to its start, Mark as
  checked, Split at playhead, Add a segment in the gap after it, Group and Delete segment. Right-click
  a group header for Rename and Ungroup.
- **Keys:**

  | Key | Action |
  |---|---|
  | Tab / Shift+Tab, or Page Down / Page Up | the next / previous cut, playing from 4 s before it |
  | Space | play or pause |
  | P | play segment |
  | I / O | in / out at the playhead |
  | ← → | seek 1 s (Shift: 5 s) |
  | Home / End | the active handle to the playhead |
  | Shift+Home / Shift+End | the active handle to the nearest chapter mark |
  | A | add segment |
  | S | split |
  | V | mark as checked |
  | Delete | delete segment |
  | Ctrl+Z / Ctrl+Shift+Z | undo / redo |
- **Live editing.** There is no Save button. An edit saves itself a second after the last change (and on
  leaving the page) when it validates. The header says "All changes saved", "Saving…", or what a row
  needs before it can save.
- **Going back.**
  - Undo first steps back through edits not yet saved. Past those, it restores the version the last
    save replaced, and Redo puts that back.
  - History lists every earlier version (each save keeps the pair it replaced) with its time and how
    its pieces were timed. Restore puts one back, and the version it replaces is kept too.

## What a save does

- **Comments and layout are kept.** The YAML is edited at the token level (`yaml` CST), so
  every comment, key order and flow style is kept. Saving an unchanged recording is
  byte-identical.
- **Span comments record the edit.** An edited span keeps its comment and gets
  ` · hand-set YYYY-MM-DD` appended. A new span is commented
  `# hand-set YYYY-MM-DD (Content Segments)`.
- **Renumbering.** `n` is renumbered in play order. Shuffle ids are `<contentId>#<n>`.
  Nothing reads them back to a specific piece; the play ledger describes them by the
  recording only.
- **Checked before writing.** The writer re-reads its own output for both files before
  anything is written. The sidecar is always rewritten, so the playback store's mtime
  check refreshes.
- **Backups.** Both originals go to
  `data/content/surround/_backups/segments/<date>/` first. Backups older than 30 days
  are pruned.
- **Atomic write.** Each file is written to a hidden temp file and renamed into place, the
  sidecar first. If the work file's rename fails, the sidecar is restored.
- **Refused saves.** A save is refused with 409 `changed` if either file changed since it
  was loaded, and the page keeps your edits. Saves are serialized, so a double-click or a
  second tab gets a clean 409.

## Start-timed recordings (classical, drama)

Sidecars timed with `starts:` (+ `musicEndsAt`) store only in points: each piece ends where the next
one begins, and the last ends at `musicEndsAt`, exactly as the playback store's `toSpans` reads them.
The editor works in that form (the header says "Start points: each piece ends where the next one
begins"). It never converts these files to `spans`, because the playback store reads the work's
`note:` cues from `starts`.

- **Shared boundaries.** Moving a piece's in point also moves the previous piece's end. Moving its
  out point ("Out (next starts)") moves the next piece's start. Only the piece whose start moved
  counts as checked by ear. The last piece's end is `musicEndsAt`; it is added if missing and you
  set it.
- **Saving in place.** A one-line `starts: [..]` stays one line. A block list (e.g. the Shrew, with
  its `null`s and per-scene comments) keeps every line and comment, and a moved start gets
  ` · hand-set <date>`. A `null` start (a scene the production cuts) stays `null` and is untimed.
- **Performers stay in step.** The positional `performers:` list follows add, split and delete: a
  split repeats the piece's performer, and a delete removes its entry. Time-stamped `cues:` are left
  as they are.
- **Names.** A piece's name is written back to the key it came from (`name`, `label` or `title`). New
  pieces use the key most of their work's pieces use (`label` in classical works).

## Read-only and refused cases

- **Opens read-only:**
  - a sidecar with both `spans:` and `starts:`, a `starts` list of the wrong length, or a malformed
    start or `musicEndsAt`;
  - inline `parts:`;
  - `parts:`/`scenes:` works;
  - a span count that differs from the segment count;
  - a malformed span or confidence entry;
  - `sequence:`-only sidecars, which are not listed at all.
- **Shared works:** a work used by more than one sidecar (a top-level `work:` or a
  `- work:` in another sidecar's `parts:`) allows time and field edits only. Adding,
  deleting and grouping are disabled.

## Waveform

`GET /api/v1/admin/content/segments/peaks` serves peaks for a window of the recording, at
most 450 s per request.

- **First request:** one niced ffmpeg pass reads the recording's audio through Plex. Only
  one extraction runs app-wide at a time. While it runs, the request returns 202 and the
  page polls.
- **Cache:** one byte per 5 ms, stored in `media/content-segments/peaks/`. The file name
  carries the Plex part's `updatedAt`, so a replaced file gets new peaks.
- **Load on Plex:** the first open of a recording reads its whole file from Plex. Do that
  when nobody is watching.

## API

`/api/v1/admin/content/segments`:

| Method | Path | Returns |
|---|---|---|
| GET | `/folders` | the recordings in each folder |
| GET | `/recording?folder=&file=` | `{ model, versions, kinds, sharedBy, chapters, duration, … }` |
| GET | `/versions?folder=&file=` | earlier versions, newest first: `{ id, at, segments, confidence }` |
| POST | `/restore?folder=&file=` | send `{ id, versions }`; puts that version back (409 `changed` / `shared-work`, 404 unknown) and returns the same as GET `/recording` |
| PUT | `/recording?folder=&file=` | send `{ versions, model }`; returns the same as GET, or 409 `changed` / `shared-work`, 400 `invalid` / `unsupported`, 422 `unreadable` |
| GET | `/peaks?contentId=&from=&to=` | the waveform window, or 202 while it is being extracted |

## Code

| Area | Where |
|---|---|
| Model and validation | `shared/contracts/content-segments/editModel.mjs`, `__capabilities/content-catalog/server/domain/services/segmentEdit.mjs` |
| Writer | `__capabilities/content-catalog/server/adapters/persistence/` (`YamlSurroundSegmentWriter.mjs`, `segmentFileEdit.mjs`, `yamlCstEdit.mjs`) |
| Peaks | `__app_modules/media/media-library/server/adapters/segments/PlexRecordingPeaks.mjs` |
| Router | `__capabilities/content-catalog/server/api/admin/contentSegments.mjs` |
| Page | `frontend/src/modules/Admin/ContentSegments/` |
| Shared with Content filter | `frontend/src/modules/Admin/shared/media/` (RangeEditor, Waveform, Playhead, marks, PeaksContext) |
