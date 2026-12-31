# Joplin

Joplin Server syncs Joplin clients. Dayside reaches a Joplin profile through
`JoplinNoteRepository`, under
`__app_modules/personal/notes/server/adapters/joplin/`. It uses the
[Joplin Data API](https://joplinapp.org/help/api/references/rest_api/)
served by a Joplin client with its clipper service enabled.

Joplin is one of several places notes can be kept. Notes has its own model
and a port, `INoteRepository` (`application/ports/`), and Joplin is an
adapter behind it. The other adapters are `YamlNoteRepository` (a person's
own notes in their data folder) and `InMemoryNoteRepository` (tests, and a
stand-in for a service with numbered IDs and no notebooks). All of them pass
the same contract suite, `application/ports/tests/INoteRepository.contract.mjs`.

| Ours (`domain/Note.mjs`) | Joplin's name |
|---|---|
| `id` (1 to 128 letters, digits, `_` or `-`) | `id` (32 hex characters) |
| `notebookId`, or null | `parent_id` |
| notebook `parentId`, or null | folder `parent_id` |
| `createdAt`, `updatedAt` (milliseconds) | `created_time`, `updated_time` |
| `sourceUrl`, or null | `source_url` |
| `labels` | not read yet |
| a picture, `:/<id>` in a note's body | a resource, named the same way |

Joplin's names stop at the adapter. The HTTP API, the Notes page and Life's
review use ours. A notebook is optional in the model: `describe()` on a
repository says whether the service has notebooks, and
`GET /api/v1/notes/notebooks` passes that on as `supported`. When it is
false the page drops the notebook rail and the notebook field, and a note is
saved with a title and text alone.

IDs of notes and notebooks are opaque to the app, but they must match
`^[A-Za-z0-9_-]{1,128}$` (`isNoteId`). The app checks an ID before it asks the
repository, so an adapter whose service uses other characters encodes them
both ways. The contract suite lists a note and then opens, changes and trashes
it by the listed ID.

A client may choose the ID of a new note: 32 hex characters, `id` in `POST /api/v1/notes`. It can then send the same note again
when it never heard the answer, and gets the first one back. An ID with other content answers 409 and says nothing about whose it is.

A note can hold pictures. `POST /api/v1/notes/pictures` takes `{ id, data }`, the ID chosen by the client and the bytes as base64, and keeps it once.
The note's body then shows it as `![words](:/<id>)`, and `GET /api/v1/notes/pictures/:id` answers it to the notes' owner only. PNG, JPEG, GIF and WebP are
kept, up to 12 MB, told by their bytes: never SVG or HTML, which could run a script. The Notes app draws them, those that another Joplin client attached too.
`POST /api/v1/notes/pictures/title` takes `{ data }` and answers `{ title }`: a headline the household's small AI model reads in the picture, or null. It keeps
nothing, and the usage ledger lists it as `notes`, `picture-title`.
Copied text is laid out in the browser, at once (`browser/layOut.js`). Messages that a page repeats for screen readers become a chat. Otherwise the part of the page that
was selected becomes Markdown with its lists, tables and links, when it says the same words and marks them as such. Everything else goes by the rules in
`shared/textLayout.mjs`, which find tables, bullets and wrapped lines.
`POST /api/v1/notes/tidy` takes `{ text, markdown?, only? }` and answers `{ title, body }` for words that are not kept yet, each null when there is none; `only` asks for the
`title` or the `layout` alone. The small AI model writes the title (`text-title` in the ledger). The layout is only asked for when some lines fit no rule. It is the same words
in Markdown, and no model writes any of it: the station goes by the same rules, and asks the [decision model](../core/share.md) one small question for each other line, whether it is a
heading, a list entry, a name, text or the rest of the line before it, and for each sentence of a long paragraph whether a new one starts there (`text-layout`).

Every note has a short key of ten characters, written from the first 60 bits of its ID (`shared/noteKey.mjs`), so older notes have one too and nothing is stored for it.
`/notes/<key>` opens the note in the Notes app, and the API takes the key wherever it takes a note's ID. An ID that is not 32 hexadecimal digits is its own key.

Notes kept in files have each picture in a file of its own, `notes/pictures/<id>.yml`. Trashing a note leaves its pictures.

| Status | When |
|---|---|
| 400 | The request is invalid: an ID outside the alphabet, an empty title, a missing text or notebook, or a search that is not text (`invalid_note`) |
| 401 | Not signed in |
| 403 | The connected notes belong to another person |
| 404 | There is no such note (`note_not_found`) or picture (`picture_not_found`) |
| 409 | A notebook was asked for and the service has none (`notebooks_unavailable`), or a new note's `id` is taken by one with other content (`note_id_taken`) |
| 415 | What was sent, or what has that ID, is no picture that Notes keeps (`invalid_picture`) |
| 502 | Any other failure of the service, with no service named |
| 503 | Notes are not set up for this person |

Construct the adapter with `{ baseUrl, token }`. Use the private URL of the
client's clipper service and its API token from secret configuration. The
client profile determines which notebooks are visible.

To connect another notes service, write an adapter that extends
`INoteRepository`, add it to the adapters in
`tests/INoteRepository.contract.test.mjs`, and choose it in the Notes
`composition.mjs`. Nothing in the domain, application or API layers changes.

## Notes app

Open Notes at `/notes`. It uses `/api/v1/notes` for
search, listing notebooks, and creating, reading, updating, or trashing
notes. The connected profile supplies all available notebooks. The page never shows a raw HTTP error: a 503 with `missing` is a calm "not connected yet" setup state, a 401 is the sign-in form, and network or 5xx failures show "Reconnecting…" over the last list while retrying at 2, 4, 8 then every 30 seconds (`notes.load.failed` / `notes.load.recovered` in the log).

`POST /api/v1/notes/notebooks {title}` creates a top-level notebook, with the
same sign-in and owner check as the other routes. When a top-level notebook
with that title already exists the route answers it (200, `created: false`)
instead of making a second; a new one answers 201 with `created: true`.

First run and empty states: with no notebooks at all the page shows one
centred "Start your notes" message whose **Create Inbox and write a note**
button makes (or reuses) the Inbox and opens the editor in it
(`notes.notebook.created` with `reused`). With notebooks but no notes the
reader says "No notes yet" beside the list's **+ New note**. A disabled
control always has a reason line: Save names what the draft still needs, and a
capture opened with no notebooks offers **Create Inbox** without losing the
draft. The notebook rail counts come from the whole list, so they do not
shrink while a search narrows it.

Layout: three panes from the tablet breakpoint up: the notebook rail, the
note list (its header holds the notebook name, **+ New note** and a
search-as-you-type field; `/` focuses it, Esc clears it, arrow keys move
through the notes), and the reader, which fills the rest. The reader has a
header bar over a body held to a reading measure. An open note's header shows
its title, cut at two lines with the full title as a tooltip, and two quiet
icon buttons, Edit and Move to Trash. A meta line under it shows the notebook
and, for a web clip, a **Source** link. The editor's header carries **Cancel**
and the primary **Save**; under it are the title field, the notebook select
and a Markdown field in the monospace token that fills the pane. While the
editor is open, Save is the page's one primary action and New note steps back
to secondary. Every size, colour and control height comes from the design
system's `--ds-*` tokens and the shared `Button`, `Select`, `.ds-input` and
`UiIcon` (`edit`, `trash`, `external` were added for Notes).

Phones (below the tablet breakpoint) show one pane at a time. The list comes
first, with the rail turned into a **Show notebook** select (with counts) in
its header, and it shows its own empty message. Opening a note replaces the
list with the reader, whose header leads with a Back control
(`notes.pane.back`). The editor returns to the list through Cancel.

Configure Notes in the household auth file `data/household/auth/joplin.yml`
(read through ConfigService, default household):

- `data_api_url` is the private URL reachable from the backend.
- `data_api_token` is the clipper token for that Joplin profile.
- `owner` is the DaysideStation sign-in username authorized to use
  the profile. The Life household selector does not grant access.
- `sync: { url, email, password }` is for setup only; the backend ignores it.

The env vars `JOPLIN_DATA_API_URL`, `JOPLIN_DATA_API_TOKEN` and
`JOPLIN_OWNER` are a per-key fallback; the file wins. Empty strings count as
unset. At startup the backend logs `notes.config.loaded` with `source`
(`file`, `env` or `none`), `hasUrl`, `hasToken` and `owner`. When a setting is
missing the routes answer 503 and the body names the missing keys (never
values).

Run a Joplin client with the Data API enabled and sync that profile to
Joplin Server. The sync server URL and clipper URL serve different APIs.
On the prod host this is a headless terminal client run as systemd user
services; see `__docs/runbooks/joplin-headless-client.md`.

## Capture from Chrome

Under Chrome’s Site Search settings, add **Notes** with the shortcut `note`
and the URL template `https://<dayside-host>/notes?new=%s`. Type `note` in the
address bar, press Tab, paste or type the text, and press Enter.

Notes opens one Markdown draft with a suggested title from the first
nonblank line. It selects a top-level notebook named **Inbox** when there
is exactly one. Otherwise, choose a notebook in the editor. Click **Save**
to create the note. Text sent through the shortcut travels in a URL and
may appear in host access logs.

The [Dayside Dispatch extension](../dispatch/README.md) opens its share window
for `ds` and any text, and its **Note** tab saves to the Inbox. Its button on a page, or **Save page as article** in the context menu, shows the page's article
and saves it to the Inbox with a **Source** link ([how](../core/share.md)). With words selected, the button makes a note of them with the
same link. **Save picture as note** keeps the picture itself in the note. **Save selected text as note** and **Save selected text and page link as note** open on the same tab with those words.

## Save an article with its pictures

Dispatch keeps an article's pictures as links to the site they came from. To keep copies of them, enable the [Joplin Web Clipper](https://joplinapp.org/help/apps/clipper/) in
the desktop Joplin application and install its Chrome extension. Choose a
page-clipping mode that saves readable article content. Sync the desktop
profile to the same Joplin account used by DaysideStation’s Data API
profile. After sync, search for a phrase from the clipped article in Notes.
The reader displays the saved Markdown and a **Source** link when the clip
has a web URL. Use the native Joplin app for clipped attachments.
