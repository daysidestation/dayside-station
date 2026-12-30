# Content Progress

Content progress covers how the system tracks what users have watched, listened to, or interacted with. This data drives resume positions, watch state indicators, and intelligent content selection.

---

## MediaProgress Entity

Each interaction with playable content produces a progress record:

```json
{
  "contentId": "plex:12345",
  "source": "plex",
  "localId": "12345",
  "percent": 45,
  "playhead": 594,
  "duration": 1320,
  "lastPlayed": "2026-02-08T20:30:00Z",
  "playCount": 2,
  "watchTime": 610,
  "completedAt": null
}
```

### Key Fields

| Field | Type | Description |
|-------|------|-------------|
| `contentId` | string | Full compound content ID |
| `percent` | number (0-100) | Completion percentage |
| `playhead` | number (seconds) | Last known position |
| `duration` | number (seconds) | Total content duration |
| `lastPlayed` | ISO timestamp | When the content was last accessed |
| `playCount` | number | How many times the content has been played |
| `watchTime` | number (seconds) | Time spent playing it |
| `completedAt` | ISO timestamp | When it was first finished, or `null` |
| `lastCompletedAt` | ISO timestamp | When it was last finished; absent on records from before 2026-12-30 |

### Per-screen spots

Beside the single playhead every record may carry a spot per screen, and the
screen that last reported:

```yaml
plex:12345:
  playhead: 720            # legacy single playhead = the latest report, any screen
  duration: 7200
  percent: 10
  completedAt: null
  spots:
    'fleet:livingroom-tv': { playhead: 4800, duration: 7200, percent: 67, lastPlayed: '2026-10-01 21:00:00' }
    'browser:c74fee96a6134c13': { playhead: 720, duration: 7200, percent: 10, lastPlayed: '2026-10-02 08:00:00' }
  lastDevice: 'browser:c74fee96a6134c13'
```

- Keys are `X-Dayside-Device` ids (`frontend/src/lib/deviceIdentity.js`):
  `fleet:<devices.yml key>` (must be declared) for a rendered screen,
  `browser:<token>` for any other browser. `ephemeral:` ids and the
  User-Agent fallback never key a spot. The reserved key `legacy` holds an
  open pre-spots playhead until a screen plays past it.
- `watchTime`/`playCount` deltas are measured against the reporting screen's
  own spot.
- Every existing reader keeps reading `playhead`/`percent`/`completedAt`; the
  spot fields are additive. A play's start also looks at the spots:
  [Which saved spots resume](content-playback.md#which-saved-spots-resume).
- Writers that do not know about spots (bookmarks, `UpdateContentProgress`,
  remote sync) rebuild the entity without them; `YamlMediaProgressMemory`
  carries the stored `spots`/`lastDevice` over (undefined = untouched). An
  explicit `spots: {}` / `lastDevice: null` (mark watched/unwatched) clears
  them; a record with an empty spots map is judged by its single playhead.
- Unfinished / finished rules for a spot: `__capabilities/playback/server/domain/services/mediaSpots.mjs`
  (≥ 5 min or ≥ 5% to count as unfinished; finished at the default rule —
  see [Default Classifier](#default-classifier)).

### Stored files and failed writes

One YAML file per namespace holds the records of many items, so a save rewrites the whole file.

- A save reads the file strictly first. A file that is not there starts a new namespace. A file that is there but is
  not valid YAML, or is not a mapping of items, stops the save with `PROGRESS_NAMESPACE_CORRUPT`: the file keeps its
  bytes and the play report fails. No remote sync, media-server session or ledger entry follows a failed save.
- Readers for display list a corrupt namespace as empty and log the reason. They never make a later save succeed.
- A save builds a new document and the in-memory copy changes only after the write lands. After a write that could not
  commit, memory and disk still agree.
- Dropbox "conflicted copy" files beside a namespace are never read as a namespace.

To recover a corrupt namespace: copy the file aside, fix it by hand or restore the last good version from the data
folder's history, then play something from that library. Do not delete it to reset it.

### Rows from before the canonical field names

Old rows may use `seconds`, `mediaDuration` and `time` in place of `playhead`, `duration` and `lastPlayed`. They read
as real progress. The canonical field wins whenever it is present, zero included. Reading changes nothing on disk. The
first save that replaces such a row copies the namespace file to `<name>.yml.pre-canonical.bak` once, then writes the
row with canonical names; `spots` and `lastDevice` carry over. Other old rows in the file stay as they are until they
are next saved.

### Watched / unwatched marks

`MarkContentWatched` (`POST /api/v1/media/household/watched`) writes the same
completion state playback writes: watched = playhead at duration, percent
100, `completedAt` kept or stamped; unwatched = playhead 0, percent 0,
`completedAt` and `lastCompletedAt` cleared (the one deliberate exception to "never cleared").
Both close every screen's spot and clear `lastDevice`. Every namespace holding
the item is updated; remote-synced sources receive the mark at once. An id
whose source the catalog cannot resolve is refused. Fitness reads the same
`completedAt` — see `__docs/reference/fitness/fitness-system-architecture.md`.

---

## Classifiers

Classifiers determine when content transitions between states (unwatched, in-progress, watched). Different content types may use different thresholds.

### Default Classifier

| Condition | State |
|-----------|-------|
| `percent === 0` | unwatched |
| `0 < percent < 90` | in-progress |
| `percent >= 90` | watched |

This is "movie mode": 90% played, no cap on what is left, read as "the credits
have started" (credits run ~4-10% of a modern feature). It is `DEFAULT_RULE` /
`isWatchComplete` in `shared/contracts/media/watchCompletion.mjs`. A natural
end always counts as watched.

### Per-library rule (`watch_completion`)

A percentage scales with length. The last 10% of a 30-minute class is a
cooldown; the last 10% of a 5-hour racing longplay is half an hour of riding.
So a library can replace the default in the household media config
(`household/media/config.yml`):

```yaml
watch_completion:
  default:                 # every library not listed
    min_percent: 90
  libraries:
    plex/14_fitness:       # key = progress namespace (plex/<sectionId>_<slug>)
      min_watch_sec: 30    # too little recorded watch time never counts
      tiers:               # first tier whose max_duration_sec fits wins
        - max_duration_sec: 2700
          min_percent: 50
        - min_percent: 95
          max_remaining_sec: 300
```

- The key is the item's progress namespace, already resolved on every write and
  read. A tier inherits the entry-level fields; the last tier must have no
  `max_duration_sec` (catch-all) and bounds must ascend.
- With no known duration the cap is skipped and the last tier applies.
- `min_watch_sec` is a weak floor: recorded watch time includes forward seeks.
- Missing or malformed config falls back to the coded default. A bad library
  entry is dropped (that library uses the default) with a
  `media.watch_completion.rule_invalid` warn; the rest still load. A config read
  that throws logs `media.watch_completion.read_failed` once per outage.
- Config is re-read on every judgement, so a household config reload takes
  effect without a restart.
- Two composition roots compile the rule (play/log's and the Fitness playable
  module's), so a bad entry's `media.watch_completion.rule_invalid` warn
  appears twice per config change.

**Where the library rule applies:** the `completedAt` stamp in
`RecordPlaybackProgress` (`play/log`), the media-server scrobble gate, and
Fitness show checkmarks (`FitnessPlayableService`, which also serves Piano and
School courses — those live in the Lectures library and get the default).

**Where only the default applies:** `MediaProgress.isWatched`, per-screen
spots (`mediaSpots`), the queue skip and remote progress sync. These do not
carry the namespace, so a Fitness longplay at 94% may still read as finished in
the household Media list.

A client's `status: 'completed'` on `play/log` is a claim, not a verdict. It
scrobbles the item on the media server (marking it watched there and clearing
the server's resume point) only when the library rule agrees; otherwise the
backend logs `play.log.completed_claim_rejected`. Browsers do not judge
completion themselves: the Fitness player reports `completed` only on a
natural end.

---

## Persistence

Progress data is persisted through multiple layers:

### Source-Level Progress

Some sources maintain their own progress tracking:
- **Plex**: Tracks watch state natively; synced bidirectionally
- **Audiobookshelf**: Tracks listening position natively

### Application-Level Progress

DaysideStation maintains its own progress records for:
- Cross-source consistency (unified watch state regardless of source)
- Sources that don't track progress natively (filesystem, singalong)
- Household-level aggregation

### Storage Path Override

Some adapters store progress under a path different from their source name. For example, the readalong adapter has `source: 'readalong'` but stores scripture progress under the `'scriptures'` storage path (configured via `storagePaths` in `content-prefixes.yml`).

When building PlayableItems, adapters set `storagePath` on items that use non-default storage. `QueueService.resolveQueue()` reads both the source's own files (`listSourceProgress`) and the files a `storagePath` names (`listProgress`).

---

## Watch State Enrichment

When listing content (via the List API), items can be enriched with watch state data. This happens at the application layer — adapters return raw items, the application layer enriches.

```
Source adapter returns items
        │
        ▼
ContentQueryService.enrichWithWatchState(items, source)
        │
        ▼
Items now include: percent, playhead, duration, watchTime, lastPlayed, completedAt, watched
```

Enriched fields are mapped to the API response contract:

| Domain Field | API Response Field |
|-------------|-------------------|
| `percent` | `watchProgress` |
| `playhead` | `watchSeconds` |
| `lastPlayed` | `watchedDate` / `lastPlayed` |

---

## ItemSelectionService

The ItemSelectionService uses progress data to intelligently select content from lists. It provides composable strategies for filtering and sorting.

### Named Strategies

Each strategy defines a `filter`, `sort`, and `pick` behavior:

| Strategy | Filter | Sort | Pick | Use Case |
|----------|--------|------|------|----------|
| **watchlist** | skip and wait dates, hold, watched, days | priority | first | Watchlists |
| **program** | skip and wait dates, hold, days | source order | all | Programs |
| **sequential** | watched | source order | first | Conferences and readings: the next one in order |
| **binge** | watched | source order | all | Everything not yet watched |
| **album** | none | track order | all | Albums |
| **playlist** | none | source order | all | Playlists |
| **discovery** | none | random | first | Any item |
| **chronological** | none | date, oldest first | all | Results by person or time |
| **slideshow** | none | random | all | Pictures |
| **freshvideo** | watched | date, newest first | first | Downloaded news |
| **rotation** | watched, or served in the last 14 days | random | first | Shuffle without repeats. When all are used, the least recently played |

### Pipeline

The selection pipeline composes multiple stages:

```
All items
  → Filter (by watch state, scheduling rules, hold/skip flags)
  → Sort (by strategy)
  → Pick (first N items)
  → Fallback (if pipeline produces no results, relax filters)
  → Enrich (add watch state to selected items)
```

### Container Type Inference

When the Play API resolves a container, `ContentQueryService` asks the source for its type (`getContainerType(id)`). A source
without that method counts as `watchlist`. The first matching rule picks the strategy:

| Signal | Strategy |
|---------------|-------------------|
| Type `watchlist` or `folder` | watchlist |
| Type `program` | program |
| Type `sequential` or `conference` | sequential |
| Type `freshvideo`, `album`, `playlist` | the strategy of that name |
| A query by person or time | chronological |
| A query by text | discovery |
| The `display` action | slideshow |
| None of these | discovery |

A request or a program slot may name a strategy itself.

### Usage Contexts

| Context | Typical Strategy |
|---------|-----------------|
| Watchlist "next up" | watchlist |
| Conference talks | sequential (skip watched, source order) |
| Program slot | Its `strategy:`, else in progress, then first unwatched |
| Queue building | Ordered by source, filtered by unwatched |
| Search results | Relevance-based, no watch state filtering |

---

## Progress for Non-Media Formats

### Singalong / Readalong

Progress is tracked by completion (did the user reach the end?). The scroller reports progress as the recording plays.

### Apps (PlayableAppShell)

An app in a queue reports no progress. Closing it ends the item.

---

## Progress Logging

### API

**Route**: `POST /api/v1/play/log`

Logs a progress update from the frontend. The screen is identified by the
`X-Dayside-Device` header (sent by every `DaysideAPI` call) or an explicit
body `deviceId`; with one, the heartbeat also updates that screen's spot and
feeds the per-screen play ledger (see
[media-app-technical.md §2.4](../media/media-app-technical.md)). An optional
body `origin` says how the playback started. Without a device the write is the
legacy single-playhead write.

```json
{
  "type": "plex",
  "assetId": "plex:12345",
  "title": "Example episode",
  "percent": 45,
  "seconds": 594
}
```

`type`, `assetId` and `percent` are required. A report under 10 seconds is refused, unless the item is 90% done.

### When the Player reports

Every 10 seconds while playing, on a pause, at the end, and when the item is left. Leaving an item before 10 seconds saves
nothing, unless it was 90% done.
