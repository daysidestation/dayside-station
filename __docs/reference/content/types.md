# Content types and hierarchy

Start with the **item** to decide what a person can open. Look at its **library** to understand how to list it and whether a specialist app handles it. Check the **destination** before offering an action. See [Library access](library-access.md) for the resulting choices.

## How to classify a title

| Question | Evidence | Example |
|---|---|---|
| Where does its identity come from? | Source and local ID | `plex:662277` names an item. The number alone says nothing about its type. |
| Where is it filed? | Source library or section, household shelf, app configuration | A video section can belong to Fitness. A shelf can combine several sections. |
| What does the person see? | Shelf kind, level names and item type | A music shelf can call its first level Series even if the provider calls it Artist. |
| What opens? | Container or leaf, capabilities, format and file support | An album queues tracks. An issue opens pages. A console lists games. |
| What can run it? | Runtime, available copy, target capabilities and access | A screen that plays video may have no emulator for the requested system. |

A shelf is a browsing choice. Moving a TV show onto a shelf named “Workouts” alone does not enroll its section in Fitness. A title can appear on several shelves with the same ID and progress.

## Families and typical levels

The paths below describe common arrangements. Sources can omit levels. The visible words come from [shelf configuration](../media/library.md#levels-and-tabs) and the item, so a generic provider label such as `book` needs context.

| Family | Typical path to a title | Distinction that changes behavior |
|---|---|---|
| Film and video | Movies → film, or folder → clip | A single video plays. A collection can supply a queue. |
| Television | Show → season → episode | The first two hold episodes. Continue can identify one particular episode. |
| Fitness | Workout show → season → workout | Same source types as TV. Fitness checks the configured libraries and recognizes Starter workouts. |
| Courses and talks | Course → lecture, conference → talk → clip | Preserve the intended order and use a clip's bounds when supplied. |
| Music | Artist → album → track | An album is a collection. Its cover is artwork for that album. |
| Spoken audio | Author → audiobook → part, podcast → episode | Listening uses position in time. A companion ebook has its own reading action. |
| Radio, live channels and cameras | Station or camera → live stream | Live sources may have no seek position or end. A snapshot is a still. |
| Print and digital reading | Magazine or comic series → issue, book → pages or flowing text | Comic issues and scans are paged. Check file support for ebooks, including EPUB and PDF. |
| Lyrics and narrated text | Hymnal → hymn, scripture → chapter, poetry → poem | Sing-along and read-along players synchronize words with audio. |
| Sheet music | Collection → score | Engraved notation can open in Perform. A scanned score follows the document reader. |
| Photos and art | Album → picture, collection → artwork | A single still can stay on display. Home videos in a photo library play as video. |
| Emulated games | Console → game → available copy | The game is the title. Emulation is how it runs. The copy identifies the system, game ID and save support. |
| Lists and queries | Playlist, program, watchlist or query → results | Inspect capabilities and children. A browse-only menu need not be a playable queue. |
| Apps and activities | App entry → app-owned experience | The app defines interaction and state. A launchable activity alone does not imply audio or video controls. |

## Listing and artwork

Use `console:snes` for the container and `game:snes/goof-troop` for a playable title. The catalog exposes these as `metadata.reference`. Existing stored IDs and play history keep their original keys. Choosing a browser or a native emulator changes the runtime only.

Use the level the person is browsing for labels and counts. Keep series and consoles navigable even if they have no aggregate playback. A row that lacks runtime or file details can open the full record before deciding what to launch.

Use the item's supplied artwork shape where available. A mixed console shelf can contain tall, square and wide boxes side by side. Fit the whole box in a compact row or destination picker. The cover ratio, the emulator bezel and the screen inside the bezel are three independent dimensions.

## Adding a variety

1. Record one representative ID, its library membership, hierarchy, visible labels and artwork shape.
2. Check the source record for format, capabilities, child expansion and any app-specific metadata. Compare a similar title outside that library.
3. Add a row to [Library access](library-access.md) and test the local action, window route, destination filtering, remote controls and missing-copy or unsupported-format case.

See [Content model](content-model.md) for the adapter contract, [Content sources](content-sources.md) for providers and [Content progress](content-progress.md) for saved positions.
