# Content Navigation

Content navigation covers how users discover, browse, and search for content. This document describes the APIs for traversing content hierarchies and the frontend components that present them.

---

## API Surface

### List API — Browse Container Contents

**Route**: `GET /api/v1/list/:source/*`

Returns the children of a container item. The source adapter's `getList()` method is called.

**Request**:
```
GET /api/v1/list/plex/12345
GET /api/v1/list/singalong/hymn        # a songbook
```

**Response**:
```json
{
  "source": "plex",
  "path": "12345",
  "title": "TV Shows",
  "items": [
    {
      "id": "plex:67890",
      "title": "The Office",
      "type": "show",
      "itemType": "container",
      "thumbnail": "/api/v1/display/plex/67890",
      "capabilities": ["listable", "queueable"]
    }
  ]
}
```

#### A playlist or a season is one card

Without a modifier, a container whose `info.type` is `playlist` or `season` answers one item, itself, and not what it holds:

```json
{
  "info": { "type": "playlist" },
  "total": 1,
  "items": [
    {
      "id": "plex:450234",
      "title": "Sample Playlist",
      "label": "Sample Playlist",
      "itemType": "container",
      "type": "show",
      "sourceType": "playlist",
      "childCount": 3,
      "thumbnail": "/p.jpg",
      "image": "/p.jpg",
      "list": { "contentId": "plex:450234", "plex": 450234 },
      "queue": { "contentId": "plex:450234", "plex": 450234 }
    }
  ]
}
```

- `type` is `show` so that a grid of shows can draw it. `sourceType` (`playlist` or `season`) says what it is. The item's `id` is the container's own, so choosing the card opens the container.
- A playlist has no `rating`. A season has its own.
- The card says nothing about who may open it. Each app checks that where the item is opened.
- `/expand` answers the items themselves, in the container's order, without `sourceType`. `take` and `skip` page them. Ask for it wherever a person picks one item: the content picker and the Library's queue both do.
- A queue (`/api/v1/queue/<id>`) never sees the card. It starts from the same order and puts videos that were already watched last. Songs keep their place.

`FitnessMenu` puts a card with `sourceType: "playlist"` before every show. It reads `/api/v1/fitness/menu/:id`, which has its own [scope rules](../fitness/content-scope.md) and does not make cards.

**Proposal, not built.** `type: "show"` on something that is no show is only for drawing. A later version can say that in a field of its own, `"presentation": { "version": 1, "as": "card", "of": "playlist" }`, sent beside `type` and `sourceType`. Readers would move to it one at a time, and `type` would become the container's own kind only when none reads the old pair. A menu that loses its tile is the sign to go back.

**Modifiers** (appended to path):
- `/expand` — the items of a playlist or season instead of its card
- `/playable` — flatten to playable leaves only (calls `resolvePlayables()`)
- `/shuffle` — randomize item order
- `/recent_on_top` — sort by menu interaction history

**Query parameters**:
- `take=N` — limit number of results
- `skip=N` — offset for pagination

### Siblings API — Peer Navigation

**Route**: `GET /api/v1/siblings/:source/*`

Given a content ID, returns the item's siblings (items at the same level in the hierarchy) and parent info. Used by content pickers and admin UI for contextual navigation.

**Request**:
```
GET /api/v1/siblings/plex/67890
```

**Response**:
```json
{
  "parent": { "id": "plex:12345", "title": "TV Shows", "source": "plex" },
  "items": [
    { "id": "plex:67890", "title": "The Office", "type": "show" },
    { "id": "plex:67891", "title": "Parks and Rec", "type": "show" }
  ],
  "referenceIndex": 0,
  "pagination": {},
  "ancestors": []
}
```

The answer is a window of 21 items with the asked one in the middle. `?offset=` and `?limit=` page it. `referenceIndex` is
the asked item's place in the window.

A songbook's song carries `metadata.recording` as in the list answers ([content sources](content-sources.md)).

### Search API — Cross-Source Discovery

**Route**: `GET /api/v1/content/query/search`

Searches every registered source that can be searched.

**Request**:
```
GET /api/v1/content/query/search?text=office&take=20
```

**Response**:
```json
{
  "items": [
    {
      "id": "plex:67890",
      "title": "The Office",
      "source": "plex",
      "type": "show",
      "thumbnail": "..."
    }
  ]
}
```

**Streaming variant**: `GET /api/v1/content/query/search/stream` — returns results via Server-Sent Events as each source adapter responds, allowing progressive display. The order of the leading rows is described in [How search results are ordered](../media/search-ranking.md).

### Content ID Resolution

All navigation APIs take ids as [ContentIdResolver](content-id-resolver.md) reads them. These name the same song:

```
GET /api/v1/info/singalong/hymn/198
GET /api/v1/info/hymn/198              # through the alias
```

---

## Config Lists

Config lists are YAML files in `data/content/lists/` whose items name content from other sources. Their format and an example are in [Content configuration](content-configuration.md#lists).

### List Types

| Type | Purpose | Selection Strategy |
|------|---------|-------------------|
| **menu** | Static navigation hierarchy | None — browse and select manually |
| **watchlist** | Ordered playlists with progress tracking | Watch state filtering, priority sorting |
| **program** | Scheduled content sequences | Time-based, strategy-driven selection |

An item's action (`play`, `queue`, `list`, `open`, `display`, `launch`) says what happens when it is chosen.

#### Watchlists

The fields of a watchlist, and how an item is picked, are in [Watchlists](content-watchlists.md).

**Finished entries move on.** When an entry's next-up pick is a restart (every episode of a container watched — PlexAdapter marks it `restarted: true`), the watchlist drops it while any other entry still has something new, so a played-out course or series never replays ahead of the next one.

**Course watchlists** (`watchlists/courses.yml`) list courses (Plex seasons) in the order they should be taken, with `metadata.pool` naming a show to draw new courses from. The nightly `course-sequence` job (system `jobs.yml`) marks a course `watched: true` / `completed: <date>` once every episode is watched or skipped, and when fewer than two unfinished courses remain it appends a random untouched season of the pool with `auto_picked: <date>` — visible, and swappable, before it starts. See `CourseSequenceService`.

#### Skips count as decisions

The play/log heartbeat carries no skip reason, so a skip is inferred per screen (`playback/server/domain/services/skipInference.mjs`, applied in `RecordPlaybackProgress`): a screen that reports a different item within 2 min of an unfinished one, and never reports the old one again for 30 s, has skipped it. The old item's progress gets `skipped: true` / `skippedAt` (`play.skip.inferred`). Every next-up choice — `QueueService.isWatched`, Plex next-up categorization, watchlist next-up — treats a skipped item as done, so whatever the viewer rejects stops winning the in-progress pick. Playing it again clears the flag (`play.skip.cleared`). Never a skip: a natural end, a screen going quiet (TV off), a late return, or two players on one screen alternating heartbeats (a pending skip is cancelled when the old item reports again).

#### Programs

A program plays its slots in order. Each slot names content from any source: a clip, a query, a watchlist, a show, a talk or
an app.

**Slot options.** A single-pick slot (play, not queue) takes one next-up item per run. `strategy: <name>` picks through `ItemSelectionService` instead; `shuffle: true` on a single-pick slot means `strategy: rotation` (shuffle without repeats until the pool is exhausted). `days:` (`Weekdays`, `Weekend`, `M•W•F`, …) limits the slot to those days.

**Order is a decision.** Programs are often abandoned before they end, so slots near the bottom rarely air (the office program's 12th slot played zero times in 27 days). Put what must be watched near the top.

---

## Frontend Navigation

### MenuStack

The `MenuStack` component manages a stack-based navigation model. Each stack entry has a type that determines which component renders it.

```
Stack: [
  { type: 'menu', props: { contentId: 'menu:fhe' } },          # depth 0: root menu
  { type: 'menu', props: { contentId: 'plex:67890' } },        # depth 1: browsed into Movies
  { type: 'player', props: { play: { contentId: '...' } } }    # depth 2: playing a movie
]
```

| Stack Type | Component | Purpose |
|-----------|-----------|---------|
| `menu` | TVMenu | Browse a container's children |
| `plex-menu`, `show-view`, `season-view` | PlexMenuRouter and its views | Shows and seasons |
| `player` | Player | Media playback |
| `composite` | Player (composite mode) | Multi-track playback |
| `app` | AppContainer | Interactive app |
| `display` | Displayer | Static image display |
| `launch`, `android-launch` | Launch cards | An emulator game, or an [Android app](android-app-launch.md) |
| `participant-*` | Participant hosts | [Participant launch](participant-launch.md) |

### Selection Flow

When a user selects an item in a menu, the item's action determines the next stack entry:

```
Item action     → Stack push
─────────────────────────────
play / queue    → { type: 'player', props: { play/queue: ... } }
list            → { type: 'menu', props: { list: ... } }
open            → { type: 'app', props: { open: ... } }
display         → { type: 'display', props: { display: ... } }
```

### Content picker

`ContentCombobox` (`__capabilities/content-catalog/browser/combobox/`) is used in Admin wherever a content id is chosen. It
searches by the streaming search route, opens containers by the List API and shows the neighbours of the current choice by
the Siblings API. Saved queries appear in it like other containers.

### Opening content from an address

A screen's address may say what to open (`frontend/src/lib/parseAutoplayParams.js`):

```
?play=hymn:198              play one item
?queue=plex:67890           play a container's items
?list=menu:fhe              browse a menu
?display=canvas:<path>      show a picture
?open=webcam                open an app
```

`?launch=` starts a game, and `?play-next=` and `?play-now=` change a running queue. The ids are read like any
other content id.
