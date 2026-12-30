# Agenda and daily completion

The agenda is a projection, not a stored checklist. It is rebuilt from current
planning and evidence whenever School needs to preview, print, resolve a
subject ticket, or answer whether the learner is done for today.

## Compilation

```text
flat learner-work plan
        +
today's session outcomes
        +
read-only program status
        ↓
fixed-order subject sections
        ↓
one next action per subject
```

`planDailyAgenda` groups work into the nine School subjects plus `other`. The
visual subject order remains fixed even when timing changes priority. Within a
subject it chooses the best eligible entry using resumability, urgency, base
priority, dated-module rank, and stable authored order.

A section receives one obligation state:

| Obligation | Meaning |
| --- | --- |
| `obligated` | Healthy required work remains today |
| `served` | Passing curriculum evidence or the program's own daily evidence served the subject today |
| `excused` | The subject does not obligate today; the reason is retained |
| `faulted` | School cannot determine the required program or plan reliably |

Common excused reasons include elective-only work, already caught up, work that
opens later, optional dated-module backlog, temporary focus-day suppression,
and `not_a_school_day` — a weekend, holiday or vacation declared by the
enrollment's [school-day calendar](./timing-and-priority.md#7-the-school-day-calendar).
Catch-up remains excused even when its worksheet is already open.

**Optional enrollments.** Both courses and programs can be made optional with
`elective: true` on the assignment entry (`courses[]` or `programs[]`). An
optional entry is still offered on the agenda, but it never obligates the day:
a section holding only optional work is `excused · elective_only`, and it does
not hold back day completion or anything gated on it (piano games). Programs
honour the flag for every program type — the shared program-enrollment
validator keeps `elective: true` (and refuses a non-boolean), and
`assignedProgramPlan.mjs` carries it onto the program's agenda entry.

A day the whole household is off is excused for the same reason but under its
own name, `household_calendar`, so a surface can tell a family vacation apart
from a course that simply does not meet on Thursdays. It comes from
[the household calendar](./term-grid.md#the-household-calendar), which the
lifecycle validates once and hands to every surface that asks whether anyone was
asked to work that day — the agenda, the term grid, and the reading streak
wall — so none of them can judge Christmas differently.

**Teacher hold.** A unit whose open failure is past the retry cap, or has sat
unretried for three school days (see the
[failure policy](./failure-policy.md#a-childs-failed-work-two-retries-or-three-idle-days-then-a-grown-up)),
is never owed. It is still the work in hand, so it keeps blocking its successors,
but it is offered only when nothing else in its subject is, and then only as a
named line ("a grown-up will help with this one") with nothing printable behind
it. A section whose only open item is a hold is `excused · teacher_hold`. That
reason is checked ahead of the lock reasons, because the successors are locked
*because of* the hold. Other open or available work in the same subject is
still offered first and still obligates. Completion and the term grid read the
excuse like any other, so a held subject cannot keep the day, or Piano Games,
shut.

`not_a_school_day` is applied as an override after the ladder, so it never
downgrades a section that was already `served`, and the diagnostics below it
keep firing on a day that is off. The section still offers a `next`: the
obligation is excused, not forbidden.

**Day-off tiers.** A household break carries a [tier](./day-off-tiers.md), and
`planDailyAgenda` applies it per section, in this order:

1. No break, or a `normal` break: unchanged — an ordinary school day.
2. `away` (or a break with no tier): every section `excused · household_calendar`.
3. `stay-home`, `enrichment`, `major-holiday`: entries the tier's keep-list does
   not name are dropped. A section left with nothing kept is
   `excused · day_off` (the full list still runs the ladder underneath, so its
   diagnostics keep firing). Kept work obligates as on any day, still subject to
   its own course schedule — piano that meets Mon–Fri is `not_a_school_day` on a
   Saturday inside the Christmas break.
4. Any day: a **date-bound** entry for today displaces the other entries of its
   subject (the enrichment swap, or a holiday activity). It is always kept,
   except on an `away` day.
5. A **placeholder** entry never displaces anything and is offered only when
   nothing real is in its section; a section whose only owed work is a
   placeholder is `excused · placeholder`.

Work already done today survives every filter: a dropped subject a child worked
on anyway still reads `served`. The agenda returns `dayOff: {tier, label}` beside
its sections (null on an ordinary day), and the JSON preview
(`GET .../agenda/preview?format=json`) carries it.

**Weekend scripture.** A course enrollment with `weekend: backlog-then-review`
(and Saturday/Sunday in its `schedule.daysOfWeek`) owes one item on each
weekend day, chosen differently from a weekday:

1. **Backlog first** — the oldest undone lesson of any module that has already
   opened (oldest module, then lesson order).
2. **Review** — with no backlog, a re-sit of the current week's least recently
   passed lesson, flagged `review: true` (no new lesson is authored for it).
3. **Never advance** — a lesson from a module that has not opened is never
   offered on a weekend.

One pass serves the day, as on any day. On such a weekend no other section
offers anything (no card, no session, no disc) — the scripture item is the
whole day. A program settled without play (`excused: true`: a co-progress lock,
a day bypass) on a day that does not ask for its section stays excused, never
served. Weekday behaviour is unchanged. See
[Day-off tiers](./day-off-tiers.md#weekend-scripture).

## Focus days and chaining

Urgent timed work can request extra lesson blocks. Extra blocks may suppress
only lower-ranked flexible subjects. Protected work and anything already in
progress cannot be displaced. Passing one focus lesson may expose the next
prerequisite-safe lesson on the result receipt; School never pre-issues future
sequential work.

## Preview versus issuance

`GET /learners/:id/agenda` and `/agenda/preview` are side-effect free. They do
not mint sessions, tokens, access codes, or paper records. So is the launch-card
preview link, which opens the panel's own card for a learner and subject without
a code — see [operations](./operations.md#preview-a-launch-card).

Issuing/printing an agenda is the write path. For each offered curriculum
subject, `BuildAgenda` creates or reuses a work session and mints a
`subject_next` token. The token names learner plus subject—not a frozen unit—so
scanning old paper recomputes the honest next action. Program entries launch
their own surface and do not create curriculum work sessions.

The teacher workspace separates this into preview and dispatch. Preview renders
the same agenda PNG without state changes. Dispatch is a second
press (**Print it now**) that carries the durable idempotency key made with the
preview; the server reserves that key before
printing and persists the receipt. An identical retry returns the receipt. A
different payload or an indeterminate prior print returns 409, because a second
agenda is worse than requiring an operator to inspect the first attempt.

## The 4am study day

Agenda service, program daily status, teacher-today digest, and daily completion
share the same household-local 4am-to-4am boundary. A pass at 1am still belongs
to the previous evening's School day.

## Persisted reading activity

The v2 teacher-day learner row includes `readingActivity`, projected directly
from that learner's persisted book-event log with the requested study day and
the same household-local boundary. Progress/check-in events and effective
finishes count even when the book is not enrolled or present in the catalog.
Starting or setting aside a book does not count. A `reopened` event removes the
finish it corrects in append order while leaving independent progress intact.

An available shelf reports `status: ok` with `hasActivity`, `progressCount`,
`finishedCount`, and the number of distinct shelf items with evidence as
`bookCount`. A missing shelf is an available empty shelf. A damaged or
unreadable shelf reports `status: unavailable` and `hasActivity: null`, so a
read failure cannot be mistaken for no reading. The v1 teacher-today response
remains unchanged.

New shelf events carry a server-generated `recordedAt` as well as their
effective `at`. Backdated finishes are attributed by `at`; `recordedAt` records
when the write reached the server. Legacy events without `recordedAt` remain
valid. After a saved shelf mutation, the School event bus broadcasts
`{ event: 'book-log-changed', learnerId }` so readers can reload the whole
learner shelf; a broadcast failure is logged without changing the saved HTTP
result.

## Reading on the status board

The board reads `GET /api/v1/school/status-board/day?learnerId=`, which is the
teacher day cut to the fields the board draws (`GetStatusBoardDay`): no scores,
holds, reviews or reflections. A shared screen may read it; the teacher day needs
a teacher signed in. A read refused with 401 or 403 is logged once and waits for
the five-minute refresh; other failures are retried sooner.

The live board requests this day without a browser-derived date
and uses the response's household `studyDay` for learner agenda previews and
study-day event comparisons. Explicit day props still support historical
consumers. Each learner settles separately after the shared digest; weekly
rings load independently.

Available persisted `readingActivity` with `hasActivity: true` adds one
supplemental **Reading** circle, regardless of the number of events or books.
It appears even with zero required assignments or a failed plan read. Missing,
unavailable, or empty activity creates no credit. Supplemental circles affect
layout only: required totals, completed-required counts, daily gates, and
**Done for the day** remain unchanged.

Required program identity comes from agenda `entries[].program`, not the
shared English subject. Story time retains its own state and accessible label.
An unmet reading obligation can show partial `actual/target` progress alongside
the supplemental circle. Once a real reading obligation is met,
`BookLogProgramLauncher.status()` supplies `servedWork` for `book-log:shelf`,
so the required Reading circle remains visible after its next action disappears.
That completed required circle suppresses redundant supplemental credit.

The board remains static and noninteractive. It reloads on
`book-log-changed` for displayed learners without filtering by event date:
backdating and undo can change evidence on another day. Event payloads trigger
reads; they never supply optimistic credit. Returning from the shelf remounts
the board and reloads the same persisted sources.

## Persisted physical-education activity

The v2 teacher-day learner row also includes `fitnessActivity`, projected from
the fitness session log for the requested study day. Physical education is not
one of the nine subject shelves and is never assigned: there is no section, no
work-session, and no obligation behind it, so the only evidence is the workout
itself.

A learner is credited for a session two ways. The first is rings: the session
summary records `participants[learnerId].rings` above zero. Rings are computed
at session close and stored, so the projection is a field read rather than a
re-derivation, and requiring rings rather than bare membership in
`participants` keeps a stray heart-rate strap from awarding one child credit
for another's workout.

The second is time, and it exists for the youngest riders. Rings scale with
effort, so a preschooler can spend twenty real minutes on a bike and score
zero; a participant whose `zoneMinutes` total at least ten minutes across all
zones is credited whatever the rings say. Ten minutes still excludes a strap
put on and taken off. `rings: null` means no ring data was recorded and earns
nothing on its own, but does not bar credit on time.

A session belongs to the study day its **start** falls in — the rule the weekly
ring measure already uses — so a late-evening workout is credited once, on the
day it began. The digest reads the roster's day once, across the study day and
its successor, because sessions are stored by date rather than by learner.

An available session log reports `status: ok` with `hasActivity`, the day's
`rings` total, and `sessionCount`. A day credited entirely on time reports
`hasActivity: true` with `rings: 0`, and the circle's label then says only that
fitness is done rather than claiming a ring count it did not earn. A day with no qualifying workout is an
available quiet day, not an outage. A failed read, or no session log wired at
all, reports `status: unavailable` with `hasActivity: null`, so an outage
cannot be mistaken for a child who did not exercise. The v1 teacher-today
response remains unchanged.

## The status board card

Each learner's card is four cells, left to right: who, today, rewards, days.

**Today.** A big number of how many assignments are left, set before the
subject pins. A finished day shows one green check mark in its place. There is
no segmented bar; the number is the progressbar for screen readers ("N of M
done"). A rest day shows no count and no copy.

**Whether the day is done is the server's call, not the board's.** The board's
day read (`GET /api/v1/school/status-board/day`) carries each learner's
`dayCompletion: { state, studyDate, excused }` from `GetLearnerDayCompletion`,
the same verdict the day-complete gate, term grid and agenda use. The card shows
the check mark when that state is `complete` or `no_work_today`, and never shows
"0 left" while it says `incomplete`. The discs stay the board's own reading of
sessions; a settled retry the planner has moved past (remediation capped, next
unit served) is not a disc. When `dayCompletion` is null or `indeterminate` the
card falls back to its own count.

**The discs: one per assignment.** `summarize` (`agendaStatusModel.js`) draws
one disc per assignment from PLAN ∪ EVIDENCE: every session today, every
program's `servedWork` (grouped by `assignmentUnitId`), each section's `next`,
and each entry in the section's `pendingPrograms`. A unit already drawn by a
session or served work is never drawn again from the plan, and an excused
section draws nothing from the plan. Every one of these counts toward "N of M".

`pendingPrograms` (`planDailyAgenda`, `agenda.mjs`) lists the section's OTHER
programs still owed today: non-elective, not done today, not held, not
unavailable/terminal/weekly-satisfied, and meeting today by their own
`schedule` (a Tue/Thu program is not listed on a Friday). `next` is never
repeated in it, and an excused or served section lists none. It exists because
a shelf can owe two programs on one day, such as piano and a printed coloring
page both due on `arts`. Curriculum is left out on purpose: a normal subject is served after
one pass, so a second curriculum unit on the shelf is not owed today. The
printed agenda is unchanged: it still prints one scannable action per subject.

**Disc icons.** A disc's spoken name is always its subject shelf. Its picture
is the assignment's own `icon` when it has one the School icon registry knows,
else the shelf icon (`arts` is a palette), else the apple. `icon` comes from the
program enrollment (`icon:` on `assignment.programs[]`, validated as a
non-empty string by `withSchedule` in `SchoolProgramEnrollmentValidators.mjs`)
or from a program default in `domain/entryIcon.mjs` (`piano-course` → `music`),
and reaches every disc source: `next`, `pendingPrograms` rows, `servedWork` rows
(from the owning entry) and the plan `entries` (for session discs). A name the
registry does not know falls back to the shelf icon and logs
`school.surface.assignment-icon-missing` once per name. Curriculum entries carry no
icon yet. The printed agenda still draws the subject icon.

**Rewards.** Each card has the Economy module's treasure chest
(`rewards/RewardsChest.jsx` wraps `RewardChest`), with the learner's available
silver beside it when the server authorizes that figure. The accessible name is
"Open <name>'s rewards", plus the silver. A tap, or Enter or Space, plays the
480 ms opening (none under reduced motion) and then opens the rewards modal.
Only one chest opens at a time.

The modal (`rewards/RewardsModal.jsx`) shows one learner's rewards through
`useRewards` and `RewardCollection`, for this week or the previous one. Economy
owns the reads, the shared cache, who may see which amount, and the layout: see
[weekly rewards](../economy/rewards.md#shared-response). On a personal device
with nobody signed in, the modal offers a sign-in when the rewards cannot be
read.

Close, Escape, backdrop, 45 seconds idle or leaving the resting view dismisses
the modal and returns focus to its chest. Escape is consumed before app/screen
shortcuts. Screen sleep and the resting-pane flip yield while it is open.
Opening is logged as `board.rewards-opening` and activity as
`board.rewards-activity`, at most once per 30 seconds. Viewing does not claim a
learner.

**Days.** Last week (dimmer) above this week, seven squares each, today
outlined, weekday letters above. The ring count with its ring icon sits
beneath. Both rows come from the term read. Tapping them opens the learner's
full term in a read-only popup — the one tappable thing on a panel board
(`__docs/reference/school/term-grid.md`).
A pinned `day` anchors the two rows on that day, not on the term read's own
`today`.

## The coin window

The personal rewards modal's **Bank log** button opens the bank screen through
the panel's checked bank door (`bank/BankDoor.jsx`, `POST /school/bank/open`).
The button appears only when the signed-in account is that learner
(`earnings.history` in the rewards view). `useBankAccess` checks the same thing
again before the screen mounts, and a shared display never passes it. Opening
the bank closes the rewards modal and starts no tracked work. A refused open
shows the "Whose bank?" sheet with the reason; choosing a face there opens that
learner's rewards. Returning from the bank goes to the resting board.

The bank screen (`bank/BankScreen.jsx`) has three tabs, History (the default),
How to earn and How to spend; Back returns to the board. History shows:

1. The balances: silver (with when it becomes gold), gold and gems, then the
   **Sunday deposit** estimate when the server sends one.
2. The ledger as a table grouped by day, newest first, with the columns time,
   icon, amount, description and the balance after (`bank/BankLedger.jsx`,
   `LedgerTable`). The description is the label, then what the line was for:
   "Korean · Tuesday", "Green day · Monday", "Rings · Sonic & Sega All Stars Racing ·
   7:19 pm · 588 rings" (one ring row per finished workout). There is
   no "Earned"/"Spent" word (the sign says it) and no "not yet paid" panel:
   payouts land in the bank as soon as they are earned (rings once the workout
   has finished), so the ledger is the
   whole week. Wording and grouping are `bank/bankScreenModel.js`
   (`historyByDay`, `ledgerEntry`), read from the bank's structured fields; see
   "The bank" in `__docs/reference/economy/economy.md`.

Data: `GET /api/v1/economy/users/:id/bank`, refreshed on this learner's
`school` events. A failed bank read shows "The bank
is napping" and no numbers; before coins are live the screen says "Coins start
soon". The screen has its own idle exit. Log events are `economy.bank.*`
(`opened`, `tab-changed`, `unavailable`, `idle-exit`).

For tests and screenshots, each view has a deep link from a grown-up's browser:
`/school/go/<learner>/bank[/history|earn|spend]` opens the bank on that tab
through the same door, and `/school/go/<learner>/rewards` puts the board up
with that learner's rewards modal open. Both are memory-only, like the tapped
path. Contract: [School runbook](../../runbooks/school/README.md#opening-a-program-without-an-access-code).

## The coin ceremony

Each chest mounts Economy's `RewardCeremonies` for its own learner
(`surfaceId: school-board`, toast presentation). It announces that learner's
confirmed reward events: silver, gold, gems, pearls, medallions, trophies and
the week's settlement. Economy owns the event feed, the queue, the grouping and
the wording; see [weekly rewards](../economy/rewards.md#shared-response). The
first read of the feed is a baseline, so a reload replays nothing. A toast lasts
2.8 seconds and cards show one at a time. Ceremonies wait while a rewards modal,
a term popup or a scan ceremony is up.

The cue is `school/_ux/coin.mp3` on the media mount, once per card. Provisional
news (a lead, pearl progress) is shown without sound. The browser refuses sound
until the page has had a touch or a key.

The screen YAML's optional `school.coinCeremony` block is read with the rest of
the screen config:

| Setting | Effect |
| --- | --- |
| `enabled: false` | No ceremony and no sound |
| `sound: none`, `''` or `false` | The ceremony shows without sound |
| `sound: <path>` | Plays that file from the media mount in place of `school/_ux/coin.mp3` |
| `volume` | 0 to 1, usually `0.8`. Scales the sound under the screen's master volume, or as a trim where the screen's audio mix names `coin`. `0` is the same as `sound: none` |

The sound logs `school.coin_cue.play`, `.rejected`,
`.muted` or `.threw`. The bank door logs `economy.bank.door-opened` and
`economy.bank.door-open-failed`.

## Electives on the status board

A disc whose plan entry is `elective: true` (`entries[].elective`) is drawn
supplemental: it keeps its own state (passed, amber, grey) but sits after the
required discs and outside `total` / `done`. The server never lets an elective
obligate or serve a day, so counting it made the board's "X of Y" include an
optional course only on the days a child had opened one of its sheets, while
the term grid, the day-complete gate and coins never counted it. An unstarted
elective offer still draws nothing, because its section is excused.

The disc says it is optional (`data-elective`): unfinished, it is a dashed
ring with the icon in full ink, amber once started, never a filled disc; passed,
it keeps the done fill with a dashed edge. Its spoken label reads "Science:
optional, in progress". When only elective discs are on the board, the status
line reads **Nothing owed today** rather than "No plan to show".

On the printed agenda an elective lesson card carries an **Optional** rail
(`receipts.mjs`, `next.elective`), the same band a catch-up card uses; a
catch-up rail wins when a card is both.

## Physical education on the status board

Available `fitnessActivity` with `hasActivity: true` adds one supplemental
**Fitness** circle carrying the `physical-education` subject icon, however many
sessions or rings the day held. Like the Reading circle it affects layout only:
required totals, completed-required counts, daily gates, and **Done for the
day** are unchanged, so a workout can never finish a day of school work and
school work can never hide a workout.

The circle has no other state. It is never pending, because a wall panel should
not nag a child to go and exercise, and never amber, because nothing marks a
workout wrong. On a day with no qualifying session it is simply absent.

Fitness therefore appears twice on a card, deliberately: the ring chip in the
readout is the week's cumulative count, the circle is today's yes or no. The
board needs no new subscription for it — closing a session prompts the
`fitness.weekly-rings` State Gate producer, and the board re-reads the rings
and that learner's card on that gate's events.

## A day off on the status board

When every planned section is excused and at least one because the day is off
(`not_a_school_day`, `household_calendar` or `day_off`), `summarize` returns
`restDay: {optionalCount}`. An unnamed rest day (a weekend) shows **nothing**
in the day cell: no "No plan to show" (a child reads that as "nothing to do"),
no "No school today" and no extra-work hint. Optional work needs no signal on
the board; a child who wants it scans their card, and the agenda that prints
carries every optional lesson with its code.

A household day off **names itself**. `summarize` also carries the preview's
`dayOff: {tier, label}`, and `dayOffTitle` turns it into the card's line:
`<label> — stay-home day` (stay-home, enrichment), `<label> — holiday`
(major-holiday), `<label> — no school` (away); a `normal`-tier day and an
unnamed away day add nothing. On a day with nothing owed that line is the only
copy; on a stay-home day with kept work the discs show as usual and the name
line sits under them, solid, so a child sees why the day is short. See
[Day-off tiers](./day-off-tiers.md).

- Excused work is still never a disc and never counts toward the number left.
  Work a child actually does on a day off appears as usual (sessions,
  served work, reading, fitness), as supplemental pins while `total` is 0.
- One obligated section makes it a school day: the count and discs show. A
  program scheduled on weekend days (`daysOfWeek` including 6 and 7, e.g.
  daily gratitude) is owed on Saturday and Sunday like any weekday.
  `optional_backlog` / `elective_only` sections beside a `not_a_school_day`
  one don't spoil it.
- A failed plan read keeps "No plan to show": the board can't tell a day
  off from missing data.

## How the status board loads and refreshes

The board paints from a localStorage snapshot of the last board it showed
(`status/boardCache.js`, key `dayside.school.status-board.v2`), then re-reads
everything. The snapshot is a paint cache, not a source of truth: each card is
replaced in place as its read lands, and a card that has data never goes back
to a skeleton. Skeletons appear only on a cold browser, and at the study-day
rollover: when the digest names a different `studyDay` than the snapshot, every
card's discs are dropped (yesterday's greens must not stand in for today) while
the day squares and ring count stay until their own reads replace them.

Refreshes are scoped to what changed:

| Trigger | Re-reads |
| --- | --- |
| Mount, 5-minute poll (visible tab only) | Every learner + rings |
| `omr` scan event naming a learner | That learner (digest, plan, term) |
| `omr` scan event naming nobody | Every learner |
| `school` event in `SCHOOL_REFRESH_EVENTS` (`session-issued`, `story-read`, `assessment-changed`, …) | That learner |
| `fitness.weekly-rings` State Gate event | Rings + that learner |

`assessment-changed` is what every session settled away from the tablet sends
(fitness, a TV launch, a language day, the review queue), so the circle turns
green at once rather than on the poll. The events in `DAY_SCOPED_EVENTS`
(`story-read`, `printed-activity-complete`, `media-lesson-complete`,
`assessment-changed`) name one piece of work on one study day; the board ignores one whose `studyDay` is not the day
it shows. A backdated `book-log-changed` still re-reads, because it changes
today's reading circle.

**The event is painted first, the re-read confirms it.** A learner's fresh
recompute takes 0.5-1 s on a loaded host, and the disc should not wait for it. Where an event names a disc and what happened to it, the board paints
that in the same render (`rereadForEvent`; `boardChangeFromSchoolEvent`,
`boardChangeFromGateEvent` and `applyBoardChange` in `agendaStatusModel.js`),
then re-reads as before:

| Event (topic) | Field the board reads | Disc |
| --- | --- | --- |
| `assessment-changed` (`school`) | `unitId`, `result` | `passed` → green, `needs_remediation` → retry. A grade correction sends no `result` and only re-reads. |
| `session-issued` (`school`) | `unitId` | started (amber) |
| `media-lesson-complete` (`school`) | `unitId` | started (the questions come next) |
| `piano-lesson-complete` (`school`) | `unitId` (the enrolled `piano-course:<courseId>`) | green; sent only once the day's lesson is done |
| `story-read`, `printed-activity-complete` (`school`) | `unitId` (`story-time:daily`, `printed-activity:<corpusId>`) | one step of the plan's own count (`progress` from `obligationProgress`): green at the target, else started; with no count, started. A repeat of one read or sheet (`pickId` / `at`) never steps twice. |
| `school.day-complete` `GateStateChanged` (`state-gates`) | `to`, `period.id` | the server's day verdict: the check mark at `satisfied` (that study day only) |

A disc is never lowered, an event for another study day or a unit not on the
card paints nothing, and nothing is guessed: an event without these fields only
re-reads. The re-read's answer replaces the whole card; when
it disagrees with the paint the board logs `status-board.reconcile-mismatch`
(`learnerId`, `event`, `unitId`, `applied`, `server`). Display only: no credit,
gate or payout reads the board.

Every event-driven re-read is timed from the moment the event arrived:
`school.selfservice.status-board.event-applied` (`learnerId`, `event`,
`msFromEvent`) once the paint is committed, and
`school.selfservice.status-board.reread-landed` (same fields) when the
server's answer lands, after any retries.

**Banners for work done elsewhere.** A session settled away from the tablet
also sends `work-complete` (`learnerId`, `sessionId`, `unitId`, `title`,
`studyDay`), and the Portal plays **Lesson done!** naming the lesson. Only a
first, passing settle that prints its result announces; the scanner opts out
(`CloseSessionOutcome.execute({ announce: false })`) because it plays its own
`scan-graded` banner, and a recovery or resettle is not announced. A failed
announcement logs `school.session.broadcast-failed`; the grade stands.

**Quiet changes: `record-changed`.** A change to a learner's day with no moment
for the child in it sends `record-changed` (`learnerId`, `kind`, `studyDay`
when it has one): the board re-reads that learner and the day is re-checked,
with no banner. `learnerId: null` is household-wide and re-reads the whole
roster once. Sources (`kind`): `attestation`, `enrichment`, `retract`,
`reassign` (both learners), `invalidate`, `pass-override` and `calendar`
(household-wide), `curriculum-exception` (on apply; household-wide when it
names no learner), `abandon`, `assignments` (enroll, unenroll, set
assignments), `piano-excused`, `subject-excusal` and
`printed-activity-issued`. Each is sent after
the change is stored, through `announceRecordChanged`; a failure logs
`school.record.broadcast-failed` and the change stands. `record-changed` and
`book-log-changed` are completion inputs, so a correction that finishes or
reopens a day is seen at once rather than at the hourly reconcile. The
answer-sheet sweep and the 14-day stale-session sweep do not announce.

**School done!** When a learner's day gate (`school.day-complete`) changes to
`satisfied` on the `state-gates` topic (`GateStateChanged`), the board
re-reads that learner (not the rings) and the Portal plays **School done!**
("Every circle is green for today."). It plays once per learner per day: a
replayed change for the same learner and period is quiet.

**A card tap that prints says so.** When a card tap prints the agenda
(`agenda_printed`) or a learner's marked sheets (`activity_printed`), the
`omr` topic carries `card-printed` (`learnerId`, `what`: `agenda`|`sheets`,
`timestamp`) and the Portal shows **Printing!** ("Your list is coming out of
the printer." or "Your page is coming out of the printer."). A repeat tap
inside the cooldown keeps its own `agenda-suppressed` ("Already printed").

A failed re-read keeps what the card already shows; only a card with nothing on
it falls back to the plan-less summary or no day squares. A per-learner
generation counter drops a slow read that a newer one has overtaken.

"Failed" includes a read that did not throw: the transport answers a timeout
(35 s) or a network failure with `{ok:false, status:0}`. A failed plan read or
a failed digest read leaves a card that is already on the board (settled, or
painted from the snapshot) exactly as it is, logs `status-board.reread-failed`
(`learnerId`, `read: plan|digest`, `status`, `kind`), and reads that learner
again on a backoff of 15 s, 30 s, 60 s, then every 120 s until a read lands
(`REREAD_RETRY_MS`, `status-board.reread-retry`), rather than waiting for the
five-minute poll. Redrawing the card from the plan-less fallback would hide a
finished day whenever a busy backend timed out.

## Learner-day completion

Completion folds section obligations and planner faults into four states:

| State | Meaning |
| --- | --- |
| `incomplete` | At least one healthy required section remains |
| `complete` | Required work existed and every obligation was served |
| `no_work_today` | The healthy plan created no obligation today |
| `indeterminate` | A plan or required-program fault prevents a trustworthy answer |

This projection is never persisted as a mutable done flag. The endpoint is
read-only and `no-store`. Piano Games unlocks only for an identified learner in
`complete` or `no_work_today`; Guest, transport failure, and `indeterminate`
remain locked. Earned-reward consumers may require `complete` specifically.

The completion bridge publishes an initial observation after startup and later
state transitions. Event consumers must be idempotent by learner and study
date. See [completion and rewards](./completion-and-rewards.md).

## School achievements for gems

School supplies five activities to the economy's achievement gems through
`createSchoolAchievementProvider` (`server/application/SchoolAchievementProvider.mjs`,
rules in `server/domain/achievements.mjs`), one provider in the economy's
`CompositeAchievementEvidence`. It reads School's own stores and use cases, never
files:

| Activity | Kind | Source | Fact |
| --- | --- | --- | --- |
| `card-goal` | activity days | `CardLadderSittingService.achievementRecord` | a card-ladder day file with `doneAt`, any package |
| `story-read` | activity days | reading log `listForDay` | a credited story-time read on that study day |
| `perfect-sheet` | milestone | `listLearnerSessions` | a graded curriculum sheet with every point (`gradedCorrectCount === gradedTotalCount`, else `gradedPercent >= 100`); key = session id; dated by the study day it was **graded**. Program sessions (`<program>:<id>` units), external assessments (no `graded` event) and invalidated evidence never count. Rule retired 2026-11-10; provider kept (evidence still recorded) |
| `book-finished` | milestone | book log `listForLearner` | the FIRST finish of a book; key = ISBN, so a reread never earns twice |
| `cards-mastered` | milestone | `achievementRecord` | every 10th word signed off (`state: mastered` + `typedSignedOff`, not excluded) across every package on disk, enrolled or not; key = the count (`"10"`, `"20"`, …) |

`cards-mastered` is computed from the present status, not a history: a demotion
clears a word's `typedSignedOff` and a later re-sign-off re-dates it, so a
threshold's day can move. Its key does not, which is what keeps it paid once.

Each source fails alone (`school.achievements.source-failed`, warn), for the
learner it was read for: its activities go in that learner's own `unavailable`
and are `indeterminate` for them only, because a partial read is not "nothing
happened". An unwired dependency is unavailable for everybody, never empty.

A damaged book log, or a damaged or empty flashcard status or day file, is such a failure.
A damaged session or reading-log file is not: its store logs it and skips it, so a
`perfect-sheet` or `story-read` in it reads as not earned.
