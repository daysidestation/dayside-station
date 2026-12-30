# Content Playback

Content playback covers how content is resolved to a renderable form, how queues are built and managed, and how the Player component hierarchy renders different content formats via the Playable Contract.

---

## Unified Play API

All content formats resolve through a single Play API endpoint. The frontend never needs to know format-specific endpoints.

**Route**: `GET /api/v1/play/:source/*`

The content ID goes through the resolution chain (see content-model.md), the appropriate driver's `getItem()` is called (returning a PlayableItem), the API layer adds a `format` field via `resolveFormat.mjs`, and the response tells the frontend which renderer to use.

**Request examples** (all equivalent via resolution chain):
```
GET /api/v1/play/hymn-library/198     # exact instance
GET /api/v1/play/singalong/hymn/198   # format match
GET /api/v1/play/hymn/198             # alias resolution
GET /api/v1/play/plex-main/12345      # exact instance
GET /api/v1/play/plex/12345           # driver match (tries default first)
GET /api/v1/play/app/webcam           # app-registry driver
```

**Response** (common fields + format-specific):
```json
{
  "format": "singalong",
  "contentId": "hymn-library:198",
  "title": "I Stand All Amazed",
  "duration": 180,
  "thumbnail": "/api/v1/display/hymn-library/198",

  "audioUrl": "/api/v1/stream/hymn-library/198",
  "verses": [["I stand all amazed at the love Jesus offers me,", "..."], ["..."]],
  "verseCount": 4
}
```

### Format-Specific Response Fields

| Format | Additional Fields |
|--------|------------------|
| `video` / `dash_video` | `mediaUrl`, `mediaType`, `resumePosition`, `maxVideoBitrate` |
| `audio` | `mediaUrl`, `mediaType`, `albumArt`, `artist`, `album` |
| `singalong` | `audioUrl`, `verses` (array of verse arrays, each verse an array of line strings), `verseCount`, `duration` (from audio file via `music-metadata`) |
| `readalong` | `audioUrl`, `text`/`verses`, `ambientAudioUrl`, `videoUrl` (optional, for talks) |
| `readable_paged` | `manifestUrl`, `totalPages`, and `resume_position` (the page it was left at) when there is one. See [Paged documents](#paged-documents) |
| `readable_flow` | `contentUrl` (the book's file), `metadata.fileFormat`, and `resume_position` (the page it was left at) when there is one. See [Ebooks](#ebooks) |
| `app` | `appId`, `appParam`, `appConfig` |
| `image` | `imageUrl`, `dimensions` |

### What This Replaces

The frontend used to call a different endpoint per content type:
- Plex/media → `fetchMediaInfo()` → `/api/v1/play/`
- Hymns → `DaysideAPI('api/v1/local-content/hymn/...')`
- Scripture → `DaysideAPI('api/v1/local-content/scripture/...')`
- Talks → `DaysideAPI('api/v1/local-content/talk/...')`
- Poems → `DaysideAPI('api/v1/local-content/poem/...')`

All of these are now the unified Play API. The `local-content` routes still answer: see [their Catalog equivalents and clients](./content-sources.md#legacy-routes-and-their-catalog-equivalents).

---

## Queue API

**Route**: `GET /api/v1/queue/:source/*`

Resolves a container to an ordered list of playable items. Each item in the response includes its `format` field so the queue controller knows what to render.

**Request**:
```
GET /api/v1/queue/plex-main/67890?shuffle=true&limit=10
```

**Response**:
```json
{
  "source": "plex-main",
  "id": "plex-main:67890",
  "count": 10,
  "totalDuration": 13200,
  "items": [
    {
      "id": "plex-main:12345",
      "title": "S01E01 - Pilot",
      "format": "video",
      "mediaUrl": "...",
      "duration": 1320
    }
  ]
}
```

### Order and `startIndex`

What order a container comes back in depends on what it is
(`QueueService.resolveQueue`, `__capabilities/playback/server/application/services/QueueService.mjs`):

| Container | Order | `startIndex` | `shuffle` |
|-----------|-------|--------------|-----------|
| A program (`preserveOrder`) | The program's own order, resume positions attached | absent | shuffles |
| An ordered work: a book, a talk series, a course heard as audio | The container's own order, never reordered | **present** | **ignored** (same order, same start) |
| A show, a season, a music list, anything else | Unwatched first in order, then watched by recency. Songs are never resumable, so a music list keeps its own order | absent | shuffles both pools |
| Any of these asked with `start=<contentId>` | The container's own order (an ordered work: unchanged), the start item at its saved place | **at the item** | the item first, the rest shuffled (`startIndex` 0); an ordered work ignores it |

An **ordered work** is a container whose items are of an in-order media kind
(`course`, `book`, `talks`, `poems`, `scripture`; see Media kinds and terms below).
For Plex the kind usually comes from the library the household media config names:

```yaml
# media config, play_on_demand
library_kinds:        # library title or Plex section id -> a media kind
  Audiobooks: book    # the older value `books` still reads as book
  Education: course
```

A library not named is music. A list that mixes a book with songs is not an
ordered work. A Plex album's tracks take the album's library
(`PlexAdapter.getList` carries it to the children). An item may also declare
its kind itself (`metadata.mediaKind`, or the older `metadata.libraryKind`), as a
source with no library does (readalong collections declare theirs in their
manifest); a declared kind, and a Plex `kind:<kind>`
label above that, win over the library's. Without `library_kinds` only declared
items make an ordered work, and every other container keeps the order above.

`startIndex` is where to start, an index into `items`; that item's
`resumePosition` is its place:

- the part heard last (latest `lastPlayed`), at its place;
- the part after it, when that part was heard to its end;
- part 1 from its beginning (`resumePosition` cleared), when the last part
  was heard to its end: a finished book plays again from the top;
- with no listening times, the first part not finished; with nothing heard, 0.

A queue item with a `resumePosition` on a resumable item also carries
`lastPlayedAt`: when that place was last heard, ISO 8601 with the household
offset (`2026-11-26T21:15:00-08:00`; a bare stored stamp is read in the household
zone). The `/play` answer carries the same field beside `resume_position`. It is
left out when there is no resume position or no recorded time. The phone steps
back on resume by the time away (readalong spec 5.9); the web Player does not read it.

A queue item carries `resume` only when its source decided (`true`, or `false`
for a surround part or a list's `resume: false`). Without it the Player asks `/play`
with the server default, so a queued title (a program's watchlist pick) resumes
at its saved place. The Player forwards `resume: false` to `/play`, which then drops
the saved position, so a blanket `false` would restart every queued title.

`?limit=N` on an ordered work starts its window at the start, so `?limit=1`
answers the part to play and `startIndex` is 0 in that window.

`/play` on an ordered work starts where `/queue` would: the part at
`startIndex`, at its `resumePosition` (`QueueService.orderedStart`), so a
finished book plays part 1 from 0 rather than at its old place. The parts are
resolved once per play; when that resolve fails, the watchlist pick asks the adapter
once more before the play fails with the adapter's error. Other containers keep the watchlist pick.

Logs: `play.ordered_work.start` (debug; `compoundId`, `itemId`, `restarted`)
names the part an ordered work starts on. `play.ordered_work.check_failed`
(warn; `error`) means the is-it-an-ordered-work check threw and the play fell
back to the watchlist pick; `play.ordered_work.start_failed` (warn; `error`)
means the start pick threw, with the same fallback.

```json
GET /api/v1/queue/plex/727787
{ "count": 5, "startIndex": 2,
  "items": [ {"contentId": "plex:p1"}, {"contentId": "plex:p2"},
             {"contentId": "plex:p3", "resumable": true, "resumePosition": 600}, ... ] }
```

**Old clients keep working.** The order of a show or music list is unchanged
and carries no `startIndex`. A client that ignores `startIndex` on a book
starts at part 1 (at its saved place, if any) and plays the book in order;
before 2026-11-26 the queue answered a book as unwatched parts first
(`[p3,p4,p5,p1,p2]`), which replayed earlier parts after the last one.

Who reads `startIndex`:

| Caller | Behaviour |
|--------|-----------|
| Screens' Player (`useQueueController`, and `replaceQueue` for a play-now) | Plays from `startIndex`; earlier parts stay in the original queue for Previous; a prewarmed URL goes to the start item |
| Web media app (`LocalSessionController` → `containerExpansion`) | Expands from the list route in list order; a play of an all-audio container asks `?limit=1` and makes the start item current. Appends do not ask |
| `SinglePlayer` collection fallback (`?limit=1`) | Gets the start item, since the window begins there |
| Transcode prewarm (`TranscodePrewarmService`) | Prepares `items[startIndex]` at its place |
| Phone (`Resolver`, `QueueMapper.startIndex`) | Starts at the start item, found by id among the audio tracks |
| Reading-session adoption, ambient music, piano Music, party games | Do not need it: they look items up by id or play music |

Queues can contain items of **mixed formats**:
```json
{
  "items": [
    { "id": "hymn-library:198", "format": "singalong", "title": "Opening Hymn" },
    { "id": "app:gratitude", "format": "app", "title": "Gratitude Activity" },
    { "id": "plex-main:12345", "format": "video", "title": "Lesson Video" },
    { "id": "scriptures:john-3-16", "format": "readalong", "title": "Scripture" }
  ]
}
```

---

## Media kinds, terms, relations and art

Spec: `ops:docs/superpowers/specs/2026-12-11-media-kinds-terms-relations.md`.
Code: `__capabilities/content-catalog/server/media-terms.mjs` (public face of the domain
in `server/domain/media/`) and `server/media-describer.mjs` (public face of
`MediaDescriber` in `server/application/`).

Every item and container in these answers carries three objects:

| Route | Where |
|-------|-------|
| `GET /api/v1/list/...` (content catalog browse) | each `items[]` entry, and the answer itself (the container) |
| `GET /api/v1/queue/...` | each `items[]` entry, and the answer itself (the queue's container) |
| `GET /api/v1/play/...` | the answer (the item played) |
| `GET /api/v1/info/...` | the answer (the item or container asked about) |
| `GET /api/v1/text/browse` | each row that has media facts, and the answer itself (the level) |
| `GET /api/v1/media/household/continue` and `/carry-on` | each row (the part it plays) |

Search answers carry none of them. A screen's session snapshot passes them on (see
[media-app-technical.md](../media/media-app-technical.md) §9.1). Clients draw words, people
and links from these objects and do not work out a kind of their own.

### Kind

One of `show`, `course`, `film`, `clip`, `collection`, `sessions`, `music`, `book`,
`talks`, `poems`, `scripture`, `hymns`, `songs`, or `unknown`. Each source defines
itself; no kind is read from an id prefix, a library title pattern or a season name.
First answer wins:

1. a Plex label `kind:<kind>`: the item's own, else its season's, else its show's. An episode
   and a season take only the `kind:` label from above them, never other labels. A season's row
   in its show's list sees the show's label but not the season's own. Episodes listed by a
   playlist, a collection or a whole library do not read their show's label;
2. the source's own declaration: a flat-file manifest's `kind:`, an adapter's constant
   (Immich `clip`), as `metadata.mediaKind` (older `metadata.libraryKind`);
3. `play_on_demand.library_kinds` (library title or Plex section id → kind);
4. the Plex type default: show/season/episode → `show`, movie → `film`,
   artist/album/track → `music`;
5. `unknown`, which reads as the default row (unit "track").

Old values still read: `books` → `book`. `talks` is unchanged.

A season's list and page read their show once, within 800 ms; the answer is kept for 10
minutes, and a failed read for 5 seconds. When that read failed and the kind is only the Plex
type default, `terms` also carries `unsure: true`: a client shows the words but does not save
them over sure ones, and does not offer Shuffle because of them.

### `terms`

```json
{ "kind": "poems", "collection": "poem collection", "collections": "poem collections",
  "unit": "poem", "units": "poems", "parent": "poem collection", "grandparent": "anthology",
  "ordinal": "Poem 70 of 74", "next": "Next poem", "inOrder": true,
  "roles": { "maker": "Poet", "owner": "Editor" } }
```

The words come from a table per kind. `ordinal` is rendered on the server: "Track 3 of
12", "Disc 2 · Track 3", "S1 E3", "Hymn 12", "Chapter 2 of 3", "1999 · 2h 16m",
"Jul 4, 2024". It uses the item's own number (`itemIndex`, an episode's number) and
count; an item with no number of its own takes its place in the list it came in.
A container has no ordinal. `inOrder` is the ordered-work rule above. An ordinal is not always
a position: a film's is its year and length, a clip's its date.

A container says the word for its own level: a season its kind's `parent` ("season", or
"course"), a show of courses "collection", a show of sessions (Fitness) "show", a playlist "playlist", an artist its kind's maker
("artist", "author", "speaker") holding that kind's collections. `units` names what a
container plays, which is not always what its page lists: a show lists seasons.

Overrides:

- a flat-file manifest's `terms:` replaces single words for its collection
  (`unit`, `units`, `collection`, `collections`, `parent`, `grandparent`, `next`,
  `roles.<role>`);
- `play_on_demand.default_terms` replaces words of the default row only.

A manifest whose `kind` or `terms` is not valid is logged once at startup:
`content.manifest.invalid {file, field, value}`; the bad value is ignored.

### `relations`

```json
{ "tree": [ { "role": "parent", "kind": "album", "id": "plex:200", "title": "…" },
            { "role": "grandparent", "kind": "artist", "id": "plex:100", "title": "…" } ],
  "credits": [ { "role": "maker", "label": "Artist", "name": "…", "id": null } ],
  "source": { "kind": "playlist", "id": "plex:440001", "title": "…", "ordinal": 3, "count": 40 } }
```

- `tree`: the item's containers, nearest first (album/artist, season/show,
  book/series, collection or volume, event/year).
- `credits`: people, labelled with the kind's role words. A Plex track's makers come
  from its `originalTitle` (split on feat., `&`, `;`), else the album artist. The album
  artist's own name is kept whole, with its id ("Simon & Garfunkel" is one maker). "Various
  Artists" is never a person. Readalong poems list the poet and the collection's editor.
- `source`: where play was started from (queue and play answers), absent for a
  direct play.

### `art`

`{url, shape}` on every item, container and list row; `shape` is always one of `square`,
`tall`, `landscape`, `vertical`. No picture is opened to find its shape. It comes from, in
this order (`domain/media/mediaArt.mjs`):

1. the picture's size, when the source's own record has it (`width`/`height`, `thumbRatio`);
2. the shape the source states (`artShape`): Plex says a film whose agent matched nothing is
   `landscape`, since its picture is a frame of the video, and an episode with no still is
   `tall`, since it shows its season's poster. Every Plex row is made in `plexRows.mjs`, which
   says it, so an item has one shape in search, a list, its own answer and the picks;
3. what the item is, by this table (`SHAPES`): its type first, then its media kind. A
   `collection` takes the shape of what it holds, by the library it is in
   (`librarySectionType`): films or shows `tall`, music `square`. For any other `collection`,
   and a `series`, the kind goes first.

| Shape | What the item is |
|-------|------------------|
| `tall` | film, movie, show, series, season, book, ebook, audiobook, issue, magazine, comic |
| `landscape` | episode, video, clip, short, recording, course, sessions, collection, image, photo, slideshow |
| `square` | music, artist, album, track, song, playlist, program, query, game, console, talks, poems, scripture, hymns, songs, author, person, unknown |

An item the table does not name is `landscape` when it plays a video, else `square`.
`vertical` (a clip held upright) comes only from a size or a stated shape. A picture that
does not fit its shape exactly is shown whole in it, never cropped.

Lists that say it on every row (`withArt`): `media/suggestions`, `media/picks`, `media/queue`,
`media/occasions` (an occasion has no picture: its `url` is `null`),
`media/household/{carry-on,recent,history,favourites}`,
`media/screens/:id/{played-earlier,played-here}` `content/query/list`
and `content/query/search` (and its stream).

The browser reads a shape in one place, `browse/artShape.js` in the Library app, which draws
`vertical` in the tall frame. The phone's player has a box for it.

---

## Compose API (Multi-Track)

**Route**: `POST /api/v1/content/compose`

Resolves multiple content IDs into a composite presentation with visual and audio tracks.

**Request**:
```json
{ "sources": ["app:screensaver", "plex-main:99"] }
```

**Response**:
```json
{
  "visual": { "category": "app", "app": "screensaver" },
  "audio": { "contentId": "plex-main:99", "format": "audio", "mediaUrl": "..." }
}
```

---

## Player Component Hierarchy

The Player component routes content to the appropriate renderer based on the resolved `format` field.

```
Player.jsx (orchestrator)
│
├─ Routing decision (top-level):
│  ├─ Composite props (visual + audio, sources, overlay) → CompositePlayer
│  └─ Single item → SinglePlayer
│
├─ CompositePlayer
│  ├─ Resolves sources via Compose API if unresolved
│  ├─ Visual track → VisualRenderer
│  └─ Audio track → nested Player instance
│
└─ SinglePlayer.jsx
   ├─ Step 1: Resolve via fetchMediaInfo() → /api/v1/play/ + /api/v1/info/
   │
   └─ Step 2: Dispatch by format field
      ├─ video / dash_video → VideoPlayer
      ├─ audio → AudioPlayer
      ├─ singalong → SingalongScroller
      ├─ readalong → ReadalongScroller
      ├─ readable_paged → PagedReader
      ├─ readable_flow → FlowReader
      ├─ app → PlayableAppShell
      └─ image → ImageDisplay
```

All renderers implement the **Playable Contract** (see content-model.md), which means the queue controller doesn't need to know what format is being rendered — it just passes `advance`, `clear`, `shader`, `volume` and receives `onPlaybackMetrics` back.

### Playable Format Registry

The format→component mapping lives in `__capabilities/playback/browser/player/lib/registry.js`, not in SinglePlayer. To add a new playable content type:

1. Create the renderer component implementing the Playable Contract (see below)
2. Add it to `__capabilities/playback/browser/player/renderers/`
3. Import and register it in `__capabilities/playback/browser/player/lib/registry.js`
4. No changes needed in SinglePlayer

**Registry API:**

| Export | Purpose |
|--------|---------|
| `getRenderer(format)` | Returns the component for a content format, or `null` |
| `isMediaFormat(format)` | Returns `true` for video/audio/dash_video |
| `getRegisteredFormats()` | Returns array of registered format names |

**For non-media renderers** (apps, future slideshow/pageturner), use the `usePlayableLifecycle` hook from `__capabilities/playback/browser/player/hooks/usePlayableLifecycle.js` to handle startup signal, metadata reporting, and media access registration in one call instead of manual `useEffect` wiring.

### Queue Controller

The `useQueueController` hook manages queue state independently of renderers:

- **Queue initialization** from various input shapes (direct array, content ID, playlist reference); a fetched queue starts at its `startIndex` (see "Order and `startIndex`")
- **Advancement** (forward/backward, continuous/non-continuous)
- **Shader management** (visual overlay modes)
- **Shuffle state**

The queue controller is format-agnostic. It manages the queue array and provides lifecycle callbacks. Each item renders via whichever component matches its `format`.

---

## The Playable Contract

Every renderer of playable content implements the Playable Contract. This is the interface between the Player/queue system and the component that renders content.

### Inbound Props (Player → Renderer)

| Prop | Type | Purpose |
|------|------|---------|
| `advance` | `() => void` | Advance to next queue item |
| `clear` | `() => void` | Stop and exit playback |
| `shader` | `string` | Current visual shader |
| `volume` | `number` | Playback volume (0-1) |
| `playbackRate` | `number` | Speed multiplier |
| `seekToIntentSeconds` | `number \| null` | External seek request |
| `onSeekRequestConsumed` | `() => void` | Acknowledge seek applied |

### Outbound Callbacks (Renderer → Player)

| Callback | Type | Purpose |
|----------|------|---------|
| `onPlaybackMetrics` | `(metrics) => void` | Report playback state |
| `onRegisterMediaAccess` | `(accessors) => void` | Register media element for resilience |
| `onResolvedMeta` | `(meta) => void` | Report resolved metadata |

### Implementations

| Renderer | Format(s) | Media Element | Contract Status |
|----------|-----------|---------------|----------------|
| VideoPlayer | video, dash_video | `<video>` / `<dash-video>` | Full (via useCommonMediaController) |
| AudioPlayer | audio | `<audio>` | Full (via useCommonMediaController) |
| SingalongScroller | singalong | `<audio>` (embedded) | Full (via ContentScroller → useMediaReporter) |
| ReadalongScroller | readalong | `<audio>` (embedded, optional) | Full (via ContentScroller → useMediaReporter) |
| PlayableAppShell | app | None (app-defined) | Via `usePlayableLifecycle` hook — delegates to AppContainer |

Note: `onResolvedMeta` is called at the SinglePlayer level after content resolution, not by individual renderers. (`onStartupSignal` was removed 2026-07-09 — it had been a no-op since the January resilience gutting; startup detection is owned by `useMediaResilience`'s deadline + progress signals.)

### DASH Video Playback (`dash_video`)

DASH video uses the `<dash-video>` web component (from `dash-video-element`), which wraps dash.js's `MediaPlayer` and renders an inner `<video>` element inside its shadow DOM.

**Architecture:**

```
<dash-video src="/api/v1/stream/plex:<ratingKey>">
  #shadow-root
    <video>  ← inner element, accessed via containerRef.shadowRoot.querySelector('video')
```

- `containerRef` → the `<dash-video>` custom element
- `getMediaEl()` → the inner `<video>` from shadow DOM
- `containerRef.api` → the dash.js `MediaPlayer` instance

**DASH resume and the Plex offset model:**

The stream URL includes `?offset=<seconds>` to tell Plex where to start transcoding. However, Plex's MPD still declares the **full video timeline** (0 to total duration). Segments before the offset are empty/0-byte because Plex only transcoded from the offset forward.

This means the client **must** seek to the offset position after the manifest loads. Without this seek, dash.js starts at segment 0 and receives empty data, causing stalls.

**Seek strategy (in `useCommonMediaController.js`):**

1. The controller determines the seek target from `startTime` (prop) or extracts `offset` from the stream URL as a fallback
2. Seek is applied at the earliest reliable point: `loadedmetadata` event, `timeupdate` fallback, or immediately if `readyState >= 1`
3. The seek uses `container.api.seek()` (dash.js API) when available, falling back to `mediaEl.currentTime`

```
startTime (prop) > 0  →  seek to startTime
startTime = 0, URL has ?offset=N  →  seek to N (extracted from URL)
no offset  →  play from beginning
```

**Why `container.api.seek()` instead of `mediaEl.currentTime`:**

Setting `currentTime` directly on the inner `<video>` during initialization bypasses dash.js's SourceBuffer management. This can corrupt the audio buffer — dash.js abandons in-flight segments, flushes the audio SourceBuffer, and enters an inconsistent state where downloaded segments never append. Using `container.api.seek()` routes through dash.js's internal buffer management for correct flush + re-init.

**Resilience recovery seek:**

When the resilience system triggers recovery (hard reset or remount), it computes a seek offset from the fallback chain: `targetTimeSeconds || lastProgressSeconds || currentSeconds || initialStart || 0`. The `initialStart` ensures the original resume position is preserved even if the video never progressed past its initial load.

**Cleanup on unmount (`dashCleanup.js`):**

The `<dash-video>` element has no `destroy()` method. On unmount, `cleanupDashElement()` must:
1. Call `el.api.destroy()` to release the dash.js MediaPlayer (owns the MediaSource/SourceBuffers)
2. Pause the inner `<video>`, revoke any blob URL, and call `removeAttribute('src') + load()` (W3C resource release pattern)

Without explicit cleanup, orphaned SourceBuffers from rapid remount cycles accumulate — Firefox has lower SourceBuffer quotas than Chrome and hits ceilings faster.

### Future Extension: Intra-Item Stepping

The current Playable Contract handles **inter-item** advancement only: `advance()` moves to the next queue item. Some content types (slideshow, pageturner, presentation) need **intra-item** stepping — advancing within a single queue item (next slide, next page).

**Planned approach:** Follow the `onRegisterMediaAccess` pattern. A steppable renderer would register step accessors:

```javascript
onRegisterStepAccess({
  step: (direction) => { /* +1 next, -1 prev */ },
  totalSteps: 20,
  currentStep: 3
})
```

Player would use this to:
- Route arrow keys to the step function instead of seek
- Display step progress (e.g., "3 / 20") in the seek bar area

**Key design decisions:**
- **Renderer-driven, not queue-driven** — the queue controller stays unaware of intra-item state. Stepping is a UI concern between the user, the player chrome, and the renderer.
- **Optional capability** — renderers that don't register step access behave exactly as today. No changes to existing renderers.
- **`usePlayableLifecycle` extension** — when built, add a `stepAccess` parameter alongside the existing `mediaAccess` parameter.

**Not yet implemented.** Build this when the first steppable renderer (Slideshow) is created.

### PlayableAppShell

The new renderer for `app` format content. Wraps interactive apps (webcam, gratitude, family-selector, etc.) with the Playable Contract.

**How it works:**
1. Receives resolved play info: `{ format: 'app', appId: 'webcam', appParam: null }`
2. Loads the app component via `appRegistry.getApp(appId)`
3. Wraps the app with Playable Contract callbacks
4. App calls `advance()` when done (timer, user action, or event)
5. App optionally reports progress via `onPlaybackMetrics`

**App-specific contract extensions:**
- Apps receive `advance()` to self-terminate
- Apps receive `pause()` / `resume()` for external lifecycle control
- Apps without inherent progress report 0% until they call `advance()` (then 100%)
- Apps with timed behavior can report progress: `onPlaybackMetrics({ seconds: 15, duration: 30 })`

---

## Paged documents

A page-based document (a magazine, a comic, a scanned book) is a `readable_paged` item. `PagedReader` draws it. Starter Library books keep their own reviewed-page view. Every other source is drawn by `renderers/paged/DocumentReader.jsx` from a page manifest.

### Page manifest

The play answer names `manifestUrl`. The manifest is one shape for every source, checked by `shared/contracts/reading/pageManifest.mjs` on the server before it is sent and in the browser before it is drawn:

```json
{
  "title": "August 2010",
  "series": "Example Magazine",
  "cover": "/api/v1/proxy/komga/api/v1/books/<bookId>/thumbnail",
  "contents": [{ "title": "Tail Power", "page": 17 }],
  "totalPages": 128,
  "readingDirection": "ltr",
  "pages": [
    { "index": 1, "url": "/api/v1/proxy/komga/page/<bookId>/1",
      "thumbnail": "/api/v1/proxy/komga/page/<bookId>/1?w=300", "width": 3200, "height": 4810,
      "label": "Page 1", "description": "Scanned page 1 of 128" }
  ],
  "credits": []
}
```

`index` runs from 1 with no gaps and `pages.length` equals `totalPages`. Every `url` is a path under `/api/v1/` on this server. `width` and `height` are optional; a page wider than tall is treated as a spread. `series`, `cover`, `contents` and `thumbnail` are optional too. `contents` is in page order; for Komga it is the articles of the issue's contents file whose page has been verified. A source gives a manifest by implementing `getPageManifest(id)` on its adapter and naming `manifestUrl` on its items; `GET /api/v1/content/manifest/:source/*` serves it.

### Page images

A page `url` takes `?w=<pixels>`. The reader asks for the width a page is drawn at, times the device pixel ratio and the zoom. For Komga the proxy snaps that up to 300, 800, 1200, 1800 or 2600 and keeps the result on disk; with no `w`, or above 2600, it sends the original. Pages are drawn one at a time, and two screens asking for the same size share one drawing. A page past the end is a 404. At 300 the picture is Komga's own thumbnail, asked for two at a time: it takes about two seconds each and stalls when asked for dozens.

Once the page on screen has arrived the reader loads the next three and the one before, and keeps them in the page, drawn but hidden. A turn only shows them. After that it asks for the thumbnails one at a time, nearest first, so the grid is ready by the time it is opened.

### Layout

`paged/pageLayout.js` decides what is on screen from the reader's own box, not the window:

- A box at least 1.2 times wider than tall shows two pages side by side. Any other box shows one.
- With two columns the cover stands alone, a spread stands alone, and pairing starts again after a spread.
- A right-to-left book draws a pair reversed, and Left and Right swap meaning.
- A controller can force `single` or `double`, or return to `auto`.

### Heading and all pages

Words and buttons are not drawn over the page. They go in the empty space around it:

| Empty space | Heading (cover, issue, article) | Buttons and page number |
| --- | --- | --- |
| Bars beside the page, 56 pixels or more each | Left bar, when it is 120 pixels or more | A column in the right bar |
| Bands above and below, 80 pixels or more each | Band above, always there | A row in the band below |
| None, or zoomed in | None | The page shrinks to make room for a row, and grows back |

The buttons are icons. They come when the mouse moves, or at a tap, and go after a few seconds without input. Turning a page does not bring them. On a touch screen they show when the document opens, and Close is among them, so the screen draws no media bar over the page (`frontend/src/lib/ui/ownControls.js`). A document that does not load keeps that bar. A thin line at the foot shows how far through the issue the page is.

`paged/PageBrowser.jsx` shows every page as a grid, divided into the articles, with the contents beside it. It opens at the page being read. Arrows move, `[` and `]` go from article to article, Enter opens, and Escape or G goes back.

### Zoom, fit and pan

`paged/pageView.js` holds the view: `fit` (`page` or `width`), `zoom` (1, 1.5, 2, 3, 4) and a pan clamped to how far the picture overflows the box. A page turn keeps the zoom and starts at the top of the new page.

| Input | Does |
| --- | --- |
| Right, Left | Pan when there is room that way, else turn the page |
| Down, Up | Pan; at the foot or head of the page, turn to the next or previous |
| PageDown, Space | Next page |
| PageUp, Shift+Space | Previous page |
| Home, End | First and last page |
| `]`, `[` | Next article; start of this article, then the one before |
| G, T, Enter | All pages and contents |
| `+`, `-`, `0` | Zoom in, out, reset |
| W | Fit to width, or to the page |
| D | One page or two |
| `?` | List the shortcuts |
| Escape | Close the grid or the list, else the document |
| Scroll wheel, two-finger scroll | Turn one page for each click or flick (`paged/wheelTurns.js`). When zoomed, pan; a new scroll at the edge turns the page |
| Swipe | Turn the page |
| Drag | Pan when zoomed |
| Pinch, Ctrl-scroll | Zoom |

The number pad does the same (`paged/readerKey.js`): 4 and 6 are Left and Right, 8 and 2 Up and Down, 7 and 9 the articles, 1 and 3 the first and last page, 5 or Enter opens the grid and picks a page in it, `/` is Escape, `*` is W and `.` lists the shortcuts. On a screen whose pad is programmed, its own keys win while a page is showing.

A far screen is a household screen without touch, whatever its page is scaled to and unless its app says somebody sits at it (`window.__DAYSIDE_NEAR`, the Mac app), or any browser with a box at least 1600 pixels wide and no mouse and no touch. There the reader works for four arrows and two buttons. The first zoom in from a pair shows one page as wide as the screen, from its top; the last zoom out, or Fit to page, returns to the pair. A page at full width is reported as the zoom it amounts to, so a remote can offer the way out. Down reads to the foot of the page and then starts the next one at its top, and Up is the reverse. It has no buttons, as it is worked from somewhere else. For a few seconds after each turn the heading and the page number show in the empty space, if there is any; between turns there is only the page.

All of them go through the reader's one `control(command)` function, which takes the reading commands of `shared/contracts/media/reading.mjs`. A remote controller sends the same commands.

### Opening at an article

The `play` object can carry `page` and `range`:

```js
{ contentId: 'komga:<bookId>', page: 125, range: [125, 128] }
```

The reader opens at `page`; with none, at the saved place; with none, at the start of `range`; else at page 1. Each is clamped to the book. The whole document stays pageable. Inside `range` a screen reader hears "Article page 2 of 4 · Page 126 of 128"; the number shown is "126 / 128".

### Saved place

The place is a page number in the progress store: `POST /api/v1/content/progress/:source/*` with `seconds` as the page and `duration` as the page count. The reader saves once the pages stop turning for a second, and on close. Nothing is saved until a page is turned, so opening an article does not move a place kept elsewhere in the issue. A shared screen may save a place too. The play answer returns the place as `resume_position` for any page short of the last; the seconds rules for films and audio do not apply to pages.

## Ebooks

An ebook is a `readable_flow` item, opened by `FlowReader`. The play answer names the file (`contentUrl`). For an EPUB the browser fetches it whole, unpacks it and lays it out (`renderers/flow/`). There is no EPUB package. A PDF is read as pages (below). An ebook in another kind of file (`metadata.fileFormat`: mobi, azw3) says so in words, and the Library gives it no Read button.

- **Pages.** A page is 1,000 letters of text, not counting spaces, and a chapter starts a new one. It is the same on every screen and at every text size, so a place saved on a phone opens on a television. A screen may hold two pages, and a page may last two screens. Places are saved, sent to remotes and shown as they are for paged documents.
- **Progress stays on the station.** Audiobookshelf's progress is in seconds, so an ebook's page is never synced to it.
- **Layout.** One column on a tall or narrow box, two on a wide one. Text is laid out small and drawn larger, so every size in a book grows alike. The reader sets the colours and the column; the rest is the book's own styles. A book with pages of a set size (`pre-paginated`) is fitted whole.
- **Safety.** A chapter is shown in a sandboxed frame that may run no scripts and load nothing from the network. Its pictures and fonts come from the file. The frame hears no keys or touches: the reader takes them all, and follows links within the book.
- **PDF.** `PdfReader` makes a page manifest from the file with `pdfjs-dist`, fetched the first time one is opened, and `DocumentReader` reads it like a magazine; its pages and small pictures are drawn in the browser as they are wanted. Up to 40 MB the file is fetched whole. A larger one is read in parts, four at a time, unless opening it (its contents included) takes more than 24 of them, as a scan does: Audiobookshelf spends a quarter of a second on each request, so the whole file is quicker, up to 400 MB. Contents that only name picture files, or every single page, are left out.
- **Remote.** A PDF takes every reading command, an EPUB all but `fit`; there `zoom` is the text size, kept per browser.

## play vs open

| Action | Wrapper | Queue? | Contract? | Use case |
|--------|---------|--------|-----------|----------|
| `play: { contentId: 'app:webcam' }` | PlayableAppShell | Yes | Playable Contract | App in a queue, auto-advances |
| `open: 'webcam'` | AppContainer | No | ESC only | Standalone app, manual dismiss |

Same app component. Different lifecycle wrapper. An app doesn't need to know which wrapper it's in — PlayableAppShell and AppContainer both pass appropriate callbacks.

---

## Composite Playback

Composite playback layers a visual track and an audio track into a coordinated presentation.

### Track Types

**Visual track** (what you see):
- App components: screensaver, clock, blackout, art-frame
- Media: image carousel, video

**Audio track** (what you hear):
- Any playable audio content
- Managed by a nested Player instance with isolated session

### Coordination

- Visual advances can be timed, synced to audio markers, or manual
- Each track gets an isolated playback session
- Overlays (loading, paused) coordinated via CompositeControllerContext

### Specifying Composite Playback

```
?play=app:screensaver,plex-main:99    # screensaver visual + plex audio
?play=plex:12345&overlay=plex:99      # video + audio overlay
```

### Which saved spots resume

A play resumes from the saved spot only when it is a real place someone stopped,
not a peek at the opening: the spot and the time actually watched must both reach
3 minutes (or a tenth of the item's length, when that is shorter, so a song or
short clip still resumes). Otherwise the play starts from the top. Watch time is
checked only when the record has it. The rule is
`__capabilities/playback/server/domain/services/isResumeWorthy.mjs`, applied by
`PlayResponseService` (direct plays, and the provenance scene's `startSec`) and
`QueueService` (queue items).

### Start position URL params (`goto` / `start`)

```
?play=plex:12345&start=0      # from the top, ignoring the saved resume
?play=plex:12345&goto=1830    # straight to 30:30 (review / QA)
```

`goto=<seconds>` and its alias `start=<seconds>` start playback at that absolute
time and suppress the saved resume (Plex `viewOffset` / `resume_position`), so
the resilience layer cannot reassert it. Read once from the page URL by
`__capabilities/playback/browser/player-support/reviewParams.js`
(`parseStartParam`); a non-negative number is required, and `goto` wins when
both are given. Because it is a page-URL param it applies to every video the
page mounts until the URL changes. `parseAutoplayParams` treats both as
pass-through keys, so neither is ever mistaken for content.

---

## Display API

**Route**: `GET /api/v1/display/:source/*`

Returns a visual representation of a content item (thumbnail, poster art, cover image). Used by menu grids, queue previews, and anywhere an item needs a visual.

### Resolution Order

1. `adapter.getThumbnailUrl(localId)` — dedicated thumbnail method
2. `adapter.getItem(compoundId)` → `item.thumbnail || item.imageUrl` — fallback from item metadata
3. **Placeholder SVG** — generated fallback when no image exists

### Placeholder SVG Fallback

Non-displayable content (programs, playlists, config lists) typically has no thumbnail. Instead of returning a 404, the display endpoint generates a lightweight SVG with:

- Dark background (`#1a1a1a`)
- Color-coded type badge (source-specific colors: talk=green, scripture=brown, hymn=purple, plex=gold, etc.)
- Item title (from `getItem()`, falling back to the raw localId)

The SVG is returned with `Content-Type: image/svg+xml` and renders natively in `<img>` tags. This means menu items and list views always have a visual — no broken image icons.

**Utility**: `__backend/src/4_api/v1/utils/placeholderSvg.mjs`

---

## Ambient Audio

Readalong content types (talks, scriptures) support ambient background audio — soft music layered under the main narration.

### How It Works

1. The collection manifest declares `ambient: true`
2. The frontend (ReadalongScroller) generates a random track from 115 numbered ambient MP3s
3. The ambient track plays at 10% of the main audio volume
4. Ambient audio fades in after a delay and fades out when playback ends

### Configuration

- **Track pool**: `/media/audio/ambient/001.mp3` through `/media/audio/ambient/115.mp3`
- **Volume**: Always 10% of the main volume (`mainVolume * 0.1`)
- **Fade**: `fadeInDelay: 750ms`, `fadeOutStep: 0.01`, `fadeOutInterval: 400ms`
- **Eligible types**: Determined by the collection manifest's `ambient: true` setting. The backend returns an `ambientUrl` field in the Play API response when ambient audio is enabled.

## Presentation contract and the intro slot

An app can dress the shared video player without changing it. It installs a contract once, before the first player renders, through `configurePlaybackPresentation` (`__capabilities/playback/browser/presentation.mjs`). The Library app installs one in `__app_modules/media/media-library/browser/playback.mjs`; apps that install nothing get the plain player.

| Hook | Called with | Returns |
|---|---|---|
| `useVideoPresentation` | `{ media, isPlex, getMediaEl, introStage }` | `{ overlay }` drawn over the video (Media: content-filter chrome) |
| `subscribeLoadingSuppression` / `getLoadingSuppression` | — | a store; while true the spinner hides (Media: the content filter's skip card) |
| `useVideoIntro` (optional) | `{ media, isPlex }` | `null`, or an intro `{ status: 'pending' \| 'ready' \| 'none', minHoldMs, render(stage), startSec?, resumeOk?, holdRequest? }`; `startSec` is where a play of the title would start (0 = the top), `null` when unknown; `resumeOk` lets a resume open with the intro; `holdRequest: true` holds the play request (no play-info fetch) while the title's source is still being prepared; `abandon: true` gives the title up (the Player calls `advance()` once); `frame` (optional, below) |

**The intro slot.** An intro is a scene that *is* the loading screen. The app decides what it shows and its minimum hold; the player (`player/hooks/useIntroGate.js`) owns all timing:

| Stage | What happens | Spinner |
|---|---|---|
| `off` | no intro: none, a resume (start past 5 s), a recovery remount, the film rolled past 1 s first (`late`), or a video that never produced a frame (`cover-timeout`) | normal |
| `waiting` | intro still deciding | held back for up to 1.5 s (`INTRO_WAIT_COVER_MS`), then normal |
| `covering` | scene drawn; video loading; `minHoldMs` running | hidden, unless it has something to say |
| `holding` | video reached its first frame before the hold ended; the player holds it paused on that frame | hidden, unless it has something to say |
| `playing` | hold over and video playing; the scene plays out its own exit | normal |

- **Any video title is offered to the intro.** `SinglePlayer` calls the hook for every video content id, with `isPlex` saying whether it is a Plex rating key; the installed app's hook answers `null` for titles it has no scene for.
- **An intro can hold the play request** (`holdRequest`). While it is true and play info has not arrived, `SinglePlayer` fetches nothing; the fetch runs as soon as the intro lets go. The scene covers the wait from the request (with `startSec: 0` and `status: 'ready'`, the early cover). The gate's hold counts from when the scene went up, so a long hold does not lengthen the opening, and the cover ceiling (`minHoldMs + 20 s`) starts when the video mounts. Used by the share intro (`__docs/reference/core/share.md`): the source is a video still being fetched.
- **An intro can abandon the title** (`abandon`). When it turns true before play info arrives, `SinglePlayer` calls `advance()` once for that content id (log `intro-abandoned`), as for an item that will not play. Used by the share intro after it has shown a failed or lost share.
- **The scene starts from the play request.** `SinglePlayer` owns the intro (`player/hooks/useIntroHost.js`) and draws `.player-intro-layer`, so the scene can cover the play-info fetch that comes before `VideoPlayer` mounts, and stays one mounted element through the handoff. Before `VideoPlayer`'s gate has a say, the host covers early only when the intro is `ready` and the start is known to be inside 5 s: an explicit start on the request (`?goto`, a segment start, `seconds`, `resume: false`), else the intro's `startSec`. A null start never covers early (a resume would flash a logo), and neither does a recovery remount. The gate's hold counts from when the scene first went up (`coverStartedAt`), so the early cover does not lengthen it. The first final stage the gate reports (`off`, `playing`) is kept for the title. While the intro is `pending`, the host holds the spinner back for 1.5 s from the request. A `VideoPlayer` rendered outside `SinglePlayer` calls `useVideoIntro` and draws the layer itself, as before. Once play info says audio or an image, the host asks for no intro.
- **Start.** The gate's start is the larger of the requested start (`?goto`, a segment start, or `media.seconds`) and the resume target a remount carries (`resilienceBridge.seekToIntentSeconds`). Past 5 s it is a resume: `off`. A recovery remount (`remountDiagnostics` set, not an owner operation) is always `off`, so a stream that recovers mid-film never brings the scene back. If the first frame turns out to be past 5 s anyway (a remembered position), the gate goes `off` without pausing.
- **A resume the intro allows** (`resumeOk`) is covered at the resume point: "too far in" (`late`, `resumed-elsewhere`) is measured from there.
- **A restart replays it.** Once the gate is final, a seek from 60 s or later (`RESTART_FROM_SEC`) to within 2 s of the top (`RESTART_TO_SEC`) re-arms it as a fresh run from 0 (`intro.replay`); `onReplay` tells `SinglePlayer`'s host to drop its kept decision. Not after a recovery remount or a `cover-timeout`.
- **Waiting is bounded.** While the intro decides, the gate watches the element; once the film is playing past 1 s (`INTRO_LATE_SEC`) the gate goes `off` (`late`). An answer that arrives before that still covers: the gate pauses the frame and holds it as usual.
- **Covering is bounded.** If the video has not produced a frame `minHoldMs + 20 s` (`INTRO_COVER_CEILING_MS`) after covering began, the gate goes `off` (warn, `reason: 'cover-timeout'`) and the normal spinner and recovery take over.
- A held video is resumed when the hold ends; if it never reports `playing`, the gate moves on after 2.5 s. A reset (new title, withdrawn intro) resumes a held element only if it is still in the document; an unmount never resumes it. The hold's pause and play are tagged `intro-hold` (`lib/playbackToggleSource.js`) in `playback.paused`/`resumed`.
- **Recovery stays on top.** The scene is drawn inside `.player-intro-layer` (`z-index: var(--player-layer-intro, 39)`), below the loading layer (`--player-layer-loading`, 40), so anything the loading overlay draws paints over the opaque scene. While the intro covers, `PlayerOverlayLoading` hides only the *plain* spinner: exhausted/held recovery (Retry, Quality, Skip), the source-healing notice ("Fixing this video…") with its Skip, and the link notice all still render. `PlayerOverlayPaused` draws no pause scrim while the intro covers (unless stalled): on the video path the hold reads as a viewer pause, and it is deliberately not reclassified as a system pause, which would arm the stall ladder against it.
- **The cover flag is page-global.** `player-support/introCover.js` is a module singleton (the host in `SinglePlayer`, the gate in `VideoPlayer` and the overlays mounted by `Player`/`SinglePlayer` share no props path). The host and the gate each hold their own claim (`setIntroCovering(on, owner)`); the cover is on while either does. Two players mounted at once share it: one covering intro hides the plain spinner of the other.
- **The contract is page-global too.** Any player on a page that loaded the installing app's entry gets its intro (Media's entry is loaded by Fitness, Piano and School as well). The app's own policy is the guard: for provenance, the server-side `kinds: [movie]`.
- `introStage` is passed back to `useVideoPresentation`, so the app can sequence its own chrome after the intro (Media holds the content filter's bumper from the first `playing` render until the scene's field has dissolved).
- **The frame slot** (`intro.frame`, optional): `{ inset: boolean, coversLoading?: boolean, provisional?: { progress: number | null } | null, backdrop?: node, chrome?: node }`. `SinglePlayer` draws `backdrop` in `.player-frame-backdrop` BEFORE the renderer (it paints below it) and `chrome` in `.player-frame-chrome` after it (`z-index: var(--player-layer-frame, 30)`, below the intro and loading layers), from the play request on, so a frame can stay up while a remount fetches play info. It passes `frameInset` to `VideoPlayer`: `true` adds `video-player--framed video-player--inset` (transparent player background; the video box and CRT canvas `transform: scale(calc(1 - 2 * var(--player-frame-inset)))`, `--player-frame-inset: 0.25` on `.player`), `false` keeps `video-player--framed` only (the inset grows back over `--player-frame-grow` with `--ds-motion-easing`), `null` none. `coversLoading: true` claims the intro cover (owner `frame`): the plain spinner stays down. `provisional` says the playing source stands in for a better one being prepared: `SinglePlayer` reports `{ contentId, progress }` through `onProvisional` (null when it ends), the Player answers it from `getProvisional()`, and the session bridge publishes it for a share as `currentItem.share.upgrade`. An intro with only a frame answers `status: 'none'` (the gate goes `off`; nothing in the intro layer). The inset is `--player-frame-inset: 0.25` (the picture at half the width) and the grow `--player-frame-grow` (twice `--ds-motion-reveal`). Used by the share intro's provisional frame (`__docs/reference/core/share.md`, Quickstart).
- **A media handoff** (`player-support/mediaHandoff.js`): a seamless source swap without reloading. An app stages a second, hidden, muted `<video>` in the Player's shell (`stageHandoffElement(playingElement)`: the `.player` root, which a SinglePlayer remount keeps; styled `.player-handoff-element`, `--visible`, `--inset`), brings it in sync itself, shows it, then offers it (`offerMediaHandoff(url, element)`) and re-adopts the item. The next `VideoPlayer` mount whose `mediaUrl` names the same resource (path compared, origin and query ignored; not DASH or HLS) takes it (`takeMediaHandoff`) instead of rendering a `<video>`: it moves the node into a `.video-element-host` in its box (a media element moved within the document keeps playing), binds it as its media element, counts it display-ready, and wraps `beginMountedPlaybackOperation` so the adopt's renderer operation targets the element's own `currentTime` (`useCommonMediaController` `beginMountedPlaybackOperation(token, { targetSeconds })`). Only the mount's first element: a hard reset (a new `elementKey`) renders a fresh `<video>`. Unmounting disposes it; an offer nobody takes is disposed after 10 s. Log: `media-handoff.taken`. Used by the share's seamless stream-to-file swap.
- Logs: component `intro-host`, event `intro.early-cover` (`knownStartSec`); component `intro-gate`, events `intro.covering` (`earlyMs`: how long the host had already covered), `intro.holding`, `intro.playing` (`by`, `waitedMs`), `intro.off` (`reason`: `none`, `resume`, `late`, `resumed-elsewhere`, `cover-timeout`), `intro.resume-refused`.

The Library app's intro is the provenance bumper: see `__docs/reference/media/provenance.md`.
