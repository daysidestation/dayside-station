# Content Model

See [Content types](../content/types.md) for the hierarchy and [Library access](../content/library-access.md) for local, windowed and remote use.

Every piece of content has a compound id, `{source}:{localId}`. Four independent things describe it: the **source** that
holds it, its **format**, its **capabilities**, and whether it is a **container** or a **leaf**.

```
plex:12345
singalong:hymn/198
files:video/clips/beach-day.mp4
```

The local id is opaque to the system. Each source reads it in its own way. How a typed or saved id becomes a source and a
local id is in [ContentIdResolver](content-id-resolver.md).

---

## Sources

A source is one adapter registered in the `ContentSourceRegistry` at startup. Its `source` name is the first half of its
ids. Which sources exist depends on what the installation has: a source with no host, key or folder is not registered.
`GET /api/v1/content/sources` lists what is there. What each one does is in [Content sources](content-sources.md).

| Source | Prefixes it answers | Holds |
|---|---|---|
| `files` | `files`, `media`, `file`, `fs` | Media files under the media folder |
| `plex` | `plex` | Films, shows, music, courses |
| `local-content` | `talk`, and `scripture`, `hymn`, `primary`, `poem` where no alias takes them | Conference talks and clips |
| `list` | `menu`, `program`, `watchlist` | The household's own lists |
| `query` | `query` | Saved queries |
| `freshvideo`, `stream`, `url`, `youtube`, `plex-live` | their own names | Downloaded news, web video, live channels |
| `immich` and any further Immich server | their own names | Photos and home video |
| `abs` | `abs` | Audiobooks and ebooks |
| `komga` | `komga` | Comics and magazines |
| `canvas-filesystem` | `canvas` | Pictures to show on a screen |
| `singalong`, `readalong` | their own names | Songs with words; scripture, talks and poems with words |
| `text` | `text` | The Read along library, built from the two above |
| `app` | `app` | The station's own apps |
| `retroarch` | `retroarch` | Emulator games |

A source also has a **provider** and a **category** (for example provider `immich`, category `gallery`). A search may name
any of the three.

A collection (hymns, a poetry folder) is not a source. It is a folder inside `singalong` or `readalong`, so adding one
needs files and no code. See [Content configuration](content-configuration.md#collections).

---

## Content format

The format says what the content is, and so what draws it.

| Format | Is | Drawn by |
|---|---|---|
| `video`, `dash_video`, `hls_video` | A video stream | VideoPlayer |
| `audio` | An audio stream | AudioPlayer |
| `image` | A picture | ImageFrame |
| `singalong` | Words that scroll with a song | SingalongScroller |
| `readalong` | Words that scroll with a reading | ReadalongScroller |
| `readable_paged` | Fixed pages | PagedReader |
| `readable_flow` | An ebook file | FlowReader |
| `app` | An app with its own screen | PlayableAppShell |
| `titlecard` | A slide of text made by a query | TitleCardRenderer |
| `webview` | A web page shown as it is | WebViewRenderer |

The format is worked out on the server by `resolveFormat.mjs`
(`__capabilities/content-catalog/server/domain/utils/`), never from the id. First answer wins:

1. `item.metadata.contentFormat`
2. the adapter's `contentFormat`
3. `item.mediaType`
4. `list`, for an item with no media address that has children
5. `video`

`GET /api/v1/play/:source/*` answers one item in any format. The fields are in [Content playback](content-playback.md).

---

## Capabilities

What can be done with an item. A source may list them itself (`getCapabilities`). Otherwise they are read from the item.

| Capability | Meaning | Route |
|---|---|---|
| `playable` | It can be played | `GET /api/v1/play/:source/*` |
| `readable` | It opens in a reader | `GET /api/v1/play/:source/*` |
| `listable` | It has children | `GET /api/v1/list/:source/*` |
| `queueable` | It flattens to playable items | `GET /api/v1/queue/:source/*` |
| `displayable` | It has a picture | `GET /api/v1/display/:source/*` |

`displayable` is not the `image` format. A film is `displayable`, because it has a poster, and its format is `video`.
A photo is `displayable` and its format is `image`.

### Showing a picture on any screen

A `display` intent reaches a screen as a `display:content` action, however the screen is controlled. A screen controlled by
address (`content_control`) receives `?display=<contentId>`. A WebSocket screen receives a structured `display` command
carrying `params.contentId`. Two options travel with either: `stay` (`show` or `under`) keeps the picture under
whatever opens next, and `silent` leaves out its music. `display=art:<preset>` shows the framed-art surface this way,
whether or not that screen has a screensaver. See [Screen configs](../screen-configs.md).

---

## Item type

| Item type | Meaning | Examples |
|---|---|---|
| `container` | You browse into it | A show, an album, a songbook, a menu |
| `leaf` | You act on it | An episode, a song, a photo |

Item type does not depend on the source or the format.

---

## The Playable Contract

Everything that draws playable content takes the same props and reports through the same callbacks, so a queue can mix
formats. It is described in [Content playback](content-playback.md#the-playable-contract), with how `play` and `open`
differ for an app.
