# Saved queries

A saved query is a named YAML file that says which content to gather. It is worked out each time it is opened, so its
answer follows the library: new issues, today's photos, films nobody has watched for a year.

This page is about what a query is, what each kind answers, and which part of the system decides what.

## Where the line runs

**A query decides what. Whoever uses it decides what happens to it.**

| Part | Decides | Kept in |
|---|---|---|
| Query | Which titles, and in what order: sources, filters, sorting, limits, "not played for"; and the cards written between them | `content/lists/queries/<name>.yml` |
| Display (On display in the Library) | How they are laid out to look through: tab, rows, pins, titles left out, daily or weekly turn, the dates it is up | `household/media/displays.yml` |
| Player | How they are played through: the next episode, the tracks of an album, shuffle, resuming, how long a card stands, music underneath | The queue, a program, and today some query files: see [Where the line is crossed](#where-the-line-is-crossed) |
| Feed | Which cards a person sees among the others: tier, priority | The same folder; see [Feed query system](../feed/feed-query-system.md) |

To place a new setting, ask: **would it matter if nobody pressed Play?** "The newest 24" would, so it belongs in the query.
Shuffle would not, so it is the player's. "Changes every Monday" is about the shelf, so it is the display's.

A card somebody wrote (`titlecard`: a title, some words, a picture) is content like the titles around it, so it belongs in
the query. How long it stands and how it moves are the player's. Today only the player draws cards; a display does not.

What one person may see is a [content limit](../media/media-app-technical.md). It is no setting of a query and does not
go in the file.

## The file

| | |
|---|---|
| Household | `data/content/lists/queries/<name>.yml` |
| One person's | `data/users/<name>/config/queries/<name>.yml` |
| Id | `query:<name>` |

When both have the same name, opening `query:<name>` gives the household's. The feed does the opposite: there a person's
own file replaces the household's.

```yaml
# One source
title: Daily News
type: freshvideo
sources:
  - news/example_channel
  - news/another_channel
```

```yaml
# Several, one after another
title: Sample evening
items:
  - { type: plex, contentId: "plex:<id>" }
  - { query: daily-news }
```

| Field | Meaning |
|---|---|
| `title` | Its name. Without one, the file's name |
| `cover` | The picture for the query as a whole |
| `type` | The kind, for a file with one source |
| `items` | A list of entries. Each has a `type`, or a `query:` that names another query |

## The kinds

There are two families. They share the file, the folder and the service that reads it, but each is worked out by code of
its own, and neither answers for the other.

### Items to play

Worked out by `QueryAdapter`. The answer is ready for a queue: a show is already opened into its episodes.

| `type` | Gives |
|---|---|
| `freshvideo` | The newest unwatched video of the folders in `sources:` |
| `immich` | Photos and clips by date, people or tags |
| `plex` | What one named item, playlist or show plays (`contentId: plex:<id>`) |
| `surround-segments` | Timed pieces of recordings, shuffled |
| `reviewed-rotation` | Approved videos, in an order that turns with the day |
| `titlecard` | One slide of text |

An entry's `days:` keeps it to those days. Photo options, title cards and background music are in
[Content slideshows](content-slideshows.md), timed pieces in [Content segments](content-segments.md). Any other `type`
gives nothing and writes a warning to the log.

### Titles to look at

Worked out by `QueryTitlesService`. The answer is titles with their covers, and nothing is opened: a series stays a
series. They go under `items:`.

| `type` | Gives |
|---|---|
| `titles` | The titles of `ids:`, in that order |
| `list` | Everything in the container `id:`: a collection, a series, a menu |
| `newest` | The last title of each container of `ids:`, which for a magazine is its newest issue |
| `films` | Films of the Plex `library:`, each option by choice: rated one of `ratings:`, and either last played more than `notPlayedFor:` days ago or the last `newest:` added |

```yaml
title: Sample shelf
items:
  - { type: titles, ids: ["plex:<id>"] }
  - { type: list, id: "plex:<collection>" }
  - { type: newest, ids: ["komga:series:<id>"] }
  - { type: films, library: 1, notPlayedFor: 365, ratings: [G, PG] }
```

- A title found by two lines is there once.
- A film that Plex never saw played is not "not played for" any time, and is left out.
- A source that cannot be read empties only its own part, and the answer names it.

The Library writes these files itself when a display is arranged. Comments, and everything in the file but `items`,
stay.

### Cards for the feed

Files with a `tier:` fill the feed (weather, headlines and so on). They lie in the same folder and are read by the feed's
own adapters. See [Feed query system](../feed/feed-query-system.md).

## Where the line is crossed

The two families are a consequence of these, so keep them in mind when you add to either.

1. **A query of titles plays nothing.** `query:<name>` opens and has no items, so a menu or program cannot use a shelf.
   Search leaves such a query out.
2. **A query of items cannot fill a display.** Photos and fresh videos cannot be put on a shelf.
3. **Some files hold a whole show.** `slideshow:`, `audio:`, `clips:` and a card's `duration:`, `effect:` and `zoom:` say how
   something is played, and stand beside the choice of photos.
4. **Two kinds order themselves.** `surround-segments` shuffles and `reviewed-rotation` turns by the day inside the
   query. The queue is told to leave their order alone.

Until that changes: put no setting of a shelf in a query, and add no new way of playing to one.

## In the code

| | |
|---|---|
| Reads, lists and writes the files | `YamlSavedQueryDatastore`, `SavedQueryService` |
| Items to play, search, siblings | `adapters/providers/query/QueryAdapter.mjs` |
| Titles to look at | `application/QueryTitlesService.mjs`; the kinds and what they may hold: `domain/titleLines.mjs` |
| Displays | [Media app technical reference](../media/media-app-technical.md), 2.9c |

All but the last are in `__capabilities/content-catalog/server/`.
