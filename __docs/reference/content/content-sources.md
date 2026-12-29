# Content Sources

Sources are the providers of content in DaysideStation. This document covers drivers, the adapter contract, instance configuration, and how to add new sources.

---

## Drivers vs Source Instances

A **driver** is a protocol-level adapter that knows how to communicate with a specific kind of backend. A **source instance** is a named, configured connection that uses a driver.

```
Driver: plex (knows how to talk to Plex API)
  └─ Instance: plex-main   (host: 192.0.2.10, default: true)
  └─ Instance: plex-kids   (host: 192.0.2.11)

Driver: filesystem (knows how to read local files)
  └─ Instance: home-videos      (path: /mnt/media/videos)
  └─ Instance: hymn-library     (path: /data/content/singalong/hymn, content_format: singalong)
  └─ Instance: scriptures       (path: /data/content/readalong/scripture, content_format: readalong)
  └─ Instance: my-karaoke       (path: /data/content/singalong/karaoke, content_format: singalong)
```

Code is written against **drivers**. Configuration defines **source instances**.

**Not everything under `data/content/` is a content source.** The piano
[exercise bank](../piano/exercise-bank.md) lives at `data/content/music/` but is
read by its own adapter (`YamlExerciseBank`) and served on the piano router at
`/api/v1/piano/bank` — it is never registered as a source instance and does not
appear through the content API. The distinction is real rather than historical:
a bank seed expands into instances that are computed on request and never exist
as files, which is not a shape the filesystem driver's item model can express.

A single driver can return items of different content formats. The filesystem driver serving MP4 files returns `video` format; serving YAML+audio directories with `content_format: singalong` returns `singalong` format. The driver inspects the content structure and reports the appropriate format.

---

## Adapter Contract

Every driver implements a standard interface. Not every method is required — drivers declare which capabilities they support.

### Required

Validated by `IContentSource.mjs`:

| Method | Purpose |
|--------|---------|
| `getItem(localId)` | Return metadata for a single item (title, thumbnail, mediaType, capabilities) |
| `getList(localId)` | Return children of a container |
| `resolvePlayables(localId)` | Flatten a container to an ordered list of playable leaves |
| `resolveSiblings(compoundId)` | Return peer items + parent info for navigation |

### Optional (capability-based, not validated)

| Method | Capability | Purpose |
|--------|-----------|---------|
| `search(query)` | `searchable` | Return items matching a text query. Receives `query.tier` (1=fast, 2=full) — see Search Tiers |
| `getThumbnail(localId)` | `displayable` | Return an image/thumbnail for the item |
| `getCapabilities(localId)` | — | Return the list of capabilities for a specific item |
| `getContainerType(id)` | — | Return a container type string for selection strategy inference (see Content Progress) |
| `getStoragePath(id)` | — | Return a persistence key for watch state storage |
| `progressIdentity` (getter) | — | The name progress is filed under when there is no `getStoragePath`, and the first part of a per-library key. It is stored with people's history: when `source` is renamed, keep the old value here |
| `progressByLibrary` (getter) | — | `true` when progress is filed per library (`plex/<section>_<slug>`), so a caller may read all of a source's libraries at once |
| `resolveFilePath(localId)`, `localIdForFilePath(path)` | — | The absolute path behind an id, and the id for a path. Used to find other ids for the same file. Both answer null for anything outside the source's root, and a path mapped to an id maps back to the same file |
| `getSearchCapabilities()` | `searchable` | Report supported search filters and query mappings. `explicitOnly: true` keeps the source out of unscoped searches: it answers only a search with `source=` naming it (YouTube, which searches the outside world through Piped) |
| `directIdPatterns` (getter) | — | `[{ pattern: RegExp, toId: (match) => 'source:id', priority? }]`: unprefixed text that is unambiguously one of this source's ids. Search looks such text up directly (via `getItem`) and leads with the hit, while the text search still runs. Plex declares `/^\d{2,}$/` (rating keys; 2-digit floor because search rejects text under 2 characters), Immich declares UUIDs. Candidates not yet declared (no adapter with an unambiguous id and get-by-id): YouTube 11-character ids. YouTube text search (`source=youtube`) goes through Piped `/search?filter=videos` and returns playable `youtube:<id>` video leaves; live streams are left out |

### How Playable Data Is Returned

Adapters do **not** have a separate `getPlayInfo()` method. Instead, adapters return playback data directly from `getItem()` as `PlayableItem` instances (or plain objects with equivalent fields). The adapter sets `mediaType` on the item (e.g., `'audio'`, `'video'`, `'dash_video'`).

The API layer adds a `format` field to the HTTP response via `resolveFormat.mjs` (located in `__backend/src/4_api/v1/utils/`). The format resolution priority chain:

1. `item.metadata.contentFormat` — item-level override (e.g., `'singalong'`, `'readalong'`)
2. `adapter.contentFormat` — adapter-level default (e.g., filesystem with `content_format: singalong`)
3. `item.mediaType` — media type fallback (e.g., `'audio'`, `'video'`)
4. Container detection — if no mediaUrl but has children → `'list'`
5. Fallback → `'video'`

This means the `format` field in Play API responses is **not** set by adapters — it's derived at the API boundary. Adapters deal in `mediaType`; the frontend deals in `format`.

### Adapter Registration

Drivers register with the `ContentSourceRegistry` at startup. The registry maps instance names to adapter instances and tracks driver/format indexes for the resolution chain.

```javascript
registry.register('plex-main', plexMainAdapter, { driver: 'plex', default: true });
registry.register('plex-kids', plexKidsAdapter, { driver: 'plex' });
registry.register('hymn-library', filesystemAdapter, { driver: 'filesystem', contentFormat: 'singalong', defaultFor: 'singalong' });
```

---

## Search Tiers

The `tier` query parameter controls how much work a `search()` call does. This is an adapter-level concern — the query parser passes `query.tier` through, and each adapter decides how to handle it.

### Why Tiers Exist

Some adapters make many API calls per search. Plex's `search()` makes 30-80 calls: hub search, then load all playlists, then load collections per library section, then hydrate every result with `getItem()`. This takes 8-18 seconds. Most of that work is unnecessary when the user just wants to find "Star Wars" — the hub search alone returns it in ~300ms.

Tiers let the frontend get fast results first and defer expensive work until the user explicitly asks for it.

### Tier Definitions

| Tier | Purpose | What Adapters Should Do |
|------|---------|------------------------|
| `1` (default) | Fast, top-level results | Single API call, no hydration, filter to containers/top-level types |
| `2` (full) | Exhaustive search | All side-searches (playlists, collections), full metadata hydration, all item types |

### Per-Adapter Behavior

| Driver | Tier 1 | Tier 2 | Difference |
|--------|--------|--------|------------|
| **plex** | one `hubSearch()` + `_searchPlaylists` (cached list), plus one `/library/sections/<id>/collections?title=` lookup per matched collection tag (see below) → filter to show/movie/artist/album/collection/track/episode → return without hydration (~300ms) | Full: hubSearch + `_searchPlaylists` + `_searchCollections` + `getItem()` per result (~8-18s) | 30-80x fewer API calls |
| **immich** | Same as tier 2 | Asset search + cached people/tags/albums lists (~10-60ms) | No difference — already fast |
| **audiobookshelf** | Same as tier 2 | Local index of each library (built at boot, 1 h TTL; ~5-20ms) | No difference — already fast |
| **filesystem** | Same as tier 2 | Local file scan (~<50ms) | No difference — local I/O |

Adapters that are already fast (<500ms) ignore the tier parameter and always do their full search. Only adapters with expensive multi-phase search need to differentiate.

### Adding Tier Support to a New Adapter

If your adapter's `search()` takes >1s, consider adding tier support:

```javascript
async search(query) {
  const tier = query.tier || 1;

  // Always do the fast part
  const quickResults = await this.quickSearch(query.text);

  if (tier === 1) {
    return { items: quickResults, total: quickResults.length };
  }

  // Tier 2: expensive follow-up
  const [extras, hydrated] = await Promise.all([
    this.searchExtras(query.text),
    this.hydrateResults(quickResults)
  ]);

  const items = [...extras, ...hydrated];
  return { items, total: items.length };
}
```

If your adapter's search is already fast, just ignore `query.tier` — no changes needed.

### Frontend Integration

The admin `ContentSearchCombobox` handles tiers automatically:

1. User types query → tier 1 fires after 300ms debounce → results appear in ~300ms
2. If tier 1 returns results, a "Search all sources..." option appears at the bottom
3. Clicking it (or Enter on it) triggers tier 2 → replaces results with full set
4. If tier 1 returns 0 results, tier 2 auto-triggers immediately
5. Auto-resolve (Tab/Enter on freeform text like "star wars") always uses tier 1 for speed

---

## Built-in Drivers

### plex

Connects to a Plex media server via its API.

- **Protocol**: Remote HTTP API
- **Formats produced**: `video`, `dash_video`, `audio`, `image`
- **Capabilities**: `playable`, `listable`, `queueable`, `searchable`, `displayable`
- **Multi-instance**: Yes — one instance per Plex server
- **Config**: host, port, token, libraries
- **Collections in search**: Plex's `/hubs/search` puts a matching collection in the Collections hub's `Directory` array as a collection **tag** (`type: tag`, `tagType: 2`, `id` = the tag index), not in `Metadata`, and without the collection's `ratingKey`. `PlexClient.hubSearch()` returns these as `collectionTags`; tier 1 resolves each (at most 5, one at a time) with a `?title=` lookup in the tag's own section, matched on the collection's `index` == tag id. Unresolvable tags are dropped (`plex.search.collection-tag.unresolved`). Tier 2 still lists collections per section via `_searchCollections`.
- **Search load per keystroke**: one `/hubs/search` call whatever the scope — Plex ignores `sectionId` (two sections answered byte-identical bodies), so a multi-library scope is one call followed by the `librarySectionID` post-filter. `/playlists/all` is cached for 60 s (one shared in-flight fetch; a failed fetch is not cached), and tier 1 hands matching playlists to the stream as an early batch (`onPartial`) so they never wait on the hub. Every request of a search carries the caller's abort signal (the browser moved on, or the source deadline fired) and the search then rejects with an `AbortError`, logged at debug.
- **Seasons in search**: `/hubs/search` has no season hub, so a season named by its own title (e.g. "Ancient Philosophy" under a show) never came back from it. `PlexClient.searchSeasons()` calls `/search?query=…&type=3`; `search()` runs it beside the hub call, de-duplicates by `ratingKey`, and a failed season call is ignored. It is skipped where no season can match: a `mediaType` whose type filter drops seasons (today `audio`; `image` and unknown types do not filter), a tier-1 `tier1AllowedTypes` without `season`, or a scope whose libraries are all known non-TV sections (section types come from `/library/sections`, cached 10 minutes and warmed in the background with a 15 s deadline; a failed fetch is retried at most once a minute; until they are known the season search runs as before). `season` is a tier-1 default type. A tier-1 season is titled `<show>: <season>` because a bare season title does not say which show it is in; tier 2 hydrates through `getItem()` and keeps the bare season title.
- **Search tiers**: Yes — tier 1 uses `hubSearch()` (one call, plus playlists and the collection-tag lookups above, ~300ms), tier 2 adds playlist search, collection search per library section, and per-result `getItem()` hydration (30-80 API calls, 8-18s)

### immich

Connects to an Immich photo/video management server.

- **Protocol**: Remote HTTP API
- **Formats produced**: `image`, `video`
- **Capabilities**: `playable`, `listable`, `displayable`, `searchable`
- **Multi-instance**: Yes
- **Config**: host, API key, albums
- **Date filtering**: `time` accepts a single day (`2025-12-25`), month (`2025-12`), year (`2025`), or range (`2024..2025`). A single day expands to a same-day window. Date filters are forwarded to Immich as `takenAfter`/`takenBefore`.
- **Rich metadata (opt-in)**: add `withExif=1` and/or `withPeople=1` to a `query/search` request. These pass straight through to Immich's `/api/search/metadata`, so exif and people/faces come back in a single call (no per-asset hydration). Output is normalized into a curated `metadata.exif` block (`capturedAt, city, state, country, latitude, longitude, make, model, lensModel, fNumber, iso, exposureTime, focalLength`) and `metadata.people` (with face bounding boxes). Tags are not available on the search path.
- **Empty fields**: `null`/`[]`/`{}` members are stripped from item payloads at the API boundary to reduce response size.
- **Text search name lists**: people (with photo counts), tags and albums are loaded once (`prepareSearch` at boot, ~0.5 s) and reused for 10 minutes, an older copy served while the next loads; a search costs only the asset search (~10-60 ms). Loading them per search (the people list takes one statistics request per named person) cost 1.6 s cold and timed out the first search after a restart.

### audiobookshelf (source name: `abs`)

Connects to an Audiobookshelf server. A single ABS instance can produce both playable and readable content — audiobooks return `audio` format, ebooks (EPUB, PDF, Kindle files) return `readable_flow` format. The adapter detects the media type and produces the appropriate format.

- **Protocol**: Remote HTTP API
- **Formats produced**: `audio` (audiobooks), `readable_flow` (every ebook; `metadata.fileFormat` names the kind of file)
- **Capabilities**: `playable`, `readable`, `listable`, `queueable`, `searchable`
- **Multi-instance**: Yes
- **Config**: host, API key
- **Resume**: Audiobooks use seconds-based playhead. An ebook's place is a page number in the station's progress store and is never sent to Audiobookshelf. 90% = complete.
- **Calibre**: a Calibre library is read through Audiobookshelf: add its folder there as a library. There is no Calibre adapter.
- **Reader**: EPUB and PDF open in the reader. See [Ebooks](content-playback.md#ebooks).
- **Container aliases**: `libraries`, `authors`, `series`, `narrators`
- **Search**: matches a local index per library: every item's title, subtitle, author, series and narrator (minified item list fetched in pages of 1000, so the server keeps answering between pages) plus the library's author list. Built at boot (`prepareSearch`, ~14 s for ~31k items, ~28 MB), reused for 1 hour, an older index served while the next builds. Until the first build is done, the server's own `/api/libraries/:id/search` answers (books and authors in one request). An author with no picture borrows the cover of their first book in the index. The library list is cached for 10 minutes. Why: the server's search costs ~0.5 s per library for a new word and serves one request at a time (~0.9-1.3 s per everything search), and the older code downloaded each library's whole author list (~13 MB) per search (6 s, the `abs` budget, under load). Search rows carry no descriptions; the info view reads the full item by id.

### komga

Connects to a Komga comics/manga server. Produces paged readable content with support for multiple reading directions.

- **Protocol**: Remote HTTP API
- **Formats produced**: `readable_paged` (comics, manga, PDFs)
- **Capabilities**: `readable`, `listable`
- **Multi-instance**: Yes
- **Config**: host, API key
- **Reading directions**: `ltr` (Western comics), `rtl` (manga), `ttb` (webtoon/vertical scroll)
- **Registration**: registered when the `komga` service has a host and the household has a Komga key. The image proxy uses the same host and key.
- **Reader**: each book names a page manifest (`/api/v1/content/manifest/komga/<bookId>`) and opens in the paged reader. See [Paged documents](content-playback.md#paged-documents).
- **Page images**: `/api/v1/proxy/komga/page/<bookId>/<page>?w=<pixels>`, resized and kept on disk.
- **Saved place**: a page number in the station's progress store, namespace `komga`. Komga's own read progress is not written.

### filesystem

Reads files from the local filesystem. Behavior varies by `content_format` config:

- **No content_format**: Generic file browser. Format determined by file extension (mp4→video, mp3→audio, jpg→image).
- **content_format: singalong**: Expects YAML metadata + corresponding audio files. Returns `singalong` format.
- **content_format: readalong**: Expects YAML text files + optional audio/video. Returns `readalong` format.

| content_format | Formats produced | File structure |
|---------------|-----------------|---------------|
| (none) | `video`, `audio`, `image` | Raw media files in directories |
| `singalong` | `singalong` | YAML metadata in `data_path`, audio in `media_path` (matched by filename stem) |
| `readalong` | `readalong` | YAML text in `data_path`, optional audio/video in `media_path` |

- **Protocol**: Local disk read
- **Capabilities**: `playable`, `listable`, `searchable`, `displayable`
- **Multi-instance**: Yes — one instance per directory
- **Config**: `data_path` (YAML metadata), `media_path` (audio/video files), content_format, allowed extensions
- **Search (`files` source)**: matches directory and media-file names under the media root (depth 5; `.`/`_` entries skipped).
  It reads a name index built by ONE shared walk and reused for 10 minutes (an older index is served while the next builds), so
  searches never walk the tree per keystroke — per-search walks of ~450k entries starved the other sources (photo libraries
  timed out at 3 s only while a walk ran). Excluded by default: `video/fitness/` and `fitness/` (workout footage and session
  snapshots); `files.includeExcluded=true` searches them with a direct walk. Override the list with `mediaSearchExcludePaths`.
- **Index at boot**: boot calls `ContentQueryService.prepareSearch()` without waiting; every adapter with a `prepareSearch()` (`files`, `singalong`, `local-content`, `readalong`, `abs`, the immich sources) builds its index then, logged as `content-query.search-index.ready` `{source, buildMs, entries}` (or `.failed`). A `files` search that arrives during the first build waits up to 1.5 s, then matches the names walked so far and returns `partial: true` — never a timeout.
- **Recordings (`singalong` source)**: a songbook's `manifest.yml` may rank folders of recordings under its media folder, best first, the book's own folder (`""`) last: `mediaPreference: { subdirs: [_ldsgc, ""], labels: { _ldsgc: Conference } }`. Each song plays the first folder that holds its number. Every song then says which it got, `metadata.recording: {choice: preferred|default, folder, label}` (`label` from `labels`, else null; absent when the book ranks fewer than two folders), and the list answers keep it. The phone marks a preferred recording by underlining the song's number in the accent colour, in its row (no width of its own). On Now playing the line under the title says it in words, "Hymn 1027 · Conference", and opens the book; there is no separate book line over the title. TalkBack says it ("Conference recording"; "Preferred recording" with no label). The content picker on the web has the same underline and adds the label: "Hymn 1027 • Conference". A song's `metadata.artist` is its place in its book in the book's own words ("Hymn 1027") and `metadata.album` the book ("Hymns"), unless its YAML names them, so no player shows a recording's own tags (a conference recording's mp3 names the conference as its artist).
- **Description (`singalong` source)**: a songbook's `manifest.yml` may carry a `description`: the book's page shows it under its cover (the book's own info answer, `singalong:<book>`, gives it as `metadata.summary`).
- **Search (`singalong` source)**: matches titles, first lines and numbers in an index of `{collection, number, title, first line}` (TTL 10 minutes, stale served while rebuilding); only the matches are built with `getItem`, each once per index. Every collection unless the query narrows it with `singalong.collection` (the phone sends `hymn`: Primary and sacred songs are left out of the phone's search only) or a prefix alias (`primary:<text>`, `hymn:<text>`: `ContentQueryAliasResolver` passes the alias's collection as `<source>.collection`); a number matches only when it is the whole query ("5", "hymn 5"). Building every song per search (~650 YAML + audio scans + MP3 header reads) took ~1 s alone and 8 s (its budget) beside the other sources.
- **Search (`local-content` source)**: conference talks only (hymns and Primary songs come from `singalong`, poems from `readalong`). Matches an index of every talk's folded title and speaker words (non-talks and talks without their video left out) — TTL 10 minutes, stale served while rebuilding, one build shared by every caller, a failed build logged as `local-content.search-index.failed` and an unreadable folder as `local-content.search-index.folder-skipped`. A rebuild re-reads only the conferences whose data or video folder changed (folder signature), with asynchronous reads that yield between talks; an in-place edit of a talk file is seen once its folder changes or after a restart. A keystroke inside the index lifetime reads no files until something matches, and only the matches are built (per search, since talks carry watch progress). It used to parse every talk and song per keystroke, with a directory scan per song to find its file: ~2,100 synchronous file calls per keystroke on the data mount, which held the event loop while every other source of an everything search waited (2026-12-02: 6–9 s).

#### Data/Media Path Split

Content YAML metadata and media files live on separate directory trees. The filesystem driver requires both paths:

```yaml
hymn-library:
  driver: filesystem
  content_format: singalong
  data_path: /data/content/singalong/hymn       # YAML: 0001-the-morning-breaks.yml
  media_path: /media/audio/singalong/hymn        # Audio: 0001-the-morning-breaks.mp3
  default_for: singalong
```

The driver matches YAML to media by filename stem (ignoring extension). Duration is read from the audio file at runtime via `music-metadata` when not specified in YAML metadata.

For generic filesystem instances (no `content_format`), a single `path` field suffices since the media files ARE the content:

```yaml
home-videos:
  driver: filesystem
  path: /media/video/clips
```

#### Collection Manifest

Each collection directory may contain a `manifest.yml` that declares collection-level metadata and behavior. The filesystem driver reads this at startup. The manifest is the primary mechanism for customizing how a readalong collection resolves IDs, selects versions, and renders content — all without code changes.

```yaml
# data/content/readalong/scripture/manifest.yml
resolver: scripture              # named resolver plugin (see Resolvers below)
renderer: scripture              # named frontend renderer (see Renderers below)
containerType: watchlist         # how the collection integrates with selection (watchlist, menu)
contentType: verses              # content structure type (verses, paragraphs)
ambient: true                    # enable ambient background audio during playback
style:                           # CSS custom properties passed to the frontend renderer
  fontFamily: serif
  fontSize: 1.3rem
  textAlign: left
defaults:                        # resolver-specific: per-section version defaults
  ot: { text: kjvf, audio: kjvf }
  nt: { text: kjvf, audio: kjvf }
  bom: { text: sebom, audio: sebom }
  dc: { text: rex, audio: rex }
  pgp: { text: lds, audio: lds }
volumeTitles:                    # human-readable names for section abbreviations
  ot: Old Testament
  nt: New Testament
  bom: Book of Mormon
  dc: Doctrine and Covenants
  pgp: Pearl of Great Price
```

```yaml
# data/content/readalong/poetry/manifest.yml — simple collection (no resolver, no custom renderer)
containerType: watchlist
contentType: paragraphs
ambient: true
style:
  fontFamily: serif
  fontSize: 1.3rem
  textAlign: left
```

**Manifest fields**:

| Field | Type | Purpose |
|-------|------|---------|
| `resolver` | string | Named resolver plugin for ID resolution (default: direct path lookup) |
| `renderer` | string | Named frontend renderer for content formatting (default: generic verse/paragraph) |
| `containerType` | string | How the collection participates in selection (`watchlist`, `menu`) |
| `contentType` | string | Content structure hint (`verses`, `paragraphs`) — determines default parse function |
| `ambient` | boolean | Whether to play ambient background audio during readalong |
| `style` | object | CSS custom properties passed to the renderer (`fontFamily`, `fontSize`, `textAlign`) |
| `defaults` | object | Resolver-specific config (e.g., per-section version defaults for text and audio) |
| `volumeTitles` | object | Human-readable names for section abbreviations |

#### Resolvers (Backend Plugin)

A **resolver** is a named strategy that converts an incoming `localId` into resolved file paths. Collections declare a resolver in `manifest.yml`; collections without a resolver use direct path lookup (the default).

The resolver interface is thin:

```javascript
// resolve(input, dataPath, options) → { textPath, audioPath, volume, verseId, isContainer }
```

The resolver receives the raw `localId` string, the collection's `data_path`, and the manifest's `defaults`. It returns paths to the text YAML and audio file, plus metadata about what was resolved.

**Registered resolvers:**

| Resolver | Package/Module | What It Does |
|----------|---------------|-------------|
| `scripture` | `scripture-guide` npm | Reference strings → verse IDs, volume ranges, multi-version path resolution |
| (default) | built-in | Direct path lookup with directory traversal |

The `scripture` resolver handles multiple input forms:
- Reference strings (`1-nephi-1`, `john-3-16`) → parsed via `scripture-guide.lookupReference()`
- Bare verse IDs (`37707`) → mapped to volume via range lookup
- Volume names (`bom`, `nt`) → resolved to next unread chapter via watch history
- Full paths (`bom/sebom/31103`) → direct lookup
- Version-qualified paths (`kjvf/john-1`) → explicit text version, audio from defaults

**Search** (`search(query, dataPath, { version, defaults, take })`) covers every volume
(ot, nt, bom, dc, pgp). A full reference ("Genesis 1", "D&C 4", "Alma 32:21") resolves
through `scripture-guide` to the chapter holding those verses. A book name, with or
without a chapter ("Nephi", "1 Nephi", "Alma 32", "Doctrine and Covenants", "D&C",
"Moses"), matches the book slugs in the chapter file names (`<firstVerseId>-<book>-<chapter>.yml`),
whole word or a 3+ letter word prefix; when several books match, each one's first
chapter leads. Otherwise chapter headings are searched, by whole words with the last
perhaps typed in part. The chapter list and the headings are cached for 10 minutes (the
version folder's signature is checked once per window, not once per chapter; a changed
folder is re-read in the background, 16 files at a time, while the known headings keep
answering) and read ahead at boot by `ReadalongAdapter.prepareSearch()` and the `text`
source's warm-up, with asynchronous reads; a keystroke that matches nothing touches no
files. Before 2026-12-02 every keystroke listed each volume and stat'ed the folder once
per chapter (~1,600 synchronous stats). "JS-H" and "JS-M" (any dash) are read as
"jsh" / "jsm", and only text shaped like a reference reaches the reference parser.
A requested `version` (the Media Scripture scope sends `readalong.version=nirv`)
applies only to volumes that have it; any other volume reads its manifest default,
then its first folder. A version never drops a volume. With no version asked for, each
volume's manifest default is searched, so a verse never comes back in five translations.
A hyphen between a word and a number ("abraham-1") is read as a space before the
reference is parsed: `scripture-guide` backtracked for seconds on such text.

Names (song titles and first lines, talk titles, speakers without their office title,
poem titles and authors, scripture chapter headings) match by whole words, the last word perhaps typed in part
(`domain/text/nameMatch.mjs`): "in" does not find "The Morning Breaks", "elder" finds no
speaker.

`ReadalongAdapter.search` also searches poems by title and author (`readalong/poetry`,
titles and authors cached until a poetry folder changes). Every result says how it
matched in `metadata.match`: `{kind: 'reference', verse?, block?}` (a reference naming a
verse carries the verse number and the index of its block in the text route's blocks),
`{kind: 'book'}`, `{kind: 'heading'}`, or `{kind: 'name'}` for a poem.

**Text search across sources** (phone readalong, spec B8). Each text item is returned
by one source with one id: talks by `local-content` (talks only: subtitle is the cleaned
speaker, `metadata.conference`, non-talks left out, `match {kind:'name'}`), hymns by
`singalong` (`singalong:hymn/<n>`; all collections unless `singalong.collection` narrows
it; title, first line, or a number when it is the whole query: "5", "hymn 5"), scripture and poems by
`readalong`, and words in the text by `text` (`TextCollectionAdapter.search`). A bare
book name ("alma", "nephi") answers one row per book, the `text:scripture/<vol>/<book>`
container (title the book, `metadata.chapters`, `metadata.volumeTitle`, `match
{kind:'book'}`), followed by the chapters whose heading holds the text ("faith":
Articles of Faith, then chapters about faith); a book with a chapter ("alma 32") is still
the chapter. A talk row's
`match.field` is `title` or `speaker`; when two or more talks match on one speaker, a
speaker row leads them: `text:talk/speaker/<slug>` (title the name without its office,
`metadata.talks`, `match {kind:'name', field:'speaker'}`), which the `text` source
answers as a list (and queue) of that speaker's talks, newest conference first. The `text`
source answers only a query of two or more words, every word in one verse, talk
paragraph or stanza, one row per item with `metadata.match = {kind: 'phrase'|'words',
block, snippet, verse?}`, exact phrases first. Its index (`TextSearchIndex` over the
domain `TextIndex`) is built at boot by the `text` source's `prepareSearch`, from each
volume's default text version, talks with their video, hymns and poems; it is rebuilt
in the background when a source's signature changes (checked at most once a minute on a
query): a collection folder gaining, losing or renaming a file, the scripture manifest
(a new default version), or a talk series' videos appearing or going away. An in-place
edit of a file is not detected until a folder changes or a restart. A collection that
had documents and builds empty (a media mount away) keeps its previous documents
(`text.index.kept-previous`). The index query has a 150 ms budget, past which it answers what it found.
Logged: `text.index.built {collections, entries, docs, words, ms, bytes, failed}`,
`text.index.changed` (a rebuild started), `text.index.empty`, `text.index.source-failed`,
`text.index.failed`, `text.search {words, hits, ms, indexMs, truncated}` (debug, never the
query), `text.search.slow` (the 150 ms passed or the answer was cut short). The full list of
`text.*` events is in `__docs/reference/media/media-app-technical.md` §2.12.

`ContentQueryService.search` (the non-streaming route) then gives each playable text
result on the page it answers, a chapter, a talk or a poem, `metadata.listId`: the
`text:` container it plays in (`text:scripture/<vol>/<book>`, `text:talk/<series>/<conf>`,
`text:poem/<coll>`), from `TextCollectionAdapter.containerOf` (injected as
`textContainerOf` in `api-context.mjs`). Hymns, containers and other items get none; a
failed lookup leaves the row without it. The phone queues the rest of the book,
conference or collection after a tapped result with it, and opens it for Go to. The
step's time is `perf.textListMs` in `content-query.search.perf`.

`RelevanceScoringService` passes any result carrying `metadata.match.kind` with that
kind's rank (reference 3000; book 1950, heading and name 1900, all below an exact
title and above any partial title; phrase 900, words 700), so
"john 3:16" is not dropped against the title "John 3".
An item matched two ways (a chapter by its heading and by a verse's words) is one row in
`ContentQueryService.search`: the best-ranked match is kept.

**Multi-version support**: The manifest's `defaults` section maps collection sections to preferred text and audio versions. The resolver produces separate `textPath` and `audioPath`, allowing different text and audio recordings for the same content (e.g., read KJV text while listening to a dramatized NRSV recording).

**This pattern is generic.** Any readalong collection with complex ID resolution can declare its own resolver. For example, a Shakespeare collection could declare `resolver: shakespeare` backed by a thin module that maps play/act/scene references (e.g., `hamlet-3-1`) to file paths, with version defaults for different folios or translations:

```yaml
# Hypothetical: data/content/readalong/shakespeare/manifest.yml
resolver: shakespeare
renderer: shakespeare
contentType: verses
defaults:
  comedies: { text: first-folio, audio: rsc }
  tragedies: { text: first-folio, audio: arkangel }
  histories: { text: oxford, audio: arkangel }
```

#### Renderers (Frontend Plugin)

A **renderer** is a named entry in the frontend's `contentRenderers` registry that controls how a collection's content is parsed and displayed. Collections declare a renderer in `manifest.yml`; collections without one use generic verse or paragraph rendering based on `contentType`.

The renderer interface:

```javascript
{
  cssType: 'scriptures',                    // CSS data-visual-type attribute
  parseContent: (contentData) => jsxBlock,  // custom content → JSX transform
  extractTitle: (data) => string,           // custom title extraction
  extractSubtitle: (data) => string         // custom subtitle extraction
}
```

**Registered renderers:**

| Renderer | What It Does |
|----------|-------------|
| `scripture` | Verse-numbered prose/poetry with headings, section markers, and `scripture-guide.generateReference()` for title generation |
| (default) | Generic verse arrays or paragraph blocks based on `contentType` |

The scripture renderer uses `scripture-guide.generateReference()` on the frontend to convert verse IDs back to human-readable references (e.g., `25065` → "John 3:16") for display titles. It also parses verse-level formatting markers (`§¶`, poetry/prose detection) into structured JSX. The marker rules (paragraph, poetry, prose, line break and indent marks, footnote removal, small caps) have one copy, `shared/contracts/media/scriptureMarks.mjs`; server code that reads scripture text imports the same module rather than repeating them.

**This pattern is generic.** A Shakespeare renderer could format act/scene headings, stage directions, and character dialogue with appropriate CSS classes — all declared in the registry, triggered by `renderer: shakespeare` in the manifest.

#### Nested Directory Support

The filesystem driver supports hierarchical content directories with multiple nesting levels. The directory structure is collection-specific and interpreted by the resolver.

**Scripture** — organized by section / version / item:

```
data/content/readalong/scripture/
├── manifest.yml
├── bom/
│   └── sebom/                 # Book of Mormon, SEBOM translation
│       ├── 25065.yml
│       └── ...
├── ot/
│   ├── kjvf/                  # Old Testament, KJV Formatted
│   │   ├── 1.yml              # Genesis
│   │   └── ...
│   └── LDS/                   # Old Testament, LDS edition
│       └── ...
├── nt/
│   └── kjvf/
│       └── ...
├── dc/
│   └── rex/                   # D&C, Rex Pinnegar recording
│       └── ...
└── pgp/
    └── lds/
        └── ...
```

The pattern is `{section}/{version}/{contentId}`. The manifest's `defaults` map section abbreviations to preferred versions so users can request `john-1` without specifying a version. `localId` paths with explicit versions (`kjvf/john-1`) override the defaults.

**Talks** — organized by conference / session / talk number:

```
data/content/readalong/talks/
└── ldsgc/                         # LDS General Conference
    ├── ldsgc202410/               # October 2024
    │   ├── 20.yaml
    │   └── index.yaml
    ├── ldsgc202504/               # April 2025
    │   ├── 13.yaml
    │   └── index.yaml
    └── ldsgc202510/               # October 2025
        └── 11.yaml
```

Talk `localId` paths: `ldsgc/ldsgc202510/11`. Note: talks use `.yaml` extension (not `.yml`). The driver supports both extensions.

The `localId` can contain path separators: `ldsgc/ldsgc202510/11` resolves to the nested file. The driver's `getList()` method traverses directories to build container hierarchies.

### yaml-config

Parses YAML configuration files that define curated content lists. Items in these lists reference content from other sources by content ID.

- **Protocol**: YAML file parse
- **Formats produced**: none (items are references to other sources)
- **Capabilities**: `listable`, `queueable`
- **Multi-instance**: No — scoped to household
- **Config**: path to lists directory
- **List subtypes**: menu, watchlist, program
- **Input types recognized in items**: `plex:`, `scripture:`, `singalong:`, `readalong:`, `media:`, `canvas:`, `app:`, `watchlist:`, `query:`, `freshvideo:`

### query

Executes saved search/filter queries against other sources. Items are dynamically resolved at request time rather than statically listed — a "smart playlist" that re-evaluates on every access.

- **Protocol**: Internal query execution (delegates to `ContentQueryService`)
- **Formats produced**: none (items are references to other sources — each result carries its own format from its originating driver)
- **Capabilities**: `listable`, `queueable`
- **Multi-instance**: Yes — one per saved query definition
- **Config**: query definition YAML (source, filters, sort, limit)
- **Storage**: `data/household/config/lists/queries/{name}.yml`

Unlike yaml-config (which stores static item references), the query driver stores **filter definitions** and computes results at request time by delegating to the existing `ContentQueryService`. This means query containers automatically reflect new content as it appears in upstream sources.

#### Query Definition Schema

```yaml
# data/household/config/lists/queries/family-photos-2025.yml
title: Family Photos 2025
source: immich                    # target source (or omit for cross-source)
filters:
  time: "2025-01-01..2025-12-31"
  person: [User_2, Sarah]
sort: date
take: 100

# data/household/config/lists/queries/recent-fitness.yml
title: Recent Fitness Videos
source: plex
filters:
  tags: [fitness, exercise]
  time: "30d.."                   # relative: last 30 days
sort: date
take: 50

# data/household/config/lists/queries/daily-news.yml
title: Daily News
source: freshvideo-teded          # alias to filesystem instance
filters:
  time: "7d.."
sort: date
shuffle: false

# Date-based filesystem folder — e.g., daily devotional audio (MM-DD.mp3 files)
# data/household/config/lists/queries/daily-devotional.yml
title: Today's Devotional
source: devotionals               # filesystem instance pointing at /media/audio/365Daily/JesusCalling
filters:
  filename: "today()"             # resolve to current MM-DD
take: 1
```

#### How It Works

1. `query:family-photos-2025` resolves to the query driver
2. Driver reads `family-photos-2025.yml` from the queries directory
3. Driver calls `ContentQueryService.search()` with the saved filters
4. Results are returned as a dynamic container — each item carries the format from its originating source (e.g., `image` from Immich, `video` from Plex)
5. The container is `queueable` — `resolvePlayables()` returns the filtered results as a playable queue

#### Cover Image

A query's menu tile uses its first playable's thumbnail. A query that opens with a title card has none, so the tile falls back to a placeholder. Name one with a top-level `cover:`:

```yaml
title: Birthday Videos & Photos
cover: immich:<asset-id>          # or a site path (/media/img/...) or any content id
items:
  - type: titlecard
    ...
```

`immich:` ids resolve to the asset's preview-size thumbnail. A path starting with `/` is used as given. Any other content id goes through `/api/v1/display/<id>`. Absolute `http(s)` URLs are not supported, because `/display` rewrites their host onto the query proxy. The field is `cover`, not `image`, because a flat titlecard query already uses `image` for the card's own picture. The menu reaches the cover through `/api/v1/display/query:<name>`, so no `image:` is needed on the menu entry.

#### Cross-Source Queries

When no `source` is specified, the query runs across all sources with `searchable` capability:

```yaml
# data/household/config/lists/queries/all-christmas.yml
title: Christmas Content
filters:
  tags: [christmas, holiday]
  time: "12-01..12-31"           # any year, Dec 1-31
sort: random
take: 20
```

This might return a mix of Immich photos, Plex movies, hymns, and scripture — all in one dynamic container.

#### Referencing Queries in Config Lists

Queries appear as items in menu/watchlist/program configs:

```yaml
# In a menu config
items:
  - title: Family Photos
    list:
      contentId: query:family-photos-2025   # browse query results
  - title: Workout Videos
    queue:
      contentId: query:recent-fitness       # play all as queue
  - title: Daily News
    play:
      contentId: query:daily-news           # play first result
```

#### Immich-Specific Query Power

Immich's rich metadata makes queries especially useful:

```yaml
# Photos of a specific person at a specific place
title: User_2 at the Beach
source: immich
filters:
  person: User_2
  location: Santa Cruz
sort: date

# Recent favorites
title: Recent Favorites
source: immich
filters:
  favorites: true
  time: "90d.."

# AI/CLIP semantic search (Immich's smart search)
title: Sunset Photos
source: immich
filters:
  text: "sunset at the beach"     # uses CLIP embeddings
```

#### ContentSearchCombobox Integration

The admin UI's `ContentSearchCombobox` can use queries in two ways:

1. **Save current search as query** — user searches for content, then saves the current filters as a named query definition
2. **Browse saved queries** — saved queries appear as browsable containers, so the admin can drill into `query:family-photos-2025` to preview its dynamic results before referencing it in a list config

### app-registry

Frontend-only driver that resolves app content IDs against the app registry.

- **Protocol**: Frontend registry lookup
- **Formats produced**: `app`
- **Capabilities**: `playable`
- **Multi-instance**: No — global registry
- **Config**: none (apps self-register)

### local-content

The source of talks (`talk:` is its own prefix) and authorized clips. It also answers hymn, primary, scripture and poem ids for the legacy routes below. SingalongAdapter and ReadalongAdapter answer the same songs, scriptures and poems from config-driven manifests, and new code uses those.

- **Protocol**: Local disk read (same as filesystem)
- **Formats produced**: `singalong`, `readalong`
- **Capabilities**: `playable`, `listable`
- **Multi-instance**: No
- **Status**: The adapter stays. Its routes under `/api/v1/local-content/` are legacy, with no removal date and no deprecation header.

#### Legacy routes and their Catalog equivalents

Ten routes, each with GET and HEAD (20 registered operations). HEAD answers with the same status and headers as GET. `tests/isolated/api/routers/localContent.parity.test.mjs` compares each one with the Catalog and fails when a difference listed here changes. Paths are under `/api/v1`.

| Legacy route (GET and HEAD) | Catalog equivalent | Differences in the Catalog answer |
|---|---|---|
| `local-content/hymn/:number` | `info/singalong/hymn/<n>` | `assetId` (`hymn:5`) is `id` (`singalong:hymn/5`); `number` and `hymn_num` are in `metadata`; `verses` is `content.data`; `mediaUrl` is the `stream` route |
| `local-content/primary/:number` | `info/singalong/primary/<n>` | As for hymns, with `song_number` in `metadata` |
| `local-content/poem/*` | `info/readalong/poetry/<path>` | `assetId` (`poem:calm/01`) is `id` (`readalong:poetry/calm/01`); author, condition, `also_suitable_for` and `poem_id` are in `metadata`; `verses` is `content.data`; `mediaUrl` is the `stream` route; `duration` is read from the recording, where legacy gives 0 unless the poem's file has one |
| `local-content/scripture/*` | `info/readalong/scripture/<path>` | No `input`; `reference` is the path when asked by path, where legacy names the chapter ("1 Nephi 1"); `volume`, `version` and `verse_id` are `metadata.resolved.volume`, `.textVersion` and `.verseId`; `assetId` is `id` with its source; `verses` is `content.data` and each verse keeps its `chapter`; `mediaUrl` is the `stream` route; `duration` is read from the recording |
| `local-content/talk/*` | `info/talk/<path>` | Same values. `speaker` with its office is `subtitle`; `date` and `description` are in `metadata`; `assetId` is `id`. A conference id picks a talk on both |
| `local-content/collection/:name` | `list/singalong/<name>`, `list/readalong/poetry`, `list/readalong/scripture`, `list/talk:` | Same members. Ids carry the Catalog source (`singalong:hymn/5`), except talks; no `localId` or `type`; a volume's title is `bom`, not `BOM`; a hymn's icon address names `singalong`; a poem folder has its cover |
| `local-content/cover/*` | None | `display/files/<path>` redirects here, and it is the `thumbnail` of file items |
| `local-content/collection-cover/:adapter/:collection` | None | Answers 404 when the collection has no cover of its own |
| `local-content/collection-cover/:adapter/:collection/*` | None | `display/readalong/<path>` answers a drawn placeholder for the folder. The address is the `thumbnail` of its items |
| `local-content/collection-icon/:adapter/:collection` | None | `display/singalong/<name>` redirects here, and it is the `thumbnail` of the songs |

Errors differ too. A missing item is a 404 on every legacy item route. The Catalog answers 404 `not_found` for songs and poems, and 503 `source_unreachable` for scripture and talks, where it cannot tell a missing item from one out of reach. A scripture reference that does not resolve is 400 on legacy and 503 on the Catalog. With no local content configured, legacy answers 500 and the Catalog 404. The bodies have different fields.

Known clients in this repository:

| Client | Routes | Use |
|---|---|---|
| `__backend/src/1_adapters/content/media/files/FileAdapter.mjs`, `__backend/src/1_adapters/content/media/media/MediaAdapter.mjs` | `cover` | Write the address as an item's thumbnail |
| `ReadalongAdapter.mjs` and `SingalongAdapter.mjs` in `__capabilities/content-catalog/server/adapters/providers/` | `collection-cover`, `collection-icon` | Same |
| `LocalContentAdapter.mjs` in the same folder | `collection-icon` | Same |
| Every browser screen and the Android media service (`BrowseTree.java`) | The picture routes | Load the thumbnail address they are given |
| `__backend/src/3_applications/auth/sharedScreen.mjs` | All ten | Lets a shared screen read them |
| `tests/live/api/parity/`, `tests/live/flow/tv/`, `tests/integrated/assembly/testDataService.test.mjs`, `tests/integrated/flow/content/fullSystem.test.mjs` | Item routes | Tests |

No browser, Android, CLI or script code in this repository calls the five item routes or `collection` by name. That says nothing about clients outside it. Before retiring those six, check the access log for callers and follow the [API contract playbook](../../runbooks/api-contract-playbook.md). The four picture routes cannot be retired until the Catalog serves those pictures itself.

### list (yaml-config lists)

Handles yaml-config lists (menus, watchlists, programs). Items are references to content in other sources.

- **Protocol**: YAML file parse
- **Formats produced**: none (references only)
- **Capabilities**: `listable`, `queueable`
- **Multi-instance**: No — scoped to household
- **Config**: path to lists directory
- **List subtypes**: menu, watchlist, program

### canvas adapters

Dedicated adapter classes for the `displayable` capability on image content. Not content source drivers — they serve thumbnails and display images.

- `FilesystemCanvasAdapter` — serves images from local filesystem directories
- `ImmichCanvasAdapter` — serves images from Immich via its API

While `canvas:` is an alias for content IDs (resolving to a filesystem instance), these adapters provide the thumbnail/display rendering layer.

---

## Non-Driver Content Pipelines

Some content referenced in lists is not served by a dedicated driver. Instead, external pipelines produce files that are then served by the generic filesystem driver.

### Ambient audio (internal asset, not a source)

115 numbered MP3 files in `/media/audio/ambient/` are used as background music for readalong content. They are not user-facing source instances — the readalong adapter references them internally when a collection's `manifest.yml` declares `ambient: true`. The scroller plays ambient audio at 10% of the main audio volume.

### freshvideo (ingestion pipeline, not a driver)

`FreshVideoService` is an application-layer cron job that downloads videos from RSS feeds (news, TED-Ed, etc.) into `/media/video/news/{provider}/YYYYMMDD.mp4`. At query time, these files are served by a generic filesystem source instance. The `freshvideo:teded` prefix in program lists resolves via alias to the appropriate filesystem instance.

- **Download**: `FreshVideoService` + `VideoSourceGateway` (yt-dlp), wrapped by `CuratedPageVideoGateway`
- **Source kinds** (`household/media/sources.yml`, `type:`): `Channel`, `playlist` (default), or `page` — a curated web page with no feed. A page source's `playlist:` is the listing URL and `link_pattern:` a regex for item links; the newest item is the first matching link, its page's first embedded YouTube video is downloaded as a single video, and the file is dated by the page's publish date (`datePublished`), not the video's upload date. Example: PBS NewsHour Classroom Daily News Lessons (`shortcode: pbs_lesson`). Events: `freshvideo.page.resolved` / `.no_link` / `.no_video` / `.fetch_failed`.
- **Storage**: `/media/video/news/{provider}/YYYYMMDD.mp4`
- **Retention**: Configurable days-to-keep, auto-cleanup of old files
- **Query-time driver**: `filesystem` (generic, no `content_format`)

### canvas (alias, not a driver)

The legacy `canvas:` prefix is an alias to a filesystem source instance pointing at a folder of images. `canvas:religious/treeoflife.jpg` resolves to a filesystem instance via alias — the item is a `leaf` with `displayable` capability and `image` format. No separate driver needed. Any filesystem instance pointing at a directory of image files produces `displayable` items with `image` format.

---

## Adding a New Source Instance

### Adding a Collection (filesystem)

1. Create a directory with content files
2. Add a source instance entry in config
3. Optionally add an alias

```yaml
sources:
  my-karaoke:
    driver: filesystem
    content_format: singalong
    path: /data/content/singalong/karaoke

aliases:
  karaoke: my-karaoke
```

No code changes. The filesystem driver handles the new instance identically to any other.

### Adding a Remote Service

1. Implement the driver if the protocol is new (or reuse an existing driver)
2. Add a source instance entry in config

```yaml
sources:
  karaoke-server:
    driver: karaoke          # new driver, or could be a generic REST driver
    host: karaoke.local:8080
    api_key: xxx
    content_format: singalong

aliases:
  karaoke: karaoke-server
```

If the new service speaks a novel protocol, implement a new driver. If it returns the same format as existing content (e.g., `singalong`), the frontend renderer (SingalongScroller) works unchanged.

---

## Multi-Instance Resolution

When a content ID uses a driver or format name rather than a specific instance name:

1. **Default instance first** — the instance marked `default: true` (or `default_for: formatName`) is tried first
2. **Remaining instances in config order** — if the default can't resolve, try others
3. **First successful resolution wins**
4. **If available in multiple, default wins**

Users can use short-form IDs (`plex:12345`) for the common case. Instance-qualified IDs (`plex-kids:12345`) target a specific non-default instance.
