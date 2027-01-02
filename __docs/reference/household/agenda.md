# Household Agenda

For lesson targets, presenter substitutions and controller assignments, see [Learning sessions](../learning/architecture.md#a-person-a-role-and-a-device).

Agenda plans a recurring household meeting. A series is one file that says what every meeting carries and when it
meets; a meeting date has a file of its own only when something about that date differs, or once it has closed.
The list a screen plays for a date is computed from these files on every read and never written.

Code: [`__app_modules/household/agenda/`](../../../__app_modules/household/agenda/README.md). The shared resolver and
command functions live in `portable/` and run unchanged in the server and the browser.

The example used below is invented: a series titled "Book Club" that meets on Thursdays.

## Files of a series

Under the household's `agendas/`:

| File | Contents |
|---|---|
| `<series>.yml` | `agenda-series/v3`: the series (below). The only authored file of a series. |
| `<series>/<yyyymmdd>[-<n>].yml` | `agenda-occurrence/v1`: one meeting date's own facts, and its close (see "Closed occurrences"). `-<n>` is a further meeting on that date. A date with no file reads as planned. |
| `<series>/journal/<yyyy-mm>.ndjson` | One line per command of an applied op, with its inverse (see "Commands and undo"). |
| `config.yml` | The household's agenda settings: `enabled`, `program_jobs`, `launch_runtime_dir`, `launch_retention_min_hours`. |
| `_housekeeping.yml` | The housekeeping steps recorded completed (see "Background job"). |
| `_archive/<step id>/` | What a housekeeping step replaced or deleted, kept 30 days (a step that says `retain: 'forever'` keeps it indefinitely). |
| `_purged/<series>-<stamp>/` | Purged series (see "Purging"). |

A series id is never `series`, `runtime`, `migrations` or `config`.

## The series

```yaml
schema: agenda-series/v3
version: 7                         # +1 per save; a save naming an older version is refused
id: book-club
title: Book Club
status: active                     # or archived
image: /media/img/lists/book-club.jpg
recurrence:
  timezone: America/Los_Angeles
  rolloverTime: '03:00'
  rules: [{frequency: weekly, day: thursday}]   # a later rule carries `since`
sections:
  - {id: main, title: '', items: [opening-song, host, chapter, quiz]}
items:
  - {id: opening-song, title: Opening Song, action: Play, rule: {kind: pick, when_empty: hold}, availability: {span: {from: '2026-11-05'}}}
  - {id: host, title: Host, action: Open, rule: {kind: rotate, over: people, value: 'app:host-card/{person.id}'}, availability: {span: {from: '2026-11-05'}}}
  - {id: chapter, title: Chapter, rule: {kind: next, within: 'media:audiobook/7'}, availability: {span: {from: '2026-11-05'}}}
  - {id: quiz, title: Quiz, target: 'app:quiz', action: Open, rule: {kind: repeat}, availability: {span: {from: '2026-11-05'}, off: ['2026-12-24']}}
standing: ['user:reader-a', 'user:reader-b']
options: {resume: true}            # list-wide play options every list carries
```

- **Recurrence.** Weekly rules, each in force from its `since`. Rules are append-only: a new rule needs `since`
  after today, and a rule in force is never changed. `rolloverTime` is when a meeting rolls over the morning after;
  a new series gets `03:00`. Nothing in the code names a weekday as a constant.
- **Items.** An item keeps its id for its whole life (a retitle keeps it; a rename leaves the old id in
  `itemAliases`); the lists use it as the item uid on every date. An item holds `title`, optional `label`, what it
  plays (`target`), `action`, optional `itemType` with its default parameters (`defaults`), its `rule`, its
  `availability`, its `audience`, and `options` (how it plays: picture, player flags; scalars only).
- **Availability** (`portable/presence.mjs` in the planner's terms): an item is **on** on its `on` dates and inside
  its `span` (`from`, optional `until`); **off** (listed, unchecked) inside the span on its `off` dates and from
  `offFrom` on; **absent** otherwise. With neither a span nor `on` dates it is on every date; `{on: []}` is on no
  date.
- **People.** `standing` are the people always here. A date's file records who is away and who was added for that
  date only. Names and portraits are not stored; they are read from the people directory on every read. The people
  present on a date are that date's list `participants`, so an activity set to "Everyone" (Charades, for one) is
  played by exactly them; one with chosen players is played by those of them who are present.
- **`options`** are the list-wide play options (`resume`, `seconds`, `fixed_order`, ...), scalars only.
- **`image`** is a media path (`/media/img/lists/<file>`, as the Lists image picker uploads it) or a web address.
  It is shown on the series card, in the planner header, as the picture of every list of the series (`thumbnail` and
  `image` of `/api/v1/list/agenda:<series>…`), and on a menu row that points at `agenda:<series>` and has no picture
  of its own.

A date's file holds only what that date changes: per item, a `selection` (a value chosen for the date: `once`
plays it without moving the rule along, `carry` makes the rule continue from it), `hidden`, `audience`,
`parameters` or `placement`; whole items of that date only (one-off items); presence (`away`, `added`); `skipped`,
a move to another day (held on), `note`, `title` and `displayStart` (a start time, display only).

### The planner's view

The planner table and the lists read the series as a **program** (`server/application/SeriesProgramView.mjs` over
`domain/services/seriesToProgram.mjs`, `agenda-program/v1` in memory): each item is a row (its row id the item's
first id), each date's selection is a cell, presence becomes people with `on` and `away` dates, and skips, moves and
notes become the date's facts. Facts before the first open date come from the closed date files. The program is
computed on every read and never written. What the program shape cannot hold is logged once
(`agenda.planner.not_projected`); a projection the program contract refuses is repaired (a refused row is left
out) and logged `agenda.planner.projection_invalid`. An op after which the projection would need a new repair is
refused 409 `projection_invalid` with nothing written.

## Creating a series

Content → Agendas → "New Agenda" asks for a title and a meeting day (the day it is created, until another is
picked) and sends `POST /api/v1/admin/content/agendas`. The server writes the series file: one section `main`, no
items, the given people as `standing`, a weekly rule on the meeting day in the household's timezone. The series id
is made from the title (`Game Night` → `game-night`, then `game-night-2`, …) unless one is given. The browser then
opens the new series' planner. Logged as `agenda.series.created`.

## How a row fills itself

The planner's "Over time" section in a row's parameters modal offers four choices. They are the whole vocabulary;
no rule depends on a row's title or content.

| Owner words | `rule.kind` | A date nobody chose shows |
|---|---|---|
| Same every week | `repeat` | The item's own value, or the latest `carry` selection before the date. |
| Take turns | `rotate` | The entry after the one the item played last. "Everyone in turn" is `over: people` with a `value` template in which `{person.id}` is each standing person's id, in order; "These, in turn" is an explicit `values` list. Someone away is passed over (below). |
| In order from… | `next` | The item after the last played one in the ordered source `within`. |
| Choose each week | `pick` | Nothing chosen. `when_empty: hold` ("Use last week's") repeats the last value; `when_empty: off` ("Leave it off") lists the item unchecked. |

Resolution (`portable/resolveTable.mjs`) walks forward from the last held meeting, starting from where each rule
stood there (the closed date file's frozen cursor). "Last played" means the last date the item was on: a skipped
date, or a date where the item was unchecked, does not move a rotation or a sequence along. A chosen value on a
"Take turns" row re-anchors the turn order at the chosen entry. In the planner, a pick on an "In order from…" row
is saved with `once`, so the order carries on as before on later dates. The "same as last time" mark compares what
each item played. The planner's instant preview follows the same rule from the held dates it shows; the server's
answer replaces it.

**Someone away on "Everyone in turn".** The turn goes to the next person present in order, and the person away
misses it; there is no make-up turn. So with A, B, C in turn, A played last and B away the next week, the weeks go
C, A, B. A guest is never in the rotation. With everyone away, the order goes on as usual. To give someone their
turn back, choose it in that week's cell.

A `next` row's order comes from the content catalog's sequence capability
(`__capabilities/content-catalog/server/application/services/ContentSequenceService.mjs`): a source's
`getSequence`, else its ordinary list order. A source that offers neither answers `not_sequenceable`, and the
planner shows "This can't be played in order." when the row is set to it. When the order runs out, the cell keeps
the last value and is flagged.

Cell flags never block anything. The planner shows each as a small mark:

| Flag | Shown as | When |
|---|---|---|
| `not_picked` | Not chosen yet: last time's stays | A `pick … hold` row with no choice for the date. |
| `repeats_last` | Same as last time | A row other than "Same every week" shows the value it showed last time. |
| `used_recently` | Played in the last few weeks | A chosen value on a `pick` row played within `rule.recent` meetings (default 4). |
| `sequence_finished` | Nothing left in order: choose what comes after | A `next` row has no item after its last one. |
| `cannot_play` | This can't be played | The resolver marks it when given a set of unplayable inputs. |

## Meeting dates and "tonight"

`currentOccurrence` (`portable/occurrences.mjs`) gives the meeting screens offer now: the earliest meeting date
that is not skipped and whose effective date (the day it is held on, else the meeting date) is on or after today,
where "today" is still yesterday until the series' rollover time. A meeting therefore stays current until 03:00 the
next morning, and between meetings the coming one is current and startable all week.

Dates read "Thu Dec 10" (`portable/labels.mjs`). The current meeting reads "Tonight" when its effective date is
today, including the hours after midnight before rollover. A screen's menu title is `<series title> · Tonight` or
`<series title> · Thu Dec 10`, with "(Preview)" added for any list other than the current one.

### Skip, or hold on another day

A date column's ⋮ menu offers "Who's here…", "No Book Club this week", "Hold on another day…" and "Changes this
week".

- **Skip** (`skip`, undone by `unskip`). The column narrows to a strip with Restore. Rules do not advance through
  it, and screens move to the next meeting with the notice "No Book Club on Thu Dec 31. Next: Thu Jan 7." A skipped
  date closes `skipped`; restoring it before then brings it back.
- **Hold on another day** (`move`). The calendar offers only days after the previous meeting and before the next
  one. Only the day the meeting is current changes; the column keeps its meeting date.

### Who's here

"Who's here…" (`browser/admin/WhosHereModal.jsx`) lists the people present on the date with portrait and name. Each
change is a `setPresence` for one person on one date:

- a standing person has "Away this week"; while away they show dimmed with "Back this week";
- a person here for that date only has "Not coming";
- "Add someone…" searches the people directory (users and active guests not already listed) and adds the one
  picked for that date. When no one has the typed name, the last option is "Add "<name>" as a guest": it creates
  the named guest in the people directory (`POST /api/v1/admin/people/guests`), then adds them for the date. The new
  guest's id is made once: after any failed create the directory is read again and a guest with that id is used if
  the create landed; a create refused because the directory moved on is retried once with the same id. If it still
  fails, the typed name stays in the field with "Couldn't add <name>. Try again."
- No new guest is offered for a name (case-insensitive) anyone in the directory or on the list already has. A name
  that only an archived guest has reads "<name> is an archived guest"; someone on the list reads "<name> is
  already here".

Each person's button is labelled with their name ("Away this week: <name>"). The Undo toast and the changes list
name the person: "<name> away tonight", "<name> back tonight", "Added <name> tonight", "Took <name> off tonight".

A date whose people differ from usual (a guest added, someone away) shows up to two small portraits in its heading,
anyone away dimmed; the tooltip and label give the full count ("1 guest, 1 away") and it opens "Who's here…". The
date label truncates before it pushes the ⋮ aside.

### Changing the meeting day

The planner's series ⋮ (top right) offers "Meeting day…": a day select showing the current day and a one-line
preview of where the next meeting lands ("Dec 14 becomes Sun, Dec 13"). The preview's rule
(`portable/meetingDay.mjs`): the new current meeting is the first date on the new day on or after today (today
being yesterday until rollover) and after the last held meeting, and every date from the current meeting on moves
by the same number of days, at most six. Moving a Thursday series to Sunday while today is Tuesday Dec 8 makes Thu
Dec 10 Sun Dec 13 and Thu Dec 17 Sun Dec 20; moving it to Wednesday makes Thu Dec 10 Wed Dec 9.

Save sends one op with `changeRecurrence {rule: {frequency, day}, since}`, `since` being the first new-day date the
modal previews. A new rule is added from `since`; the time zone and rollover stay. The meetings that move, from the
first old-day meeting after the open floor (today, or the day after the last closed meeting), move in the same op,
so one undo puts everything back: each moving old-day date is cleared of its facts and skipped, then each one's
skip, move, title, note, start, presence, item changes and own items are written to its new date, and each item's
dates (span, `on`/`off`, `offFrom`) move as a row's do. Within a day change and its undo only, a stored date put
back to its default is removed, so the undo leaves no planned date files behind.

Refused (409) with:

- `date_conflict`: a new date already has another meeting stored on it, a bonus included (a date holding only a
  skip, what an earlier change left, is free, so a day changed and changed back returns its facts);
- `meeting_day_not_yet`: an old-day meeting still to come before the moving ones (a `since` later than the first
  new-day date), named; once the day has changed, also an `unskip` of an old-day date before `since`, or an undo
  whose inverses would unskip one without restoring the recurrence, or an `unskip` in the same batch as a
  `changeRecurrence`;
- `meeting_tonight`: tonight's meeting on the old day, open and not skipped, is never carried away;
- `recurrence_since_not_future`: `since` is not after today;
- `restore_recurrence_is_undo`: a posted `restoreRecurrence`; a meeting day is put back only by undoing its change.

`meeting_day_not_yet`, `meeting_tonight` and `date_conflict` are shown in the modal. Past columns before `since`
show the meetings held (or skipped) then. The current meeting is never a date before `since`, and the new day's
dates between the last held meeting and `since` neither play nor move a rotation or a sequence along. Since the
program view knows one meeting day, `rule_not_projected` is logged once per rule between the first and the last in
force on an open date.

A date command must name a meeting: a date the series does not meet on (and no bonus meeting) is refused `not_a_meeting`.

## Closed occurrences (date files)

A meeting date closes once, in its date file (schema `agenda-occurrence/v1`, with a `version`). Reads are strict: a
malformed file fails with `invalid_document` naming the file and is never rewritten. Saves name the version they
read and are refused as `stale_version` if the file changed since; they are atomic, and a closed file is never
removed.

- **Launched.** A ready launch marks its date launched (`launchedAt`, the first launch only), reported by the launch
  context (`ItemLaunched`) without making the launch wait. A launch on a closed date is refused
  (`agenda_not_launchable`, 409).
- **Closing.** A date closes at the series rollover on the local day after it (its "hold on" day when moved),
  strictly in date order. The background job closes every due date on each pass and wakes itself at the next
  closing time. A launched date closes **held**, a skipped one **skipped**, and one never launched **lapsed** (it
  moves no rotation). While a launch is still under way the close waits, for up to 3 hours. A held close records
  what was shown (items with their display, the people) and, per item, the value played and the rotation cursor (a
  value for that date only leaves the cursor where it was); `heldLate` marks a close more than an hour after its
  time. While an "In order from…" source cannot be read, a held close waits (`agenda.occurrence.close_waiting`), and
  nothing after it closes, for up to a week past the date's rollover; after that it closes with the failing rows
  playing nothing (`agenda.occurrence.held_without_source`).
- **Closed is final.** Every change to a closed date is refused (`occurrence_closed`), except a lapsed date
  corrected to held.
- **Held state** (`server/application/heldState.mjs`): held values, held columns and rotation cursors come from the
  closed date files only. A held column shows what its date file froze: each item's title, label and image, and the
  value it played, with the item's action as the series has it now. Playback options are not frozen. A lapsed date
  is a held column with nothing in it. An unreadable date file is left out and logged once
  (`agenda.held.closed_unreadable`).
- **A passed date not closed yet** is shown by the planner table as a held column (`pendingHold: true`) with the
  rows it will close with, and the open dates after it resolve as they will once it closes.

## Series commands and bonus meetings

Every planner edit is a series command (`server/api/seriesCommands.mjs`), applied straight to the series files. An
op is `POST /:seriesId/commands` with `{op_id, commands: [{aggregate, type, ...}], said?}`; each command names its
aggregate, `series` or a date (`<series>/<date>[-<n>]`):

- **The series' structure:** `addItem`, `removeItem`, `changeItem`, `renameItem`, `moveItem`, `setDefaults`,
  `addSection`, `removeSection`, `renameSection`, `addStanding`, `removeStanding`, and the meeting day
  (`changeRecurrence`, undone by its journaled `restoreRecurrence`).
- **A meeting date's facts:** `skip`, `unskip`, `move`, `setNote`, `setPresence`, `changeItem`, and what that date
  alone has: `addItem`, `removeItem`, `hide`, `place`, `setTitle`, `setDisplayStart`.

A closed date answers 409 `occurrence_closed`.

- **A bonus meeting.** `POST /:seriesId/occurrences` with `{op_id, date, basis}` adds a meeting on `date` (today or
  later, else `bonus_into_past`), on any day. On a day that already has a meeting it is a further meeting that
  day, `<series>/<date>-<n>`. `basis` is `template` (the default: a copy of the series' items, so it walks the
  rotations on, and the dates after it read on from it) or `empty` (only what is added to it). It answers 201 with
  `results[0].occurrenceId` (200 for a replayed op). All of a bonus meeting is its own, so on an open one every
  occurrence command but `setPresence` is accepted: its items, title, start time, note, and `skip` (cancel) and
  `unskip` (bring back, refused if another meeting took the day). The undo of adding one cancels it. Its people are
  the series' people on that date.
- **Its list.** A bonus that has not rolled over, is not cancelled and meets no later than the next meeting has its
  own list, plan id `occ-<date>[-<n>]`.
- **On the TV.** A bonus is the series' current meeting while it meets before the regular current one and has not
  rolled over: its list is served and its rows launch against it. A further meeting on the day of the meeting shown
  is a link at the end of that meeting's list ("Also tonight: <title>", or "another meeting"), and its own list
  launches too. A cancelled bonus never launches.
- **Closing.** A bonus closes as any date does, at the rollover after its day: held if something launched, skipped
  if cancelled, lapsed otherwise. A held bonus counts in the held state in the order meetings met (a same-day bonus
  after its day's meeting), and its held column shows in the planner between the meeting dates. A closed bonus never
  closes the meeting dates around it.
- **Changes this week.** A date's changes include those of every meeting that day, the bonus's included.

## Commands and undo

### The planner's edits

The planner (`browser/admin/AgendaTable.jsx`) reads the table (`GET …/table`, `planner: 'series'`, with `itemIds`,
row id → series item id) and makes each edit as a command on the table's program (`portable/programCommands.mjs`),
so the optimistic view, the words and the undo toast follow it:

| Command | Effect |
|---|---|
| `set-cell`, `clear-cell` | Set or remove a row's value on one date. `set-cell` carries `prev`, the value the editor showed. |
| `set-cell-on` | The cell checkbox: the row on or off for one date. |
| `set-row-on` | The row checkbox: off from the given date on, or back on. |
| `add-row` | A new row from a date on, or for that date only. |
| `delete-row` | Ends the row the day before the date; a row that never appeared before that date is removed. |
| `update-row` | A row's own `title`, `label`, `item`, `rule` or `setup`. |
| `move-row`, `swap-cells` | Reorder a row; swap two rows' values on one date. |
| `add-person`, `remove-person`, `set-away` | Who's here on one date. |
| `skip-occurrence`, `move-occurrence`, `set-note` | Unusual dates. |

What an edit changed is worked out when it is made (`portable/seriesCommandsFor.mjs`: before → after, against the
program as shown with the edits queued before it) and sent as one op of series commands under the edit's own op id,
with the planner's words for it (`said`: display only, never parsed back or used to undo). A row's settings are sent
as its item's default parameters (`changeItem {defaults}`, from the item type's parameter editor). An edit of what
the series cannot hold (settings no item type's parameter editor reads, an option that is not one value) is refused
`not_on_series` and named in the header; an edit that changes nothing sends nothing. Unticking the only date of a
one-date row keeps the row, with no dates (`on: []`), to be ticked again. The planner's "This week only" row action
is a set of these: the row off on open dates before the chosen one, on for it, and ended after it.

### Applying an op

Under the series' write lane the op is applied in memory first, so a refused command writes nothing. Every command
is then journaled `pending`, each aggregate (the series file, each date file) is saved once at the version it was
read, and its commands are journaled `applied` with their inverses. The answer is `{op_id, replayed, results}`
(each command's result, such as a minted item id).

- **Op ids.** A repeated op id replays: nothing is written and the first results are returned. Op ids are kept for
  30 days.
- **Interrupted ops.** An op cut off after its pending records is finished by a retry, or by the background job
  once per process (`agenda.command.resumed`); a command refused then ends the op, journaled `failed`
  (`agenda.command.op_failed`).
- **Journal.** Each line carries the op id, the command as applied, its inverse, `actor` (the viewer's
  participant id), `device` (the `X-Dayside-Client` header) and `said`.

### The browser outbox

`browser/admin/programOutbox.js` writes every edit to `localStorage` (`agenda.outbox.<series id>`) before the
screen changes. It sends picks and toggles at once and typed text 600 ms after the last keystroke, flushes with a
`keepalive` request when the tab is hidden or the page goes away, and replays a stored queue on the next visit
with the notice "Restored N changes from 13:27" and one Undo. An edit leaves the queue only when the server has
applied or refused its op id.

`browser/admin/useProgramOutbox.js` decides what an error means:

- **Refused** (the edit leaves the queue and is named in the header with Dismiss): HTTP 409, 410 and 422; 404
  with code `not_found`; 400 with an `invalid_*` code. The header reads "Not saved: <change>. <reason>" in household
  words (`browser/admin/commandWords.js`).
- **Transient** (the batch stays queued and is retried after 1, 2, 5, then 15 seconds): any other 404, 401/403
  (the header says "Sign in again to save"), timeouts, rate limits, 5xx and network failures. The header says
  "N changes waiting" with Retry.

Otherwise the header shows "Saving…" or "Saved 13:25". If local storage cannot be written it says "Not saved on
this device" and sends at once. Refusals are kept for the person to read: the newest 20, for a week at most.

### Undo

Each change shows a toast with Undo for 10 seconds; "Changes tonight" (or "Changes this week", or "Changes for
<date>") lists a date's journal entries, newest first, each in its `said` words with who made it. An undo is
`POST …/:seriesId/commands/:opId/undo`: the op's journaled inverses are applied, last command first, as the new op
`<opId>:undo`, through the same checks as any command. It is refused for an op still unfinished (`undo_incomplete`) or
refused (`op_failed`), for an op already undone (`already_undone`), for an undo itself (`undo_of_undo`: there is no
redo; make the change again), for an op that touched a closed date (`occurrence_closed`), and as `undo_conflict`
when something the op touched has changed since. An op the series journal does not know answers `planner_series`. A queued undo of a change that was refused is dropped without
being named.

## The admin planner

Content → Agendas lists the series as cards like the Lists index: the series picture (or a calendar glyph), the
title, a badge with the meeting day ("Sundays") and the next meeting ("Next: Sun Dec 13", or "Tonight"), worked out
from the series calendar without further reads. Archived series sit in a collapsed "Archived" group. The planner
(`browser/admin/AgendaTable.jsx`) is the shared Lists table with one Input column per meeting date. The table's
date-column props (`columns`, `cellFor`, `renderColumnHeader`, `focusColumn`, `indicatorsFor`, `paramSectionsFor`,
`rowActionsFor`) are documented on `ListDraftEditor` in
`__capabilities/content-catalog/browser/admin/ListDraftEditor.jsx`.

- The table reads two held dates, the current one and six after it. Held columns are read-only. Below 700 px one
  date column shows, with a stepper in its heading.
- The cell checkbox is "on this date"; the row checkbox in the first column is "on from the current date onward".
  An unchecked row stays in its place, dimmed.
- Row settings, players and "Over time" open from the Config column and ⋮, through the list parameters modal.
- A date column's ⋮ adds "Add to this date only…", "Start time…" and "Title…" (the date's own), and the heading
  shows the date's own title and start time. A cell's ⋮ (on a phone, the row's ⋮) adds "Place on this date…":
  where the item comes in that date's TV list (the start of a section, or after another item). The table keeps its
  own order.
- The series ⋮ offers "Add a meeting…": a day and "A copy of the next meeting" or "Empty". A bonus is a column of
  its own (keyed by its id, so a second meeting on a meeting date is a second column), headed by its title or
  "Extra meeting". Its cells are locked; its ⋮ offers "Title…", "Add to this date only…", "Start time…", "Cancel
  this meeting" and "Changes this week". A cancelled bonus is a narrow strip whose one control brings it back.
- The series ⋮ at the top right also offers "Changes this week", "Meeting day…" and "Picture…". "Picture…", or a
  click on the picture left of the title, opens the Lists image picker (upload, browse, web address, remove); each
  pick is saved at once with `PUT …/:seriesId/image`, with the series' ETag as `If-Match`.
- The planner re-reads the table when the tab becomes visible and every 30 seconds while it is visible.
- `?date=<date>` opens the table with that date in view. Old weekly-plan addresses (`…/plans/<plan id>` and
  `…/weeks/<week>`) redirect to the planner at that meeting's date.

## Admin API

Mounted at `/api/v1/admin/content/agendas`. A series reads as `{document, etag}`: the document is the `agenda-series/v2`
shape the series says (title, `status`, `image` and `calendar: {frequency, timezone, meeting_day, rollover, since?}`),
and the ETag is its version.

| Route | Purpose |
|---|---|
| `GET /` | Every series, as `{series: [{document, etag}]}`. |
| `POST /` | `{title, meeting_day, series_id?, people?}`: a new series (see "Creating a series"). 201 with the series and its `ETag`; 409 `identity_conflict` for a `series_id` in use; 422 `invalid_request` for a missing title, an unknown day, an unsafe or reserved id or malformed `people` (references like `user:<id>`, or people entries). |
| `GET /:seriesId` | The series document and its `ETag`. |
| `PUT /:seriesId/image` | `{image}` (a media path or web address) or `{image: null}`, with `If-Match` the series ETag. Logs `agenda.series.image`. |
| `GET /_environment` | `{dataRoot: 'shadow' \| 'household'}` is decided at boot. Outside Docker, `shadow` requires `DAYSIDE_DATA_PATH`, an unset or empty `DAYSIDE_BASE_PATH`, and `system/config/shadow.yml` inside that data directory. In Docker, the default remains `household`; setting `DAYSIDE_SHADOW_MODE=true` selects `shadow` only when `/usr/src/app/data/system/config/shadow.yml` exists, otherwise startup fails. Verify that `/usr/src/app/data` is a dedicated data mount before enabling the flag. The marker disarms nothing: a shadow copy's config must have Home Assistant, MQTT and device integrations removed. Read-only; registered before the `/:seriesId` routes. The live tests in `tests/live/flow/agenda/` refuse to run unless it answers `shadow`. |
| `GET /:seriesId/table?from=&count=` | Columns for `count` (1 to 60) meeting dates, `planner: 'series'`. A pure read: it writes nothing and never waits on the write lane. |
| `POST /:seriesId/commands` | One op of up to 200 series commands (see "Series commands and bonus meetings"). `X-Dayside-Client` names the device in the journal. |
| `POST /:seriesId/commands/:opId/undo` | Undo one op. |
| `POST /:seriesId/occurrences` | `{op_id, date, basis}`: a bonus meeting. |
| `GET /:seriesId/journal?date=` | The newest 100 changes of one date. |
| `POST /:seriesId/rules/check` | `{within}`: whether a source can be played in order (422 `not_sequenceable` if not). |
| `POST /:seriesId/archive` | `If-Match` the series ETag. Sets `status: archived`; logs `agenda.series.archived`. |
| `DELETE /:seriesId` | `{confirmTitle}`. Purges an archived series; see Purging. |

A commands body without an `aggregate` on every command (the program's own command shape), the undo of an op the
series journal does not know, and `PUT /:seriesId/calendar` answer 409 `planner_series`.

### Purging

A series is purged in two steps: archive it, then purge it naming its exact title. The purge moves the series file
and its date folder, under the series write lane, to `agendas/_purged/<seriesId>-<yyyymmddThhmmssZ>/` (a `.1`,
`.2` … suffix when taken). Nothing is deleted: moving them back into `agendas/` restores the series. A purged
series is gone from the series list and its reads answer 404. The purge logs `agenda.series.purged` with the path it
moved to and `durable`. If the files moved but syncing their directories failed, the purge still answers 200 with
`durable: false` and also logs `agenda.series.purge_unsynced`.

Archiving has no undo route. To bring an archived series back, set `status: active` in its series file by hand.
Until the series is purged, its people still count as references to the guests they name (see below).

| Refusal | Status | When |
|---|---|---|
| `not_archived` | 409 | The series is still `active`. |
| `title_mismatch` | 422 | `confirmTitle` is not the series title, character for character. |
| `not_found` | 404 | No such series. |
| `feature_unavailable` | 503 | The server was built without the series purge; nothing is moved. |

A named guest is purged through the people directory (`DELETE /api/v1/admin/people/guests/:id`, `If-Match` the
directory revision). The directory asks Agenda, through a check the composition injects, where the guest is still
named: a series' standing people, or someone added to an open date (`{seriesId, where: 'program'}`). Closed dates
keep their own display snapshot and do not count. The entry is removed from `identity/named-guests.yml` and
`people.guest.purged` is logged.

| Refusal | Status | When |
|---|---|---|
| `not_archived` | 409 | The guest is still active. |
| `referenced` | 409 | Agenda still names the guest; `references` lists `{seriesId, where}`. |
| `revision_conflict` | 409 | The `If-Match` revision is stale. |
| `not_found` | 404 | No such guest. |
| `feature_unavailable` | 503 | No reference check is installed (Agenda off), so nothing is purged. |

The CLI does the same through the installed server, reading the revision it needs first. It needs
`DAYSIDE_AGENDA_TOKEN` and `--server` (or `DAYSIDE_AGENDA_SERVER`), and never writes a file itself:

```bash
node __app_modules/household/agenda/cli/agenda.cli.mjs series archive --series ID
node __app_modules/household/agenda/cli/agenda.cli.mjs series purge --series ID --confirm-title 'Exact Title'
node __app_modules/household/agenda/cli/agenda.cli.mjs guests purge --id GUEST_ID
```

## Screens

A screen asks for `agenda:<series>` (or `/current`), `agenda:<series>/weeks`, a meeting by date
(`agenda:<series>/<date>`), or a list by plan id (`agenda:<series>/plans/<plan id>`). Screens never sign in. The
content adapter is `server/adapters/AgendaContentAdapter.mjs`; the lists come from
`server/application/OccurrenceLists.mjs`.

- **Lists.** Each list is computed on read in the `agenda-plan/v2` shape, plan id `occ-<date>[-<n>]`: `meeting_on`,
  `status` (`open`, or `held` for a closed held date, read from what it froze), `participants` (the people present,
  with names and avatars from the people directory), `list` (the series' sections with one item per item present
  on the date; an unchecked one with `active: false`; the series' `options` carried list-wide) and
  `activity_settings`. While an "In order from…" source cannot be read, its row keeps playing what the source last
  gave this process; with nothing to go on (the source failed since the server started) it plays nothing rather than
  a guess and the list names it in `sequence_unavailable` (a list-level field, not a row's: a row's `playable` is
  the content catalog's play modifier), so the menu shows it, disabled.
  An on row with an action and nothing to play is listed without the action
  (`agenda.occurrence.action_without_value`).
- **Current list.** The current meeting's list. The read writes nothing and takes no lock. Rows with nothing to play
  (a choice never made) are left out of the menu (`agenda.occurrence.rows_left_out`); a row whose source failed is
  shown, disabled. A
  meeting standing in for a skipped one carries the skip notice.
- **Fallback.** If the current meeting cannot be worked out, its list cannot be read, or its menu would be empty,
  `agenda.occurrence.fallback` is logged with the reason (warn once per meeting, then debug) and the screen gets the
  newest readable list on or before the current date that has something to show (else a later one), with the notice
  "Showing Thu Dec 3's list". A fallback list plays as plain items: participant launches are only offered for the
  current list. If no list can be shown, the screen gets a notice ("No list is available.") and a link to Past weeks.
- **Archived series.** "This series is archived." with Past weeks; past weeks stay reachable.
- **Unreadable series file.** "This list can't be read right now." with Past weeks.
- **Not there, or not readable.** A menu without a list has `unreadable: true` when a read failed (the series file, the
  calendar, the lists). Without it, there is no list.
- **Past weeks.** The closed held meetings, newest first, named by meeting date.
- **A list by id.** A meeting's list by its date or plan id. A retired weekly-plan id names no list: the screen gets
  "No list for that meeting." and Past weeks. Anything other than the current list opens as a preview.

A participant launch is accepted only from the current meeting's list (or a further meeting's on its day) while it is
open. A launch takes only its own item's lane in the launch context, never the series write lane, so it never waits
behind a planner edit; two devices opening the same item at once get one launch. The session's source label is the
meeting date ("Thu Dec 10").

Launch records live in the launch context's runtime store (see the participant launch contract), under
`agendas/config.yml` `launch_runtime_dir` (a relative folder, default `agenda-launches`) in the machine's runtime
cache (the container temp dir), so a redeploy forgets them: a launch in flight reads as no launch, and the next tap
is a new attempt. `launch_retention_min_hours` (default 168) is the retention minimum. A reserved launch on an open
date holds its closing; a started game does not. A series with `resumeAcrossOccurrences` keeps its launches until
the next meeting's rollover and logs `participant.launch.resume_not_durable` once, because resume does not survive
a redeploy.

## Background job

`server/application/ProgramJobs.mjs` runs once at boot, then on a quarter-hour tick on the application scheduler,
and wakes itself at the next closing time. Each pass runs housekeeping first, then per active series: finishes
interrupted command ops (once per process), closes the dates whose closing time has passed, and once per rollover
day checks each open list's inputs against their sources (`server/adapters/ContentPlayability.mjs`): a source that
answers "not found" logs `agenda.occurrence.cannot_play`; a source that cannot say logs at debug only. Nothing here
writes a list. A failure is logged for its series and the others go on.

The job runs only when `agendas/config.yml` sets `program_jobs: true`. Otherwise `agenda.program.jobs_off` is logged
at boot and nothing is closed or written in the background, so a development backend on a shared data tree writes
nothing until it is sent a command.

**Housekeeping** (`server/adapters/housekeeping/`) runs one-time data steps in order
(`steps/index.mjs`, append only). A completed step is recorded in `agendas/_housekeeping.yml` and never runs again.
A step archives what it replaces or deletes under `agendas/_archive/<step id>/` first (kept 30 days, then expired;
a step that declares `retain: 'forever'` has it kept indefinitely, recorded in its ledger entry so it holds after
the step's code is gone; a record written before its step declared it is given it on the next pass) and a second
run writes nothing. A step that waits answers `pending` and runs again next pass; one still pending an
hour after it first was is warned of once (`agenda.housekeeping.still_pending`), unless the wait is expected.

A step's code is deleted once every household records it done or noop; its ledger entry stays, so it never runs
again, is never reported, and its archive still expires by the date the entry carries. The one-way steps that moved
the household from the program files to the series files (2026-12-14 to 2026-12-30) went that way; their ids are
in the ledger only. What they did is in git history.

The last steps retire the files earlier versions wrote under `agendas/series/`:

| Step | Does |
|---|---|
| `2026-12-31-series-options` | Copies each old program's list-wide play options (`resume`, `seconds`, `fixed_order`, ...) into its series file's `options`; an option the series already has is kept. Saved through the series repository under the series lock, at the next version, as a planner save is. |
| `2026-12-31-series-only-since` | A marker: records when this build first ran. |
| `2026-12-31-remove-written-lists` | Deletes `series/<series>/plans/`. |
| `2026-12-31-remove-program-files` | Deletes `program.yml`, `history.yml` and `program.digest` (after the options were copied). |
| `2026-12-31-remove-legacy-backups` | Deletes `series/<series>/_backups/` and the root `_backups/`. |
| `2026-12-31-remove-legacy-purged` | Deletes `_purged/<name>/` folders of the old shape (holding a `series.yml` or `program.yml`). |
| `2026-12-31-remove-legacy-series-files` | Deletes `series/<series>/series.yml`. |
| `2026-12-31-remove-legacy-series-folder` | Deletes the rest of `series/` (the old program journal), after the others. |

Each delete waits, quietly (an expected `pending`), until a meeting of any series dated after the marker step's
day (in that series' timezone) has closed after the marker ran, so the build can be reverted without putting a file back during that week (a
close in the marker's own pass never counts). A household with no series file has no meeting to wait for, so its
leftovers go at once. A date file that cannot be read is passed over, warned of once a pass
(`agenda.housekeeping.skip`, `unreadable_date_file`); it fails no step. A series whose series file cannot be read
(`unreadable_series_file`) or whose timezone cannot be used (`invalid_timezone`) starts no delete, warned of the
same way. A legacy series with no series file of its
own is left as it is (its legacy files may be its only copy): every step that would touch it stays pending
(`orphan_series`) and is warned of at once and then once a day (`agenda.housekeeping.still_pending`, with its
`seriesIds`); `series/` stays with it. Each step is recorded only once nothing it removes is left (`done` if it
removed anything on the way), so a series given its series file later is retired then (its program's
options are copied into the series file by `2026-12-31-remove-program-files`, once, right before its program goes).
Only a series `2026-12-31-series-options` did not reach is copied into then: that step notes the series it reached in
its ledger entry (`noted.seriesIds`), so an option removed by hand from one of them stays removed, every one of them
included.

All of these steps keep their archives indefinitely (`retain: 'forever'`): the archive is the only copy of the
legacy files. So do two earlier steps whose archive is the only copy of household data: `2026-12-14-retire-series-migration`
(the pre-migration originals) and `2026-12-15-strip-presentation-lists-from-game-rules` (the presentation lists it
stripped from the game rules). To restore one by hand, copy it back from `_archive/2026-12-31-*/` to the same path under `agendas/`.
That puts every legacy file back byte for byte, and the series file as it was before its options were copied in
(`legacyRetirement.restore.test.mjs` runs the exercise on a disposable copy). What happens next depends on the ledger:

- `_housekeeping.yml` left as it is: the steps stay recorded and this build leaves the restored files alone.
- `_housekeeping.yml` put back from before the deletes: this build retires the files again on its next pass. Use that
  ledger only with the older build that reads the files.

The two
earlier retained archives restore the same way: `_archive/2026-12-14-retire-series-migration/` (the pre-migration
originals) and `_archive/2026-12-15-strip-presentation-lists-from-game-rules/` (its paths are under the household
folder, such as `gaming/games/<game>/rules.yml`).

### Housekeeping outside `agendas/`

Housekeeping steps (`server/adapters/housekeeping/steps/`, run in order and recorded in `agendas/_housekeeping.yml`)
may touch only two kinds of household file outside `agendas/`, through `ctx.householdFiles`: an item definition
(`gaming/games/<id>/rules.yml`) and an experience manifest (any `.yml`/`.yaml` file in `gaming/manifests/`, the
same files the gaming manifest store loads). Every rewrite archives the
file to `agendas/_archive/<step-id>/<same path>` and verifies the copy first, and keeps the file's comments
(`removeYamlPaths` cuts only the removed lines; `addYamlKey` appends one top-level pair and refuses a file that holds
another value for it; a null value counts as absent, and a comment on its line is kept). The agenda names no item type: the item type answers through `ctx.itemTypes`
(`declaredExperienceCapabilities`), supplied by the composition root.

## Log events

Server events reach the log store. Editor events carry `seriesId`, op ids, dates, the row and `surface` (`wide` or
`narrow`).

| Event | Level | When |
|---|---|---|
| `agenda.editor.opened` | info | The planner is drawn; includes the outbox size. |
| `agenda.editor.dirty` | info | An edit enters the outbox. |
| `agenda.editor.autosaved` | info | The server answered a send; count and latency. |
| `agenda.editor.save_failed` | warn | A send failed and will be retried; reason and retry count. |
| `agenda.editor.abandoned_dirty` | warn | The page went away with edits still queued. |
| `agenda.editor.draft_restored` | info | A stored queue was replayed on load; count and oldest time. |
| `agenda.date_change.sent`, `undone`, `refused` | info, warn | (browser) A date's own change was sent, undone or refused. |
| `agenda.bonus.added` | info | (browser) A bonus meeting was added. |
| `agenda.command.op_failed` | warn | An interrupted op ended on a refused command. |
| `agenda.command.resumed`, `resume_failed` | info, error | Interrupted ops were finished, or could not be. |
| `agenda.journal.torn_line_skipped`, `torn_line_cut` | warn | A crash left a partial last journal line; it was skipped on read, or cut before the next append. |
| `agenda.journal.line_completed` | warn | The last journal record was whole and had lost only its newline; the next append ended the line and kept the record. |
| `agenda.journal.date_changes_unreadable` | warn | A date's changes could not be read for the journal route. |
| `agenda.program.sequence_unavailable` | warn | An "In order from…" source could not be read. |
| `agenda.program.no_sequence_source` | warn | The runtime was built without a sequence source. |
| `agenda.program.jobs_started`, `jobs_off` | info | The background job started, or is off. |
| `agenda.program.job_failed` | error | A pass failed. |
| `agenda.housekeeping.step`, `skip`, `pass` | info, warn | A step archived, wrote, deleted or skipped a file; a pass finished. |
| `agenda.housekeeping.pending` | info | A step waits; it reruns next pass. |
| `agenda.housekeeping.still_pending` | warn | A step has been `pending` for over an hour (`since`, `reason`) and the wait is not expected; once per step. |
| `agenda.housekeeping.step_failed`, `pass_failed`, `archive_mismatch` | error | A step or pass failed, or an archive copy did not verify. |
| `agenda.housekeeping.ledger_unreadable` | warn | Whether a step is done could not be read; closing waits. |
| `agenda.occurrence.launched` | info | A ready launch marked its date launched. |
| `agenda.occurrence.launched_after_close` | warn | A launch was reported for a date already closed. |
| `agenda.occurrence.closed` | info | A date closed; outcome (`held`, `skipped`, `lapsed`) and `heldLate`. |
| `agenda.occurrence.close_pass` | info | A close pass closed, deferred or waited on dates. |
| `agenda.occurrence.close_deferred`, `close_defer_expired` | info, warn | A close waits for a launch under way, or stopped waiting. |
| `agenda.occurrence.close_waiting` | info, warn | A held close waits for a content source; a warning once when it has waited an hour. |
| `agenda.occurrence.held_without_source` | warn | A date closed after the source wait with rows playing nothing. |
| `agenda.occurrence.close_conflict`, `close_failed` | warn | A close lost a save race (retried next pass), or failed. |
| `agenda.occurrence.invalid_skipped` | warn | A malformed date file was left out of a close pass. |
| `agenda.event.published`, `publish_failed` | info, warn | A domain event (`OccurrenceHeld`) was published, or could not be. |
| `agenda.held.closed_unreadable` | warn | A date file could not be read and was left out of the held state; once per file. |
| `agenda.occurrence.series_read_failed` | warn | The series files could not be read for a column or list. |
| `agenda.occurrence.action_without_value` | warn | A list's on row had an action and nothing to play; it was listed without the action. |
| `agenda.planner.not_projected` | warn | Something the series says that the program view cannot hold (`defaults_not_projected`, `rule_not_projected`, ...); once per distinct case per process. |
| `agenda.planner.projection_invalid` | error | The program view of the series fails the program contract; the read is repaired. |
| `agenda.table.playability_unknown`, `playability_timeout` | debug | The table could not tell whether an input plays. |
| `agenda.occurrence.cannot_play` | warn | The job found an input its source says is gone. |
| `agenda.occurrence.playability_unknown` | debug | The job could not tell whether an input plays. |
| `agenda.occurrence.rows_left_out` | info | A screen's menu left out rows with nothing to play. |
| `agenda.occurrence.fallback` | warn | A screen could not get the current list; reason. Warned the first time per series and meeting date; repeats log at debug. |
| `agenda.occurrence.fallback_served` | info | The date of the list served instead. |
| `agenda.occurrence.fallback_failed` | warn | No fallback list could be read. |
| `agenda.occurrence.unavailable`, `unreadable` | warn | A screen read failed; a list could not be read. |
| `agenda.occurrence.unreadable_record` | warn | A stored date could not be read and was left out of the program; `path` names it. Once per date. |
| `agenda.series.unreadable` | warn | A series file could not be read for a screen. |
| `agenda.series.created` | info | A new series was created; its id and meeting day. |
| `agenda.series.image` | info | The series picture was set or cleared. |
| `agenda.series.archived`, `purged` | info | A series was archived, or moved to `agendas/_purged/`. |
| `agenda.series.purge_unsynced` | warn | A purge moved the files but could not sync the directories. |
| `people.guest.purged`, `purge_refused` | info, warn | A named guest was removed from the people directory, or the purge was refused; code. |
| `agenda.launch.runtime_dir_refused` | warn | `launch_runtime_dir` was not a relative folder; the default is used. |
| `agenda.launch.runtime_dir_unavailable` | warn | No runtime cache path, or no launch repository injected; launches are kept in memory. |
| `agenda.http.refused` | warn | A route refused a request; code and status. |

The [participant launch contract](../content/participant-launch.md) describes the shared extension points.
