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

There are two families, in the same files and folder. For the player one model works out both
([below](#the-model)). A display still asks a reader of its own, which knows only titles to look at.

### Items to play

Ready for a queue: a show is already opened into its episodes.

| `type` | Gives |
|---|---|
| `freshvideo` | The newest unwatched video of the folders in `sources:` |
| `immich` | Photos and clips by date, people or tags |
| `plex` | What one named item, playlist or show plays (`contentId: plex:<id>`) |
| `surround-segments` | Timed pieces of recordings, shuffled |
| `reviewed-rotation` | Approved videos, in an order that turns with the day |
| `titlecard` | One slide of text |

An entry's `days:` keeps it to those days, in the household's time zone: `Sunday`, `Sun`, `M`, `T•Th`, `weekdays`,
`weekend`, `[Monday, F]`. Menus, programs and the queue read the same words (`domain/services/dayWords.mjs`). A word that is no
day counts for nothing beside others and is named in the log; alone, it allows no day. Photo options, title cards and background music are in
[Content slideshows](content-slideshows.md), timed pieces in [Content segments](content-segments.md). Any other `type`
gives nothing and writes a warning to the log.

### Titles to look at

Titles with their covers, and nothing is opened: a series stays a series. They go under `items:`. How a player opens them
is under [Playing titles to look at](#playing-titles-to-look-at).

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

Keep these in mind when you add a kind.

1. **A query of items cannot fill a display.** Photos and fresh videos cannot be put on a shelf yet.
2. **Search leaves out a query of titles.** It can be played, but is not found by its name.
3. **Some files hold a whole show.** `slideshow:`, `audio:`, `clips:` and a card's `duration:`, `effect:` and `zoom:` say how
   something is played, and stand beside the choice of photos.
4. **Two kinds order themselves.** `surround-segments` shuffles and `reviewed-rotation` turns by the day inside the
   query. The queue is told to leave their order alone.

Until that changes: put no setting of a shelf in a query, and add no new way of playing to one.

## The model

One way to ask a query, whoever asks. **The player asks it**: `/queue`, `/play`, and the menus and programs that name a
`query:`. The displays do not yet; until they do, `QueryTitlesService` answers them.

    gather(query, moment)             reads the sources, for the household
    settle(gathered, moment, person)  limits, rules and choice, for one person; reads nothing
    the player, or a shelf            decides how the answer is played or shown

- A query **chooses among its entries**: all that stand today, or (`choose: first`) the first by `priority` that has
  something. An entry whose source failed, or that could not be checked, is not passed over.
- With `once: true` a title that several entries hold is there **once, where it was found first**. Its rows are joined: a
  name or picture that a list gives it wins over its source's, and an id that only another entry knows (a menu's `app:`)
  is filled in from there. So a pinned title keeps its place and the menu's words.
- An entry stands while all its **conditions** hold (`when`). `days:` is one of them.
- An entry's **rule** is for its own titles: filters (`keep`), one `order`, how long a choice stays (`per: ask`, `day`,
  `week` or `month`) and how many (`take`). Limits come before it, so a cut is of what the person may see.
- The answer is titles, cards and groups. A **card** opens, divides or closes; a query in a query is a **group**. `because`
  and `until` say which conditions held and when the answer may change, and `dependsOn` what it rests on (`played`),
  also when a source goes by it itself, as fresh videos do.
- An order drawn for each ask (`random` without `per`) says with `until` that nobody may keep it.
- What a title opens into is the player's (`application/queries/QueryPlay.mjs`). Whether it stands for all that it holds
  (`whole`) or for the one part that is next is a **setting of the entry**, and no fact about the title: a series that a
  `plex` entry names is opened into all its episodes, and the same series on a shelf is left for its turn (see below).
  Today the entry's kind sets it, and only `plex` does. A file has no word for it yet. Whoever adds one reads it where the
  source of the kind marks its titles (`application/queries/titleSources.mjs`); the player needs no change.
- `QueryAnswers` checks the caller's content limits for all titles at once, between the two steps. A check or a fact that
  could not be read makes the answer `pending`, which is not empty.
- Whoever asks says how long it can wait. A shelf reads for 8 seconds, 5 for one read. For a player **no clock cuts what is
  there to play**: photos, news, songs, a rotation, and all that a `plex` entry holds are waited for as long as it takes.
  Titles to look at have a shelf's time there too. A source cut short is in `failed`.
- A player's answer passes `pending` and `failed` on. `domain/queries/incomplete.mjs` makes counts of them, by kind, with
  no title named, and the queue answers them as `incomplete`. What a source says itself is no failure: a title that holds
  nothing, a tag that no photo has. A source is asked so that one that is down does not answer like an empty one
  (`resolvePlayables(…, {strict})`), so an answer without items after a failure is never an empty one.
- A person's limits are applied in `settle`. `failed`, `missing` and a title's `facts` stay on the server.

### Playing titles to look at

A shelf is played as **its titles, in its order, each as the one part that is next**: a film, the next episode of a
series, a book where it was heard last. They enter the queue unopened (`domain/queries/unopened.mjs`), because nobody
waits for hundreds of titles to be opened when one starts, and because what is next should be asked when the turn comes.

- `OpenTitles` opens them, by the rule of whoever plays. There are two. A program's or watchlist's slot takes a new part
  of a series before a begun one (`ListAdapter.nextOf`). A play takes a begun one before a new one
  (`PlaybackReadService.nextOf`). It has no limit of its own: `/queue`, `/play`, a slot and the prewarming of a load each
  say how long they wait (`withinMs`), counted from when they were asked.
- A caller of `/queue` that can open a title itself says so with `opens=titles` and gets the whole shelf at once. Any
  other gets as many as can be opened in 9 seconds, and is told how many were not (`incomplete`). See
  [Queue API](content-playback.md#titles-that-wait-for-their-turn).
- `/play` of a shelf, and a slot that names one, take the first title that plays. With shuffle, or a slot's strategy, it
  is the drawn one, or another when that plays nothing. The shelf keeps its order whatever was seen of it: to leave out
  what was seen, the query needs a filter.
- **What is not to be played is no part of the queue**: a comic, a magazine, a course book, a page of art. A source says
  it of its types (`plays(type)`), so nothing is opened to find out. A shelf of them alone has an empty queue, which is no
  failure.
- The tile of a query in a menu has its `cover`, or else the picture of the first thing in it. Entries are read one after
  another until there is one.

### What it is made of

It is found by name. To add one, write its handler; nothing else changes.

| Register | There are | In |
|---|---|---|
| Conditions | `days`; `dates` (`12-24`, `christmas`, `epiphany+1`); `season` (a name, or `from` and `to`) | `domain/queries/conditions.mjs` |
| Filters | `watched`, `notPlayedFor` (with `days`), `leftOut` | `domain/queries/titleRules.mjs` |
| Orders | those of menus and programs, and `turn` | `domain/services/ItemSelectionService.mjs` |
| Sources | every kind above but the feed's | `application/queries/titleSources.mjs`, `adapters/providers/query/playerSources.mjs` |
| Looks of a card | the player's slide; a shelf has none yet | with whoever draws: `application/queries/QueryPlay.mjs` |

A handler says what it has to know (`played`, of the household or of one person) and is given it. A reader of facts
(`application/ports/IFactReader.mjs`) fetches all of it in one read. What nobody can say is *not known*, which is not
"never": `watched` keeps such a title, `notPlayedFor` does not. A person's own plays are not known yet.

The log names a query by its file's name, but one person's own (`~…`) only as `own`. No line of it has a title, or the text
of a source's error.

A word nobody knows is logged once (`content.query.problem`) and changes only its own entry: the condition does not hold,
the source gives nothing, the filter keeps nothing, the order changes nothing. `hold`, `skipAfter`, `waitUntil` and `days`
are for the lines of a list, so as filters of titles they are refused in the same way.

`node tools/cli/compare-queries.cli.mjs` checks a household's own files, and only reads: the shelves against the displays'
reader, and queues and tiles against what was saved before a change. `tests/isolated/content-queries/` does the same for
invented files of every shape, against what the old readers answered (`todaysAnswers.json` and `todaysTiles.json`, not to be
recorded again).

## In the code

| | |
|---|---|
| Reads, lists and writes the files | `YamlSavedQueryDatastore`, `SavedQueryService` |
| A query as something that plays; search, siblings | `adapters/providers/query/QueryAdapter.mjs`, which asks `QueryPlay`; the kinds of items to play: `PlayerKinds.mjs` |
| Titles to look at, for a display | `application/QueryTitlesService.mjs`; what the kinds may hold: `domain/titleLines.mjs`; reading them: `application/queries/` |
| The model | `domain/queries/`, `application/queries/`; put together by `createQueryAnswers` and `createQueryPlay` |
| Displays | [Media app technical reference](../media/media-app-technical.md), 2.9c |

All but the last are in `__capabilities/content-catalog/server/`.
