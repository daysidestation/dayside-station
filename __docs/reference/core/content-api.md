# Content HTTP API

The routes that read media from every source: Plex, files on disk, hymns,
scripture, talks, poetry, comics and others. What the play and queue answers mean
to the Player is in [Content playback](../content/content-playback.md). What each
source offers is in [Content sources](../content/content-sources.md).

Every route is under `/api/v1`.

## Ids

An item's id is `source:localId`:

- `plex:12345`: a Plex item by rating key
- `files:audio/music/song.mp3`: a file, by its path in the media folder
- `singalong:hymn/2`, `singalong:primary/5`: songs by number
- `readalong:scripture/bom/sebom/31103`: a scripture chapter
- `readalong:poetry/remedy/01`: a poem
- `talk:ldsgc/ldsgc202510/12`: a talk (the older `readalong:talks/…` id answers the same item)

A route takes the two parts as path segments, `/play/plex/12345`, or the whole id
as one, `/play/plex:12345`. Older ids such as `hymn:113` are resolved through
aliases.

## Routes by intent

| Route | Purpose | Returns |
|---|---|---|
| `GET /info/:source/*` | Item metadata | Metadata and `capabilities[]` |
| `GET /display/:source/*` | A picture of the item. For Plex, `?w=&h=` resizes to fit | Redirect or image |
| `GET /play/:source/*` | How to play it, with the place it was left at | One playable |
| `GET /list/:source/*` | Contents of a container | `items` |
| `GET /queue/:source/*` | A container as an ordered queue | Playables |
| `GET /siblings/:source/*` | The item's parent and its peers | Parent and `items` |
| `GET /stream/:contentId` | The media itself | Bytes, with ranges |
| `GET /content/query/search` | Search across sources | Results |

Scripture requests accept short references: `/info/scripture/nt` (a volume) and
`/info/scripture/dc88` (a section). A volume answers as one container item with
no chapter listing. `volumeTitles` in the scripture manifest overrides its title.

A Plex artist or album's info carries Plex's Country, Genre and Style tags as
string arrays, `metadata.countries`, `metadata.genres` and `metadata.styles`,
each left out when empty. The phone's author and artist pages read them.

### Path modifiers

Add these after the id on `/list` and `/item`, separated by slashes or commas:

| Modifier | Effect |
|---|---|
| `playable` | Flatten to playable items |
| `launchable` | Only items that open on a device |
| `shuffle` | Random order. On `/play`, one random item of the container |
| `recent_on_top` | Sort by when each was last picked in a menu |

`POST /list/menu-log` with `{ "assetId": "…" }` records a menu pick for
`recent_on_top`.

### Play answer

```json
{
  "id": "plex:12345",
  "assetId": "plex:12345",
  "mediaUrl": "/api/v1/stream/plex:12345",
  "mediaType": "video",
  "format": "video",
  "title": "Movie Title",
  "duration": 7200,
  "resumable": true,
  "resume_position": 3600,
  "resume_percent": 50,
  "lastPlayedAt": "2026-11-26T21:15:00-08:00",
  "thumbnail": "/api/v1/display/plex/12345"
}
```

`lastPlayedAt` (ISO 8601 with the household offset) is present only beside a
`resume_position` in seconds, and only when a time is recorded.

## Page manifests

`GET /content/manifest/:source/*` is the page list of a paged item, such as a
Komga book. The paged reader fetches the `manifestUrl` named by the play answer.
Shape and validator: `shared/contracts/reading/pageManifest.mjs`.

```json
{
  "title": "August 2010",
  "totalPages": 128,
  "readingDirection": "ltr",
  "pages": [
    { "index": 1, "url": "/api/v1/proxy/komga/page/BOOKID/1", "width": 3200, "height": 4810,
      "label": "Page 1", "description": "Scanned page 1 of 128" }
  ],
  "credits": []
}
```

`width` and `height` are left out when the source does not know them. Answers 404
for an unknown source or one without page manifests, and 502
(`code: manifest_unavailable`) when the source cannot be read or lists no usable
pages.

## Progress

`POST /content/progress/:source/*` with `{ "seconds": 3600, "duration": 7200 }`
saves a watch position. Both must be numbers.

## Talk audio

`GET /proxy/local-content/stream/:type/*` streams a local file with range
support, for the types `scripture`, `hymn`, `primary`, `talk` and `poem`.

**`?stream=audio` (talks only)** is the talk's sound alone, as `audio/mp4`. The mp4's
first audio track is stream-copied (no re-encode) into an `.m4a`, so it shares the
mp4's timeline (resume positions, text anchors and timings carry over). Because the
codec is copied, the source audio must be one the mp4 muxer accepts (AAC in practice).

- Made once, on the first request, into
  `<mediaBasePath>/_derived/talk-audio/<series>/<conference>/<n>.m4a` (temp file, then
  rename). Staleness is by mtime: an `.m4a` older than its mp4 is made again.
- Requests for one talk that arrive while it is being answered share that answer (one
  ffmpeg run). At most two ffmpeg runs at once across talks; others wait.
- A failed build is remembered for that mp4 (by its mtime) for 10 minutes: until the
  mp4 changes or the time passes, the talk answers 503 without running ffmpeg again.
- Temp files left by a killed build (older than the 120 s ffmpeg timeout) are removed
  the next time that talk is built.
- Served with ranges, `ETag` and `Last-Modified` (a rebuilt file gets a new `ETag`)
  and `Cache-Control: private, no-cache`: clients may store it but revalidate every time.

Answers: `422 {error:'no_audio_rendition'}` for any other type, `400
{error:'invalid_talk_id'}` for an id that is not plain `[A-Za-z0-9_-]` segments, `404`
when the talk has no video, `503 {error:'rendition_failed'}` (with `Retry-After: 30`)
when it cannot be made (for a remembered failure, `Retry-After` is the seconds left
in the failure memory). Logs `text.rendition.made {id, ms, bytes}` /
`text.rendition.failed {id, ms, error}` per build, and `proxy.talk-audio.failed {type,
path, code, error}` for every 503: warn, or debug when the code is
`RENDITION_FAILED_RECENTLY` (already logged when it failed).
Code: `__capabilities/content-catalog/server/adapters/text/TalkAudioRendition.mjs`.

## Older routes that still answer

| Route | Use instead |
|---|---|
| `/local-content/*` | See [its Catalog equivalents](../content/content-sources.md#legacy-routes-and-their-catalog-equivalents) |
| `/item/:source/*` | `/info` for one item, `/list` for a container |
| `/content/:source/info/:id`, `/content/:source/image/:id` | `/info`, `/display`. They redirect |

## Code

| Routes | File |
|---|---|
| `/info`, `/display`, `/list`, `/siblings`, `/stream`, `/content`, `/local-content` | `__capabilities/content-catalog/server/api/` |
| `/play`, `/queue` | `__capabilities/playback/server/api/` |
| `/item`, `/proxy` | `__backend/src/4_api/v1/routers/` |
| Sources | `__capabilities/content-catalog/server/adapters/`, and the media applications |
