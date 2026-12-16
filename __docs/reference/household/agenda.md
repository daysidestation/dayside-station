# Household Agenda

Agenda plans a recurring household meeting. A series planned as one **program** has one authored document; each
meeting date is a column, and the server writes the list a screen plays for each date. Every new series is a
program series. Weekly plans (the older model) are retired: a series still on them is read and played, but not
edited; see the end.

Code: [`__app_modules/household/agenda/`](../../../__app_modules/household/agenda/README.md). The shared resolver and
command functions live in `portable/` and run unchanged in the server and the browser.

The example used below is invented: a series titled "Book Club" that meets on Thursdays.

## Files of a program series

Under the household's `agendas/series/<series id>/`:

| File | Contents |
|---|---|
| `series.yml` | `agenda-series/v2`: identity, title, `status`, the calendar and, optionally, `image` (the series picture). |
| `program.yml` | `agenda-program/v1`: people, sections, rows, per-date cells and unusual dates. The only authored file. |
| `program.digest` | The digest of the `program.yml` bytes the server last wrote. |
| `history.yml` | `held`: each held meeting date, its list file and a map from row id to that file's item uid. `aliases`: retired weekly-plan ids mapped to meeting dates. |
| `plans/occ-<date>.yml` | `agenda-plan/v2`: the list written for one meeting date. |
| `plans/<plan id>.yml` | Weekly plans kept from before the move, read as held history and never rewritten. |
| `plans/_skipped/`, `plans/_broken/`, `plans/_rescheduled/` | Lists set aside: a skipped meeting's list once its date passed; a passed list broken by hand; an open list whose meeting moved to another day. |
| `journal/<yyyy-mm>.ndjson` | One line per applied command. |
| `_backups/<name>/` | Byte copies of the series taken by the migration and by rollback, each with `receipt.yml`. |

The series calendar is `{frequency: weekly, timezone, meeting_day, rollover, since}`. `meeting_day` is a weekday name
and `rollover` is an `HH:MM` time; a new series and the migration set it to `03:00`. `since` is set only when the meeting day was
changed (see "Changing the meeting day"): the first meeting on the current day. Nothing in the code names a weekday
as a constant.

`image` is a media path (`/media/img/lists/<file>`, as the Lists image picker uploads it) or a web address. It is
shown on the series card, in the planner header, as the picture of every list of the series (`thumbnail` and
`image` of `/api/v1/list/agenda:<series>…`), and on a menu row that points at `agenda:<series>` and has no picture
of its own (the menu tile asks the agenda source's `getThumbnailUrl`).

## Creating a series

Content → Agendas → "New Agenda" asks for a title and a meeting day (the day it is created, until another is
picked) and sends `POST /api/v1/admin/content/agendas`. The server writes, under the series write lane, an empty
program (one section, `main`, no rows, nobody in it), an empty `history.yml` and the v2 `series.yml` last, in the
household's timezone. The series id is made from the title (`Game Night` → `game-night`, then `game-night-2`, …)
unless one is given. The browser then opens the new series' planner. Logged as `agenda.series.created`.

## The program

```yaml
schema: agenda-program/v1
household_id: default
series_id: book-club
revision: 12                       # +1 per applied batch of commands
people:
  - {id: p-1, person: {kind: user, id: reader-a}}
  - {id: p-2, person: {kind: user, id: reader-b}, away: ['2026-12-24']}   # away one date
  - {id: g-1, person: {kind: guest, id: visitor-c}, on: ['2026-12-17']}   # here for one date
sections:
  - uid: main
    rows: [opening-song, host, chapter, quiz]
rows:
  opening-song:
    title: Opening Song
    item: {action: Play}
    rule: {kind: pick, when_empty: hold}
    span: {from: '2026-11-05', until: null}
    cells:
      '2026-12-10': {input: 'media:song/101'}
  host:
    title: Host
    item: {action: Open}
    rule: {kind: rotate, over: people, value: 'app:host-card/{person.id}'}
    span: {from: '2026-11-05', until: null}
  chapter:
    title: Chapter
    rule: {kind: next, within: 'media:audiobook/7'}
    span: {from: '2026-11-05', until: null}
    cells:
      '2026-12-17': {input: 'media:holiday-story/3', once: true}
  quiz:
    title: Quiz
    item: {input: 'app:quiz', action: Open}
    rule: {kind: repeat}
    span: {from: '2026-11-05', until: null}
    off: ['2026-12-24']
occurrences:
  '2026-12-31': {skipped: true}
  '2027-01-07': {held_on: '2027-01-08'}
applied_ops: {…}                   # op ids applied in the last 90 days: {at, revision}
meeting_day: {day: thursday, since: '2026-11-05'}   # only after a change of meeting day
```

### Rows and per-date cells

A row keeps its id for its whole life; the written lists use the row id as the item uid, so a row has the same
uid on every date. Each row holds the list-item fields shared by every date (`item`), its `title` and optional
`label`, its rule, and optional `setup` (the shared `agenda-activity-setup/v1` document, keyed by people ids).

A row's state on a date (`portable/presence.mjs`):

- **on** when the date is in the row's `on` list, or inside `span` (`from` to `until`, `until: null` meaning still
  running) and not switched off;
- **off** (listed, unchecked) when inside `span` and the date is in `off`, or on or after `off_from`;
- **absent** (not in that date's list at all) otherwise.

A **cell** (`rows.<id>.cells.<date>`) holds list-item fields for that date only. It normally sets `input`; it may set
any other list-item field. Two flags change how the rule reads it: `once: true` plays the value on its date without
moving the row's rule along, and `carry: true` on a "same every week" row makes the value the row's value from that
date on. The written item is the row's `item`, overlaid by the rule's value, overlaid by the cell.

`occurrences` holds only what is unusual about a date: `skipped`, `held_on` (the meeting moved to another day) and
`note`. A date with nothing unusual has no entry and is still a column.

### People

People with no `on` list are the standing people. A standing person is present on every date except those in their
`away` list. A person with an `on` list (a guest) is present on those dates only, and has no `away` list. Names and
portraits are not stored; they are read from the people directory each time a list is written.

The people present on a date are that date's list `participants`, so an activity set to "Everyone" (Charades, for
one) is played by exactly them; one with chosen players is played by those of them who are present.

### How a row fills itself

The planner's "Over time" section in a row's parameters modal offers four choices. They are the whole vocabulary;
no rule depends on a row's title or content.

| Owner words | `rule.kind` | A date nobody chose shows |
|---|---|---|
| Same every week | `repeat` | The row's own `item.input`, or the latest `carry` cell before the date. |
| Take turns | `rotate` | The entry after the one the row played last. "Everyone in turn" is `over: people` with a `value` template in which `{person.id}` is each standing person's id, in program order; "These, in turn" is an explicit `values` list. Someone away is passed over (below). |
| In order from… | `next` | The item after the row's last played one in the ordered source `within`. |
| Choose each week | `pick` | Nothing chosen. `when_empty: hold` ("Use last week's") repeats the last value; `when_empty: off` ("Leave it off") lists the row unchecked. |

Resolution (`portable/resolveTable.mjs`) walks forward from the last held meeting, starting from what each row
played there. "Last played" means the last date the row was on: a skipped date, or a date where the row was
unchecked, does not move a rotation or a sequence along. A chosen cell on a "Take turns" row re-anchors the turn
order at the chosen entry. In the planner, a pick on an "In order from…" row is saved with `once`, so the order
carries on as before on later dates. A `once` value stays a one-off after its date is held: the held state gives
each row where its rule stands (the closed date file's frozen `cursor`, or with the old held history the value
before a `once` cell), so the next date shows the same turn it showed while the `once` date was still open. The
held values the dual-write check compares, and the "same as last time" mark, stay what each row played. The
planner's instant preview follows the same rule from the held dates it shows; the server's answer replaces it.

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
that is not skipped and whose effective date (`held_on`, else the meeting date) is on or after today, where "today"
is still yesterday until the series' `rollover` time. A meeting therefore stays current until 03:00 the next
morning, and between meetings the coming one is current and startable all week.

Dates read "Thu Dec 10" (`portable/labels.mjs`). The current meeting reads "Tonight" when its effective date is
today, including the hours after midnight before rollover. A screen's menu title is `<series title> · Tonight` or
`<series title> · Thu Dec 10`, with "(Preview)" added for any list other than the current one.

### Skip, or hold on another day

A date column's ⋮ menu offers "Who's here…", "No Book Club this week", "Hold on another day…" and "Changes this
week".

- **Skip** (`skip-occurrence`) sets `skipped`. The column narrows to a strip with Restore. Rows do not advance
  through it, and screens move to the next meeting with the notice "No Book Club on Thu Dec 31. Next: Thu Jan 7."
  A skipped date is never held: its list stays open, so restoring it before its date brings it back, and once
  the date has passed the list is moved to `plans/_skipped/`.
- **Hold on another day** (`move-occurrence`) sets `held_on`. The calendar offers only days after the previous
  meeting and before the next one. Only the day the meeting is current changes; the column keeps its meeting date.

### Who's here

"Who's here…" (`browser/admin/WhosHereModal.jsx`) lists the people present on the date with portrait and name:

- a standing person has "Away this week" (`set-away`); while away they show dimmed with "Back this week";
- a person here for that date only has "Not coming" (`remove-person`);
- "Add someone…" searches the people directory (users and active guests not already listed) and adds the one
  picked for that date (`add-person`). When no one has the typed name, the last option is "Add "<name>" as a
  guest": it creates the named guest in the people directory (`POST /api/v1/admin/people/guests`), then adds them
  for the date. The new guest's id is made once: after any failed create the directory is read again and a guest
  with that id is used if the create landed; a create refused because the directory moved on is retried once with
  the same id. If it still fails, the typed name stays in the field with "Couldn't add <name>. Try again."
- No new guest is offered for a name (case-insensitive) anyone in the directory or on the list already has. A name
  that only an archived guest has reads "<name> is an archived guest"; someone on the list reads "<name> is
  already here".

Each person's button is labelled with their name ("Away this week: <name>"). The Undo toast and the changes list
name the person: "<name> away tonight", "<name> back tonight", "Added <name> tonight", "Took <name> off tonight".
The journal's `target.person` carries who it was.

A date whose people differ from usual (a guest added, someone away) shows up to two small portraits in its heading,
anyone away dimmed; the tooltip and label give the full count ("1 guest, 1 away") and it opens "Who's here…". The
date label truncates before it pushes the ⋮ aside.

### Changing the meeting day

The planner's series ⋮ (top right) offers "Meeting day…": a day select showing the current day and a one-line
preview of where the next meeting lands ("Dec 14 becomes Sun, Dec 13"). Save sends `PUT …/:seriesId/calendar`.
Only `meeting_day` changes (and `since` is set); the frequency, timezone and rollover stay.

The rule (`portable/meetingDay.mjs`, shared by the preview and the server): the new current meeting is the first
date on the new day on or after today (today being yesterday until rollover) and after the last held meeting, and
every date from the current meeting on (counting a skipped current meeting) moves by the same number of days. A
shift of more than six days is refused. Moving a
Thursday series to Sunday while today is Tuesday Dec 8 makes Thu Dec 10 Sun Dec 13 and Thu Dec 17 Sun Dec 20;
moving it to Wednesday makes Thu Dec 10 Wed Dec 9. The next meeting is therefore always the nearest upcoming date
on the new day, and no moved date falls in the past.

What moves in `program.yml`: cell keys, a row's `on` and `off` dates, a person's `on` and `away` dates and `occurrences` keys
(skips, notes, moved meetings). Range bounds move so a range holds the same meetings: `span.from` and `off_from`
from the current meeting on move with their meeting, and an end (`span.until`) that falls before the first new
meeting stays before it. A moved meeting's `held_on` stays when it is still within a week of the new date, is
dropped when it is the new date, and otherwise moves with the meeting. Anything dated before the current meeting,
held lists and `history.yml` do not change.

Under the series write lane: passed meetings are held first (on the old day), the open lists of the old dates from
the current meeting on are moved to `plans/_rescheduled/`, the program is saved with `revision` + 1 and
`meeting_day: {day, since}` (the day it now meets on, in the same write as the moved dates), one journal line of
type `meeting-day` is appended, then `series.yml` is written (through the series repository's `mutateSeries`, which
checks `If-Match` and, for this write, refuses any change but `meeting_day` and `since`). The current and next lists
on the new day are written straight after.

A program whose `meeting_day` differs from `series.yml` (the series write failed after the program was saved) is
read with the program's day everywhere, and the next write under the lane (a table read, a command batch, the
background job) finishes `series.yml` and logs `agenda.series.meeting_day_finished`. Retrying the change finishes
it too; the dates are never moved twice, and that answer has `shift: null` and `dates: {}` (nothing moved in it).
The program's day wins: a hand edit of `meeting_day` or `since` in `series.yml` that disagrees with the program's
`meeting_day` is overridden by it on the next write under the lane. Change the day through the route instead.

Past columns before `since` show the meetings held (or skipped) then, not the new day's dates. The current meeting
is never a date before `since`, and open dates are never resolved before it, so the new day's dates between the last held meeting and `since` neither play nor move a
rotation or a sequence along, and backfill never fills them.

Commands name dates on the meeting day only: once the calendar is known, a command (who's-here `set-away`,
`remove-person` and `add-person` included), an undo's restore paths, a restored checkbox or a restored presence
record naming an open date on another weekday is refused per command with `not_a_meeting_date` ("The
meeting day changed, so that date is no longer a meeting."), and the planner reads the table again. The planner's
modal waits for the tab's queued changes to save before it offers Save.

Refused with 409 `meeting_tonight` while the current meeting is "Tonight" (its date, or after midnight before
rollover); with 409 `meeting_not_held` while a passed meeting is still waiting to be filled in (its content source
is down); with 409 `meeting_day_too_far` for a shift over six days; with 422 `same_meeting_day` for the day the
series already meets on; with 409 `revision_conflict` for a stale series ETag; with 409 `series_archived` for an
archived series; with 409 `date_conflict` when two dated entries would land on one date. The change logs
`agenda.series.meeting_day_changed` with `from`, `to`, `since`, `shift`, `dates` (old date to new date) and
`resumed` (a retry that only finished the series write).

## Held history and backfill

A meeting is **held** once its date is before the current meeting. Its list is written one last time with
`status: held`, recorded in `history.yml`, and never rewritten. Commands for a held date are refused with
`held_occurrence`. Lists from weekly plans kept at migration are held history too, read through the
`history.yml` row map.

Holding runs under the series write lane only when a batch of commands is applied and on each pass of the
background job (including a pass a screen asks for). Reading the table or a screen's menu never holds, writes or
waits on the lane: the table shows a passed meeting the job has not held yet as held (`pendingHold: true`), with
the rows the job will hold for it (its written list, or the rows it will be backfilled with when it has none), and
resolves the open dates after it as they will be once it is held. A meeting-day change whose program was saved but whose `series.yml` was not is read with the program's
day and finished only by the job or the next command. Passed meetings are held strictly in date order, starting
from the first meeting this planner wrote:

- A passed meeting that has an open list is held as written.
- A passed meeting with no list (nobody opened the planner, nothing wrote it) is **backfilled**: resolved from the
  program as it is now, from what was held before it, then written and held. It logs
  `agenda.occurrence.backfilled`.
- While an "In order from…" source cannot be read, a backfill waits, and nothing after that meeting is held, for
  up to 7 days past the meeting's rollover. After that the meeting is held with the failing rows playing nothing,
  and `agenda.occurrence.held_without_source` is logged.
- A crash between writing a held list and recording it is repaired on the next pass, in either order.

## Closed occurrences (date files)

Alongside the held history, each meeting now closes once in its own date file,
`agendas/<series>/YYYYMMDD.yml` (schema `agenda-occurrence/v1`, with a `version`; a second meeting on one date
adds `-<n>`). A date with no file reads as planned. Reads are strict: a malformed file fails with
`invalid_document` naming the file and is never rewritten. Saves name the version they read and are refused as
`stale_version` if the file changed since; they are atomic, and a closed file is never removed.

- **Launched.** A ready launch marks its date launched (`launchedAt`, the first launch only), reported by the launch
  context (`ItemLaunched`) without making the launch wait. A launch on a closed date is refused (`agenda_not_launchable`, 409).
- **Closing.** A date closes at the series rollover on the local day after it is held (its "hold on" day when moved).
  The background job closes every due date after each keep pass, and wakes itself at the next closing time.
  Nothing closes until the backfill step and the reconcile run again before the held read switch (below) are
  recorded done (`agenda.occurrence.close_held_back` until then). Catch-up starts after the last closed date (with
  none, at the series start); the old held history sets no floor, so a date it holds that nothing launched closes
  lapsed. A launched date still closes wherever it falls.
  A launched date closes **held**, a skipped one **skipped**, and one never launched **lapsed** (it moves no
  rotation). While a launch is still under way the close waits, for up to 3 hours. A held close records what was
  shown (items with their display, the people) and, per item, the value played and the rotation cursor (a value for
  that date only leaves the cursor where it was); `heldLate` marks a close more than an hour after its time.
  Until written lists are retired, a held close waits until the old list is held, so both record the same thing.
- **Closed is final.** Every change to a closed date is refused (`occurrence_closed`), except a lapsed date
  corrected to held.
- **Dual write.** The held history is still written (until it is retired). Each planner read compares its held
  values, and which dates are held, between the held history and the closed dates, whichever way reads go, and logs
  `agenda.held.diff` on a difference (once per difference): `heldOnlyInLegacy` lists a date the old history holds
  that the date files do not (lapsed or not written; a date still closing is not counted), `heldOnlyInClosed` the
  reverse. With no difference it logs `agenda.held.same` with the household `day`: at the first comparison, and
  again once per series and day, so a quiet day is told apart from a check that is not running. Since the held
  history holds every passed meeting, a date that closes lapsed (nothing launched) is listed in `heldOnlyInLegacy`
  until the history is retired: that is expected. Any other difference is not.
- **Held reads (`held_reads`).** `agendas/config.yml` `held_reads: closed` reads held values, held columns and
  rotation cursors, for the planner table, the held values and the list writer, from the closed dates; anything
  else (the default, `legacy`) reads the held history. It is read from the file as it is now, so a change takes
  effect without a restart. Under `closed`:
  - a held column shows what its date file froze: each item's title, label and image, and the value it played,
    with the row's action as the program has it now. Playback options are not frozen. An item that played nothing
    shows no value; the file does not keep whether it was off, so it reads on for a row that plays nothing by
    design (a `repeat` row with no input) and off otherwise, or where the program has the row off that date;
  - a lapsed date is a held column with nothing in it, and moves no rotation: the open dates continue from the
    last held date;
  - after a close pass closes a date, the open lists are written again (`agenda.held.lists_rewritten`), since the
    keep pass wrote them before the date closed; a rewrite that fails (`agenda.held.lists_rewrite_failed`) is
    tried again on every pass until one succeeds;
  - an unreadable date file is left out and logged once (`agenda.held.closed_unreadable`).

  The housekeeping step `2026-12-23-held-reads-closed` sets it, once the reconcile run again is recorded
  completed; until then it is `pending` (`agenda.housekeeping.pending` with `waitsFor`) and reads stay as they are.
  The admin action
  `POST /api/v1/admin/content/agendas/settings/held-reads` with `{"held_reads": "legacy"}` (a parent or a sysadmin) is
  the rollback, and `closed` its return: the setting is archived and logged (`agenda.settings.set`), then every
  active series' lists are written again.
- **Reserved names.** A series id is never `series`, `runtime` or `migrations`, the agendas folder's own folders.
- **Backfill.** The housekeeping step `2026-12-15-backfill-closed-occurrences` wrote one closed, held file
  (`backfilled: true`) per date the held history holds. It only writes; a second run writes nothing.
- **Reconcile.** The housekeeping step `2026-12-21-reconcile-lapsed-legacy-held`, and the same code again as
  `2026-12-23-reconcile-lapsed-legacy-held-again` just before the held read switch, writes held (`reconciled:
  true`) each date the held history holds whose date file lapsed or is missing, archiving a lapsed file first.

## Series commands and bonus meetings

With `agendas/config.yml` `materializer: series` the open dates are read from the series files, and two routes
change them directly (`server/api/seriesCommands.mjs`); under `legacy` both fall through to the program routes.
Each op is written ahead to the series journal (`agendas/<series>/journal/<yyyy-mm>.ndjson`) with its inverse, and
its undo is the op `<opId>:undo`. After every op the open lists are written again, so the TV shows it at once.

- **A date's own change.** `POST /:seriesId/commands` with `{op_id, commands: [{aggregate, type, ...}]}`, each
  command naming `<series>/<date>`. On a meeting date only what that date alone has is accepted: `addItem`,
  `removeItem`, `hide`, `place`, `setTitle`, `setDisplayStart`. Commands without an `aggregate` are the planner's
  and go to the program.
- **What the program still plans.** While the program plans the series (`planner: program`: before the Phase 10
  switch, and after its rollback), the program owns a meeting date's skip, move, note, presence and selections,
  the series' items and sections, and the meeting day; the sync rewrites them into the series files after every
  program write. Such a command at this route answers 409 `planned_in_program` (the planner changes it, as a
  program command); a closed date answers 409 `occurrence_closed`. (Phase 9's translator, which applied a single
  such command to the program, is gone: the planner never sent one.) After a rollback, the undo of an op made
  while the series was planned answers 409 `planner_program` ("change it back by hand"): the next sync would put
  it back. A date's own change (a hidden item, a placement, a one-off item, a title, a start time) still undoes.
- **A bonus meeting.** `POST /:seriesId/occurrences` with `{op_id, date, basis}` adds a meeting on `date` (today or
  later, else `bonus_into_past`), on any day. On a day that already has a meeting it is a further meeting that
  day, `<series>/<date>-<n>`. `basis` is `template` (the default: a copy of the series' items, so it walks the
  rotations on, and the dates after it read on from it) or `empty` (only what is added to it). It answers 201 with
  `results[0].occurrenceId` (200 for a replayed op). It needs the series files and the closed held reads: under
  `materializer: legacy` it answers 409 `materializer_legacy`, under `held_reads: legacy` 409 `held_reads_legacy`.
  All of a bonus meeting is its own, so on an open one every occurrence command but `setPresence` is accepted:
  its items, title, start time, note, and `skip` (cancel) and `unskip` (bring back, refused if another meeting
  took the day). The undo of adding one cancels it. The program never touches a bonus: the sync from the program
  and the closing job's planner facts leave it alone. Its people are the program's people on that date.
- **Its list.** A bonus that has not rolled over, is not cancelled and meets no later than the next meeting has
  its own written list, `plans/occ-<date>[-<n>].yml` (its `plan_id` names the sequence).
- **On the TV.** A bonus is the series' current meeting while it meets before the program's current one and has
  not rolled over: its list is served and its rows launch against it. A further meeting on the day of the meeting
  shown is a link at the end of that meeting's list ("Also tonight: <title>", or "another meeting"), and its own
  list launches too (by its id, also when the planner moves that meeting onto the bonus's day). A cancelled bonus never launches.
- **Closing.** A bonus closes as any date does, at the rollover after its day: held if something launched (frozen
  from its own written list), skipped if cancelled, lapsed otherwise. A held bonus counts in the held state in the
  order meetings met (a same-day bonus after its day's meeting), and its held column shows in the planner between
  the meeting dates. A closed bonus never closes the meeting dates around it: a meeting date moved past it stays
  open, with its column, its edits and its list. The dual-write check leaves bonuses out: the held history never has them.
- **Changes this week.** A date's changes include those of every meeting that day, the bonus's included.

### The planner on the series (`planner: series`)

`agendas/config.yml` `planner: series` makes the series files the planner's source (Phase 10). Until it is set
(`planner` is `program` by default) everything above holds.

- **The program is read, never written.** Every reader of the program (the planner table, the list writer, the
  hold, the closing schedule, the guest reference check) reads it as the series files say it
  (`server/application/SeriesProgramView.mjs` over `domain/services/seriesToProgram.mjs`): the program as last
  written, with each row, section, person, cell and date fact the series and the open date files now say written
  over it. What the series says the old program says too is kept byte for byte, so the switch changes nothing a
  screen or the planner shows. Facts of dates before the last held meeting are the old program's. A change of an
  item's default parameters is written into its row's settings by the item type (the item-type catalog's
  `legacySettings`, the participant consumer's `settingsOf`, people keys back to the program's entry ids); a type
  that cannot say them keeps the row's old settings and `agenda.planner.not_projected`
  (`defaults_not_projected`) is logged once. A date the series does not meet on
  is not the date files' business: whatever the old program says of it is kept, and a date file there (a date the
  meeting day moved off) is not read. Empty cells are kept; a person's dates keep their order when they are the same
  dates; the standing people follow the series' order. An item on no date (`{on: []}`) is a row with `on: []`;
  an item on every date (no span and no `on` list, as a raw `addItem` with no availability makes it) is a row
  with a span from the first open date (else the earliest date a base row starts on; with neither it is reported
  `availability_not_projected` and an op that leads to it is refused), so the table and the TV say the same of it.
  A rollback writes that span into the program, and the program's sync then makes the item the same span in the
  series (no longer bare `{}`), which it stays after a second cutover: nothing the table or the lists show changes,
  since no date read is before the span starts.
  A type change with no defaults to say sends them cleared (`defaults: null`, empty for the new type), and the row's
  settings are empty.
  A row that gains an item type (a duplicated participant row, Players turned on, a type changed) is a whole
  setup: the item's action, the catalog's current version of the type (`consumerOf`), and empty settings before
  its defaults; a type the catalog does not know keeps the row's setup as it was when read (`setup_not_projected`). No
  reader is handed a program the store would not write, and no read is refused for it: a row the program contract
  refuses reads as the base program's row (or is left out when the base has none), anything else refused reads as
  the base program, logged `agenda.planner.projection_invalid` with what was repaired, so the rollback always goes
  through. An op after which the program would need a repair, or could not project a setup or defaults
  (`setup_not_projected`, `defaults_not_projected`), that it did not before (compared row by row and item by item,
  so a series already being repaired still refuses a second row breaking) is refused 409 `projection_invalid`
  with nothing written (ApplyCommands' `beforeCommit`). The rollback's `agenda.planner.program_rebuilt` names the
  rows it wrote from the base (`repaired`). The series files no longer follow
  the program (no sync).
- **The planner sends every edit or refuses it where it is made.** An edit of what the series cannot hold (settings
  no item type's parameter editor reads, an option that is not one value) is refused `not_on_series` and named
  in the header; an edit that changes nothing sends nothing, and its undo sends nothing. Unticking the only date
  of a one-date row keeps the row, with no dates (`on: []`), to be ticked again; the program's sync keeps such a
  row as a series item too (only a row with neither a span nor an `on` list is never listed), so it survives a
  rollback and a second cutover.
- **Every series command is applied straight to the series files**, a batch of several in one op included: a
  meeting date's facts (`skip`, `unskip`, `move`, `setNote`, `setPresence`, `changeItem`, and a date's own
  changes), the series' structure (`addItem`, `removeItem`, `changeItem`, `renameItem`, `moveItem`, `setDefaults`,
  `addSection`, `removeSection`, `renameSection`, `addStanding`, `removeStanding`) and the meeting day
  (`changeRecurrence {rule: {frequency, day}, since}`, undone by its journaled `restoreRecurrence`). Nothing is translated for
  the program.
- **The meeting day** is a `changeRecurrence {rule: {frequency, day}, since}`, `since` being the first new-day date
  as the portable `meetingDayChange` computes it (its `first`). The meetings that move are the legacy ones: from
  the first old-day meeting after the open floor (today, or the day after the last closed meeting), each by the
  same shift. They move in the same op, so one undo puts everything back: each moving old-day date is first
  cleared of its facts and skipped (one before `since` is still the old rule's meeting; one after it would still
  be shown as a stored date on a superseded day), then the day changes, then each one's skip, move, title, note,
  start, presence, item changes and own items are written to its new date; each item's dates (span, one-date
  `on`/`off`, `off_from`) move as a row's do. A new date with another meeting stored on it, a bonus included,
  answers 409 `date_conflict`; one holding only a skip (what an earlier change left) is free, so a day changed and
  changed back returns its facts. An old-day meeting still to come before the moving ones (a `since` later than
  `first`) answers 409 `meeting_day_not_yet`, naming it; tonight's meeting on the old day, open and not skipped
  (launched or not), is never carried away: 409 `meeting_tonight`; `since` must be after today
  (`recurrence_since_not_future`). Once the day has changed, an `unskip` of an old-day date before `since`, or an
  undo whose inverses would unskip one without restoring the recurrence, answers 409 `meeting_day_not_yet` (the
  undo of the day change itself goes through; only the undo route grants that). A posted `restoreRecurrence` answers
  409 `restore_recurrence_is_undo`: a meeting day is put back only by undoing its change. An `unskip` posted in the
  same batch as a `changeRecurrence` answers 409 `meeting_day_not_yet`. `rule_not_projected` is logged once per
  meeting-day rule between the first and the last that is in force on an open date (the program shape says only
  the first rule's day and the last from its `since`). A retried op replays without being
  checked or carried again. Within a day change and its undo only, a stored date put back to its default is
  removed, so the undo leaves no planned date files behind (versions still advance); every other save, and
  everything under `planner: program`, writes it as before. After the change the open lists of dates no longer meetings are set
  aside in `plans/_rescheduled/`.
- **The planner's screen** (`browser/admin/AgendaTable.jsx`) reads the table's `planner: 'series'` and sends
  series commands. The table then carries no program revision and no series ETag (`GET …/table`; it carries
  `itemIds`, row id → series item slug). Each edit is still made as a program command on the table's program,
  so the optimistic view, the words and the undo toast are as under the program; what it changed is worked out
  when it is made (`portable/seriesCommandsFor.mjs`: before → after, against the program as shown with the edits
  queued before it) and sent as one op of series commands under the edit's own op id, with the planner's words
  for it (`said`: display only, never parsed back or used to undo). A row's settings are sent as its item's
  default parameters (`changeItem {defaults}`, from the item type's parameter editor). Its undo is the series'
  undo of that op. The meeting day sends `changeRecurrence {rule: {frequency, day}, since}` with `since` the first
  new-day date the modal previews; `meeting_day_not_yet`, `meeting_tonight` and `date_conflict` are shown in the
  modal, and the change is undone only through the undo route. The series
  picture reads the series' ETag for its `If-Match`.
- **Changes this week** lists the series journal: each planner op as one entry in its `said` words, with who made
  it (`actor`, the viewer's participant id, and `device`, the `X-Dayside-Client` header, both journaled with the
  op). An edit made before the switch (a program journal entry) is listed with `undoable: false` and the planner
  shows "Can no longer be undone".
- **Refused.** The planner's program bodies (`POST …/commands` without `aggregate`), the undo of a program op (an
  edit made before the switch: "can no longer be undone: change it back by hand") and `PUT /:seriesId/calendar`
  answer 409 `planner_series`.
- **The switch and its rollback.** `POST /api/v1/admin/content/agendas/settings/planner` with `{"planner":
  "series"|"program"}` (a parent or a sysadmin). (The 409 `planner_ui_not_ready` guard on the way to `series`
  is open since the planner's screen sends series commands, Phase 10 PR 1b.) To `series`:
  only under `materializer: series` and `held_reads:
  closed` (else 409 `materializer_legacy` / `held_reads_legacy`), after a last sync of every active series from
  its program (a failure leaves the setting as it was, 409 `sync_failed`). To `program`: each series folder is
  backed up (`_backups/pre-rollback-<date>/`) and the program the series files say is written as the program, one
  revision on (`agenda.planner.program_rebuilt`); the sync then runs again after every program write. Both ways,
  before anything else is written, each active series' file and date folder are archived and verified under
  `agendas/_archive/planner-<stamp>/` (`agenda.planner.series_archived`); an archive that fails leaves the setting as
  it was. An item with no dates at all (`on: []`) is written to the program as such, but the program's sync does
  not list a row with no dates, so after a rollback that item leaves the series files (it is in the archive).
  Both write the setting (archived, `agenda.settings.set`) and rewrite every list at once.
- **The cutover step** `2026-12-30-planner-series` sets `planner: series` once the series reads are on and every
  program series' files say what its program says (it waits, `pending`, while one is behind; a step still
  pending an hour after it first was is warned of once, `agenda.housekeeping.still_pending` with its reason). Registered last;
  it archives `config.yml` first (`_archive/2026-12-30-planner-series/`) and a second run writes nothing. It ran
  when `agendas/_housekeeping.yml` records it and `config.yml` says `planner: series`.

## Written lists

The writer (`server/application/OccurrenceWriter.mjs`) keeps `plans/occ-<date>.yml` for the current meeting and
the next unskipped one, and `plans/occ-<date>-<n>.yml` (or `occ-<date>.yml` on a day with no meeting) for each
open bonus meeting up to the next one (see "Series commands and bonus meetings"). A file is `agenda-plan/v2`:

- `meeting_on`, `status` (`open` or `held`), `written_from: {program_revision, digest}`;
- `participants`: the people present on the date, with display names and avatars from the people directory;
- `list`: the program's sections with one item per row present on the date; an unchecked row is written with
  `active: false`;
- `activity_settings`: each on row's `setup` when the item still performs the setup's action, with explicit
  participant ids limited to the people present.

A file is rewritten only when its content digest changes, and its own `revision` moves only then, so planning
other dates never changes tonight's list revision or the launch references that pin it. A held file is never
rewritten. A list whose content no longer matches its recorded digest (edited by hand) logs
`agenda.plan.external_write` and is rewritten from the program; a list that no longer parses is treated as missing.
A `program.yml` that is not the file the server last wrote logs the same event, and the next command batch
continues from the file as found.

When an "In order from…" source cannot be read, its row keeps the item already written for that date; with none
written, the row is written with nothing to play rather than a guess.

## Commands, the outbox and undo

The planner never sends the whole program. Each edit is a small command (`portable/programCommands.mjs`):

| Command | Effect |
|---|---|
| `set-cell`, `clear-cell` | Set or remove a row's value on one date. `set-cell` carries `prev`, the value the editor showed. |
| `set-cell-on` | The cell checkbox: the row on or off for one date. |
| `set-row-on` | The row checkbox: off from the given date on (`off_from`), or back on. |
| `add-row` | A new row from a date on (`span`), or for that date only (`once` gives an `on` list). |
| `delete-row` | Ends the row the day before the date; a row that never appeared before that date is removed. |
| `update-row` | A row's own `title`, `label`, `item`, `rule` or `setup`. |
| `move-row`, `swap-cells` | Reorder a row; swap two rows' values on one date. |
| `add-person` | A guest for one date (`{date, person, id}`, `id` a new unused program id). Rejected with `person_archived` for a guest the people directory has archived, and `person_unknown` for one it does not have. An archived guest already in `people` can't get a new date either. |
| `remove-person` | Takes one date from a person here for dates only (`{date, person}`); with no date left they leave `people`, and their id leaves every row setup that chose them as a player. Refused for a standing person. |
| `set-away` | A standing person away on one date, or back (`{date, person, away}`). Refused for a one-date person. Bringing an archived guest back is refused like `add-person`. |

The three person commands record one person on one date (`presence: [{person, id, date, list, member}]`, `list`
being `on` or `away`), so undoing one never reverts another person's change, or the same person's on another date.
Undoing an `add-person` that brought someone new removes them; redoing it brings them back with the same id. When
such an undo meets a later change to that person on that date, it still applies and the planner says "<name> was
changed again since" (not the "another device" notice, which is for content values).
| `skip-occurrence`, `move-occurrence`, `set-note` | Unusual dates. |
| `restore` | Undo's write-back; accepted only through the undo route. |

The planner's "This week only" row action is a set of these: the row off on open dates before the chosen one, on
for it, and ended after it.

### Applying a batch

`POST …/:seriesId/commands` with `{commands: [{op_id, type, …}]}` runs under the series write lane: hold passed
meetings, note an outside edit of `program.yml`, then apply each command once per `op_id`. A command that fails
is refused on its own and the rest of the batch continues. The program is validated, written atomically with
`revision` + 1 and the batch's op ids in `applied_ops`, one journal line is appended per command, and the current
and next lists are rewritten. The answer is `{revision, applied, overwrote, rejected}`.

- **Op ids.** An op id already applied is answered as applied and not applied again. `applied_ops` keeps op ids
  for 90 days; an older op id still found in the journal is refused as `stale_op`.
- **Refusals** are per command, in `rejected`: `held_occurrence`, `not_a_meeting_date`, `unknown_row`, `invalid_command`,
  `invalid_document` (the change would leave the program invalid) and `stale_op`.
- **Two devices.** The last write wins. When a `set-cell` replaces a value that is neither its `prev` nor its new
  value, the answer lists it in `overwrote` and the planner shows "Replaced '<title>' set on another device · Undo".
- **Journal.** Each line is `{op_id, at, actor, device, type, target, dates, before, after, revision}`.
  `before` and `after` are restore payloads recorded at the leaf, so undoing one edit never reverts another. If
  the journal cannot be written, the program is still saved and the next batch records a `journal-gap` entry.

### The browser outbox

`browser/admin/programOutbox.js` writes every command to `localStorage` (`agenda.outbox.<series id>`) before the
screen changes. It sends picks and toggles at once and typed text 600 ms after the last keystroke, flushes with a
`keepalive` request when the tab is hidden or the page goes away, and replays a stored queue on the next visit
with the notice "Restored N changes from 13:27" and one Undo. A command leaves the queue only when the server has
applied or refused its op id.

`browser/admin/useProgramOutbox.js` decides what an error means:

- **Refused** (the command leaves the queue and is named in the header with Dismiss): HTTP 409, 410 and 422; 404
  with code `not_found`; 400 with an `invalid_*` code; and every per-command `rejected` entry. The header reads
  "Not saved: <change>. <reason>" in household words (`browser/admin/commandWords.js`).
- **Transient** (the batch stays queued and is retried after 1, 2, 5, then 15 seconds): any other 404, 401/403
  (the header says "Sign in again to save"), timeouts, rate limits, 5xx and network failures. The header says
  "N changes waiting" with Retry.

Otherwise the header shows "Saving…" or "Saved 13:25". If local storage cannot be written it says "Not saved on
this device" and sends at once. Refusals are kept for the person to read: the newest 20, for a week at most.

### Undo

Each change shows a toast with Undo for 10 seconds; "Changes tonight" (or "Changes this week", or "Changes for
<date>") lists a date's journal entries, newest first, each with Restore. An undo is an op of its own:
`POST …/:seriesId/commands/:opId/undo` with `{op_id}` writes back the journal's `before` for that op. Repeating
the same undo op is harmless, and undoing an undo is a redo. If a later edit has changed a value the undo would
write back, the undo still applies and reports it in `overwrote`. If later edits built on the row itself, its
settings or its place, the undo is refused with 409 `undo_conflict`, naming the row and date. A queued undo of a
change that was refused is dropped without being named.

## The admin planner

Content → Agendas always lists the series, as cards like the Lists index: the series picture (or a calendar glyph),
the title, a badge with the meeting day ("Sundays") and the next meeting ("Next: Sun Dec 13", or "Tonight"),
worked out from the series calendar without further reads. A series still on weekly plans shows "Weekly plans".
Archived series sit in a collapsed "Archived" group. The planner (`browser/admin/AgendaTable.jsx`) is the shared Lists table
with one Input column per meeting date. The table's date-column props (`columns`, `cellFor`,
`renderColumnHeader`, `focusColumn`, `indicatorsFor`, `paramSectionsFor`, `rowActionsFor`) are documented on
`ListDraftEditor` in `__capabilities/content-catalog/browser/admin/ListDraftEditor.jsx`.

- The table reads two held dates, the current one and six after it. Held columns are read-only. Below 700 px one
  date column shows, with a stepper in its heading.
- The cell checkbox is "on this date"; the row checkbox in the first column is "on from the current date onward".
  An unchecked row stays in its place, dimmed.
- Row settings, players and "Over time" open from the Config column and ⋮, through the list parameters modal.
- With the series files read (`materializer: series`), a date column's ⋮ adds "Add to this date only…", "Start
  time…" and "Title…" (the date's own), and the heading shows the date's own title and start time. A cell's ⋮ (on
  a phone, the row's ⋮) adds "Place on this date…": where the item comes in that date's TV list (the start of a
  section, or after another item). The table keeps its own order.
- Where bonus meetings can be added (also `held_reads: closed`) the series ⋮ offers "Add a meeting…": a day and
  "A copy of the next meeting" or "Empty". A bonus is a column of its own (keyed by its id, so a second meeting on
  a meeting date is a second column), headed by its title or "Extra meeting". Its cells are locked; its ⋮ offers
  "Title…", "Add to this date only…", "Start time…", "Cancel this meeting" and "Changes this week". A cancelled
  bonus is a narrow strip whose one control brings it back.
- The series ⋮ at the top right offers "Changes this week", "Meeting day…" and "Picture…". "Picture…", or a click
  on the picture left of the title, opens the Lists image picker (upload, browse, web address, remove); each pick
  is saved at once with `PUT …/:seriesId/image`.
- The planner re-reads the table when the tab becomes visible and every 30 seconds while it is visible.
- `?date=<date>` opens the table with that date in view. Old weekly-plan addresses of a program series
  (`…/plans/<plan id>` and `…/weeks/<week>`) redirect to the planner at that meeting's date.
- A series still on weekly plans opens to one note at any of its addresses: "This series uses weekly plans, which
  are retired. Migrate it to the planner." There are no weekly-plan editors.

## Admin API

Mounted at `/api/v1/admin/content/agendas`. Program routes answer 409 `series_not_migrated` for a series still on
weekly plans.

| Route | Purpose |
|---|---|
| `GET /` | Every series, either schema, as `{series: [{document, etag}]}`. |
| `POST /` | `{title, meeting_day, series_id?, people?}`: a new program series (see "Creating a series"). 201 with the series and its `ETag`; 409 `identity_conflict` for a `series_id` in use; 422 `invalid_request` for a missing title, an unknown day, an unsafe id or malformed `people` (program people entries). |
| `GET /:seriesId` | The series document and its `ETag`. |
| `PUT /:seriesId/image` | `{image}` (a media path or web address) or `{image: null}`, with `If-Match` the series ETag. Program series only (409 `series_not_migrated`). Logs `agenda.series.image`. |
| `GET /:seriesId/plans`, `GET /:seriesId/plans/:planId` | Reads of the lists kept in `plans/`, either schema. |
| `GET /_environment` | `{dataRoot: 'shadow' \| 'household'}`: `shadow` only when the server was started with `DAYSIDE_DATA_PATH` set, `DAYSIDE_BASE_PATH` unset or empty, and the marker file `system/config/shadow.yml` in that data directory (decided at boot, in `serverMain`). A container always answers `household`. The marker disarms nothing: a shadow copy's config must have Home Assistant, MQTT and device integrations removed. Read-only; registered before the `/:seriesId` routes. The live tests in `tests/live/flow/agenda/` refuse to run unless it answers `shadow`. |
| `GET /:seriesId/table?from=&count=` | Columns for `count` (1 to 60) meeting dates. A pure read: it writes nothing and never waits on the write lane; a passed meeting not yet held is a held column with `pendingHold: true`. |
| `POST /:seriesId/commands` | Apply up to 200 commands. `X-Dayside-Client` names the device in the journal. |
| `POST /:seriesId/commands/:opId/undo` | Undo one op, as a new op named by `{op_id}`. |
| `POST /:seriesId/occurrences` | `{op_id, date, basis}`: a bonus meeting (see "Series commands and bonus meetings"). |
| `GET /:seriesId/journal?date=` | The newest 100 journal entries, optionally for one date. |
| `PUT /:seriesId/calendar` | `{meeting_day}` with `If-Match` the series ETag (the table's `series.etag`). Moves the series to another meeting day; see "Changing the meeting day". Answers `{series, revision, shift, dates}` and the new `ETag`. |
| `POST /:seriesId/rules/check` | `{within}`: whether a source can be played in order (422 `not_sequenceable` if not). |
| `POST /:seriesId/program-migration/dry-run`, `/apply`, `/rollback` | See Migration. |
| `POST /:seriesId/archive` | `If-Match` the series ETag. Sets `status: archived`, for either schema; logs `agenda.series.archived`. |
| `DELETE /:seriesId` | `{confirmTitle}`. Purges an archived series; see Purging. |

The weekly-plan writes are gone for every series: there is no `PUT /:seriesId`, no plan create, save or validate,
no `publish`, `withdraw`, `cancel` or plan `archive`, and no `planning-context` or artwork routes.

### Purging

A series is purged in two steps: archive it, then purge it naming its exact title. The purge moves the whole
series folder, under the series write lane, to `agendas/_purged/<seriesId>-<yyyymmddThhmmssZ>/` (a `.1`, `.2` …
suffix when taken). Nothing is deleted: moving the folder back into `agendas/series/` restores the series. A purged
series is gone from the series list and its reads answer 404; folders under `agendas/series/` whose names start
with `_` or `.` are never listed as series. The purge logs `agenda.series.purged` with the path it moved to and
`durable`. If the folder moved but syncing its parent directories failed, the purge still answers 200 with
`durable: false` and also logs `agenda.series.purge_unsynced`. The purge also clears the server's in-memory journal
index for the series id, so a series created later under the same id does not treat its op ids as already applied.

Archiving has no undo route. To bring an archived series back, set `status: active` in its `series.yml` by hand.
Until the series is purged, its program and its open lists still count as references to the guests they name (see below).

A series that a legacy list alias still points at (an alias registration whose `canonicalContentId` is
`agenda:<seriesId>`) is refused. Records of the earlier list-to-Agenda migration (manifests, backups, launch ledger
entries) that name a purged series id stay where they are. They are history and are not rewritten.

| Refusal | Status | When |
|---|---|---|
| `not_archived` | 409 | The series is still `active`. |
| `title_mismatch` | 422 | `confirmTitle` is not the series title, character for character. |
| `alias_registered` | 409 | A list alias still points at the series; `aliases` lists `{kind, id}`. |
| `not_found` | 404 | No such series. |
| `feature_unavailable` | 503 | The server was built without the alias check or the program store; nothing is moved. |

A named guest is purged through the people directory (`DELETE /api/v1/admin/people/guests/:id`, `If-Match` the
directory revision). The directory asks Agenda, through a check the composition injects, where the guest is
still named: a program's `people`, a weekly template's participants, or a list still open (v2 `open`, v1 `draft`
or `published`). Held lists keep their own display snapshot and do not count. The entry is removed from
`identity/named-guests.yml` and `people.guest.purged` is logged. Agenda refuses any command that would add a guest
to a program or give a guest a new date unless the people directory has that guest as active. This covers
`add-person`, an undo's `restore` (redoing an undone add-person included) and any other command. The refusal is
`person_archived` for an archived guest and `person_unknown` for one the directory no longer has, so no new
reference can appear for a guest that is being purged. The reference scan and the directory write are still two
steps. Nothing else gets between them because Agenda's program store reads files synchronously.

| Refusal | Status | When |
|---|---|---|
| `not_archived` | 409 | The guest is still active. |
| `referenced` | 409 | Agenda still names the guest; `references` lists `{seriesId, where, planId?}`. |
| `revision_conflict` | 409 | The `If-Match` revision is stale. |
| `not_found` | 404 | No such guest. |
| `feature_unavailable` | 503 | No reference check is installed (Agenda off), so nothing is purged. |

The CLI does the same through the installed server, reading the revision it needs first:

```bash
node __app_modules/household/agenda/cli/agenda.cli.mjs series archive --series ID
node __app_modules/household/agenda/cli/agenda.cli.mjs series purge --series ID --confirm-title 'Exact Title'
node __app_modules/household/agenda/cli/agenda.cli.mjs guests purge --id GUEST_ID
```

## Screens

A screen asks for `agenda:<series>` (or `/current`), `agenda:<series>/weeks`, or `agenda:<series>/plans/<plan id>`.
Screens never sign in. For a program series (`server/adapters/AgendaContentAdapter.mjs`):

- **Current list.** The current meeting's `occ-<date>` list. The read writes nothing and takes no lock. If the
  list is missing or broken, the screen is served the fallback below and the background job is asked for a pass
  (`agenda.program.keep_requested`; one pass per series however often it is asked, and at most one a minute,
  `agenda.program.keep_request_throttled` logged once), which writes it within seconds; with the job off,
  `agenda.screen.keep_unavailable` is logged instead. That menu carries `pendingList: true`, and the screen asks
  for its address again after 5 s, 15 s, then every 30 s, showing the current list in place once it arrives
  (focus stays on the row it was on). Asking pauses whenever anything else is on screen (an activity, a launch
  dialog, an error) and resumes when that closes; the refresh after an activity also asks the address, not the
  fallback's own list. After 10 minutes it warns once (`menu.pending_list.still_pending`) and asks every
  5 minutes. The loop is `usePendingListRetry` (`__app_modules/media/media/browser/menu/pendingListRetry.js`),
  run by the menu stack for the root and for agenda source menus. Rows with nothing to play (a choice never made, a row
  whose source failed) are left out of the menu; the file keeps them (`agenda.occurrence.rows_left_out`, once per
  list revision). A meeting standing in for a skipped one carries the skip notice.
- **Fallback.** If the current meeting cannot be worked out, its list is missing or broken, or its menu would be
  empty, `agenda.occurrence.fallback` is logged with the reason (warn once per meeting, then debug) and the screen gets the newest readable list on or
  before the current date that has something to show (else a later one), with the notice "Showing Thu Dec 3's
  list". A fallback list plays as plain items: participant launches are only offered for the current list. If no
  list can be shown, the screen gets a notice ("No list is available.") and a link to Past weeks.
- **Archived series.** "This series is archived." with Past weeks; past weeks stay reachable.
- **Unreadable series file.** "This list can't be read right now." with Past weeks, which are read from history.
- **Past weeks.** Held meetings from `history.yml`, newest first, named by meeting date.
- **A list by id.** A retired weekly-plan id resolves through `history.yml` `aliases` to its meeting date, so a
  menu pinned before the move keeps working. Anything other than the current list opens as a preview.

A participant launch from a written list is accepted only while the list is open and its meeting is current. A launch takes only its own item's lane in the launch context, never the series write lane, so it never waits behind a planner edit; two devices opening the same item at once get one launch. The
session's source label is the meeting date ("Thu Dec 10").

Launch records live in the launch context's runtime store (see the participant launch contract), under
`agendas/config.yml` `launch_runtime_dir` (a relative folder, default `agenda-launches`) in the machine's runtime cache
(the container temp dir), so a redeploy forgets them: a launch in flight reads as no launch, and the next tap is a new
attempt. `launch_retention_min_hours` (default 168) is the retention minimum. A reserved launch on an open date holds its
closing; a started game does not. A series with `resumeAcrossOccurrences` keeps its launches until the next meeting's
rollover and logs `participant.launch.resume_not_durable` once, because resume does not survive a redeploy. The earlier
YAML launch ledgers (`agendas/runtime/`) are not read; the housekeeping step `2026-12-22-remove-runtime-launch-ledgers`
archives and deletes each one once no open date references it (it stays `pending`, and reruns, while one does).

## Background job

`server/application/ProgramJobs.mjs` keeps every active program series written: once at boot, then on a quarter-hour
tick on the application scheduler that acts once per series each time the series passes its rollover, and when a
screen finds its list missing (`request`, scheduled with `after(0)` off the request path). Each pass logs
`agenda.program.keep` with its duration. Per series
it holds passed meetings, writes the current and next lists, and checks each open list's inputs against their
sources (`server/adapters/ContentPlayability.mjs`): a source that answers "not found" logs
`agenda.occurrence.cannot_play`; a source that cannot say logs at debug only. A failure is logged for its series
and the others go on.

The job runs only when the household's agenda config (`agendas/config.yml` in the household folder) sets
`program_jobs: true`. Otherwise `agenda.program.jobs_off` is logged at boot and nothing is written in the
background, so a development backend on a shared data tree writes nothing until it is sent a command.

### Housekeeping outside `agendas/`

Housekeeping steps (`server/adapters/housekeeping/steps/`, run in order and recorded in `agendas/_housekeeping.yml`)
may touch only two kinds of household file outside `agendas/`, through `ctx.householdFiles`: an item definition
(`gaming/games/<id>/rules.yml`) and an experience manifest (any `.yml`/`.yaml` file in `gaming/manifests/`, the
same files the gaming manifest store loads). Every rewrite archives the
file to `agendas/_archive/<step-id>/<same path>` and verifies the copy first, and keeps the file's comments
(`removeYamlPaths` cuts only the removed lines; `addYamlKey` appends one top-level pair and refuses a file that holds
another value for it; a null value counts as absent, and a comment on its line is kept). The agenda names no item type: the item type answers through `ctx.itemTypes`
(`legacyPresentationPaths`, `legacyExperienceCapabilities`, …), supplied by the composition root.

## Migration from weekly plans

`server/application/ProgramMigration.mjs` moves one series. It takes the series id and the meeting day and is
the same for every series.

- **Dry run** writes nothing. Each published weekly plan is dated by the meeting day inside its week. Rows come
  from the series defaults, with each default item's uid as the row id, in order and in their sections, from the
  first meeting date. A row unchecked in every plan gets `off_from` that date. Rules are inferred from the data
  only: a row with the same value in every plan becomes `repeat`; any other becomes `pick` with `when_empty: hold`.
  When two rows share a title, the row is titled by its label. Plans before the current meeting are recorded in
  `history.yml` (mapped to rows by position and checked by title and label) and left untouched; the current and
  later plans become planned cells and one-date checkboxes, and their ids become aliases. The report names the
  backup (`pre-program-<date>`), the rules, and **blockers**: an unpublished plan, two plans on one date, a plan
  whose rows differ from the defaults, upcoming people or row settings that differ from the defaults, an invalid
  result, or a verify difference (each held meeting must read back as played, and each converted meeting must
  resolve to what its plan had).
- **Apply** needs no blockers and `reviewDigest`, the sha256 of the saved dry run, so only the reviewed dry run is
  applied. It is refused as `too_close` unless the current meeting is at least two days away, and as
  `already_migrated` for a program series. It backs the series up byte for byte to `_backups/<name>/` with a
  receipt, installs the program, history and v2 series (the series file last), moves the converted weekly plans
  into the backup, writes the current lists and verifies. On any failure it restores the backup and answers
  `verify_failed`; if that restore fails too it answers `restore_failed` and logs it.
- **Rollback** restores a named backup. It first backs up the tree as it is (`pre-rollback-<date>`), reports the
  files it replaces or removes, and checks the result against the receipt. It is refused near a meeting of a
  program series unless forced.

The CLI calls these routes on the installed server; it never writes files itself. It needs
`DAYSIDE_AGENDA_TOKEN` and `--server` (or `DAYSIDE_AGENDA_SERVER`):

```
node __app_modules/household/agenda/cli/agenda.cli.mjs program dry-run \
  --series book-club --meeting-day thursday --output /private/path/review.json
node __app_modules/household/agenda/cli/agenda.cli.mjs program apply \
  --series book-club --meeting-day thursday --review-digest <sha256 the dry run printed>
node __app_modules/household/agenda/cli/agenda.cli.mjs program rollback \
  --series book-club --backup pre-program-2026-12-08 [--force true]
```

The dry run saves its report to a new private file and prints its digest and blocker count. The `migration` group
of the same CLI is the earlier list-to-Agenda migration, described in the [migration
runbook](../../runbooks/agenda-migration.md); it is unrelated to this move.

## Log events

Server events reach the log store. Editor events carry `seriesId`, op ids, dates, the row, `programRevision` and
`surface` (`wide` or `narrow`).

| Event | Level | When |
|---|---|---|
| `agenda.editor.opened` | info | The planner is drawn; includes the outbox size. |
| `agenda.editor.dirty` | info | A command enters the outbox. |
| `agenda.editor.autosaved` | info | The server answered a send; count and latency. |
| `agenda.editor.save_failed` | warn | A send failed and will be retried; reason and retry count. |
| `agenda.editor.abandoned_dirty` | warn | The page went away with commands still queued. |
| `agenda.editor.draft_restored` | info | A stored queue was replayed on load; count and oldest time. |
| `agenda.editor.overwrote` | info | A command replaced another device's value, or an undo replaced a later value. |
| `agenda.program.command` | info | A command was applied; type, target, before and after digests. |
| `agenda.program.rejected` | warn | A command was refused; reason. |
| `agenda.program.journal_failed` | error | The journal could not be written. |
| `agenda.program.journal_gap` | warn | Applied ops missing from the journal were recorded as a gap. |
| `agenda.program.sequence_unavailable` | warn | An "In order from…" source could not be read. |
| `agenda.program.no_sequence_source` | warn | The runtime was built without a sequence source. |
| `agenda.program.jobs_started`, `jobs_off` | info | The background job started, or is off. |
| `agenda.program.keep` | info | A keep pass of a series; reason (`boot`, `daily`, `requested`), `durationMs`, held and written dates. |
| `agenda.program.keep_requested` | info | A screen found its list missing and asked the job for a pass. |
| `agenda.program.keep_request_throttled` | info | A screen asked again within a minute of the last requested pass; logged once until the next pass. |
| `agenda.screen.keep_unavailable` | warn | A screen found its list missing and no job runs here to write it. |
| `agenda.occurrence.launched` | info | A ready launch marked its date launched. |
| `agenda.occurrence.launched_after_close` | warn | A launch was reported for a date already closed. |
| `agenda.occurrence.mark_launched_failed` | error | The ledger could not mark a ready launch's date. |
| `agenda.occurrence.closed` | info | A date closed; outcome (`held`, `skipped`, `lapsed`) and `heldLate`. |
| `agenda.occurrence.close_pass` | info | A close pass closed, deferred or waited on dates. |
| `agenda.occurrence.close_deferred`, `close_defer_expired` | info | A close waits for a launch under way, or stopped waiting. |
| `agenda.occurrence.close_waiting` | info, warn | A held close waits for the old list to be held; a warning once when it has waited an hour. |
| `agenda.occurrence.close_held_back` | warn | Closing waits for a step it needs (the backfill, the reconcile run again) to be recorded done; `stepId`; once until it is. |
| `agenda.housekeeping.ledger_unreadable` | warn | Whether a step is done could not be read; closing waits. |
| `agenda.housekeeping.pending` | info | A step left something live data still needs (a launch ledger of an open date), or waits for another step (`waitsFor`); it reruns next pass. |
| `agenda.launch.runtime_dir_refused` | warn | `launch_runtime_dir` was not a relative folder; the default is used. |
| `agenda.launch.runtime_dir_unavailable` | warn | No runtime cache path, or no launch repository injected; launches are kept in memory. |
| `agenda.occurrence.close_conflict`, `close_failed` | warn | A close lost a save race (retried next pass), or failed. |
| `agenda.held.diff`, `agenda.held.same` | warn, info | Held values or held dates differ between the held history and the closed dates (once per difference), or agree (at the first comparison, then once per series and household `day`). A date closed lapsed shows in `heldOnlyInLegacy` until the history is retired; nothing else is expected. |
| `agenda.occurrence.action_without_value` | warn | A written list's on row had an action and nothing to play; it was written without the action (a list with one would not read back). Date, occurrence id, rows. |
| `agenda.held.lists_rewritten` | info | Under `held_reads: closed`, a close pass closed dates and the open lists were written again. |
| `agenda.held.lists_rewrite_failed` | warn | That rewrite failed; it is tried again on the next pass. The close itself succeeded. |
| `agenda.held.closed_unreadable` | warn | Under `held_reads: closed`, a date file could not be read and was left out of the held state; once per file. |
| `agenda.settings.set` | info | An agenda setting (`materializer`, `held_reads`, `planner`) was changed by an admin action; key, value, actor. |
| `agenda.planner.not_projected` | warn | Under `planner: series`, something the series says that the program shape cannot hold (`defaults_not_projected`, `rule_not_projected`); once per distinct case per process. |
| `agenda.planner.projection_invalid` | error | Under `planner: series`, the program the series files say fails the program contract; the read is repaired (`repaired`: each row as `base_row` or `left_out`, or `base_program`). First errors. |
| `agenda.housekeeping.still_pending` | warn | A housekeeping step has been `pending` for over an hour (`since`, `reason`); once per step until it completes. |
| `agenda.planner.series_archived` | info | The planner switch archived a series' file and date folder before writing; series, direction, archive folder. |
| `agenda.planner.program_rebuilt` | warn | The planner rollback wrote the program the series files say; revision, backup name, actor. |
| `agenda.occurrence.rescheduled` | info | Under `planner: series`, after a change of meeting day, an open list of a date no longer a meeting was set aside. |
| `agenda.held.compare_failed` | warn | The closed dates could not be read for the comparison. |
| `agenda.screen.keep_request_failed` | warn | Asking the job for a pass failed; the screen still got its fallback. |
| `menu.pending_list.arrived` | info | (browser) A screen on a fallback got its current list; retry count. |
| `menu.pending_list.retry_failed` | warn | (browser) Asking again for a pending list failed; the fallback stays and it asks again. |
| `menu.pending_list.still_pending` | warn | (browser) A list was still pending after 10 minutes; logged once, then it asks every 5 minutes. |
| `agenda.program.job_failed` | error | The job failed for a series. |
| `agenda.program.migrated`, `rolled_back` | info | A migration or rollback finished. |
| `agenda.program.migration_failed`, `restore_failed` | error | A migration failed and was undone, or could not be. |
| `agenda.program_migration.dry_run` | info | A dry run; blocker count. |
| `agenda.series.archived`, `purged` | info | A series was archived, or moved to `agendas/_purged/`. |
| `agenda.series.meeting_day_changed` | info | The meeting day changed; from, to, since, shift and the date map. |
| `agenda.series.meeting_day_finished` | warn | `series.yml` was brought up to the day its program records. |
| `agenda.series.purge_unsynced` | warn | A purge moved the folder but could not sync the directories. |
| `people.guest.purged`, `purge_refused` | info, warn | A named guest was removed from the people directory, or the purge was refused; code. |
| `agenda.occurrence.written` | info | A list file was rewritten; date and list revision. |
| `agenda.occurrence.held`, `backfilled` | info | A meeting was held, or filled in and held. |
| `agenda.occurrence.held_without_source` | warn | A meeting was held after the 7-day source wait. |
| `agenda.occurrence.history_repaired` | warn | A held list missing from history was put back. |
| `agenda.occurrence.skipped` | info | A skipped meeting's list was set aside. |
| `agenda.occurrence.write_failed` | error | The lists could not be written after a saved batch. |
| `agenda.occurrence.cannot_play` | warn | The job found an input its source says is gone. |
| `agenda.occurrence.playability_unknown` | debug | The job could not tell whether an input plays. |
| `agenda.occurrence.rows_left_out` | info | A screen's menu left out rows with nothing to play. |
| `agenda.occurrence.fallback` | warn | A screen could not get the current list; reason. Warned the first time per series and meeting date; repeats (a screen asking again) log at debug. |
| `agenda.occurrence.fallback_served` | info | The date of the list served instead. |
| `agenda.occurrence.fallback_failed` | warn | No fallback list could be read. |
| `agenda.occurrence.unavailable`, `unreadable` | warn | A screen read failed; a list file could not be read. |
| `agenda.series.unreadable` | warn | A series file could not be read for a screen. |
| `agenda.plan.external_write` | warn | `program.yml` or a list changed outside the server. |
| `agenda.series.created` | info | A new program series was created; its id and meeting day. |
| `agenda.series.image` | info | The series picture was set or cleared. |
| `agenda.http.refused` | warn | A program route refused a request; code and status. |

## Series still on weekly plans

A series whose `series.yml` is `agenda-series/v1` is from before programs. Weekly plans are retired: there is no
editor, no create, copy, save or publish, and its admin pages show only the note to migrate it (see "Migration from
weekly plans"). What stays is reading:

- Screens get the published plan of the current Monday week. Other weeks are previews. A missing, draft, cancelled
  or archived plan shows a notice ("No plan exists for this week.", "This week is not published.") and the link to
  published weeks; it never runs another week. A launch is accepted only from the published plan of the current
  week.
- The migration reads its plans and defaults, and the legacy-list migration's backout keeps working.
- It can be archived and purged like any series.

The [participant launch contract](../content/participant-launch.md) describes the shared extension points.
