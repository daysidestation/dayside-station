# Composer

A simple notation editor on the piano kiosk. The piano gives the pitch; a small Bluetooth
number pad, or the on-screen palette, gives note lengths and moves the caret. It writes a
**single-staff melody**. Code: `__app_modules/learning/piano/browser/PianoKiosk/modes/Composer/`.
It is separate from the **Composers** learning mode.

Requirements and research: `ops:docs/superpowers/specs/2026-07-17-composer-requirements.md`.

---

## 1. Opening, naming and finding a song

- The mode opens on a blank staff. This is a **draft**: it has no id and is not saved.
- **The first edit creates the song** on the server (`useAutosave` posts it), so opening the
  mode and leaving writes nothing. Typing only a name creates nothing either; the name goes
  along with the next edit.
- The title is edited in place: tap it, up to 60 characters. Enter or leaving the field
  saves, Escape abandons. Without a name the song is `Untitled`.
- **Songs** opens the gallery (`Gallery.jsx`): the player's songs, newest first, and
  **New song**.
- A guest can write and play, but nothing is saved, and the screen says so.

## 2. Files

| File | Role |
|---|---|
| `Composer.jsx` | The mode: draft or open song, gallery, title, breadcrumb |
| `EditorSurface.jsx`, `editorSurfaceModel.js` | The editor: score, caret, toolbar, playback, autosave wiring |
| `DurationPalette.jsx` | On-screen note lengths and actions |
| `ComposerHelp.jsx` | The key list, read from the same `KEY_LEGEND` the key map uses |
| `useComposerInput.js` | Number pad keys and piano notes to editor commands |
| `CaretLayer.jsx`, `PendingLayer.jsx`, `wetInk.js`, `wetGlyphs.jsx` | The caret and the notes drawn before the next engrave |
| `playTimeline.js` | `buildComposerTimeline`: the score as timed notes |
| `useAutosave.js`, `useCompositionsApi.js` | Saving and the API client |
| `model/` | `editor.js` (edits), `history.js` (undo), `note.js`, `score.js`, `durationClass.js`; the barrel also exports `parseMusicXml` and `serializeMusicXml` from `__capabilities/music-notation/browser/` |

No open-source library offers an editable notation surface: OSMD and Verovio only render. So
the Composer owns a document model and drives OSMD with it. MusicXML is both the save format
and OSMD's input, so one serializer serves both.

## 3. Input

The number pad is a normal keyboard to the page. Keys do nothing while a text field has focus.

| Key | Action |
|---|---|
| 1 / 3 / 5 / 7 / 9 | 16th / eighth / quarter / half / whole |
| 4 | Write on or off |
| 0 | Rest |
| . | Dot |
| Enter | Play or pause, from the caret's bar |
| − or Backspace | Delete the note before the caret |
| Delete | Delete the note at the caret |
| ← / → | Move the caret |
| Page Up / Page Down | Previous / next bar |

Moving the caret and deleting at the caret are keys only. Undo and redo are toolbar buttons
only. Everything else is on both.

**Write is off when the mode opens.** With Write off, the piano only plays, so a child can try
a phrase without filling the page.

**With Write on:**

- A key press inserts a note at the chosen length, and the caret moves on.
- When the key is released, **the time it was held sets the length**: under 150 ms a 16th,
  under 450 ms an eighth, longer a quarter (`model/durationClass.js`). This replaces the
  chosen length; a dot is kept. The insert and this change are one undo step.
- Notes pressed together are written one after another. There is no chord entry; the log only
  marks near-simultaneous presses (`CHORD_ONSET_TOLERANCE_MS`, 40).
- A press whose release never arrives is dropped after 30 s, so it cannot change a later note
  of the same pitch.
- Notes are ignored while the score plays, because the piano echoes what it is sent.

**A note longer than the room left in the bar splits and ties across the barline**
(`decomposeDuration`). It is never shortened to fit: that would change what the player asked
for.

Undo keeps 200 steps (`HISTORY_CAP`).

## 4. Drawing

OSMD cannot edit in place; each engrave redraws the score. So there are two layers:

- **Wet ink**: a note added at the end of the last bar is drawn at once over the engraving.
- **The settled score**: OSMD engraves after `wetink_idle_ms` without input, or at once when
  the change is more than an added note (a new bar, a delete, an undo).

The page is padded with empty bars to `display_min_bars` plus one bar to write into. The
padding is never saved. One `zoom` value drives both the engraving and the caret, so they
cannot disagree.

## 5. Playback

Play takes a snapshot of the score and runs it from the caret's bar through
`useScoreTransport` (`PianoKiosk/score/`, shared with Sheet Music), on the Android app's clock
where that exists ([midi-architecture.md](./midi-architecture.md#21-studio-playback-and-recording-run-on-the-apps-clock)).
A score with no tempo plays at 100.

## 6. Saving

**The data-loss rule, and the main test:** load a song, edit one note, save, reload, and every
element survives.

- Autosave waits `autosave_idle_ms` after the last change and also runs on leaving.
- Before sending, the page parses its own MusicXML. If that fails, nothing is sent, the last
  good copy stays, and the toolbar says "Fix note to save". The server parses it again.
- Each save names the revision it was made from. If the server has a newer one it answers 409
  with that revision, and the editor saves once more on top of it. The version it replaced is
  in the song's versions folder. Nothing is merged. Logs: `composer.autosave.conflict`.

Files, per player: `data/users/{id}/apps/piano/composer/{songId}.meta.yml` and
`{songId}.musicxml`, with the last `versions_keep` revisions in
`{songId}.versions/{revision}.musicxml`. There is no screen or route to restore a version;
copy the file back by hand. Store: `server/adapters/persistence/yaml/YamlComposerSongStore.mjs`.

| Route (`/api/v1/piano`) | Answer |
|---|---|
| `GET /users/:userId/compositions` | `{ compositions: [{ id, title, tags, share, updatedAt, revision }] }` |
| `GET /users/:userId/compositions/:id` | `{ meta, musicxml }` |
| `POST /users/:userId/compositions` | 201 with the new song; 400 for an invalid score |
| `PUT /users/:userId/compositions/:id` | `{ ok, revision }`; 400 for an invalid score; 409 with `current` for an old revision |
| `DELETE /users/:userId/compositions/:id` | `{ ok, id }` |
| `GET /compositions/shared` | The household's songs with `share: true`: `{ compositions: [{ userId, id, title, tags }] }` |

The kiosk has no buttons for delete, tags or sharing.

## 7. Settings (`piano.yml`, `composer:`)

| Key | Default | Meaning |
|---|---|---|
| `autosave_idle_ms` | 3000 | Wait before saving |
| `wetink_idle_ms` | 600 | Wait before engraving |
| `display_min_bars` | 4 | Bars shown at least |
| `zoom` | 1.4 | Size of the music |
| `versions_keep` | 5 | Old revisions kept per song |
| `inputTelemetry` | off | Detailed input log |

## 8. Logs

The app name is `piano-composer`, with a session log. Event families: `composer.mode.*`,
`composer.draft.*`, `composer.title.*`, `composer.gallery.*`, `composer.editor.*`,
`composer.input.*`, `composer.wetink.settle`, `composer.autosave.*`, `composer.transport.*`
and `composer.api.*`. The server writes `composer.song.*` (`create`, `save`, `save-conflict`,
`save-invalid-xml`, `delete`). For "my change did not stick", look for
`composer.autosave.save-rejected` and `composer.autosave.invalid`.

## 9. Not built

- Selecting a note to change its pitch or length. The model has the functions
  (`replacePitch`, `nudgePitch`, `toggleTriplet`, `toggleTie`), but nothing on screen calls them.
- Choosing key, time signature, clef or tempo.
- Chords, a second staff, lyrics, dynamics and articulations.
- Turning a recorded take into notation.
- Printing, or exporting sound.

## 10. Known limits

The Composer opens only songs it made. The parser reads some things the serializer cannot write
back: notes shorter than a 16th, whole-measure rests with no type, grace notes, rehearsal marks
and practice sections. Before any import of outside MusicXML, each of these needs a round-trip
test or a visible refusal; otherwise opening and saving such a score would damage it.
