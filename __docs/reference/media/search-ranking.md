# How search results are ordered

`GET /api/v1/content/query/search/stream` answers source by source. Title matching
(`RelevanceScoringService`) says how well a title fits the typed words. A second step
(`SearchIntentRanking.mjs`, pure) says which results lead, by what kind of thing the words
name: the name of a whole collection means the collection before any one film in it.

## The leading rows

Up to five rows, at most two of a kind, in this order:

1. An exact id, link or scripture reference.
2. The household's own list with that name or keyword.
3. Things with exactly that name, the wider first: collection, genre, artist, author, show, then single items.
   A playlist with that name follows when a collection or genre also has it.
4. Other collections, genres, people, shows and playlists that match.
5. Single films, albums, songs and books that match.
6. Household lists that only contain something with the words.
7. Folders, photos and files.

A collection or genre of fewer than three items counts as a single item.

The stream sends these once, as a `top` event `{ items, groups }`. Each item has `line`
("Movie collection · 147 films"); `groups` is the order of the headings below. The event
comes when the media library has answered, or after three seconds. The `pending` event has
`top: true` when one will come, so a client can wait for it. The phone app does, and never moves a row it
has drawn. The web shows what is found at once and puts the leading rows above it when they come,
or right under the rows in sight when somebody has already taken hold of the list.
Every streamed item has `group`, its heading.

The web shows Top results, then the other results under headings. The phone does the same
with three rows per heading and **See all**. A client talking to a server that sends no `top`
event keeps the older order. Offline phone search is unchanged.

## Genres

The names of the media library's genres are read in the background once an hour
(`PlexGenreSearch`), so typing a genre finds it as something to open. A search never waits for
them.

`GenreVocabulary` lets a genre be found by another word for it, such as "christmas" for a genre
named Holiday. The genre **names** are sent once to the AI gateway in the background; the answers
are kept in the household's `state/search/genre-words.yml` and only new names are asked about later.
What a person types is not sent for this.

## The optional judge

With a decision gateway configured (`IDecisionGateway`), `SearchIntentJudge` asks it which of at
most 14 candidates the words most likely mean, and may reorder results **within** a step. It has
300 ms; a late or failed answer leaves the rules' order, and is kept for the next time. It is sent
the typed words, titles and kinds. Menus, files, photos and games are never sent.

## Settings

In the content app's configuration:

| Key | Default | Effect |
|---|---|---|
| `search.intent_gateway` | on when a gateway exists | `false`: the rules alone decide |
| `search.genre_words` | on when a gateway exists | `false`: no other words for genres |
| `search.genre_words_model` | set in composition | Model asked for genre words |

## Logs

`content-query.top` `{ broad, judged, considered, kinds }`, once per search. It holds no typed words.

## When Plex is slow

Plex's own search can stall on a word that is in thousands of track titles ("bible" took 26 s). After 1.2 s
without an answer, each library is also asked for films, shows, artists, albums and collections whose title holds
the words (`PlexClient.searchSectionTitles`). From 2.4 s, whichever is ready answers and the other is cancelled, so
results arrive before the leading rows are fixed at 3 s. A title answer has no tracks or episodes. It is logged as
`plex.search.by-title`.
