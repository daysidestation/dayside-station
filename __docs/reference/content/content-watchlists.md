# Content Watchlists

Watchlists are ordered content playlists with **watch-state awareness**, **scheduling windows**, and **priority-based selection**. They are one of three config list types (alongside menus and programs). The key differentiator: watchlists automatically determine "next up" by combining scheduling, priority, and progress tracking.

---

## Data Storage

Watchlist YAML files live at:

```
data/content/lists/watchlists/{name}.yml
```

Each file is either a **bare array** of items or an **object** with `title`, `items`, and optional `sections`.

---

## YAML Format

An item names its content in one of two ways: `input`, as in menus and programs, or `src` with `media_key`, which reads as
`{src}:{media_key}`. Admin saves `input` for the items it edits.

```yaml
# data/content/lists/watchlists/study.yml
- label: Chapter 1
  input: readalong:scripture/dc/rex/37707
  program: Example Program
  priority: High
  wait_until: '2025-01-12'
  skip_after: '2025-01-26'
  uid: 11111111-1111-4111-8111-111111111111
- label: Generosity
  src: plex
  media_key: '10005'
  priority: Medium
  summary: Chapter 42
  uid: 22222222-2222-4222-8222-222222222222
```

---

## Per-Item Fields

| Field | Type | Purpose |
|-------|------|---------|
| `input` | string | Content id |
| `src`, `media_key` | string | The two halves of a content id, instead of `input` |
| `label` / `title` | string | Display name. When both exist, `label` is the admin-authored display override and `title` is the underlying/fallback title. |
| `program` | string | Grouping label for display (e.g., a course name) |
| `priority` | string | Selection priority: `urgent`, `high` (alias: `High`), `medium` (alias: `Medium`), `low` |
| `wait_until` | date string | Item is invisible before this date |
| `skip_after` | date string | Auto-skip if still unwatched by this date |
| `watched` | boolean | Explicitly marked as watched |
| `progress` | number | Completion percentage (0–100) |
| `hold` | boolean | Temporarily excluded from selection |
| `days` | string/array | Day-of-week restriction (e.g., `'Weekdays'`, `'M•W•F'`, `['Monday', 'F']`; all words in [queries](queries.md#items-to-play)). Programs apply it to their slots; playing a watchlist does not |
| `uid` | UUID string | Stable identity for watch-state memory lookup |
| `summary` | string | Supplementary text (e.g., scripture reference) |
| `shuffle` | boolean | Randomize playback order when this item is a container |
| `continuous` | boolean | Auto-advance through items without stopping |
| `playbackrate` | number | Playback speed multiplier |
| `fixed_order` | boolean | Item keeps its position (not affected by reordering logic) |
| `active` | boolean | Whether item is currently active/enabled |

### Scheduling Window

The `wait_until` and `skip_after` fields create a **visibility window**. This is the core mechanism for curriculum-aligned watchlists with a weekly reading:

```
                 wait_until          skip_after
                    │                    │
  ─── invisible ────┼──── eligible ──────┼──── auto-skipped ───
                    │                    │
```

Items outside their window are filtered out during selection. Items approaching their `skip_after` deadline (within 8 days) are automatically promoted to `urgent` priority.

---

## Sections

Watchlists support **sections** for grouping items within a single file. Sections support cascading field inheritance: list-level metadata → section defaults → item overrides.

```yaml
title: Scripture Study
sections:
  - title: Weekly reading
    priority: High
    items:
      - label: Chapter 1
        input: readalong:scripture/dc/rex/37707
  - title: Supplemental
    priority: Medium
    items:
      - label: Generosity
        src: plex
        media_key: '10005'
```

### Inheritable Fields

These fields cascade from list → section → item (via `applyCascade()` in `listConfigCodec.mjs`):

`priority`, `hold`, `watched`, `skip_after`, `wait_until`, `playbackrate`, `continuous`, `shuffle`, `days`, `applySchedule`, `active`, `fixed_order`

---

## Selection Logic: ItemSelectionService

When a watchlist is played (not browsed), `ItemSelectionService` determines which item to surface. The watchlist strategy is a composable pipeline:

```
All items → Filter → Urgency Promotion → Sort → Pick → (Fallback if empty)
```

### Watchlist Strategy

```javascript
watchlist: {
  filter: ['skipAfter', 'waitUntil', 'hold', 'watched', 'days'],
  sort: 'priority',
  pick: 'first'
}
```

### Filter Pipeline

Filters are applied in sequence. Each removes items that don't meet a criterion:

| Filter | Removes Items Where... |
|--------|----------------------|
| `skipAfter` | Current date is past `skip_after` |
| `waitUntil` | Current date is before `wait_until` (with 2-day lookahead) |
| `hold` | `hold` is `true` |
| `watched` | `watched` is `true` or `progress` >= 90% |
| `days` | Current day-of-week doesn't match `days` restriction |

### Urgency Promotion

Before filtering, items with `skip_after` within **8 days** of the current date are automatically promoted to `urgent` priority. This ensures time-sensitive content surfaces before it expires.

### Priority Sort

After filtering, items are sorted by priority. Lower number = surfaces first:

| Priority | Order |
|----------|-------|
| `in_progress` | 0 (highest — items partially watched) |
| `urgent` | 1 (approaching deadline or manually flagged) |
| `high` | 2 |
| `medium` | 3 (default if no priority set) |
| `low` | 4 |

For `in_progress` items with equal priority, higher `percent` completion sorts first (resume what you're closest to finishing).

### Pick

The watchlist strategy uses `pick: 'first'` — after filtering and sorting, the **single top item** is returned as "next up."

### Fallback Cascade

When all items are filtered out (everything watched, on hold, or outside its window), the `allowFallback` option progressively relaxes filters in this order until at least one item is available:

1. Remove `skipAfter` filter (show expired items)
2. Remove `hold` filter (show held items)
3. Remove `watched` filter (show already-watched items)
4. Remove `waitUntil` filter (show future items)

This ensures a watchlist **always has something to play** rather than returning empty.

Playing any container through `/api/v1/play` — a watchlist, a Plex season or show,
an album — always uses the cascade. A container whose every item is finished
therefore starts again at its first item instead of answering 404 "No playable items
in container", while a container with anything unfinished still starts at the next
unwatched item, because the cascade only relaxes a filter that has emptied the list.

---

## Backend Architecture

### Adapter: ListAdapter

`ListAdapter` (`__capabilities/content-catalog/server/adapters/providers/list/ListAdapter.mjs`) handles the `watchlist:` content ID prefix.

**Resolution flow for `watchlist:study`:**

1. Parse compound ID → `(prefix=watchlist, name=study)`
2. Load YAML file from `data/content/lists/watchlists/study.yml`
3. Normalize via `normalizeListConfig()` → canonical `{ title, sections: [{ items }] }` format
4. Build `Item` objects for each entry via `_buildListItems()`:
   - Normalize `src:media_key` → `contentId`
   - Enrich with **live watch state** from `MediaProgressMemory` (percent, playhead, lastPlayed)
   - Compute **effective priority** (demote watched items, promote approaching-deadline items)
   - Attach scheduling metadata (hold, skipAfter, waitUntil) to item metadata
   - Construct action objects (play, queue, list) for the frontend

### List file format: listConfigCodec.mjs

`__capabilities/content-catalog/server/domain/utils/listConfigCodec.mjs`

| Function | Purpose |
|----------|---------|
| `normalizeListConfig(raw)` | Accepts bare array, `{ items }`, or `{ sections }` — produces canonical `{ title, sections }` |
| `normalizeListItem(item)` | Translates `input` + `action`, or `src` + `media_key`, → an action key such as `{ play: { contentId } }` |
| `applyCascade(config)` | Resolves field inheritance: list metadata → section → item |
| `extractContentId(item)` | Pulls content ID from any action key format |
| `serializeListConfig(config)` | Converts back to YAML-ready object for persistence |
| `denormalizeItem(item)` | Converts action-key format back to `input` + `action` for storage |

### Domain: QueueService

`QueueService` (`__capabilities/content-catalog/server/domain/services/QueueService.mjs`) provides the low-level filter and sort primitives:

| Method | What It Does |
|--------|-------------|
| `sortByPriority(items)` | Sort by priority order, in_progress items by percent desc |
| `filterBySkipAfter(items, now)` | Remove items past their skip_after deadline |
| `filterByWaitUntil(items, now)` | Remove items before their wait_until date (2-day lookahead) |
| `filterByHold(items)` | Remove items with `hold: true` |
| `filterByWatched(items)` | Remove items with `watched: true` or percent >= 90% |
| `filterByDayOfWeek(items, now)` | Remove items not scheduled for today |
| `applyUrgency(items, now)` | Promote items within 8 days of skip_after to `urgent` |

### Application: ListManagementService

`ListManagementService` (`__capabilities/content-catalog/server/application/services/ListManagementService.mjs`) provides CRUD operations for the admin UI:

| Method | Purpose |
|--------|---------|
| `listByType('watchlists', hid)` | List all watchlist files |
| `getList(type, name, hid)` | Load watchlist with denormalized items |
| `createList`, `deleteList` | Create or delete the file |
| `addItem(type, name, hid, item, sectionIndex)` | Add an item |
| `updateItem(type, name, hid, index, updates, sectionIndex)`, `deleteItem` | Change or remove an item |
| `moveItem`, `swapItems`, `replaceContents` | Reorder items |
| `addSection`, `updateSection`, `splitSection`, `reorderSections`, `deleteSection` | Section management |
| `updateSettings` | List-level metadata (title, description, image) |
| `watchlistDocument` | The whole watchlist as one document, for the watchlist editor |

Persistence is handled by `YamlListDatastore` (`__capabilities/content-catalog/server/adapters/persistence/YamlListDatastore.mjs`), implementing the `IListStore` port.

---

## API Routes

### Content API (read/play)

| Route | Purpose |
|-------|---------|
| `GET /api/v1/list/watchlist/{name}` | Browse watchlist items with watch state |
| `GET /api/v1/list/watchlist/{name}/playable` | Resolve to playable leaves |
| `GET /api/v1/list/watchlist/{name}/recent_on_top` | Sort by most-recently-selected |

The list router enriches items with watch state via `ContentQueryService.enrichWithWatchState()`, mapping domain fields to API contract names (`percent` → `watchProgress`, `playhead` → `watchSeconds`).

### Admin API (CRUD)

| Route | Method | Purpose |
|-------|--------|---------|
| `/api/v1/admin/content/lists/watchlists` | GET | List all watchlists |
| `/api/v1/admin/content/lists/watchlists` | POST | Create new watchlist |
| `/api/v1/admin/content/lists/watchlists/{name}` | GET | Load with sections + items |
| `/api/v1/admin/content/lists/watchlists/{name}` | PUT | Replace/reorder items |
| `/api/v1/admin/content/lists/watchlists/{name}` | DELETE | Delete watchlist |
| `/api/v1/admin/content/lists/watchlists/{name}/items` | POST | Add item |
| `/api/v1/admin/content/lists/watchlists/{name}/items/{index}` | PUT | Update item |
| `/api/v1/admin/content/lists/watchlists/{name}/items/{index}` | DELETE | Delete item |
| `/api/v1/admin/content/lists/watchlists/{name}/items/move`, `/items/swap` | PUT | Move an item, or swap two |
| `/api/v1/admin/content/lists/watchlists/{name}/document` | GET, PUT | The watchlist as one document; POST `/document/preview` shows what a change would play |
| `/api/v1/admin/content/lists/watchlists/{name}/sections` | POST | Add section |
| `/api/v1/admin/content/lists/watchlists/{name}/sections/{index}` | PUT/DELETE | Update/delete section |
| `/api/v1/admin/content/lists/watchlists/{name}/sections/reorder` | PUT | Reorder sections |
| `/api/v1/admin/content/lists/watchlists/{name}/sections/split` | POST | Split section at index |
| `/api/v1/admin/content/lists/watchlists/{name}/settings` | PUT | Update list metadata |

---

## Frontend

### Admin UI

`ListsFolder` (`__capabilities/content-catalog/browser/admin/ListsFolder.jsx`) provides the admin editing interface:

- Drag-and-drop reordering via `@dnd-kit`
- Section collapsing, splitting, adding, deleting, reordering
- Per-item inline editing
- **Progress column** — shown only for `watchlists` type: the household's saved place in each item, read from `GET /api/v1/list/watchlist/{name}` (`useSavedProgress`). A `progress` written in the list itself wins. Display only; it is never saved into the list
- Content metadata preloading for each item's content ID

CRUD operations come from the `useAdminLists` hook (`frontend/src/hooks/admin/useAdminLists.js`).

---

## Watchlists in Programs

Watchlists are frequently referenced as items within **programs** (time-sequenced content). When a program encounters a `watchlist:` item:

1. `ListAdapter` sorts the watchlist's items by priority and drops those on hold, finished or outside their dates.
2. It takes one item: the one in progress, else the first not yet watched, else the first.
3. That item plays in the slot, and the program goes on to the next slot.

This creates a "daily pick" pattern — each time the program runs, the watchlist surfaces its highest-priority eligible item.

---

## Content ID Patterns in Watchlists

Watchlist items reference content via compound IDs ([ContentIdResolver](content-id-resolver.md)):

| Pattern | Source | Example |
|---------|--------|---------|
| `plex:{ratingKey}` | Plex media | `plex:10005` |
| `readalong:scripture/{volume}/{version}/{verseId}` | Scripture read-along | `readalong:scripture/dc/rex/37707` |
| `watchlist:{name}` | Nested watchlist (acts as "next up" selector) | `watchlist:study` |
| `talk:{conference}` | Conference talk collection | `talk:ldsgc` |
| `singalong:{collection}/{id}` | Hymn/song | `singalong:hymn/198` |

---

## Key Files

| File | Layer | Purpose |
|------|-------|---------|
| `__capabilities/content-catalog/server/adapters/providers/list/ListAdapter.mjs` | Adapter | Content resolution, watch-state enrichment |
| `__capabilities/content-catalog/server/domain/utils/listConfigCodec.mjs` | Domain | YAML format normalization, cascade inheritance |
| `__capabilities/content-catalog/server/adapters/persistence/YamlListDatastore.mjs` | Adapter | YAML file read/write persistence |
| `__capabilities/content-catalog/server/domain/services/ItemSelectionService.mjs` | Domain | Strategy-based item selection pipeline |
| `__capabilities/content-catalog/server/domain/services/QueueService.mjs` | Domain | Filter/sort primitives (priority, watched, dates) |
| `__capabilities/content-catalog/server/application/services/ListManagementService.mjs` | Application | Admin CRUD orchestration |
| `__capabilities/content-catalog/server/api/list.mjs` | API | List/watchlist HTTP endpoints |
| `__capabilities/content-catalog/server/api/admin/content.mjs` | API | Admin CRUD HTTP endpoints |
| `__capabilities/content-catalog/browser/admin/ListsFolder.jsx` | Frontend | Admin watchlist editor |
| `frontend/src/hooks/admin/useAdminLists.js` | Frontend | Admin CRUD hook |


### Menu playback start defaults

A menu can give every direct Play/Queue launch a start policy through its metadata:

```yaml
metadata:
  resume: false
  seconds: 0
```

These options reach the existing player start contract: ignore saved resume progress
and begin at zero. They do not erase watch history or change launches from other
menus. Explicit action options override item-level fields, which override these
menu defaults. Item `resume` and `seconds` fields survive configuration
normalization and serialization. Open/Display actions are unaffected.
