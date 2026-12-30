# Content Configuration

Where content is configured, and what each file does. The sources themselves are described in
[Content sources](content-sources.md).

| What | Where |
|---|---|
| Which outside services the household uses | `data/household/integrations.yml` |
| A service's address, for each host | `data/system/config/services.yml` |
| Service keys | `data/household/auth/<service>.yml` |
| Short names for collections, and where their progress is kept | `data/household/media/content-prefixes.yml` |
| Songbooks and read-along collections | `data/content/singalong/`, `data/content/readalong/` |
| Menus, watchlists, programs, saved queries | `data/content/lists/` |
| Media app settings (library kinds, Read along rows, companion views) | `data/household/media/config.yml` |

A source is registered at startup when what it needs is there: Plex and Immich need an address and a key, the file sources
need their folders. There is no `sources:` block, and each source has one instance. The one exception is a further Immich
server ([Additional Immich servers](content-slideshows.md#additional-immich-servers)).

---

## Short names (`content-prefixes.yml`)

```yaml
aliases:
  hymn: singalong:hymn              # hymn:166 -> singalong:hymn/166
  primary: singalong:primary
  scripture: readalong:scripture
  poem: readalong:poetry
storagePaths:
  scripture: scriptures             # progress file name, when it differs from the collection's
```

The aliases are read at startup. `talk:` is not one of them: the local-content source answers it itself, because it picks a
talk from a conference. The order in which an id is matched is in [ContentIdResolver](content-id-resolver.md).

`GET /api/v1/config/content-prefixes` answers the file, so browsers map the same names.

---

## Collections

A collection is a folder inside a songbook or read-along source. The code names no songbook: a new folder is a new
collection.

### Adding a songbook

1. Put the words and the recordings in folders of the same name. File names start with the
   song's number, which is how the words and the recording are matched:

```
data/content/singalong/karaoke/           # words
├── 0001-first-song.yml
└── manifest.yml                          # optional

media/audio/singalong/karaoke/            # recordings
└── 0001-first-song.mp3
```

2. Each song's file holds its verses as lists of lines. The length is read from the recording.

```yaml
title: The Morning Breaks
hymn_num: 1
verses:
  - - "The morning breaks, the shadows flee;"
    - "Lo, Zion's standard is unfurled!"
  - - "The clouds of error disappear"
    - "Before the rays of truth divine;"
```

3. The songs answer as `singalong:karaoke/1`. For a shorter id, add `karaoke: singalong:karaoke` under `aliases:`.

### Adding a read-along collection

The same, under `data/content/readalong/<collection>/`, with recordings under `media/audio/readalong/<collection>/`. The
items answer as `readalong:<collection>/<path>`.

### Collection Manifest

Each collection directory may include a `manifest.yml` to configure resolver, renderer, and playback behavior. The fields are listed in [Content sources](content-sources.md#collection-manifest).

```yaml
# Simple manifest — poetry collection (no custom resolver or renderer)
containerType: watchlist
contentType: paragraphs
ambient: true
style:
  fontFamily: serif
  fontSize: 1.3rem
  textAlign: left
```

```yaml
# Rich manifest — scripture collection (custom resolver + renderer + version defaults)
resolver: scripture              # backend: ID resolution plugin
renderer: scripture              # frontend: content rendering plugin
containerType: watchlist
contentType: verses
ambient: true
style:
  fontFamily: serif
  fontSize: 1.3rem
  textAlign: left
defaults:                        # per-volume text edition + audio recording defaults
  ot: { text: kjvf, audio: kjv-maxmclean }
  nt: { text: kjvf, audio: kjv-maxmclean }
  bom: { text: sebom, audio: rex }
  dc: { text: readers, audio: rex }
  pgp: { text: lds, audio: rex }
audioDefaults:                   # text edition → audio recording mapping
  kjvf: kjv-maxmclean            # flat: same audio for all volumes
  sebom: rex
  lds:                           # per-volume: different audio per volume
    bom: lds-male
    dc: lds-legacy
    pgp: lds-legacy
  niv:
    nt: niv-maxmclean
musicRecordings:                 # recordings with built-in music (skip ambient overlay)
  - esv-music
  - kjv-dramatized
volumeTitles:
  ot: Old Testament
  nt: New Testament
  bom: Book of Mormon
  dc: Doctrine and Covenants
  pgp: Pearl of Great Price
```

The `contentType` field determines how the frontend parses content by default: `verses` produces numbered verse arrays, `paragraphs` produces prose blocks. A collection with a custom `renderer` can override this entirely.

The `resolver` and `renderer` fields name plugins. Scripture is the only one of each. See [Scripture resolver](features/scripture-resolver.md) for its id format, audio aliasing and editions.

### Read along (phone text stage, library and search)

Scripture, conference talks, poems and hymns are served as text that follows the audio
(`__docs/reference/media/media-app-technical.md` §2.12, `__docs/reference/android/phone.md`
**Read along**). What is configured for it:

**Library rows.** The household media config (`<household>/media/config.yml`, read through
`getHouseholdAppConfig(null, 'media')`) lists the phone's Read along rows under
`play_on_demand.text_collections`, in order:

```yaml
play_on_demand:
  text_collections:
    - { id: text:scripture, title: Scripture }
    - { id: text:talk/ldsgc, title: General Conference }
    - text:hymn                  # a bare id takes its default title
    - { id: text:poem, title: Poems }
```

Absent (not a list), the four rows above are the default. An entry is an id or `{id,
title}`; an id not starting with `text:` is dropped, a blank title takes the default row's
title (an unknown id with no title is dropped), an empty list shows no rows. A row whose
level has no items (no hymns on this household) is left out, never shown empty. The config
is read at startup like the rest of the media config.

**Lead-in and tail per recording.** Each collection manifest may say how long a recording
plays before the first timed block (`leadIn`) and after the last (`tail`), in **seconds**,
so the phone's estimate spreads the text over the reading alone, leaving out music and pauses at either end:

```yaml
# content/readalong/scripture/manifest.yml
timing:
  rex: { leadIn: 3.5, tail: 2 }
  kjv-maxmclean: { leadIn: 1.2, tail: 0.8 }
```

| Kind | Manifest | Recording key |
|---|---|---|
| Scripture | `content/readalong/scripture/manifest.yml` | the chapter's resolved audio recording (`rex`, `kjv-maxmclean`, …) |
| Talks | `content/readalong/talks/manifest.yml` | `default` |
| Poems | `content/readalong/poetry/manifest.yml` | `default` |
| Hymns | `content/singalong/hymn/manifest.yml` | `default` |

The entry for the recording is used, else `timing.default`, else 0 and 0; zero, negative or
missing values are 0. Manifests are read on every text request (no restart). A manifest
that does not parse logs `text.timing.manifest-unreadable` and counts as none; one that
cannot be read logs `text.timing.manifest-failed`, and the text is served with 0 and 0.
No recording has measured values yet.

**A talk's session.** A talk's own YAML may carry `session:` ("Saturday Morning"); it is
shown on the talk's library row, in its text's `context` and as `metadata.session`. Nothing
derives a session from the file number, and the conference's `index.yaml` is not read for
it (its speaker names are mis-encoded). With no session, a conference is one list in file
order.

**Non-talks.** Items of a conference that are not talks are left out of the library, the
conference's queue (the `text:` conference, and a `talk:` conference queued through
local-content), speaker pages and talk search, and are never the talk picked from a
`talk:<series>/<conf>` id (which plays one unwatched talk); each still plays by its own id.
They are the titles
starting with "Sustaining of", "The Church Audit", "Church Auditing" or "Statistical
Report", and the title "Introduction", compared without case. The one list is
`isNonTalkTitle` in `__capabilities/content-catalog/server/domain/text/textIds.mjs`.

**Canonical ids.** Each text item has one id, which the text route, search, Continue and the
phone use (`canonicalTextId`, same file); older forms answer as it:

| Kind | Canonical | Also accepted |
|---|---|---|
| Scripture chapter | `readalong:scripture/<vol>/<version>/<firstVerseId>` | `scripture:<…>` |
| Talk | `talk:<series>/<conf>/<n>` (`talk:ldsgc/ldsgc202510/12`) | `readalong:talks/<…>`, `talk:ldsgc202510/12` |
| Poem | `readalong:poetry/<collection>/<nn>` | `poem:<…>` |
| Hymn | `singalong:hymn/<n>` | `hymn:<n>`, leading zeros |

Primary songs (`singalong:primary/…`) and `singalong:sacred/…` have no text kind and are
not part of read along. Collections are addressed as `text:` ids (`text:scripture/bom/alma`,
`text:talk/ldsgc/ldsgc202510`, `text:hymn`, `text:poem/remedy`); a pinned media action or a
link may name one.

### Canon texts

A read-along collection whose manifest says `presentation: canon` browses as numbered
text: volumes, then books, then numbered units, all read from an outline file. The
browse code names no text, so a collection of plays or a constitution works the same way
as scripture.

```yaml
# content/readalong/<collection>/manifest.yml
presentation: canon
levels: [volume, book, chapter]      # the last is the unit word ("3 chapters", "3 scenes")
outline: _canon/outline.yml          # volumes → books → each unit's file key
editions:
  names:                             # an edition folder's title; the folder name otherwise
    kjvf: King James Version
```

```yaml
# content/readalong/<collection>/_canon/outline.yml
- id: bom
  title: Book of Mormon
  children:
    - { id: alma, title: Alma, first: [33578, 33604, 33637] }   # unit n is first[n-1]
```

An edition is a folder under a volume (`bom/sebom/`). Its units are its files, matched to
the outline by the number their name starts with (`34541-alma-32.yml`). The files are
listed by name; none is opened to build the outline. An edition with no audio folder for
its volume is marked text only.

The edition is a setting on the id, not a level: `text:scripture/bom@readers` and
`text:scripture/bom/alma@readers` show that edition, and their rows carry it. A volume or
a book answers `edition`, `editionScope` and `editions` (each `{id, title, textOnly?}`)
so a client can offer the switch. With no edition on the id, the level shows the
household's (`household/media/text-editions.yml`, such as `{scripture: {ot: esv}}`, set
in /admin under Text editions), else the manifest's `defaults.<volume>.text`, else the first
edition folder. A book lists every unit in the outline; a unit the chosen edition lacks
is listed with `unavailable: true`, not playable, so the numbers stay in place.

`tools/scripts/generate-scripture-outline.mjs` writes scripture's outline from the
chapter files.

A read-along folder of more than 150 files is listed from its file names, without
reading each file.

### File Extension Support

Content files use both `.yml` and `.yaml` extensions. Talks use `.yaml`; hymns and scriptures use `.yml`. The song and read-along sources read both.

---

## Lists

Lists are YAML files in `data/content/lists/`, one folder per kind. Their items name content from any source by its id.
They are edited in Admin, under Content.

| Kind | Folder | Id | What it does |
|---|---|---|---|
| Menu | `menus/` | `menu:<name>` | People browse it and choose |
| Watchlist | `watchlists/` | `watchlist:<name>` | Picks what is next, by progress and dates. See [Watchlists](content-watchlists.md) |
| Program | `programs/` | `program:<name>` | Plays its slots in order |
| Saved query | `queries/` | `query:<name>` | Works out its items each time it is opened |

### Menus and programs

```yaml
title: Family Night
items:
  - label: Opening Hymn
    input: singalong:hymn/166
    fixed_order: true
  - label: Spotlight
    input: app:family-selector
    action: Open
  - label: Art
    input: canvas:religious/example.jpg
    action: Display
  - label: Closing Hymn
    input: singalong:hymn/108
```

- `action` is `Play` (the default), `Queue`, `List`, `Open`, `Display` or `Launch`. An `input` starting with `android:`
  opens an Android app ([Android app launch](android-app-launch.md)).
- The action may be a key instead: `play: { contentId: 'hymn:198' }`, `open: family-selector`. The file reader takes both.
  Admin saves `input` and `action`. An item with a bare `contentId:` and no action is not read.
- `label` is the name an administrator gave the item. It is shown before `title`, the item's own name.
- A space after the colon (`'app: gratitude'`) is allowed.
- A list may be a bare array of items, an object with `items`, or an object with `sections`.

### Programs

A program has one slot per item:

```yaml
- label: Intro
  input: 'media: sfx/intro'
- label: News
  input: 'query: dailynews'
- label: Weekly study
  input: 'watchlist: study'
- label: Conference talk
  input: 'talk: ldsgc'
  days: Weekdays
- label: Wrap Up
  input: 'app: wrapup'
  action: Open
```

A slot plays one item: the one in progress, else the first not yet watched, else the first. The options that change this
are in [Content navigation](content-navigation.md#programs).

### Saved queries

A query's items are worked out when it is opened. Each entry has one of these types; any other type gives nothing.

| `type` | Gives |
|---|---|
| `freshvideo` | The newest unwatched video of the folders in `sources:` |
| `immich` | Photos and clips by date, people or tags |
| `plex` | One named item, playlist or show (`contentId: plex:<id>`) |
| `surround-segments` | Timed pieces of recordings, shuffled |
| `reviewed-rotation` | Approved videos, in an order that turns with the day |
| `titlecard` | One slide of text |

```yaml
# data/content/lists/queries/dailynews.yml
title: Daily News
type: freshvideo
sources:
  - news/example_channel
  - news/another_channel
```

A query may also hold `items:`, a list of such entries, of `query: <name>` references and of title cards. An entry's
`days:` keeps it to those days. The photo options, title cards and background music are in
[Content slideshows](content-slideshows.md). A person may keep queries of their own in `data/users/<name>/config/queries/`;
the household's query wins when both have the name.

#### Queries that hold titles to look at

Four more types, under `items:`, answer with titles and their covers instead of something to play. They are for shelves
(On display, [Media app technical reference](../media/media-app-technical.md), 2.9c).

| `type` | Gives |
|---|---|
| `titles` | The titles of `ids:`, in that order |
| `list` | Everything in the container `id:`: a collection, a series, a menu |
| `newest` | The last title of each container of `ids:`, which for a magazine is its newest issue |
| `films` | Films of the Plex `library:`, each option by choice: rated one of `ratings:`, and either last played more than `notPlayedFor:` days ago or the last `newest:` added |

```yaml
# data/content/lists/queries/sample-shelf.yml
title: Sample shelf
items:
  - { type: titles, ids: ["plex:<id>"] }
  - { type: list, id: "plex:<collection>" }
  - { type: newest, ids: ["komga:series:<id>"] }
  - { type: films, library: 1, notPlayedFor: 365, ratings: [G, PG] }
```

A film that Plex never saw played is not "not played for" any time, and is left out. Opened as a queue, these entries
play nothing, so search leaves out a query that has no other kind.

---

## Companion views

When [two screens share a room](../core/screen-framework.md#two-screens-in-one-room), the household's media app config says for
what the second one shows something, by the library of what is playing on the first. Without this block it is off.

```yaml
companion:
  default: off
  libraries:          # names as the library has them
    Concerts: show
    Audiobooks: show
    Home Videos: mirror
  activities:         # for what has no library, by its kind: piano, reading, slideshow, game, art, camera, learning
    piano: show
    reading: show
  piano:              # the notes played
    history_minutes: 5
```

The values are `off`, `mirror` and `show`. What `show` draws depends on what is on: the score, the notes played, or how
far it is and what follows. Any other word is `off`, and so is the `false` that YAML makes of an
unquoted `off`. A library that is not listed takes `default`.

The notes played drift away from the keyboard on a log scale, so older playing draws together instead of leaving the
screen. `piano.history_minutes` is how far back it goes: 5 when absent, 60 at most. Pausing keeps the notes.
The view pans and zooms to the part of the keyboard in use, and after ten seconds without a note shows all of them again.

## Reusable list values and projections

The content catalog exposes `server/list-codec.mjs` for the existing list normalization, serialization, cascade and action extraction rules. It preserves the legacy persistence format; runtime action decorations are projection values and are not list settings. `server/list-menu-projector.mjs` projects a canonical list into an internal `{id, title, image, items}` envelope containing content `Item` entities. Its `sourceId` identifies the caller's list; authored order follows sections and items. An optional `artworkForUid(uid)` callback supplies artwork for items without explicit images, and an optional `resourcePresenter(resource)` presents resolved thumbnail resources. The optional action decorator receives isolated `{item, resolved}` values and returns an item with runtime actions, or returns nothing to retain the original projection.

`portable/list-structure.mjs` exports `applyListEdit(list, edit, {ids})` for UID-addressed list edits. Section and item UIDs must be unique nonblank strings. It supports add, update, move, delete, duplicate and swap item operations and add, update, move, delete and duplicate section operations; its result contains the copied list, an old-to-new `idMap` for duplication, and `removedUids`. `ids.item()` and `ids.section()` allocate fresh identities. Explicit artwork moves with content; callers can use `idMap` to copy UID-associated resources. Invalid edits throw an error with `code: 'invalid_list_edit'` and a field identifying the problem. Existing index-based list administration remains separate.
