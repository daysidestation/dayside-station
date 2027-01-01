# Library

See [Content types](../content/types.md) for the hierarchy and [Library access](../content/library-access.md) for local, windowed and remote use.

The Library page shows everything the household can browse, grouped by what you
do with it (Watch, Listen, Read, Learn, ...) instead of by where it is stored. A
shelf draws from one or more content sources; a library no shelf names still
shows, under **Other**, so nothing goes missing.

| Part | Where |
|---|---|
| Config | `household/media/library.yml`, referenced from `household/media/config.yml` as `library: { $ref: library.yml }` |
| Example | [`__docs/configuration/demo/data/household/media/library.example.yml`](../../configuration/demo/data/household/media/library.example.yml) |
| Rules (pure) | `__capabilities/content-catalog/server/domain/library/library.mjs` |
| Service | `__capabilities/content-catalog/server/application/LibraryService.mjs` |
| Routes | `__capabilities/content-catalog/server/api/library.mjs`, mounted at `/api/v1/library` |
| Wiring | `createLibraryApi` in `__capabilities/content-catalog/server/composition/api-context.mjs` |

The config is read on every request, so a config reload applies at once.

## Choosing where to play

On a book or album page the header offers speakers as well as screens.
A header choice applies to later plays. The arrow beside Play or Listen
opens the list for one play. When a screen has stopped reporting, the
header, Play button, Move to menu, the Play on a screen list and Today's
first Play say so before you send anything. A screen counts as not
reporting after two minutes without a report, not when it is a report or
two late.

A play or queue link can supply only an item ID. The player bar looks up
the title as soon as the item appears, even before a queued item starts.
When the device reports idle at the end of a queue, Devices drops the
earlier playback report while keeping any other active session visible.

## Config

```yaml
groups:
  - title: Watch                      # a band on the page, in this order
    shelves:                          # tiles, in this order
      - key: movies                   # stable id: letters, digits, - or _ (also the art file's name)
        title: Movies                 # the tile's name
        word: Films                   # one word under the title (optional)
        kind: film                    # what it holds (optional; see "Kinds")
        art: library/shelves/movies.png   # under the media image folder (optional)
        from: ["plex:6"]              # content ids, one or more
      - key: kids-music
        title: Children's Music
        levels: [series, album, song] # what each level down holds (optional; see "Levels")
        panels: { collections: Curations, genres: off, decades: off }   # tab names, tabs off (optional)
        from: ["plex:10"]
hidden: ["plex:14"]                   # libraries kept off the page, Other included
```

`from` takes library-level content ids, or one of the household's own lists:

| Id | Library |
|---|---|
| `plex:<section>` | A Plex library section, by its section number (`plex:library/sections/<n>/all` is read the same). In this file a bare number is a **section**, never a rating key. |
| `plex:item:<ratingKey>` | One Plex item: a collection ("LDS" films out of Movies) or an artist (General Conference out of Speech). A shelf by subject rather than by where things are stored; its items still show in their own section's shelf too. |
| `abs:lib:<id>`, `komga:lib:<id>` | An Audiobookshelf or Komga library |
| `immich:`, `<instance>:` | A whole Immich server (each extra Immich instance has its own name, e.g. `familyphotos:`) |
| `text:<collection>` | One text collection (`text:scripture`) |
| `retroarch:<console>` | One console's games (`retroarch:snes`). Name every console on one shelf for all the games |
| `singalong:<set>`, `readalong:<set>` | A sing-along or read-along set (`singalong:hymn`, `readalong:scripture`) |
| `plex:playlists`, `program:`, `watchlist:`, `menu:` | The household's playlists, programs, watchlists and custom lists. They are ordinary shelves: put them in a group of their own (for example "Your lists" first) to place them. |

What cannot be used is left out and logged once per config load as
`library.config.problems`: a group with no title, a shelf with a bad or repeated
key or no title, a `kind` that is not a media kind, `art` that is absolute or
climbs out with `..`, and a leftover top-level `lists:` block (no longer read; name
those ids in a shelf's `from`). A shelf source that `hidden` also lists is
dropped from the shelf.

### Levels and tabs

A source's own level names are a default, not a fact: Plex calls Children's
Music's entries *artists*, but they are series, brands and channels (Alfred's,
Joy School, Family Jewels). A shelf names what its levels hold, and its tabs:

- `levels`: one entry per level down, from the shelf's own rows. A word
  (`series`, `album`, `song`), its plural made by `pluralWord` (a word ending in
  s stays, ch/sh/x/z take -es, a consonant + y takes -ies, else +s), or
  `{one, many}` for a plural that rule gets wrong. The shelf answer carries them
  as `shelf.levels: [{one, many}]`. The phone carries them down as you open the
  shelf (each row is given the words for the level under it), so an album page
  says "83 songs" and not its kind's "tracks". Left out, each kind keeps its own
  words.
- `panels`: a map renames a tab or turns it off (`off` or `false`):
  `{all: Programs, collections: Types, genres: off}`. A list (`[all]`) offers only
  those tabs, under their own names.
- The `all` tab is named by `panels.all`, else by the first level's plural
  ("32 Series"), else by the shelf's title.

A problem (an unknown tab, a level with no word) is named in
`library.config.problems`.

### Art

`art` is a path under the media image folder (`media/img`), served at
`/api/v1/static/img/<art>` (which takes `?w=` and `?h=` to resize). The tile's
`art` is that URL only when the file exists; otherwise `art` is `null` and the
tile carries `covers`, up to four of the shelf's newest item pictures, taken in
turn from each source, so the client can draw a mosaic.

### Kinds

A shelf's `kind` is one of the fixed media kinds (`show`, `course`, `film`,
`clip`, `collection`, `sessions`, `music`, `book`, `talks`, `poems`,
`scripture`, `hymns`, `songs`; see [content playback](../content/content-playback.md)).
It works the way `play_on_demand.library_kinds` does, and wins over it:

- For a Plex section on a shelf, the shelf's kind is laid over `library_kinds`
  by section number (a section number is matched before a library title). Every
  reader of `library_kinds` sees the result through `playOnDemandWithShelfKinds`
  / `mediaLibraryKinds`: the queue and play routes, the list, queue and Continue
  answers, the phone's audio libraries and prewarm. When two shelves name the
  same section, the first one decides.
- On a shelf's own listing every item takes the shelf's kind unless it carries
  its own (a Plex `kind:` label or a kind its source declares).
- A library no shelf names keeps `library_kinds`, then its source's default.

## Other

Every library the content catalog knows that no shelf names and `hidden` does
not list becomes a tile in a last group titled `Other`. The libraries are:

- the root listing of `plex` (sections), `abs` and `komga` (libraries),
  `singalong` and `readalong` (sets), when that source is registered;
- each source in the `gallery` category (every Immich server), as one library.

Lists, programs, queries, apps, games, files and single-item sources (`youtube:`,
`freshvideo:`) are not libraries. An Other tile uses the library's own
title, `word: null` and `art: null`; its `key` is its content id (`plex:12`,
`komga:lib:0ABC`), and its kind is what `library_kinds` or the source says.

## `GET /api/v1/library?surface=phone`

A tile can supply an `opens` content ID, on every answer. A shelf whose one source is a songbook or a text
collection opens that source. A single poem book
(`readalong:poetry/<book>` or `text:poem/<book>`) opens `text:poem/<book>`.
For `readalong:poetry` the cover lookup also identifies a sole book. Several
books open the `text:poem` directory. Loose files and mixed sources keep
their own shelf page.

`surface` names the asking surface. `phone` leaves out a shelf whose sources are all Komga's: the phone app opens no
pages. Every other surface gets every shelf.

```json
{
  "groups": [
    { "title": "Watch", "shelves": [
      { "key": "movies", "title": "Movies", "word": "Films", "kind": "film",
        "art": "/api/v1/static/img/library/shelves/movies.png", "covers": [], "from": ["plex:6"], "count": 412 },
      { "key": "documentaries", "title": "Documentaries", "word": "True", "kind": "film",
        "art": null, "covers": ["/api/v1/display/plex/9004", "/api/v1/display/plex/9005"], "from": ["plex:12", "plex:13"], "count": 76 }
    ] },
    { "title": "Other", "shelves": [
      { "key": "plex:9", "title": "Radio Plays", "word": null, "kind": "music",
        "art": null, "covers": ["/api/v1/display/plex/9009"], "from": ["plex:9"], "count": 38 }
    ] }
  ]
}
```

- `covers` is empty when `art` is set, or when a source failed.
- `from` is what the shelf is made of, each id in its one spelling (`plex:<section>`). The web app
  lists the whole answer as its Catalog, and reads `from` to turn an old address with a section number into the shelf's own.
  The address of a whole source goes to the one shelf that holds everything the shelves take from it, from
  more than one of its folders: `retroarch:snes`, `retroarch:n64` and the rest on one Games shelf.
- `count` is how many items the shelf holds, summed over its sources; it is left
  out when any source could not say.

### A source that is down or slow

Each source read has a 2.5 s deadline. A failure is logged
(`library.source_failed`, `library.discovery_failed`) and the shelf still
appears, with `covers: []` and no `count`. A shelf's covers and count are kept
for ten minutes, a failure for thirty seconds; the libraries a source lists for
Other are kept for ten minutes.

What is kept is the household's, read without anyone's content limits. Each answer has
only what its caller may see (`createCallerContent`, see
[content sources](../content/content-sources.md)): covers, panels, items and the Other
libraries. They are not told of a shelf with nothing on it they may see, nor of one that could
not be checked, and a group with none left is left out. A caller with limits gets no `count` on a tile and `null` on the `all` panel,
since the household's count would say how much is hidden.

## `GET /api/v1/library/shelf/<key>?panel=&page=&take=`

A shelf's contents in the same item format as `GET /api/v1/list/<id>` (what the
phone's `BrowseTree.fromList` reads). Each item keeps its own content id, so
tapping through goes to the existing per-source endpoints (`/list/<id>`,
`/play/<id>`, `/queue/<id>`). `page` counts from 1; `take` defaults to 60 and is
held to 200. `skip` is read as the list route reads it when `page` is not given.
`<key>` is a shelf key or an Other tile's key. An unknown key is a 404.
While the settings, or the source an Other tile's key names, cannot be read, nobody can say whether there is such a
shelf: that is a 503 (`source_unreachable`), which the app offers to try again. The Library says "That isn’t in the
Library" only for a 404.

**Panels**: a shelf drawn from Plex sections also answers `panels`, the views
the phone swipes between, and `panel`, the one this answer holds. In order, each
left out when empty:

| `key` | `title` | `count` | Items |
|---|---|---|---|
| `collections` | Collections, or the shelf's `panels.collections` | how many | each section's own collections (household-curated), in `from` order and Plex's order, with their art |
| `all` | `panels.all`, else the first level's plural ("Series"), else the shelf's title ("Movies") | the sections' total (null when a section could not say) | the shelf's items, answered as below |
| `genres` | Genres | how many | one container per genre: `plex:library/sections/<n>/all?genre=<tag>` lists that section's items in it |
| `decades` | Decades | how many | one container per decade, newest first: `plex:library/sections/<n>/all?decade=1990&sort=year` lists them by year |

`?panel=<key>` picks one; absent or unknown, the first panel is answered.
Collections come first only when the shelf has at least five
(`LEADING_COLLECTIONS_MIN`); with fewer (Talks has one) `all` leads and the few
collections follow it. `skip`/`take`/`page` page that panel and `total`
is its count. Collections, genres and decades answer in the merged form below
(`id: "library:<key>"`); `all` answers exactly as a shelf without panels does.
The panel lists are read whole and kept for a minute; one that fails is logged
(`library.panel_failed`) and left out.

With several sections, the collections are concatenated in `from` order; genres
(A-Z) and decades (newest first) keep one entry per section, since each id lists
one section. A title two sections share is told apart by the section's title:
"Action (Documentaries)". A shelf with no Plex section has no `panels` key.

Genre and decade ids are path ids: in a URL, encode them
(`/api/v1/list/plex/library/sections/6/all%3Fgenre%3D4493`). Their titles come
from the filter ("Action", "1990s"), on `/list` and `/info` alike.

```json
{ "id": "library:movies", "title": "Movies", "label": "Movies", "total": 35, "page": 1, "take": 60,
  "shelf": { "key": "movies", "title": "Movies", "word": "Films", "kind": "film", "from": ["plex:6"] },
  "panels": [ { "key": "collections", "title": "Collections", "count": 188 },
              { "key": "all", "title": "Movies", "count": 412 },
              { "key": "genres", "title": "Genres", "count": 35 },
              { "key": "decades", "title": "Decades", "count": 14 } ],
  "panel": "genres",
  "items": [ { "id": "plex:library/sections/6/all?genre=4493", "title": "Action", "label": "Action",
               "type": "genre", "itemType": "container",
               "queue": { "contentId": "plex:library/sections/6/all?genre=4493", "plex": "library/sections/6/all?genre=4493" },
               "list": { "contentId": "plex:library/sections/6/all?genre=4493", "plex": "library/sections/6/all?genre=4493" } } ] }
```

**One source**: the answer is exactly the list route's answer for that id
(Plex sections are paged by Plex), plus `shelf`, `page` and `take`:

```json
{ "plex": "library/sections/3/all", "assetId": "library/sections/3/all", "source": "plex",
  "path": "library/sections/3/all", "title": "Films", "label": "Films", "image": "...",
  "info": null, "parents": null, "total": 412,
  "items": [ { "id": "plex:301", "title": "A Winter Garden", "type": "movie", "itemType": "leaf",
               "thumbnail": "/api/v1/display/plex/301", "play": { "contentId": "plex:301", "plex": 301 },
               "year": 1949, "duration": 5400, "terms": { "kind": "film", "...": "..." },
               "relations": { "tree": [], "credits": [] }, "art": { "url": "...", "shape": "tall" } } ],
  "terms": { "kind": "film", "...": "..." }, "relations": { "...": "..." }, "art": { "...": "..." },
  "shelf": { "key": "movies", "title": "Movies", "word": "Films", "kind": "film", "from": ["plex:6"] },
  "page": 1, "take": 60 }
```

**Several sources**: every source is listed whole, the lists are merged and
sorted by title (the source's sort title, else the title without a leading
"The", "A" or "An"; numbers in order), and one page is answered. The merged list
is kept for a minute.

When every source is one sing-along set (`singalong:hymn`,
`singalong:primary`, ...) and answers only leaves, the items are the sources themselves, as albums in
`from` order: `{ "id": "singalong:primary", "title": "Primary Songs",
"itemType": "container", "childCount": 239, "thumbnail": "<the songs' cover>",
"list": { "contentId": "singalong:primary", "singalong": "primary" } }`. The
title is the one the songs give their parent. Opening one is `/api/v1/list/<id>`,
in number order, each song carrying its number as `itemIndex`.

```json
{ "id": "library:documentaries", "title": "Documentaries", "label": "Documentaries",
  "image": null, "info": null, "parents": null, "total": 2, "page": 1, "take": 60,
  "shelf": { "key": "documentaries", "title": "Documentaries", "word": "True", "kind": "film",
             "from": ["plex:12", "plex:13"] },
  "items": [
    { "id": "plex:501", "title": "Across the Northern Sea", "type": "show", "itemType": "container",
      "childCount": 2, "thumbnail": "/api/v1/display/plex/501",
      "queue": { "contentId": "plex:501", "plex": 501 }, "list": { "contentId": "plex:501", "plex": 501 },
      "terms": { "kind": "film", "...": "..." } },
    { "id": "plex:401", "title": "The Lighthouse Keepers", "type": "movie", "itemType": "leaf",
      "play": { "contentId": "plex:401", "plex": 401 }, "terms": { "kind": "film", "...": "..." } }
  ],
  "terms": { "kind": "film", "...": "..." }, "relations": { "...": "..." }, "art": { "...": "..." },
  "unavailable": ["plex:13"] }
```

`unavailable` names the sources that failed or timed out (8 s each); it is left
out when every source answered. A one-source shelf whose source fails answers
this merged form with no items and `unavailable: [<id>]`. The page of the shelf then
says that it couldn't be read, never that it is empty; with only some sources
missing it shows the rest under "Part of this shelf couldn’t be read". Both have Retry.

## Logs

| Event | When |
|---|---|
| `library.overview` | Each page answer: surface, group and shelf counts, Other count |
| `library.shelf` | Each merged shelf answer: key, panel, total, page, unavailable |
| `library.config.problems` | Once per config load, when something in `library.yml` is left out |
| `library.source_failed` | A shelf's covers read failed or timed out |
| `library.discovery_failed` | A source's library list (for Other) failed or timed out |
| `library.shelf_source_failed` | A source of a shelf's listing failed or timed out |
| `library.panel_failed` | A Plex section's collections, genres or decades could not be read; that panel is left out |

## A list's order (`GET /api/v1/list/...?sort=`)

`?sort=` orders any list, whatever its source: `year`, `newest`, `title`,
`added`, `rating` (ListOrder, in the content-catalog domain). A collection reads
by `year` when none is asked. An ordered list is read whole and ordered by the
browse service (never a source page), and the answer carries `order` and
`orders` (`[{key, title}]`) for a picker. A list with a fixed order (a playlist)
keeps it.

## Reading

Magazines, comics and scanned books come from Komga, ebooks from Audiobookshelf. Every such row, in a search, a list or
an item's own answer, says `mediaType: document`, and `contentFormat` says how it opens: `readable_paged` (pages) or
`readable_flow` (an ebook). `lib/reading.js` in the web app is the one place that reads this.

| | Tap | Verbs |
|---|---|---|
| Pages | Its page | Read (where it says), and under its ▾ Read here and Another screen… |
| A series | Its issues | Opens as a list |
| A single item (a file with no series) | Its page | Read, as pages have |
| An ebook (EPUB or PDF) | Its page | Read, as pages have |
| An ebook in another kind of file | Its page | None: it says which kind of file it is |

Nothing to read is offered to play, queue or shuffle.

**Search.** Komga's own search looks at one title at a time, so a magazine and a month together find nothing there. The
adapter keeps an index of every series, single item and issue: read at boot, reused for an hour, and answering while the
next is read. Every word has to be in the issue's title or its series' title. Series and single items come first, then
issues whose own title has the words, then the rest, newest first. `komga.libraryId` keeps to some libraries
([scopes](./search-scopes.md)).

**Lists.** A long series or library is paged by its source (`getListPage`), with the whole count. A library lists its
series and single items together, by title.

**Where Read opens it.** A person at their own computer reads on it: the one `browser` device whose `owner` they are,
when its app is running and shows pages. The button says **Read on your Mac**, and a screen picked for one article or for
films does not change it. With that app not running, Read opens here. Everyone else gets the rule a film follows: the
chosen screen (Plays on), else the screen this browser last read on, else here; a screen that shows no pages is passed
over. It is one button, and its ▾ has the other ways: **Read here** and **Another screen…**. The feed's Read is the same
rule (`habits/useReadDestination.js`).
