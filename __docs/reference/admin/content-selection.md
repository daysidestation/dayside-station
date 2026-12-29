# Content Selection

When creating list items (playlists, watchlists, workout queues), admins specify content via the `input` field. Content lives across multiple sources - Plex libraries, local media, Immich photos, YouTube, etc. Each uses standardized `source:localId` format.

In the list editor, open **List actions** for settings that apply to the whole list. Each named section has its own actions menu and expand or collapse button. Pressing Escape returns focus to the menu button. The compact controls use the shared 44px touch target on coarse pointers. [Design-system reference](../frontend/design-system.md)

Search results keep their original section and row positions. Editing or duplicating a result acts on its original section. **Split Below** starts the new section after that row in the full list, including items hidden by the search. If a saved change needs a fresh snapshot, the list offers a read-only Retry.

Deleting and undoing a list item restores its scheduling dates and original position. Undo uses the insertion index returned by the list service, so intervening edits do not make it move a neighboring row. The service accepts the Admin field names and stores the codec's canonical schedule fields, so later reads retain the same values.

Editing a list item sends changed fields, including values reset to their defaults. New items continue to omit default values.

Clearing an existing item image sends an explicit null to remove its override; an untouched missing image remains omitted.

The list service maps Admin playback aliases to the codec's canonical `fixed_order` and `playbackrate` fields; shader remains a canonical field. Adds, edits, and fresh reads use that same mapping.

Watchlist item metadata such as `hold`, `priority`, `progress`, and `watched` survives Admin saves even when a legacy watchlist row is normalized to the current input/action form.

Per-item playback controls are limited to settings consumed by list playback; the unsupported per-item Loop option is not exposed.

Duplicating a list item gives the copy a distinct “(copy)” label while preserving its content and settings.

The item editor's **Section** choice saves the selected destination. When a move succeeds but its field update fails, retrying resolves the item by its stable UID in the refreshed list. Cross-section edits without a stable UID are blocked to prevent writes to the wrong positional row.

The list editor checks whether the selected item supports its row’s action. Rows looking up the same item share pending capability and alternate reads. A confirmed mismatch can suggest another ID for the same content. A failed capability read shows nothing on the row, and a failed alternate read leaves the confirmed mismatch without a suggestion. Changing the row’s item or action retires an obsolete suggestion.

## Content ID Format

All content references follow `source:localId`:

| Source | Example | Description |
|--------|---------|-------------|
| `plex` | `plex:12345` | Plex library item by rating key |
| `media` | `media:workouts/hiit.mp4` | Local media file by path |
| `immich` | `immich:abc-123` | Immich photo/video by asset ID |
| `youtube` | `youtube:dQw4w9WgXcQ` | YouTube video by ID |
| `query` | `query:dailynews` | Reference to saved query (see Mode 4) |

### How an id resolves

`ContentIdResolver` (`__capabilities/content-catalog/server/application/ContentIdResolver.mjs`) tries these in order and takes the first that answers:

1. The prefix is a registered source: `plex:12345`.
2. A source registered the prefix: the adapter's own prefixes, some with a path added.
3. The prefix is a system alias: `hymn:166` becomes `singalong:hymn/166`.
4. No colon: the name of a menu, program or watchlist (any letter case), else a `media` path.
5. The prefix is a household alias: `music:` becomes the id it names.
6. Nothing after the colon: the prefix is read as a bare list name (`fhe:`).

Aliases are household configuration, in `household/media/content-prefixes.yml`.

The search box reads typed text differently. Text such as `plex:12345` is looked up directly. Other text is also tested against the id patterns each source declares: digits read as a Plex rating key, and a UUID as an Immich asset. A bare number is a Plex id only there; as an item's `input`, write `plex:12345`.

## Four Modes of Content Selection

### Mode 1: Direct Input

Type the exact `source:id` when you already know it.

**When to use:** You have the ID from another source (API, URL, previous list).

**Flow:** Paste or type directly into input field.

**Cardinality:** 1:1 - One input, one item.

---

### Mode 2: Browse

Navigate content hierarchically without search.

**When to use:**
- Start from current item and find siblings
- Navigate to parent container
- Drill into nested content (Show → Season → Episode)

**Flow:**
1. Open dropdown (initializes to current item's parent if value exists)
2. Navigate using breadcrumbs and container drill-down
3. Select target item

**Cardinality:** 1:1 - Navigation yields one selected item.

**Example scenarios:**
- Editing a list item, want to switch to adjacent episode
- Browsing a Plex library structure
- Finding a track within an album

---

### Mode 3: Search

Keyword lookup to locate a specific item.

**When to use:** You know what you're looking for but not the exact ID.

**Flow:**
1. Type keywords (minimum 2 characters)
2. Results appear from all content sources
3. Select the matching item

**Cardinality:** 1:1 - Keywords locate one item to select.

**API:** `GET /api/v1/content/query/search/stream` sends each source's results as they arrive. `GET /api/v1/content/query/search` is the fallback and answers once.

---

### Mode 4: Saved query

Define criteria that resolve to multiple items each time the list loads. Queries work today and are written by hand in YAML. There is no query builder in Admin.

**When to use:**
- Content should refresh automatically (daily news, recent photos)
- Selection criteria matter more than specific items
- Building dynamic playlists

**Cardinality:** 1:n - One query definition yields multiple items.

**Query storage:** `content/lists/queries/{name}.yml` in the data directory for the household, and `users/{username}/config/queries/` for one person

**Example query definition (`dailynews.yml`):**
```yaml
type: freshvideo
sources:
  - news/world_az
  - news/cnn
```

**Reference in list item:** `query:dailynews`

**Distinction from Search:**
- Search: keyword → find → select one specific ID
- Query: criteria → dynamic container resolved each time list loads

---

## UI Component

`ContentCombobox` (exported by `__capabilities/content-catalog/browser/picker.mjs`) supports Modes 2 and 3:

- Debounced search (300ms) for Mode 3
- Breadcrumb navigation for Mode 2
- Container drill-down with type-aware icons
- Sibling context when opening with existing value

Mode 1 bypasses the combobox entirely (direct text input).

Mode 4 has no picker: type the `query:` id.

---

## Content Types

The system recognizes these content types for container detection:

| Type | Container? |
|------|------------|
| `show`, `season`, `artist`, `album`, `collection`, `playlist`, `watchlist`, `container`, `series`, `channel`, `conference`, `query`, `menu`, `program`, `console` | yes |
| `movie`, `episode`, `video`, `track`, `audio`, `photo`, `image`, `book`, `talk` | no |

The list and the icons are in `__capabilities/content-catalog/browser/admin/contentDisplaysUtils.jsx`. An item that says it is a container is one, whatever its type.

Containers can be browsed into; leaf items are selectable.
