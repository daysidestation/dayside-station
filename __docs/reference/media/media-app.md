# Library app — Intent & Design

This is the design source-of-truth for the Library app: why it exists, what a user
can accomplish with it, and the high-level shape of the experience. It is written
to be sufficient to rebuild the app from scratch. Normative capability
requirements live in [`media-app-requirements.md`](./media-app-requirements.md);
wire-level contracts live in [`media-app-technical.md`](./media-app-technical.md).

Magazines, comics and ebooks are read here too, on this device or on a screen. They are never played, queued
or shuffled: see [Reading](./library.md#reading).

---

## Item actions and minimum Undo

Item action owners share `executeItemAction`: leaf Play Now preserves the tail;
collection Play replaces in natural order with shuffle off; Shuffle replaces in
shuffled order with shuffle on; Play Next appends to the FIFO next band; Play First
inserts at its front; Add appends. Play on / Add on choose one-shot destinations
without changing the persistent aim. Content components expose additive action
callbacks and do not import Media implementation code.
Escape dismisses an open More menu first. After a menu action closes it,
Escape follows the outer search dismissal lifecycle instead of reopening More.
The dismiss stack preserves layer ownership for the entire key event: a layer
that closes before document bubbling cannot send that same Escape to view Back.
A Catalog row's More menu is the shared `ActionMenu`, which registers its own layer, so
Escape closes the menu and does not also go Back. Browser Back asks the same stack: see
[Navigation model](#navigation-model-and-paths).

Each operation has a tap identity and a ten-second Undo deadline. The selected
playback owner captures the prior native position and queue generations before
mutation, guards restoration by its applied revision, and rejects late delivery
after cancellation. Queue-only Undo preserves current native playback; playback
replacement Undo restores the prior position (live streams return to live edge).
Undo appears on the action's own outcome row in the outcome tray (below), a
separate row above the mini player, so the mini-player controls stay clickable
throughout the immediate ten-second Undo window.
Remote content operations retain WakeAndLoad readiness and progress handling;
cold-wake cancellation is coordinated before receiver claim. A claim/ACK alone
does not confirm playback: progress still requires authoritative owner state.

The ordinary-input queue journey covers the minimum Undo path.

## Per-item playback quality

For Plex video, Quality… in an item's More menu or Details sets optional
resolution, bitrate, forced conversion and Plex automatic-quality overrides for
that selected item in this tab. Saving does not start playback. Subsequent local
or remote play/queue actions carry those overrides; Use defaults clears them.

Quality… alongside the local or peeked playback controls applies to that current
queue visit. The owner captures position and pause state before replacing the
stream, preserving tracks, queue and device settings. The sheet refuses stale
targets and reports unconfirmed remote changes. These controls show requested
limits, not measured stream dimensions. See [Playback quality overrides](../player/playback-quality.md)
for the parameter contract and remediation ladder.

## One voice for outcomes

Every play, add, send, queue edit and playback problem reports through one
outcome system (`DispatchProvider` + `DispatchProgressTray`), the same way
whichever control started it. Each record is one attempt at one screen, keyed
`{attemptId, targetId}`, holding the frozen command it was made with.

- **This device:** a quiet, brief row naming the item and "here" ("Playing
  Arrival here", "Added Nova here · 2nd in queue"), with Undo while its
  ten-second window is open. No separate toast.
- **Another screen:** the row names the screen and shows its steps in words that
  fit the kind of screen ("Turning on TV…", "Waking the speaker…", "Getting
  ready…", "Loading…"). It stays visible in every area of the app until the
  outcome is known. Confirmed playback reads "▶ Playing on <screen>" with Steer
  it. A start that cannot be confirmed reads "It may not have started on
  <screen>" with Steer it and Try again, and stays until dismissed; a newer one
  for the same screen replaces it, and it clears itself when that screen reports
  the same item playing. The phase only moves forward (`cast/dispatchReducer.js`,
  Starting → Sent → may not have started → failed / not sent → Playing): a step
  that arrives late (the watchdog's timeout after the screen was already seen
  playing, a failure after the confirmation) is kept in the steps but cannot
  take a confirmed row back; "may not have started" still becomes Playing.
- **Still starting after the Undo window:** a far start that is still waking or
  loading offers Stop (that screen's Stop, which keeps its queue), so a mis-sent
  cold wake can be aborted from the sending device.
- **Problems** never clear on their own. A press that never reached the screen
  reads "Not sent to <screen>" and is never replayed later: Media asks the
  backend for no deferred retry, and a screen with no connected receiver is not
  called "sent". Every failure has its own Retry, which replays exactly that
  attempt (same item, same screen), and "Another screen…" to send that attempt
  elsewhere. Several failures stay separate.
- **Local playback failures:** when an item on this device stops making progress
  or the Player gives up on it, it is skipped and a notice names the item, this
  device and what plays instead. The mini player shows a problem sign until
  playback is moving again. A file the server refuses to read is waited out
  first: after 3 s a notice reads "Waiting for <title> — the file is being
  repaired" (Skip now, Retry) — those words only for a refused source; a video
  held for any other reason (the stall ladder gave up) reads "<title> stopped
  loading"; it resumes if the file comes back, or after 60 s
  is skipped as "file unavailable". If the next item also waits within 60 s,
  Media holds on it with one "Library unavailable" notice instead of skipping
  through the queue. An item the Library no longer has (neither its play address nor its own record
  knows it) is given up at once: "<title> isn't in the Library any more", and the queue goes on, also with repeat on. No advance comes back to it: it is
  tried again when a person asks for it or the queue is replaced. With none left it stops: "Nothing in the queue is
  in the Library any more".
- **Never in the way:** notices float over the page just above the mini player
  (or tab bar). They take no page space, move nothing when they appear, and
  only their own buttons take taps, so the handle's controls stay reachable.
- Screen readers hear the newest outcome through one polite live region.

## Pinning to the home screen on the phone app

Inside the household's Android phone app, Now Playing shows one more secondary
button beside Quality…: **Add to home screen** (`shell/AddToHomeScreenButton.jsx`).
Everywhere else (ordinary browsers, kiosks, a frame) it is not drawn: it
appears only while `canPinMedia()` from `frontend/src/lib/kioskBridge.js` answers
`true`, asked when Now Playing mounts and again whenever the item changes.

**What it pins** (`shell/homeScreenPin.js` `pinTarget`). The playlist, album
or show the item was played from, so one tap on the home screen plays the
whole thing: a container expanded into the queue gives each child its
`containerContentId` next to `containerTitle`, and Now Playing pins that id
under that title. A nested season pins the show that was played, not the
season. An item played on its own (nothing contains it) pins the item. The id
is always one the app already uses (`source:localId`). An id that is a URL,
has a URL-scheme source, an empty, `.` or `..` segment, a backslash, a bar, a
control character or a modifier segment (`shuffle`, `playable`, `launchable`,
`recent_on_top`, `expand`) is never sent: the container falls back to the item,
and with neither the button is not drawn.

**The label** is the title with control, format, bidi, zero-width,
separator and private-use characters removed (control characters and
separators become a space), whitespace collapsed, trimmed, and cut to 40 code
points without splitting a grapheme. A raw id is never used as a label.

**The outcome** goes through the one outcome tray, with no Retry:

| Phone's answer | Row |
|---|---|
| `accepted: true` (Android's own dialog is showing) | "Confirm on your phone's dialog" (a brief row; it never says "Added", because the phone does not report whether the owner confirmed) |
| `rate_limited` | "One moment, then try again" |
| `launcher_cannot_pin` | "This phone's home screen can't add shortcuts" |
| `limit_reached` (the phone already keeps 24 pinned media actions) | "Too many home screen shortcuts; remove one first" |
| any other reason | "Couldn't add to home screen" |

A refusal stays until dismissed, like every problem row. The button is
disabled for five seconds after a tap, the same window in which the phone
refuses a second request. The log carries the kind (`container` or `item`)
and the outcome (`media` events `home-screen-pin.shown`,
`home-screen-pin.requested`, and `kiosk-bridge.pinMedia.result`), never the content id
or the label.

## Keeping your place

A reload or crash restores what was playing, its spot, its queue, repeat and
shuffle, the aim (which does not expire) and the area of the
app — **paused**. Nothing loads or sounds until Play: the Player is not mounted
for a restored session until the person presses Play, and then it starts at the
restored spot. Saved data from an older version or in a broken shape is
discarded and the app starts clean. A network loss that lasts more than three
seconds shows a quiet "Reconnecting…" note; the app never reloads itself.

**Start over in this browser** (in the phone app, **on this phone**; under the gear, from
any page) lists exactly what it will clear here — what's playing, the queue, the spot, the aim — each ticked and each
keepable, and changes nothing until confirmed. The spot can be kept only with
what's playing. Clearing everything starts a new session. Other screens are
never touched.

## Steering: the handle and the one controls surface

This device's Now Playing and every screen's Remote show the **same controls
in the same layout** (`shell/TransportBar.jsx`): one bar under the seek bar,
in three zones aligned to the picture — the title (expanded video only), the
transport in the centre (prev · back 10 s · filled play/pause · forward 10 s ·
next), and at the end volume (a short slider on a pointer device, −/+ steps on
touch, never both; the level is a tooltip and aria value), Subtitles / Audio
chips, speed (a button that shows it and cycles 1× → 1.25× → 1.5× → 2× → 0.75×),
**Play on…** (a screen's Remote: Move to…) and **More ⋯** (Stop, then the
session settings below). Where a quality can be set too, both sit in ⚙ instead, and the bar shows the speed only when it is not 1×. Speed works the same on a screen's Remote (peek): it is sent to the screen and its Player plays at it; the label shows the asked rate until the screen reports it, so quick presses step 1.25× → 1.5× → 2× (see **Intent versus actual** below). A
control a screen can't offer is shown unavailable with a short reason (inside
its menu), never hidden. Targets are 40 px on a pointer device, 44 px on touch.

**When the next item starts, the page stands still.** The cover stays until the next one has loaded and then gives way
to it (`CoverArt steady`); a picture that fails is never stood in for by the last. The artist line and "Started by"
keep their height while they are read, and "Started by" stays through the tracks of one start (`house/playOf.js`).

### Intent versus actual (a screen's Remote)

The shared contract is the phone app's: `__docs/reference/android/phone.md`, the
bullet **Intent versus actual** (`Intent<T>`). The web counterpart is
`peek/intent.js`: one machine per control, kept in **one store per
PeekProvider** (`createIntentStore`), so every surface that shows a screen reads
the same intent (`useIntent(deviceId, control)`, `store.view(deviceId, control)`).
A control is used with `store.open(deviceId, control, { value, read, matches,
send, words })`; adopting another control is that call plus its tolerance.

- **States.** *Sent* (the first 300 ms: the intent, no cue), *Pending* (the
  intent with a quiet cue: "Seeking to 8:56…", "Setting speed to 1.5×…"),
  *Catching up* (the screen reports buffering), *Lost* (the screen is stale or
  offline, or its ack never came while it was: the intent greyed, "Can't reach
  Office · trying"; the timeout waits for contact), *Contradicted* (for 4 s: the
  actual, with plain words: "Office didn't move to 8:56", "Office didn't change
  speed"), *Changed elsewhere* (for 4 s: the actual, with "Changed by <who>").
- **Changed elsewhere.** A screen writes a note (`snapshot.controls.notes`:
  `{ id, kind, origin, count, at, label, putBack }`, screen-host
  `screenSessionControls.js`) for each remote command that paused, stopped,
  replaced or moved its playback. The store (`createIntentStore`'s
  `elsewhere: elsewhereNotes` and `selfIds`, wired by PeekProvider and a
  controller's own store) reads them on every report: a note ends an open
  intent with "Changed by <who>" when it is new since the intent opened, came
  from another device (its `origin.id` is neither this device's command
  origin nor its `X-Dayside-Device` id, which the backend records ahead of
  the body's: `selfOriginIds`),
  was made after the command applied (its `at` against the ack's `appliedAt`,
  both the screen's clock; with no stamps, first seen here after the ack; a
  note before the ack waits for it), and the report does not already show what
  was asked (then the report closes it quietly). The who is the note's own:
  the name in its label ("Paused by the TV remote" → "Changed by the TV
  remote"; the screen has already turned a raw id into a name or "another
  device"), else its origin's name, else "someone else". A note does not say
  which control it changed, so each kind maps to the controls it can only have
  changed (`NOTE_CONTROLS` in `peek/intentControls.js`): *paused* →
  play/pause; *stopped* and *moved* → play/pause, the item and the queue;
  *replaced* → those and Stop; *Shown briefly* → none. So a queue replaced by
  another sender during an open queue edit reads "Changed by Kitchen tablet",
  not "Office didn't take that change". Limits: a queue move or remove, a
  volume, a toggle, a seek, or anything pressed on the screen itself (its own
  remote or keyboard) writes no note, so those still end on the report
  (contradicted, or closed when it matches).
- **Stamp.** The screen's ack carries `appliedAt` (`peek/ackRouter.js` keeps it)
  and each report its own `ts` (the fleet store keeps it as `reportedAt`, with
  `replayed` for a server replay); both are on the screen's clock. A report
  stamped before `appliedAt`, one that arrives before the ack, or a replay can
  neither close nor contradict the intent.
- **Close / contradict.** The first fresh report within the control's tolerance
  closes it (seek ±3 s, or past the target by no more than the play since;
  speed equal; volume ±2; shuffle, repeat, toggles and the
  end-of-queue choice equal; tracks equal on the ids asked; quality equal; a
  note's Put it back when its offer is gone; sleep the same mode and minutes ±1; the item the
  queue item asked for, or any other item when the next one cannot be known). A fresh report that still differs 4 s after the ack, a refused
  ack, or 15 s (30 s while buffering) contradicts it. The newest intent replaces
  the older one silently; a late answer to the older command is ignored.
- **Cue versus words.** One rule, in `peek/intent.js` beside `showsIntent`:
  `intentCue(view)` is the quiet cue while the gap is open and the screen is
  reachable (Pending, Catching up); `intentWords(view)` is what shows: Lost's
  "Can't reach Office · trying" and the words after a contradiction or a
  change elsewhere. The two never hold text at once. Control panels (the bar,
  the queue, the session controls, the end-of-queue choice, the Play on…
  row's volume, the track chips, the music behind) announce the cue only
  (`media-sr-only`, `role="status"`) and show the words; line surfaces (the
  handle, the Devices card, the Today rows, "On <screen>") show either
  (`intentWords(v) ?? intentCue(v)`). `data-intent` is drawn from
  `showsIntent(view.state)`. **Each gap has one live region**: the item's cue
  and words belong to the Remote's hero status line alone (the queue only
  marks the asked row), except while the countdown banner owns them
  (`countdownOwnsItem`: a countdown is reported, or its Cancel intent is open
  or saying words), so a Next in Peek is announced once.
- **Logs.** `peek/intentLog.js` writes each store event as
  `peek.intent.<opened|closed|contradicted|timeout|superseded>` with
  `{ deviceId, control, target, actual, ms }`, plus `outcome`, `reason`,
  `by`, a refusal's `code` and, for a change elsewhere, `origin` (the name).
- **Per-control specs** live in `peek/intentControls.js`: `CONTROL_SPECS[control]
  = { read(snap), matches(actual, target), words: { pending, contradicted } }`,
  opened as `store.open(deviceId, control, { ...CONTROL_SPECS[control], value,
  send })`. Words name the screen through the store's `nameOf` ("Office is
  still paused").
- **Ser.** `createSerializer()` (same file; each controller owns one) gives
  `serialize(deviceId, control, fn)`, which keeps one send in
  flight per screen and control; of the presses made meanwhile only the newest
  is sent once it settles, and one queued longer than 5 s is dropped: its
  intent reads "Too slow to send; try again". Play/pause, the music's
  play/pause, volume, shuffle, repeat, the session toggles, sleep and the
  end-of-queue choice use it. Next, Previous, a jump, the countdown's Play now
  and Cancel and the music's Next song do not: each Next is a step, so every
  press goes out. A Stop cancels a play/pause
  still waiting in the lane (`serialize.cancel`), so a Resume queued behind a
  Pause never goes out after the Stop. Space on an aimed screen decides from
  the open intent (`valueOr`) and sends `transport.toggle()`, so two quick
  presses send pause then play.
- **Wired** for seek (drag and keyboard), the ±10 s steps (they step from the
  held target, `intent.value ?? actual`), speed, and:
  - **Seek-bar arrows.** Arrow keys step 5 s from the open seek intent's
    target (`valueOr(deviceId, 'seek', <the drawn position>)`), so three
    presses during a held seek land 15 s on even while the screen plays.
    Home and End go to the start and the end.
  - **Line up with <other>** seeks through the controller's `seekAbs`, which
    opens the seek intent. A press while that intent still holds the same
    spot (within the seek tolerance, counting the play since) sends nothing
    more (`line-up.held`, debug), so a double tap sends one seek; the button
    stays enabled, and a press to a different spot is a newer seek.
  - **Play/pause** (`playState`, `'playing' | 'paused'`; equal, with buffering
    and stalled counting as playing) on every surface that shows a screen:
    the Remote's play button, the bottom-bar handle, the Devices card,
    and "On <screen>" Pause / Resume on tiles, the
    info view and search rows (`fleet/usePlayingOn.js`). All read the one
    intent, so a press on any of them shows on the others at once and
    supersedes theirs; `transport.toggle()` toggles from the open intent, so
    two quick taps send pause then play. Nothing is disabled while it is
    open. The button carries `data-intent` (a dashed ring while pending, grey
    while Lost), the handle and the card say the cue ("Pausing Office…",
    "Can't reach Office · trying"), and a refused or unmet one says "Office is
    still playing" / "Office is still paused". The handle stays up while a
    screen it is pausing is out of touch.
  - **Stop** (`stop`, `true`; met when nothing is current or the screen
    reports stopped / idle) on the same surfaces: the Today row hides at once,
    the card drops its transport buttons, the handle goes (handleStop.js), and
    a stop the screen did not carry out brings them back with "Office didn't
    stop". A play or pause ends an open stop quietly, and a stop an open
    play/pause, Next or queue edit (as a Move to's source does), so a Next
    pressed just before Stop never reads "Office stayed on One" once the
    screen stops (Remote and browser targets alike). The handle says the stop first ("Stopping Office…" while it
    shows, then "Office didn't stop").
  - **Move to…** (`shell/MoveToMenu.jsx`, `cast/screenMove.js`): once the
    source's claim is OK, the source gets a `stop` intent (`showSourceStopping`),
    so its handle, Remote and card read "Stopping Kitchen…" until its own
    report says it stopped, or "Kitchen didn't stop" after 15 s. The claim has
    already stopped the source (`transport stop`, intent `move`, so the people
    there see "Moved by …"), so the intent's send is a no-op ack: no second
    stop and no second note. A play/pause, Next or queue edit still open on
    the source ends quietly (not as a refusal once it stops). Nothing opens when the source already reports
    stopped by the time the claim answers, or when the claim is refused (the
    move's own outcome says the source kept playing). Logged as
    `screen-move.source-stopping`.
  - **The music behind a slideshow**, its play/pause (`music`, from
    `snapshot.controls.musicBehind.state`; equal, with loading and buffering
    counting as playing, so the button stays Pause while the asked music
    loads). Its pending cue is announced only; Lost and the words show.
  - **Volume** (`volume`, 0–100 from `snapshot.config.volume`; met within ±2)
    on the Remote's slider and −/+ steps and the Play on… row's − 40 % +
    (`RowVolume`), one intent shared by all three. A step counts from the
    asked level (`valueOr`), so three − taps from 40 send 30, 20, 10. A drag
    on the slider is one gesture: while the pointer is down the thumb is the
    finger's (local drag state), sends are rate-limited in the slider to one
    per 150 ms (`VOLUME_DRAG_THROTTLE_MS`, an input rate, not an intent
    timing), each opening a newer intent that supersedes the last, and the
    last value always goes out; after release the thumb shows the intent until
    the screen confirms it. Cues name the screen ("Setting Office's volume to
    20%…"), a refused or unmet one says "Office's volume didn't change" and
    shows the actual, and Lost greys the level. Another browser as the target
    (`BrowserSessionController`) opens the same intent.
  - **Shuffle and Repeat** in the queue's toolbar (`shuffle`, from
    `snapshot.config.shuffle`; `repeat`, `'off' | 'all' | 'one'` from
    `snapshot.config.repeat`; both equal). The button shows the asked value
    and the next press decides from it (`valueOr`, read at the press), so two
    quick Shuffle taps send true then false and two Repeat taps all then one
    (off → all → one → off). Cues: "Turning shuffle on for Office…", "Setting
    Office to repeat all…"; words: "Office didn't change shuffle" / "…repeat".
    Another browser as the target opens the same intents.
  - **Stop after this one** and **Queue what others send** in More ⋯
    (`toggle:stopAfterCurrent`, `toggle:addOnly`, from
    `snapshot.controls.stopAfterCurrent` / `.addOnly`; equal). The check shows
    at once and the menu (held open) shows the asked state; a second tap sends
    the opposite of what shows. Words: "Office didn't change Stop after this
    one". The Devices row's "Queue what others send is on" notice
    (`house/RowExtras.jsx` `AddOnlyNotice`) reads the same `toggle:addOnly`
    intent: its Turn off hides the notice at once (it comes back if the screen
    refuses), and the button is never disabled while it is pending.
  - **Sleep timer** (`sleep`: `{ mode: 'minutes', minutes }`, `{ mode:
    'atEnd' }`, or `null` for off, from `snapshot.controls.sleepTimer`; mode
    equal, minutes within ±1). While it is open the menu shows the asked timer
    counted from the press ("Sleep in 30:00" at once, `shownSleepTimer`), or
    "Sleep timer" at once after Turn off. Words: "Office's sleep timer didn't
    change".
  - **When the queue ends** (`endOfQueue`, from `snapshot.controls.endOfQueue`;
    equal). The chosen dot shows at once and does not snap back after the ack;
    the options are never disabled while one is pending. Words: "Office didn't
    change what happens when the queue ends".
  - **The item: Next, Previous, a queue jump and the countdown's Play now**
    (`item`: `{ queueItemId|null, contentId, title, fromQueueItemId,
    fromContentId }`, read from `snapshot.currentItem`; a screen publishes
    it without a queueItemId, so that is taken from the current queue row
    when the row holds the same content). The item asked for
    shows at once: the handle's and the Remote's title (art and subtitle too
    when its queue entry is known), "Now" on its queue row (the list itself
    stays on the reported item, so rows do not jump), and the bar's
    Previous / Next count from it (`shownQueueIndex`). The target is the
    neighbour the screen would pick (`stepItemTarget`, the way
    `session/advancement.js` advances: its published plan, an Up Next item,
    else the next in the list, wrapping only under repeat all; Previous never
    wraps). A shuffled Next without a plan cannot be known: its target is
    null and it is met by any item but the one it stepped from; the Remote's
    hero then stays on the current item and its status line says "Starting
    the next item on Office…". It closes on
    the queue item asked for, so a duration or picture arriving for the old
    item never closes it. **A second Next steps
    from the first**: from its target when known, else from the item the
    first stepped from (so it still means "not that one"). Next and Previous
    are not serialized: every press goes out. Cue "Starting Two…"; words
    "Office stayed on One" (or "Office didn't start Two" when nothing plays).
    The handle and the Remote's hero status line say them; in the Remote the
    status line is their one live region (the queue marks the row only), and
    the countdown banner instead while it owns the item (Play now).
    Another browser as the target opens the same intent.
  - **A new item** (the item intent's close, or any other change of the
    current queue item) resets the old item's `seek`, `tracks` and `quality`
    intents with no words; open play/pause and volume intents stay.
  - **The countdown's Cancel** (`countdown`, `false`; met when
    `snapshot.controls.countdown` is null) hides the banner at once; Play now
    (the `item` intent, for the countdown's next) hides it too. A refusal
    brings the banner back with "Office didn't cancel the countdown" (or the
    item's words).
  - **The music behind's Next song** (`musicTrack`, `{ fromTrack }`, met by
    any other track title).
  - **Queue edits: Move up / Move down, Remove and Clear** (`queue`: the asked
    queue, `{ items, currentIndex, upNextCount, edited }`, read from
    `snapshot.queue`; met by a report with the same queue item ids in the same
    order). The rows show the new order at once (`queueEditTarget` runs the
    screen's own `session/queueOps.js` reorder / remove / clear on the open
    intent's order, else the reported one), so a removed row is gone and a
    cleared queue is empty before the screen answers, and the moved or removed
    row carries `data-intent`. **A second edit steps from the first**: Move
    down twice moves a row two places (its neighbour is read from the open
    intent at the press, `valueOr`), and a second Remove acts on a row still
    shown. Edits are not serialized: every one is sent. The screen's ack
    carries no queue revision (the screen's `appliedRevision` stays in its
    item-action ledger and is not put in the device ack), so the order is
    compared alone; the store's stamp rule already keeps a report before the
    ack, or stamped before `appliedAt`, from closing or contradicting it. A
    refused or unmet edit puts the rows back with "Office didn't take that
    change" (Android `afterMove` / `afterRemove`). Remove and Clear still go
    through the item-action route and the one outcome system with its Undo.
    **An Undo of an edit is itself the newest queue intent**: the controller
    keeps the recent edits (each for its Undo window, tap + 10 s, with the
    order it stepped from; the log is rebased only once the screen takes an
    Undo, so a refused one leaves it as it was) and
    shows what the screen's undo does: that edit's starting order with the
    later edits applied again (`session/undoLedger.js` restores, the owner
    re-applies). Remove q3, Remove q4, Undo q3 shows q3 back and q4 still gone
    at once, and closes with no words on the screen's report of that order. A
    screen that refuses the Undo (`UNDO_SUPERSEDED`, a later edit already
    applied) contradicts it, which puts its order back with "Office didn't take
    that change"; the Undo's own caller still gets the refusal. An Undo of
    something that was not a logged queue edit is sent as before. An Add,
    Play next, Play now or other item action sent from the same Remote ends an
    open edit quietly (it changes the order the edit asked for, and must not
    read as refused). While an edit is open the rows are the asked order but
    "Now" is the screen's reported current row found in it, so a natural
    advance during the gap still shows. Another browser as the target opens
    the same intent.
  - **Subtitles / Audio** (`tracks`: the ids asked for, `{ audio?, subtitle? }`
    with subtitles off as `null`, read from `snapshot.controls.tracks.selected`;
    met when the selection has each id the target names). The bar's chips
    (`TrackButtons`, the only place the Remote shows tracks) and the panel
    variant show the asked track at once (`shownTracks`), with `data-intent` (a
    dashed ring while pending, grey while Lost) and an announced cue
    ("Changing Office's subtitles…"). A pick during an open one merges into it
    (`tracksAsked`), so a subtitle and then an audio pick both show. Sends go
    through Ser with one lane per kind, so only the newest subtitle (or audio)
    pick goes out and each body carries only the asked field. **A refusal says
    why in the bar too** (M28): the screen's ack code now rides on the
    rejection (`peek/ackRouter.js` puts `code` on the error, and the store
    hands it to the words as `code`), so an `UNKNOWN_TRACK` reads "That track
    isn't available on Office" under the bar (TransportBar), and any other
    "Office didn't take that change"; the panel variant shows the same words
    instead of its own copy. Reset with no words when the item changes.
    Limit: the two kinds share one intent, so a subtitle pick the screen
    refuses after a newer audio pick has superseded it loses its reason; the
    newer intent then contradicts with the generic "Office didn't take that
    change" once a report still lacks the subtitle. The pending cue names both
    when both are asked ("Changing Office's audio and subtitles…"). This
    device's own chips keep sending one microtask after the press.
  - **Quality…** (`quality`: the normalized quality asked for, read from the
    current item, whose quality fields playerSessionBridge spreads onto
    `currentItem`, with `qualityOverrides` once a change replaced them; met
    equal). The sheet still closes on the ack, but a sheet reopened before the
    screen reports the change starts from the asked quality
    (`controller.quality.asked()`, read in `PlaybackQualityProvider`'s
    `openForPlayback`). Sent through Ser; words "Office's playback quality
    didn't change" (or the screen's reason for `QUALITY_UNSUPPORTED` /
    `PLAYBACK_CHANGED`). Reset with no words when the item changes. Another
    browser as the target opens the same intent (and resets it on a new item).
  - **Put it back** on a screen note (`putBack:<noteId>`, `false` asked; met
    once that note no longer offers Put it back: a screen keeps the note and
    publishes its `putBack` as null, or the note ages out; `putBackSpec`,
    `controlSpec`). The Remote's note (`SessionControlsPanel`) and the Devices
    row (`house/RowExtras.jsx` `RowNotes`) hide the button at once, so a second
    press is never offered, and keep it hidden past the ack until the screen's
    report drops the offer. Cue "Putting it back on Office…". A refusal brings
    the button back with words on the Remote's note: for the screen's
    `PUT_BACK_UNAVAILABLE` (its error text is "Nothing to put back") "Can't put
    it back on Office: something newer is playing there, or it was too long
    ago", else "Office didn't put it back"; the outcome tray gives the same
    reason on both (`PUT_BACK_REASONS`, shared with `house/screenActions.js`). Single-shot: not serialized. The "Put back" outcome is still recorded
    on the ack.
  The session controls above send through Ser, one lane per control, so no
  session control waits for another: Cancel on the next-episode countdown goes out while
  Play now is still in flight. Put it back keeps a per-action guard against a
  double send only for a controller without an intent store (its intent hides
  the button otherwise).
  A refusal still also records the failure through the outcome system. A
  queued press that a newer one replaced before it was sent logs
  `session-controls.superseded`, not `session-controls.result`. This device's
  own controls (the local session, no intents) run the same surfaces; they
  are not disabled while a command settles. Local commands apply synchronously,
  so a second press acts on the state the first already set.
  Play/pause, Stop, Next and Previous are intents too; `useStatusOverlay`
  serves only the playback-hub admin.
- **Seek bar.** While a seek is held the bar, thumb and elapsed time show the
  target (counting on while the screen plays), the cue takes the time-remaining
  slot, and the elapsed time pulses softly (a step between two solid colours,
  none under reduced motion); *Lost* draws the fill and thumb solid grey. After
  a contradiction the words show under the bar, unless a command failure
  already says why.
- **Between reports** (no gap open) the position glides (`peek/positionClock.js`,
  the phone's PositionClock): it counts on at the reported rate, a report less
  than a second off is absorbed over at least 400 ms, and a larger one snaps. A
  held seek that closes hands back the same way.
- **One clock on every surface.** Each remote controller exposes
  `clock.read(at)`: the drawn position (a held seek while open, else the
  screen's clock), null until the screen has reported one. While the screen
  is stale or offline the clock (and a held seek) stops where it stands until
  it is heard again. Another browser as the target (`BrowserSessionController`)
  runs the same clock and the same `seek` intent (`CONTROL_SPECS.seek`): its
  seek bar counts on between reports, a seek is held at the target, a ±10 s
  steps from the held target, and Line up and the arrows behave as on a
  screen. The Devices card reads the clock once
  a second while the screen plays (`peek/useDevicePosition.js`: one interval
  per mounted card, cleared on unmount, none while paused or offline)
  and re-renders at once when the seek intent changes. Only a card with
  an item reads it; this device's own card (`isLocal`, or the fleet identity's
  id) carries its last report forward instead (`cast/reportedSpot.js`).
- **Logs:** `peek.intent.opened|closed|contradicted|timeout|superseded`
  `{deviceId, control, target, actual, ms}` (`closed` adds `outcome`).

- **Sleep timer** (More ⋯; its choices open in place). Stop in 15/30/45/60/90 minutes, or at the end of this
  item. The time left shows on the controls and on the handle (the mini
  player). A minutes timer fades out over its last 10 s. Afterwards the
  controls offer **Continue where it stopped** (this device pauses, so it is
  plain Play; after an at-end sleep the item is finished, so it reads **Play
  it again**) and **Continue from m:ss, where the timer was set**. The offer
  goes as soon as anything new starts here. An armed minutes timer survives
  closing the page: it keeps its deadline, or, if it came due meanwhile,
  leaves the Continue offer. On a screen the timer stops it with its queue
  kept; its Remote offers the "where the timer was set" choice. The fade
  uses the element volume, so on iOS Safari (read-only media volume) the
  timer just pauses. During the fade the screen itself offers **Keep
  playing**: OK there cancels the timer and restores the volume.
- **Next episode.** At the natural end of an episode whose next queue item is
  also an episode, a 10-second countdown names the next one, with **Play
  now** and **Cancel** (Cancel stays on the finished episode, queue kept).
  **Stop after this one** stops at the end of the current item, once.
- **When the queue ends** (bottom of the queue, with the current choice):
  **Stop**, **Repeat the queue**, or **Keep similar playing** — the next few
  items from the finished item's show/season (episodes) or artist/album
  (music), never-played first, then not played this week; never the whole
  library. Items it adds are marked "added automatically"; it stops by itself
  after about two unattended hours, and says "Nothing similar left" when it
  runs out. A screen that can power itself off also offers **Turn off**: when
  the queue plays through, the screen turns off. **Casting to such a screen
  starts on Turn off** — search, pick an episode, play it on the office
  screen, and the screen goes off when it is done; change the choice here
  for that session. These modes belong to the session: a new start resets them.
- **Add only**, shown everywhere as **"Queue what others send"** (a screen's
  Remote; one label source, `controller/addOnlyCopy.js`): one step on or off. On this device it is
  shown unavailable, with the reason (it belongs to a screen other devices
  play to). While on, Play from
  any other device is added to that screen's queue instead of replacing it,
  and the sender reads "Added <item> to the queue on <screen> · Nth in
  line". Automations still play. Anyone can turn it off.
- **Notes and Put it back.** When a device pauses, stops, replaces or moves a
  screen's playback, that screen shows "Paused by <device>" (repeats grouped,
  volume never noted). `<device>` is a real name or a configured device id
  read as a name ("Office TV"); a browser nobody has named, a made-up
  "Browser 4778f429" or any hash reads "another device" — an id never
  reaches a screen. The screen shows no repeat count; every device's Remote for that screen lists the
  same notes — so a speaker that can't show a note is still covered. For
  10 s, **Put it back** restores the item, its spot and its queue, from the
  screen or from any Remote.
- **Add to <screen>’s queue** (a screen's Remote) opens the one search pointed at
  that screen for a single addition; the aim does not change.
- **Switch screen** (a screen's Remote, top of the controls) lists every other
  screen: one tap moves the Remote to it. The aim is never changed by
  switching, and Back returns to the Remote you left.
- **Shuffle, Repeat and the volume steps** on a screen's Remote take effect on
  that screen: its own state changes and the Remote shows it. They never
  interrupt what is playing. Shuffle plays the queued items after the current
  one (and any placed Up Next) in a random order without changing the listed
  order; turning it off plays them in the listed order again. **Move up/down**
  on a screen's queue reorders it and is undoable like Remove and Clear. A live
  channel has no queue panel (it is one thing, with no position).
- **Move to…** (a screen's Remote) lists **This browser** (or **This phone**) and the other
  screens that can play what is on there (a film never goes to a speaker),
  the usual ones first, three before More (see [Long lists](#long-lists)). The destination picks up at the same moment; only once it has
  started is the original stopped (it shows "Moved by …"). If the
  destination can't confirm, the original keeps playing and the outcome says
  so. Moving to this device opens Now Playing when the original Remote visit
  is still active. After navigation or a screen change, the move completes
  in the playing session and the selected view stays in place. The outcome
  tray keeps the move pending until the source stop resolves.
- **Play on a screen** (fling). While something plays (or is paused) on this
  device, the handle carries one cast icon: **Play on a screen** (Now Playing
  has its one **Play on…** button, which opens the full picker instead). It opens a short list of screens (the Move to… list: content
  screens, never browsers; one that does not report says **Not reporting** under its name and can still be
  chosen); one tap on a screen starts the same item there —
  no search, no menus. The screen starts **from the beginning**. Once this
  device is past 10% of the item, the panel also offers **Start where I am
  (m:ss)**; the beginning stays first and selected. Live items never ask. It
  is the same hand-off as Now Playing's **Play on…**: the screen
  adopts first (waking it if it is idle), and only then does this device
  stop, so there are never two copies. If the screen does not confirm, this
  device keeps playing and the panel says so ("Office TV did not confirm.
  Still playing here."), with the screens still there to try again; the tray
  records the outcome either way. It starts **playing** there even if it was
  paused here. Like Move to…, the whole local queue goes with it: the screen
  starts this item and carries on with what follows. On a phone the handle
  hides Next when there is nothing next, so the title keeps its width.
- **Several screens.** The screen picker's **Choose several screens** aims at
  more than one; the aim then reads "Kitchen + Living Room". Screens chosen
  in the same room, or in rooms marked as neighbours in screen admin, warn
  that they can drift apart audibly. Each screen gets
  its own progress and outcome, Add to queue adds to each, and they are
  steered separately; when two play the same item, either Remote (and Now
  Playing) offers **Line up with <other>**, which seeks it to the other's
  spot.
- **Lock screen.** Playback on this device shows its title, show and artwork
  in the system media controls (lock screen, notification), with play/pause,
  next/previous and seek — the same commands as the app's own buttons.
- **Live content** (STEER.4a/AC3). Where a position would be, a live item
  shows a **LIVE** badge and **Go to live**: one 44 px button, on this device
  and on any screen's Remote. It moves playback to the live edge (the newest
  moment the stream can show) and keeps it playing. Pausing a live stream
  lets it fall behind; Go to live is the way back. The screen publishes
  `isLive` for its item, so a Remote shows the same thing.
- **The handle for another screen** (STEER.1a/AC4). Besides this device's own
  handle, a second slim bar names the screen you most recently sent to or
  steered ("Living Room TV · Playing", the title) with one Pause/Resume
  button, in every part of the app — so pausing the TV when the phone rings
  is one tap. Tapping the title opens that screen's full controls, and the
  bar steps aside while they are open. It exists only while that screen is
  playing or paused; it is never a notice and never covers content.
- **Search keeps its words after a one-shot Play on… / Add on…** (FIND.1a/AC5).
  The tablet and laptop dock search stays open with the typed words, the
  narrowing and the results while the screen picker is open and after it
  closes, as the phone's search does.
- **The screen picker** (`cast/DispatchTargetPicker.jsx`: Play on…, Add on…,
  Show on…, Show briefly on…, the Cast popover, Now Playing's hand-off and the
  destination sheet). One heading names the item ("Play Sonic the Hedgehog
  on…"). Each screen is one row: a monochrome icon for its kind (TV, desktop,
  tablet, speaker, browser — `deviceGlyph()`), its name, and one muted line
  "Room · status" in the same shape on every row (`pickerStatus()`: what
  Devices says of it, with the title when something is on: On, Off, Not reporting,
  Playing: <title>, Paused: <title>). The screen this browser usually
  uses for this kind of thing comes first with a quiet **Usual** tag. Speakers,
  headphones and the phone app are not rows here: they wait in the collapsed
  **Speakers and headphones (N)** section below the screens (disabled for a
  film). Three
  screens show; asleep screens and browser tabs wait under **More (k)** (see
  [Long lists](#long-lists)). **A tap
  is the send.** A screen that is playing something asks in its own row —
  "Replace Arrival? [Play here instead]" — and a second tap on that row also
  sends; a brief show, an Add and the destination sheet never ask, because
  nothing is replaced. This device is never listed among the screens: it sits
  last under a hairline as **Here (this Mac)** ("Here" when the browser has
  no name), with what it is playing; choosing it runs the item on this
  device's own session. **Choose several screens** is a quiet text button at
  the foot; only then do the rows take checkmarks and a confirm button
  ("Play on Office Screen + Living Room TV") appear. Only a device in the list
  is a target: an aimed one that is not there (the list could not be read, or
  the device is gone) is not ticked, and the confirm button stays off until a
  listed one is chosen.
- **Play on… while something plays here** (PLACE.6a/AC2). The picker shows
  one switch under Here, **Stop it here** (on = Move, off = keep playing here
  too), pre-set to the choice made last time; changing it is remembered. A
  tap on a screen still sends at once. Keep leaves this device playing. Move
  stops this device only after the screen has **confirmed it is playing** — a
  screen that fails or never confirms leaves this device playing. Hand-off
  from Now Playing uses the same switch.
- **Move here from the house** (HOUSE.2a/AC4, PLACE.7a/AC1). Every playing
  device's card in Devices carries **Move to this browser** (or phone) next to
  Pause and Stop (not on this device's own card; disabled with the reason when the screen carries no
  playback-owner identity). It is the same failure-safe move as Today's
  "Now on <screen>": this device starts the same item at the same moment with
  the same queue, and only then is the screen stopped; if it cannot start
  here, the outcome says why and the screen keeps playing. The confirmation
  says where it came from: "Moved <item> here from <screen>" (PLACE.7a/AC3).
- **Whole collections say how many** (PLAY.2a/AC3, PLAY.7a/AC2). Playing,
  shuffling or adding an album, show or playlist confirms with the number of
  items that went there ("Added <collection> (6 items) to <screen>"); a single
  item reads as before.
- **Undo has its own confirmation** (RELY.1a/AC1). Putting a removed item back reads "Put back <item> here", putting a cleared queue back reads
  "Put the queue back here"; undoing an add or a start
  reads "Took back <item> …". The window for the Undo itself is unchanged.
- **Failures a screen raises itself** (RELY.5a/AC4). When a screen you sent
  to or steer gives up on an item and skips (or stops), the outcome tray on
  your device says so — the item, the screen and what plays instead — with
  Retry, wherever you are in the app.
## Subtitles, Show briefly, and music behind a slideshow

These live in the one set of playback controls, so they work the same for
playback on this device and for any screen through its Remote
(contracts: technical doc §4.11 and §6.7).

**Subtitles and audio language (STEER.12a).** Under the transport, a
**Subtitles** button opens a menu of exactly the subtitles the item has, each
by its own name ("English [SDH]", "European Spanish"), plus **Off**; an
**Audio** button appears only when the item has more than one audio track.
The list fits the screen and scrolls. A text subtitle
is drawn over the picture and changes without a restart. A picture subtitle
or another audio track of a Plex video restarts the stream at the same spot;
a stream that carries its own tracks switches in place. The choice is
remembered for the show, on that device or screen: the next episode starts
with it (its own matching stream), and **Off** is remembered too. Players
nobody steers from here — the garage display, the piano tablet, a school
lesson — are untouched.

**Show briefly (PLAY.8a, PLAY.8b).** An item's detail page has **Show
briefly on…**: pick a screen and the item plays OVER what is on it. The
programme pauses underneath; a bar on the screen says what is showing and
where it came from ("Keepy Uppy · from Dad's phone") and when the programme
comes back. Close it on the screen (Close or Back), from the screen's Remote
(the controls show "Showing …" with **Close**), or let it finish: the
programme returns at its spot, with its queue, playing if it was playing.
Routines use the same thing: a routine that starts a camera on a screen
(`play=camera:<id>`) shows it briefly by default — 30 seconds, then back —
unless the routine says `brief=0`, which makes the camera take the screen.
Anything else that starts on the screen meanwhile wins, and nothing comes
back.

**Music behind a slideshow (PLAY.9a).** While a photo slideshow plays,
**Add music behind** opens a music search; choose a song, album or playlist
and it plays under the photos. The music has its own row ("Music behind ·
Faith" with play/pause, next and stop), so skipping a photo never skips a
song and pausing the song never stops the photos. On a screen a small plaque
shows the song. Pressing **Stop** on the slideshow asks **Keep the music
playing?** — **Keep music** stops only the photos; **Stop music too** stops
both; **Cancel** stops nothing. The music never plays under something with its
own sound: when a video or any non-photo item replaces the photos it stops
(even after **Keep music**), and when the slideshow stops without Keep it stops
too. This holds on this device and on a screen. The mini player's Stop asks the
same question; moving the slideshow to another screen, **Stop all** and **Stop
and turn off** do not ask, and stop the music.

## Browser identity and house presence

Each browser is a first-class named screen with one persisted identity:
`{ clientId, deviceId: "browser:<clientId>", name, room?, connectedAt }`.
Reloading preserves that identity and its `client-control:<clientId>` route;
renaming changes only its human label and optional room. The Settings menu owns
that rename surface and resolves a name collision with a stable identity suffix.

The local session has one authoritative house-state path: it publishes canonical
`playback_state` envelopes, the EventBus validates the registered owner and relays
them, and Fleet consumes that relay. Fleet does not synthesize a competing local
row. Canonical rows retain owner, revision, origin, queue and last-heard data.
Closing a browser emits a stopped/disconnected state; silence is shown as
uncertain after two minutes, with last-heard and unconfirmed-control copy.

Another browser is controlled through its stable registered route. Fleet Pause
and Stop use that route and await the receiver ACK without issuing a hardware
Device API write. Routine commands carry their origin, and the same routine
trigger/target is deduplicated for ten seconds while a later human-origin command
always runs.

**Names come from the household screen registry** (RQ-HOUSE-06; contract in
the technical doc §2.5). On start a browser announces itself
(`POST /api/v1/media/screens/announce` with `browser:<clientId>`) and takes the
name and room the registry holds for it, so a name chosen on one device is the
name every device shows. The same `browser:<clientId>` is the
`X-Dayside-Device` id on every request the app makes, so when this browser
starts something on a screen, that screen's "Started by" names this browser.
Rename (the gear → **Rename this browser** or **Rename this phone**; **Rename or
remove devices** for any other) goes
through the registry: a taken name comes back with a free suggestion
("Kitchen tablet (2)") to accept in one tap; renaming a screen a routine uses
lists those routines first and needs **Rename anyway** — routines follow the
screen, not its name. A renamed screen shows "(was <old name>)" for a week,
except when the old name was the made-up "Browser 1a2b3c4d" nobody knew it by.
With the registry out of reach a rename stays local and unique among the names
this device can see. A browser's live name (its heartbeat) wins over an older
copy of the screen list, and a difference re-reads the list.

**First use** (RQ-RELY-12): a browser nobody has named is asked once, by one line,
"Name this device", with a × for **Not now**: in the header beside where things play
on a page of 1350 px or more, else as the first line of Today. It covers nothing and
opens nothing by itself. It has its room from the first paint and says its words when
Today's sections have loaded. A press opens the form **Rename this browser** in
Settings opens, with a name filled in for the kind of device ("iPhone", "Android
tablet", "Mac") and one sentence on where taps go. Three states: *not asked*;
*declined*, kept with its date (`media-app.first-use-done`) and not asked again for 30
days; *named*, which is having a name. Closing the form is no answer. A browser a
program drives (`navigator.webdriver`) is never asked (`identity/NameDevice.jsx`,
`identity/ClientIdentityProvider.jsx`).

## The house view

Devices answers two questions: what is playing, and where something could play
(`shell/FleetView.jsx`). Nothing on it is boxed.

- **Playing now** comes first: every device with something on, as a card
  (`PlayingCard`, `fleet/DeviceCards.jsx`) with the cover, the device's name,
  its state and room, the title, how far it is and how much is left (nothing when it
  has not said how far), then
  **Pause** or **Resume**, **Stop**, **Move to this browser** (or phone) and its
  volume. The heading is "Playing now" while anything plays, "Paused" when all of
  it is paused, and "In use now" when a device is in use for something that is no
  playback (a workout, a lesson, an open book) and nothing plays. The first card
  has the page's one filled button. When something can't be moved, the reason
  stands with the actions. On the first card the volume is a slider on a wide window
  with a mouse, where the device says its level; elsewhere it is a button to the
  device's page.
  With nothing on, the page says "Nothing is playing." only when every device has said so
  lately. Else it says what it does not know: "Nothing is known to be playing." when some
  have not, "What is on is not known." when none ever has or the house is out of reach.
- **On is said in one place** (`fleet/houseNow.js`, read by
  `fleet/useFleetSummary.js`): this page, the header's house indicator and the
  mark on the phone's Devices button take the same counts from it. Only what was
  heard of lately, over a link that is open, is on. A device whose last report is
  old is a line below that says when it was last heard, and is counted nowhere. An
  app that is merely open ("In use: Recipes") is said on the device's line and is
  not counted either. A device that said it is off is off, whatever was read of it before.
  When a card becomes a line, or a line a card, the keyboard stays on that device.
- **Stopped partway**, from 900 px (`fleet/StoppedPartway.jsx`,
  `household/stoppedPartway.js`): things not finished, each with the device it
  stopped on, "10 min left · Stopped last night" and **Continue on Den TV**, which
  goes on from that device's own place. What plays and these are three cards at
  most. It leaves out devices that have something on, devices that can't take the
  item, and anything with no saved place, no name or no known device. It reads the
  household's carry-on list, waits and fails by itself (a read with no answer fails
  after 15 seconds, with Retry), and says nothing when there is nothing. On a phone Today has it.
- **Play something on** lists every other device, one line each (`DeviceRow`): its
  icon, its name and under the name, muted, what it is doing (`fleet/deviceStatus.js`):
  "On", "Off", "In use: Recipes", "Not reporting", "You are using it now", with its
  room unless the name says it. From 900 px a third line says what it last played,
  "Last: Low Tide · last night" (the household's recent list); a long title is
  shortened and the time is always seen. Two devices of one name are told apart by
  when each was last heard. A device not heard from says its age ("Not sure, last
  heard 6 min ago", after a day "Not heard from since Tuesday") and has a small
  hollow, dashed mark on a dimmed icon, in grey, so it looks neither on nor off.
  A phone whose app is closed says "Open the app on the phone to play here".
- **The name opens the device's page; the magnifier at the end** finds something to
  play on it (`fleet/FindButton.jsx`): it opens the one search for that device and
  one pick (see "One pick for one device"), and gets the focus back. A device that
  can take nothing has none. There is no second search box on the page.
- **Groups** (`fleet/deviceGroups.js`): TVs, tablets and computers; speakers and
  headphones; this browser or phone; other phones and browsers. A device keeps its
  place whatever it does: only starting or stopping something moves it, up to the
  cards or back.
- **Widths.** One column on a phone; two columns of devices from 768 px. From
  1200 px the cards stand on the left (440 to 560 px) and the devices beside them in
  two columns, whether or not anything plays, so the page does not rearrange when
  something starts.
- **Before the devices have answered** the page shows its own shape and claims
  nothing. It is drawn once the list of devices, their names and rooms, every
  device's last report and its first activity read are in. The station says when it has sent all it
  knows (`device-state:replay-complete`, technical doc §7.3); a station that
  does not say so, and an activity read that is slow, are given 1.5 s from the
  moment the devices are known and the link is open or lost. After that the shape never returns: a drop, a
  reconnect or a re-read of the list changes lines in place
  (`fleet/useConnection.js`, `fleet/useDevices.js`).
- **"This browser has lost touch with the house"** (or phone) shows when there has
  been no link for 3 s, after a drop as at the start (the same time as the
  "Reconnecting…" note). A shorter gap changes nothing: cards, counts and marks stay.
  The 3 s count only while the page is seen, and start again when a phone wakes
  (`fleet/useConnection.js`; a lost activity read is asked again after 1 s). After it
  nothing is counted as on, and the header and the phone's Devices button say that what
  is on is not known, with a hollow, dashed mark. While the first link is being made there is no
  warning: `connection` is `connecting`, `connected` or `lost`. The warning
  stands first on the page, above everything else.
- **Signed out**, away from home or where signing in is required, the page says
  "Sign in to see everything your devices are doing." with **Sign in**, and the
  devices stay listed with what they say themselves. One refused read ends all of
  them; nothing asks again on a timer. They are asked again after a sign-in, a
  reconnect, a tap on Retry, or on coming back to the page after a minute. A device
  whose activities this person may not read is listed without them; that says
  nothing about controlling it, which the station decides. At home nobody has to
  sign in for this. Zoom on a device's page says in the same way whether it needs a
  sign-in, is not open to this person or could not be read, with **Check Zoom
  again**; a station without Zoom shows nothing.
- **With no answer at all** (the link never opened) the page says "Not known yet
  what is on." and a device says "Not known", not "Not reporting": nobody has asked
  it (`statesKnown`).
- **A list that does not arrive** holds the page for 5 s at most
  (`LIST_WAIT_MS`). Without the list the page says "Couldn’t load your devices" with
  **Retry**; without the names and rooms it lists the devices under their
  set-up names, says so and offers **Try again**. A list that was read stays when a
  later read fails ("Couldn’t refresh your devices"), unless this page may no longer
  read it.
- **A brief drop moves little**: what a device was in use for is kept until it is
  read again, for two minutes at most, as something remembered. A read that
  hangs for 15 seconds has failed. A refused read takes it away at once.
- **Pause all** / **Stop all** stand beside the heading when more than one device
  plays or is paused (or for music that goes on behind a device at rest), and
  **Resume all** after a Pause all. They go to the devices the page counts as playing
  or paused, and to no other: not to an open book, not to one that is only remembered. A game is not
  paused, and Stop all leaves it on and says so.

Each screen adds, beyond state, item and progress:

- **Who is using it**, when the device says (`snapshot.audience`): up to four
  small faces and "Rider A" or "Rider A & 2 others" — the riders in a workout,
  the child at the living-room reader, the player at the piano. Guests show the
  generic face as "Guest". Nothing when nobody is declared.

- **Start progress or last failure, to everyone** (RQ-HOUSE-04): "Starting:
  Turning on TV…", "Started", "Added to its queue", or
  "Den TV didn't turn on, 7:02" with **Try again** beside it — whichever device sent it.
  The technical reason is only logged (`house.start-failure-shown`). The row reads
  `GET /device/:id/start-status` when the view opens (a failure from before
  still shows) and follows `device-start:*` live. A failure stays until a later
  start on that screen succeeds.
- **Started by** (RQ-HOUSE-07): "Started by Kitchen Button 1, 7:02" or
  "Started by Dad's phone, 7:02" while it plays; nothing when the start's
  origin is unknown. The same line shows in the header of that screen's
  controls (its Remote), under the screen's name and what it is doing, while
  something plays. Started by never carries an origin across a change of
  player on the screen (its fleet id and its browser id are two players), and
  says nothing when the current play's origin is unknown. It reads back from
  the item playing now, and a screen's live origin counts only for the item
  that screen is playing.
- **Add only** (RQ-PLAY-10), in the same words as Now Playing: "Queue what
  others send is on: plays from other devices join the queue." with **Turn
  off** — anyone can switch it off from the row (toast "Stopped queueing what
  others send on <screen>"). Test ids keep `house-add-only-*`.
- **Notes** (RQ-STEER-21): a screen that can't show notes itself (a speaker)
  lists its notes on its row — "Paused by Dad's phone ×2 · 7:02" — with **Put
  it back** while that is still possible.
- **Stop** (RQ-STEER-11): where the screen has device control (and is not a
  speaker or a browser), a menu beside Stop offers **Stop and turn the screen
  off** (queue kept, then `/device/:id/off`).
- **(was <old name>)** after a rename.

Beside the heading, **Pause all** / **Stop all** (RQ-STEER-13) act on every device
playing (or, for Stop, paused) — this browser or phone included — through each one's own
session transport. After Pause all, **Resume all (N)** plays exactly the
screens it paused. The same three sit in the handle's house menu (the house
icon on the mini player). The outcome names how many screens were reached and
lists every screen that wasn't ("Not paused: Office (not reachable)"); an
offline screen is not sent anything, and one that doesn't answer within 8 s
counts as not reached. Stop all never ends a game: it says what it left ("Left on: Tetris on
Office TV"), with **Save and stop** beside it. The two house pages below open from the gear.

**Rename or remove devices** (RQ-HOUSE-08): every screen the household named, as one row each:
an icon for its kind (green while it is online), its name, its room and when it
was last seen. A screen that is online has its name in white and heavier; a
silent one is smaller and grey. The rows are grouped by where the screen came from (**Set up in
the house config**, **Added here**, **Browsers using the app**), online screens
first and then the most recently seen; the line under the title counts them and
how many are online. Picking a row opens it in place (one row at a time) with
its actions: **Name and room** for any screen; **Merge into…** folds a duplicate
browser or added screen into its earlier self after a confirmation that names
the routines on both (Undo on the outcome for 10 s, **Unmerge** on the opened
screen afterwards, beside each duplicate it includes); **Remove** first lists
the routines that point at the screen. Beside the list (after it on a phone):
**Add a device** (name, room; with no name yet, the button moves to the name
field), the page's one filled button; **Rooms next to each other** (with two or
more rooms), each room a plain word that opens its **Neighbours** and reads
"Next to …" once it has some (a link is mutual; screens chosen together in
neighbouring rooms get the same drift warning as screens in one room); and three
folds, closed until opened: **Unnamed browsers** (browsers still called "Browser
1a2b3c4d", whether or not they played anything), **Not seen lately** (silent for
30 days) and **Removed** (most recently removed first, each with **Restore**).
An opened fold is one line per screen, newest first: the day (said once per
day), the name and the time. Browsers nobody named that share a day share one
line ("13 unnamed browsers") that opens to show them, each still with its own
actions. An opened fold shows the screens people named (the first ten) and the
three newest days of unnamed browsers; what is older is one more line of the
same shape, "Earlier · 76 unnamed browsers, back to Oct 6" ("12 devices" when
some have names), which opens in place to those lines. One older line is shown
as it is. On a wide screen the count reads on from the title on its line, and
the list is no wider than its names, rooms and times need (640px), so a room
sits near its screen's name. A configured TV or kiosk cannot be merged away.

**What started by itself** (RQ-AUTO-05): recent routine starts, newest first — the day (named
once), the time, which routine, which screen, what, and the outcome ("Played",
"Started, not seen playing", "Failed: Living Room TV did not turn on", "Repeat
ignored", "Replaced by the next start") — with a line counting how they went.
Starts by the same routine on the same screen that follow one another name the
routine and screen once; the rows under it say only what differed. A play
belongs to one start: when several routines start one screen within moments and
the history credits the same play to each, only the last start before it shows
"Played" with its title, and the earlier ones read "Replaced by the next start"
with what they asked for (`ownPlays` in `house/houseCopy.js`). Beside the list
(after it on a phone), **By routine** sums the loaded starts per routine: how
many, on which screen, how many failed or were not seen playing, and one mark
per start, oldest on the left. Above both, **Before they run**: routines pointed
at a screen that is off, unreachable, retired or unknown, or whose last start
failed. Routines flagged for the same reason share one entry: the reason once,
then how many routines and their names ("Living Room TV is off; the routine
will turn it on" / "9 routines: …"); the ones that need attention come first.

**What is on a phone** (`/library/devices/<phone>/kept`, from **Kept on this phone (12)** on a phone's line on Devices; the number shows once the phone has said): the
install in use leads, with whether it is connected, its model and last report,
then **Kept on this phone**: its room ("1.2 GB kept · 4 GB limit · 15 GB free on
phone") and each kept item with its picture, state and **Remove** (the title
opens the item); with nothing kept it says so. Keeps still waiting (with
**Cancel**) and refusals sit above it. **Left by earlier installs** (beside it
on a wide screen) lists what older installs of the app on that phone still
hold, each install on one line with when it was last seen; installs gone for 30
days say so; older installs that hold nothing are counted in one line ("5 more
installs, last seen Dec 16, kept nothing."). A second column (under the rest on
a phone) says how to keep something: **Keeping something on <phone>**, three
numbered steps (choose it from an item's menu; the phone picks it up, at once
when the app is open and within 15 minutes when it is closed; it downloads and
shows here), and **Music and books in the library**, the library's music and
book shelves of the Catalog (`house/PhoneKeepsView.jsx`), each opening on its
own page, then **Browse the catalog**; on a phone
the areas are words on a line or two, and a phone that lists something says
the how-to in two sentences instead of three steps (the list above shows the
rest). While there is nothing to list (the first read, a phone never seen,
nothing kept by any install) the steps move to the head of the main column. A
phone never seen says so in the line under the title, where a seen one says
whether it is connected ("<phone> has not been seen yet. Open the app on the
phone. What it keeps shows here once it checks in."), with **Check again**; the
first read says "Asking home what <phone> keeps…" there, over the shape of what
is kept (`KeptShape`). A first read that fails keeps that space with "Couldn’t
load what <phone> keeps" and **Retry**, and so does one with no answer after five
seconds, a list of devices that could not be read, and a phone that is not in it
(Retry reads that list again). A later one that fails keeps what was known and
says so.

On a window 1280px wide or more the page is a pane beside the house's devices
(`house/KeepsDeviceList.jsx`): the way back to Devices heads a list of every
device in the groups and the order of the Devices page (`fleet/deviceGroups.js`), read from the
fleet the app already holds. The phone being shown is marked; another phone
opens its keeps in the pane; any other device opens its Remote, as its name
does on Devices. The list is read-only (no magnifier, no transport). In the pane a
phone with something to list keeps its two columns (what it holds, then the
how-to and the library areas); with nothing to list the pane is one column:
the status line, the three steps, then the library areas.

## The start page and the household's memory

The start page is **Today**, and says so in its title. It is laid out by job. What each section
is for, and the standard it is held to, is in
[Jobs to be done](#jobs-to-be-done); this section describes the page as built
(`today/TodayView.jsx`). Nothing on
it scrolls sideways: a section is a **short list** of rows with the picture at the start and the
words beside it (`browse/HomeTile.jsx`). A section
shows at most five items (`SECTION_LIMIT`; nine when it is the only section of the page), then **See all
(k)** at the heading's right, k being the items left out, which opens that
section whole on a page of its own. Nothing is ever cut at an edge. A section with nothing to say is absent.
What is on now is not here: **Devices** and the header's sign say it.

**The sections share the width** (`today/Today.scss`, `data-sections`). Beside the menu of a 1440 px window three
sections stand in three columns; at 1100 px Up next has one column and the other two stand under each other
in the second. With one section empty the other two have two columns, and one alone has the whole width: its lead
stands beside its rows, which take two columns when there are more than four. Each section lays itself out by the
width it was given (container queries), so there is no empty side whichever sections there are. On a phone they
follow each other.

**The page draws its sections together** (`today/placement.js`). It shows their shapes, the ones this browser had at
the last visit, until all have answered or 1.5 seconds have passed. Then the ones with something in them take their
places in the order below; one that is still on its way keeps its shape as the last of the page, and one that turns
up later is added at the end. Nothing is ever drawn above what is already there, and the page keeps the columns and
the number of rows it was first drawn with until the next visit: a late section stands below them. A section that is emptied while the
page is open keeps its heading and says so.

The page has **one filled button**: the lead of Up next, which says where it
plays ("Play here", "Play on Living Room TV", "Play on…"). On a phone its words
are not cut to one line: where they do not fit, the sign goes first, then "here",
and a device's name takes a second line; only a name too long for two lines is
cut. Its accessible name stays whole. Every other play is
a plain ▶ at the end of its row. A row's name is in the text tone and its support lines in the
muted one. An item with no picture shows the sign for its kind, never a letter. In order:

1. **Up next** (job 2), absent when empty (`GET
   /suggestions?deviceId=<this device>`, its `carry-on` row, already
   qualified and ranked by the server; see Up next below). A favourite the
   household is partway through is here, not under Favourites. Something with no
   name of its own goes by its show or container; with none of these it is not offered,
   here or in any section, and the next one takes its row. The first item
   is the lead: a still across the top of its column, a poster or a cover beside its words, no larger than that
   takes, with the filled button; up to four rows follow. An episode goes by its show ("Bluey: Keepy Uppy"); a
   track, or an episode without a number, says what it belongs to over its title ("Mega Man · Season 1"). Two
   lines follow the name: how far it is ("S2 E4 · 10 min left", "S1 E6 · Next episode", "Part 2 of 5 · 3 h left"),
   and where and when it was last on ("Den TV, last night"; for a next episode, where the one before it was).
   When devices hold different spots both are said instead ("12 m on Kid's
   tablet", "1 h 20 m on Living Room TV"). Playing a TV episode from here (its
   ▶, a chosen spot, Start over) plays it in its show: the episode first, from
   that spot, then the show's later episodes in order, rolling into the next
   season, here or on a screen (`useContentDispatch`, `showId`). Any item
   verb's Play of an episode the household list holds does the same.
2. **Usual for today** (job 3; `today/OccasionTiles.jsx`): the occasions that are likeliest now, the first first.
   They are habits, so none has a clock time. Each has a cover from its own list, its name, and what it holds. The
   cover of a list to pick from is four of the covers in it in one frame, each whole (`shared/ArtMosaic.jsx`), or the
   first alone when it has fewer than four; with none it is the sign for a list. A
   programme or a watchlist ends in **▶ Play on <its usual device>** and has two lines under its name ("Next: Genesis 12",
   "3 items · 22 min"): "Next" is where it would start, a series heard partway included, and is left out when chance picks it
   (`whole.startsByChance`); a menu
   or a weekly list says its device, then what it holds, and opens ("Living Room TV", "Pick from 17"). Each line is
   one line, cut at its end. A length
   over three hours reads in hours. The rows stand in their places, with names and buttons, as soon as the occasions
   are known. Each fills when its own list answers, so a slow one holds up no other and nothing moves. A list that
   holds nothing says "Nothing in it now", or the notice its answer carries ("This series is archived."), and one that
   could not be read says so, with **Retry**; neither offers a play. A weekly list that comes with a notice (the week was
   skipped, another week's list stands in) is picked from as ever, with the notice in place of "This week's list". A row
   refused because nobody is signed in has **Sign in**, and is read again after it. When the usual device does not
   report, "Not reporting" stands over its name in place of "Play on".
   When no list could be read, or none holds anything, the section says that instead. When its
   device is not among the devices or cannot take it, Play opens the list of devices with the reason on it; pressed
   before the devices or its list are known, it waits for them and then starts there. The occasions of
   the screen films go to, chosen or by habit, come first, also with This browser chosen for the next play.
3. **Something for now** (job 5): today's picks from the household's own
   library (`GET /picks`, technical §2.9a), at most five, chosen once for the
   day (kept across a restart; only what is playing, removed or marked watched
   drops out). "Picked by the app" stands under the heading, and each says what it is and why it is here ("Film · Not
   watched yet", "Album · A favourite, last played 64 days ago", "Film · Added this week"). **Surprise
   me** (a link in words at the heading's right) plays one of them where ▶
   plays, and pressed again plays another.

A failed read keeps its section's place under its heading, with **Retry**.

Opening something to read never pauses or stops what plays here: the bar stays, also after Back.

What the house has (job 4) is in the **Catalog**, and the household's **Favourites** lead
its lists there; neither is on this page. What played (job 6) is under **History** in the menu.

**A section opened whole** (`/library/today/up-next`, `/library/today/for-now`) has a **Today** link back and the
section's name with its count. **Favourites** (`/library/favourites`) is laid out the same, under the Catalog. When its lead is a still, the lead runs across
the top (picture beside its words, the filled button under them) and every
other item is a larger row under it; when it is a cover or a poster, the lead
stands at the start and the rows sit beside it. On a phone the rows always
follow the lead. **Up next** heads its rows by the day each was last on
(**Today**, **Yesterday**, **This week**, **Earlier**; newest day first, the
server's order within a day), and each row says when: the time alone under
Today and Yesterday ("5:31 PM"), else the day or date with it; a next episode
says when the one before ended. The lead keeps the whole line ("Last one Today
5:00 PM"). The lead's cover or
poster is as large as the window's height allows with its button still in
sight (a cover up to 540px wide), and the rows beside it are a size up. On a
phone the lead's ⋯ sits at the end of its title line, in the column the rows'
⋯ share, so the filled button stands alone. The rows under or beside the lead
share one frame at every width ("Covers shown together"), so their pictures
share a column and their words one edge; a long name has three lines before it
is cut.
Something for now keeps Surprise me. A section with nothing in it says
so: Up next and Something for now with one line and **Browse the catalog**;
**Favourites** with a note on how a favourite is made (⋯, Add to favourites)
whose **Browse the catalog** is the page's filled button, and under it two
short lists, **You have been playing** and **Today's picks** (side by side on a
wide screen, half the page each),
each row with **Add** in ▶'s place, so the
page is one step from holding something. On a phone those rows leave out when
they were last on.

With nothing up next, no occasion and no picks, the page says
"Nothing here yet" with **Browse the catalog**. It has no New, "Usually at this time" or Recent row: no job asks the first
two questions, and what played lately is the History page's.

Every item, wherever it appears (start page, Played earlier, search, browse,
details), has the same verbs: Play now, Play next, Play first, Add to queue,
Play on…, Add on…, Details, Add to / Remove from favourites, Mark watched /
unwatched (playable items), and — in Up next, Favourites and the picks —
**Remove from household list**. A removal disappears from every list on every screen and
is undone from its notice for 10 seconds. Playing the item again brings it back; finishing
it on another screen does not bring back the place that was removed. Favourites are shared by the household;
anyone can remove one. Each of these changes reports through the one outcome
system, never a separate toast.

**Saved spots.** Each screen keeps its own place. Playing an item with one saved
spot continues from exactly that spot and the confirmation offers **Start over** (for 15
seconds; it restarts the item from the beginning on that screen); when screens
hold different spots the person chooses ("1 h 20 m on Living Room TV", "12 m on
Kid's tablet", or From the beginning); with no spot it simply starts. A chosen
spot plays from exactly there on this device and on Media screens; a spot saved
before screens kept their own reads "saved earlier". Screens that load by URL
ignore a start position, so a play there makes no "Continuing from" claim. Details show how
far each screen has got when the household lists know the item.

**Played earlier.** A screen's Remote lists what played there earlier, newest
first, with picture, title and time, shuffled and "keep similar things playing"
runs included, each with the full verb set. The ten most recent show; **Show
more** adds twenty at a time. On a phone, while the screen has a queue to
steer, the list waits under one line, **Played earlier**, which opens it
(`peek-history-toggle`); with nothing queued it is open. On a wide screen the list sits under the controls
with the queue beside them; when the screen has no queue it takes the second
column. This device's Now Playing shows the same list only when nothing is
playing and nothing is queued (below).

Local playback reports its progress with this device's identity (every request
carries `X-Dayside-Device`); when a routine or another device started the item,
that origin rides the progress report too, so "started by" and the ledger know.

## Looking and watching

> Library app treats looking and watching as different acts: searching,
> clicking and previewing never commit, and playing on a screen takes one
> deliberate action, aimed at the item and screen it has learned this person
> usually wants.

**Seven intents, and only the last three reach outside this device.** Each is
one deliberate step down from the one above, and Esc or Back always goes up.

| # | Intent | Allowed effects | Gesture |
|---|---|---|---|
| 0 | Aim | sets the destination (sticky) | a pick from the header's destination list (a press on "Plays on …", or Alt+↓ in the search box) |
| 1 | Find | none (remembered picks rank first) | type |
| 2 | Scan | none | ↓ ↑ / hover |
| 3 | Look | opens the info view; remembers the pick | Enter / click / tap a row |
| 4 | Preview | plays here, muted, inside the info view; records nothing, sends nothing | the Preview control in the art |
| 5 | Watch | plays on the destination, wakes it, writes history, teaches | PLAY only (row ▶ or info-view PLAY) |
| 6 | Adjust | the destination's queue | ⋯ Play next / Add to queue ("on X") |
| 7 | Redirect | one-off destination | the Play control's ▾, a right-click or long press on any ▶, or ⋯ Play here / Play on… |

**The destination is said once, in the header.** A press opens a list and
never cycles: a control that changed on each click sent plays to screens
nobody had chosen. Beside the search box,
outside its border, one control reads as a statement: the screen's icon,
**Plays on Office Screen**, a caret (`search/DestinationControl.jsx`, rendered
by `shell/Dock.jsx`). A phone's header has the same control, without a border,
"Plays on" in small words over the name; the full-screen search has it on a
line under the filters. A name too long for its place is cut
with an ellipsis and is whole in the control's accessible name. It names where
every ▶ goes now: an aimed screen, or this page itself, as **This browser** on
a web page and **This phone** in the phone app (`fleet/thisPage.js`, also used by
the aim label, "Line up with this browser" and Move to…; the Mac app is a device of
its own and goes by its device name) (chosen, or
where a browser with nothing stored starts). No device chosen is always this
page (`cast/CastTargetProvider.jsx`), so a row's ▶, which names no device, goes
where the header says or asks (`habits/playsWhereNamed.test.jsx`). What this
browser learned about devices only orders the lists and marks the usual one. A screen that has left the fleet is never shown: once the fleet
has answered without it the aim is let go (`search.destination-stale`), the
control falls back to this page itself and a notice says so once ("Den TV is no
longer among the devices. Things play on This browser now.", `cast/AimNotice.jsx`).
A device removed from the household has left it too. One that still has something
on stays among the devices, marked "removed from your devices", so that it can be
stopped; it is offered no play, and leaves when it stops. While the fleet is loading or unreachable
the aim keeps its name if it is known, else a line's shape while the devices
are read and "Unknown device" after that. ▶, Play, Read and the queue verbs then
ask where (`habits/playDestination.js`, `AIM_UNKNOWN`): no name is made from an
id, and nothing is sent to a device that cannot be named.

**One pick for one device.** The search can be opened for a single device
(`openSearchFor` on the shell's launcher; `search/pickFor.js`). Its box then
starts with **Pick for Den TV** and a ✕; every row's play reads **Play on Den
TV**; the header says **Just this once** over the name and is not a control.
What the device can't take is left out of what is shown, Continue included,
and the last line says so ("Only things to listen to: Kitchen speaker has no
picture."); the query sent is the same. The first thing sent there, from a row
or from a film's or show's page opened from the results, ends it: the search
closes and focus returns to the button that opened it. Something sent elsewhere
from it (⋯ > Play on > Office, Play here, a move) ends it too. So does closing the
search, or going to any other page. ✕ ends it and keeps the words. "Plays on"
is not changed, and the pick teaches no habit. The shell holds the device, in
memory only. Logged as `pick-for.opened` and `pick-for.closed`.

**A game goes to a screen.** A game is a kind of its own (`cast/gameTargets.js`),
known by its id or type, and never a video, a queue item or something that opens
on this page. Its ▶ on a row, a tile or its own page opens one dialog
(`cast/GameSend.jsx` in `actions/ItemDestinationPicker.jsx`), and so does Play on….
The dialog holds the same device list as every other send, with only the screens
that say they run the game's system (`capabilities.games`, `gb:web`). Speakers,
phones, screens that said nothing and this page are not in it, and it goes to one
screen. A game with no copy for screens says so. The aim and the learned screen
name the ▶ only when that screen can run it; otherwise it reads **Play on…**. A
console opens as its list and has no ▶. "Pick for Den TV" keeps games when Den TV
runs them, and says that they are left out when another screen does and this one
does not. What is on a screen is asked about before it is replaced, in its row; when
only the server knows of it, the tray asks with **Replace it**. A refusal, and why a
game did not start, are said in the server's words, whole, on a phone too. **Retry**
is there whenever another try can go better: time is earned, somebody signs in or
approves, the hours begin. It is missing only for somebody else's game and for what
the screen can never do (`cast/refusedSends.js`). A refusal about the player or the
game itself offers no other screen either.

**Whose game.** When the dialog opens it reads the saved games of that title
(`GET emulator/games/:system/:gameId/players`, never from a kept answer) and
`cast/gamePlayers.js` decides:

- The read failed: Retry, and nothing is sent.
- The game cannot save here: "This game keeps no progress here: nothing is
  saved." over the list of screens. It is sent as nobody's.
- It is one person's game and the sender may not start it: it says whose it is.
- There is a saved game, one that cannot be read included, or the game is one
  person's: "Whose game?", with a line for each saved game (whose, when and
  where it was last played, what is kept, and **Open on Den TV now** when the
  station knows that it is), the sender's own first and focused,
  then **New game for…** ("Their saved game is kept.") and **Just play**
  ("Nothing is saved.").
- No saved game: it begins the sender's own, by name.

Then the screens. With a screen already named, by "Pick for" or as the aim, the
heading says it ("Whose game, on Den TV?") and the choice sends the game there.
The screen is fixed by that press: one that comes into the list afterwards is
offered, and nothing goes there until its row is pressed. This holds for every
send from the list (`sendTo` in `cast/useDispatchTargetPicker.js`), and for
several screens at once: a remembered screen that comes back into the open list is
not ticked, and one ticked in this list stays so only if the button named nothing
without it meanwhile. The next list opens with the remembered screens again;
**Another screen…** shows the list instead, except under "Pick for". What that
screen shows is still asked about. What a dialog sends for a pick closes the
search, as a row's own ▶ does. On a phone the search covers the handle, so what did
not start is also said at its foot (`DispatchProgressTray failedOnly`).

**A press always opens the list and never changes anything by itself.** The
whole control is one target; a click, a tap or ↓ on it opens the destination
list, and a second press closes it. **Tab is not captured**: the search box
and the control are ordinary Tab stops, and Tab out of an open list closes it
and moves on. **Alt+↓** in the search box opens the same list
(`DestinationInteractionContext.openList`), and focus returns to the box when
it closes; opened from the control, focus returns to the control. While the
list is open an open search keeps its words and results.

**The destination list** (`search/DestinationList.jsx`, `DestinationMenu`) is
one component, used by the header control, by the ▾ of every Play control and
by the right-click or long press on any ▶. Its rows: the screens that can play
the thing (a film never lists a speaker; this browser and other browser tabs
are not rows), ranked by `fleet/screenRanking.js` — the screen ▶ would use,
then habit weight, then what is on now, then by name — the top three, then
**More (k)** in place. Each row says what the device does and what a play there would do: **On**,
**Off · will wake**, **Not reporting** (one line under the screens then says "You can still play on a device that is not reporting."), **Not sure, last heard 6 min ago**, **Playing <title> · will be replaced** (or "Paused on
…", or "Playing this · will start over" for the item itself). A long title is
cut; what the play does stays whole, on a line of its own when the text is
large. The list is never taller than the room beside its control: a longer one
scrolls. The current
choice carries a ✓. **This browser** (or **This phone**) is always the row after the screens, one
press away. A one-off list starts with **Always play here**: ticked before the pick, the pick
becomes the header's choice too; left alone, it is for this play only. Several devices are
only ever for one play, and the row says so while the tick is on. A one-off list ends with a quieter **Choose several screens…**,
which opens the several-screen picker (`cast/DispatchTargetPicker.jsx`).
While a device is chosen its last line is **Don’t always play on Office TV**, which ends that choice and
plays nothing. The list opens on the current device, or on the first one, never on that line.
Opening the list only reads the fleet store: nothing is woken, powered or
contacted. Logged as `dest.list-opened {current, screens, via, oneOff}` and,
for every change of destination picked from any list, once,
`dest.list-picked {from, to, via, rank, oneOff, contentId}` (`via`: `header`,
`play-control`, `row`, `tile`; `from` is the ticked row, `local` for This
device, `none` when ▶ would ask). The browser logger redelivers events that
were queued while its socket was down (`context.redelivered`), so a change
made during a backend restart still reaches the log store.

**Screens that belong to another app** (a piano lesson tablet, the garage
Fitness kiosk) are configured once, in the media config's
`play_reading.app_screens` (see `__docs/reference/core/configuration.md`),
served to the browser as `appScreens` by `GET /api/v1/media/config` and
marked on fleet devices as `appScreen` (`fleet/appScreens.js`). Every list
keeps them under More (shown on top only while one is the current choice),
the learned destination never lands on one, and an aim at one restored from
storage is let go on the next load (`aim.app-screen-released`), falling back
to This device. Until the app-screen list has answered, a restored aim is held
as unconfirmed: a plain ▶ asks (the list opens) rather than sending, so the
order things load in never decides where a play lands; if the list cannot be
read the aim is kept, since the config is unknowable. Only a person picking
one in this page aims at it.

The choice is **sticky**: kept per browser in localStorage
(`media-app.cast-target`, `cast/aimState.js`) with no expiry; This device is a
choice of its own. A record from before 2026-12-01 that aimed nowhere
(`here: false`, which let a film's ▶ follow a learned screen or ask) is read
once as This device and written back so, so every browser on the build starts
alike (`aim.restored {migrated}`). Start over returns an aimed browser to This
device. A one-off pick of the aimed screen itself plays with the aim's mode. No control aims at several screens (several:
a one-off list › Choose several screens); a stored aim that names several is
still read everywhere ("A + B", before the fleet answers "2 screens").

**A tap is a look.** Tapping a search row, a start-page tile, a browse row or
a Played earlier row opens the item: a playable item's detail page (poster,
facts, summary, how far anyone got, every action), a collection's list. It
never starts playback anywhere. Cameras and single photos are the one tap that
shows something, on this device.

**Each kind opens in its own way.** On this page music and film use the bottom bar and what is read opens in
the reader. A single picture opens large over the whole page (`browse/PictureView.jsx`, `/library/picture/…`):
no player, no bar and no words of playing; Escape, Back and its ✕ close it.

**Open in a new window** appears in the main desktop title menu. See [Library access](../content/library-access.md) for addresses, destinations and remote controls. It opens that one title
in a 16:9 window on this computer (`lib/openWindow.js`), which is neither Play here nor a screen of the house:

| Kind | The window shows |
| --- | --- |
| Film, episode, song, camera | The player fills the window |
| Album, show, playlist | The player, as a list |
| Picture | Art mode, holding that picture |
| Magazine, comic, open book | The reader |
| Game | Windowed emulator with sign-in, metering and supervision when a playable copy exists |
| Sheet music (MusicXML) | The score in Perform |
| A show or episode of the Fitness libraries | The Fitness app |
| Series, console, a book that cannot be opened | Its own Library page |

`lib/openWays.js` holds the rule. Each title has its own window, and opening it again comes back to it. When
the browser blocks the window, the outcome line says so. It is offered only where there is a mouse, and never
in the phone app.

**From search, the detail page lands on its PLAY, and Back comes back.** For a
film already known to play on the usual screen this is type, Enter, Enter — or
type and press the row's ▶. A result opened from the search (Enter on the highlighted row, or a tap) opens
its detail page with the primary Play focused, so a second Enter plays it —
that is the button's own activation; no key handler anywhere plays on a stray
Enter, and an auto-repeating (held) Enter arriving on PLAY is ignored. The nav entry carries `{ contentId, focusPlay: true, from: 'search' }`
(`search/useContentDispatch.js`). Back or Esc from that page returns to the
search exactly as it was: on a wide screen the box takes focus again and its
kept list (`retainQueryOnClose`) reopens with the same words and the same row
highlighted — kept by item id, so a list that reordered still lands on it, and
one that no longer holds it highlights row 1; on a phone the full-screen
search reopens with the same words and the same narrowing — the shell opens
it with `keepScope` (MediaAppShell), so a return is the same search session,
not a new one (`search/useReturnFromSearchDetail.js`, `search.returned`). A
row's ⋯ → Details is the same look on a wide screen: the list closes with its
words kept (the shared combobox's `onMore` or `onAction` returns `'close'`;
Media passes `onAction`, so its Details arrives there), the detail page opens
as `{ contentId, from: 'search' }` (no PLAY focus: it was asked for details),
and Back returns to the list.

**The ▶ is the act; the header says where.** A row's ▶ (search results,
Catalog rows, the phone's search) is an icon, the cast mark when it plays on a
screen and the triangle when it plays here, named for screen readers "Play
<title> on Office Screen" / "Play <title> here"; rows never repeat the
destination in words (a collection under way still reads **Continue S2E7**:
what, not where; rulings of 2026-12-01 and 2026-12-29). On a phone a search row's ▶
is a 44 px target both ways; a title's row in Catalog draws none on touch. A tile carries a small filled disc on its art with the same
name. The detail page and Catalog headers have one Play control (below). A
right-click or a 500 ms press on any ▶ or disc (Continue rows included) opens the destination list for
that one play (`search/PlayChoice.jsx`, `usePressChoose`, built from the
tile disc's gesture); a pick plays it there and the remembered destination
stays. Not offered while the item is already on a screen (the ▶ is then that
screen's pause) or while its start is in flight. When ▶ would ask, a plain
click opens the list too. A right-click anywhere else on a title opens its own menu at the pointer
("Every title has its menu where it is drawn", below); with Shift the browser shows its own. Where it goes (`habits/playDestination.js`):

1. the aim, when a screen is aimed; while it is not among the devices read, or
   when it cannot take the thing, it asks (Add and Play Next too), and the list
   says why: "Kitchen Speaker can’t show video". Nothing is sent and the aim stays.
   A speaker or the phone app takes sound only, unless the device itself says that
   it shows a picture or pages: its own word outweighs the type it was set up as.
   A playlist counts as what its source says is in it (`playlistType`); a list of
   unknown kind is sent as it is;
2. otherwise **This device**, when that is the choice (`here`, and where a new
   browser starts);
3. otherwise the screen this browser last played that kind of thing on (films
   and episodes are one kind, music and audiobooks another), if that screen is
   still in the house, can play it, and is not another app's screen;
4. otherwise a film asks (the list opens) and anything else plays here.

**The verb and the unit come from the kind of thing** (`browser/shared/itemVerbs.js`, one
table for every surface, held by `itemVerbs.surfaces.test.js`; the files still to switch are
listed there): a film, a show, music, a talk or a game is **Play**ed, and goes on
with **Resume**; an audiobook, a podcast, poems and scripture are **Listen**ed to and go on
with **Continue**; radio is listened to and has no place to go on from; a magazine, a comic or an ebook is **Read**, then **Continue reading**; photos
are **View**ed here and **Show**n on a screen. A row that came without its type goes by a
source that holds one kind of thing (Komga is read); one nobody can name is played, and no
place is said. A tile on Today says Resume (or Continue) exactly when its press goes on from a place
(`goesOn` in `household/householdModel.js`); a next episode is played.
How far one is comes from the same table (`progressLine`): "44 min left", "Part 3 of 8 · 6 h
3 min left", "Page 41 of 212"; a game and photos have none. A book whose part is not known
yet leaves its line empty until the household's lists have answered.

The ⋯ menus' Play Now carry the same words, and offer **Play here** when the
▶ goes elsewhere. Shuffle and the queue verbs (Play next, Play first, Add to
queue) follow the same destination — after "Play on Office Screen", Play next
belongs in that screen's queue — and say so where they are not in a menu
headed by it ("Shuffle on Office Screen", the detail page's "Play Next, Play
First and Add to Queue go to Office Screen").

**What the app learns** (`habits/mediaHabits.js`, localStorage
`media-app.habits`, this browser only). Two things, both from deliberate acts
only — typing, scrolling and looking at a detail page write nothing:

- *Picks.* Opening or playing a result remembers it (and enough of its row to
  draw it) against the words in the box. The next search for those words (or
  while they are still being typed, from three letters; or words that extend
  them) shows that item in row 1 at once — before any source answers, in the
  catalog-wide scope — and swaps in the real row in place when it arrives, so
  nothing shifts under the pointer (a search that settles without the item,
  say it left the library, drops the placeholder); everything else follows in
  the order it came. Queue verbs in the ⋯ menus name the screen too ("Add to
  Queue on Office Screen") when it is not here. Picks fade by half every 30 days; the more often and more lately an
  item was picked, the higher it sits. Enter picks from the list as shown.
- *Screens.* Each deliberate play of a film — its ▶, a pick from a one-off list, a
  move of local playback — counts for the screen it went to, and the counts
  fade like picks. The strongest names the ▶, so one "Play here" does not
  undo a habit, while a new habit takes over within a few plays. Showing a
  camera here teaches nothing.

**Play on… only offers what can play it.** Sound-only devices (speakers,
headphones, the phone app: `isAudioOnlyDevice()` in `habits/playDestination.js`)
are never among the screens. They sit in their own **Speakers and headphones
(N)** section after the screens, collapsed by default (the header is a button
with `aria-expanded`). It opens by itself when one of its devices is chosen,
aimed, asking, or the Usual one for the item. For music, talks and unknown
kinds its rows are ordinary tappable rows. For a film or episode the section is
still listed but every row is disabled (`aria-disabled`, tap does nothing) with
the line "Sound only: plays music, not films", because there is no path for
only a film's sound. Toggling it logs `picker.speakers-toggled` (debug).
`canPlayOn()` remains the can-it-play rule for the learned and header
destinations. A display listed for the house view only (`fleet: true` with no
`content_control`, e.g. a gym screen whose page has no receiver) is never
listed at all. Each device also tells the household what it takes
(`capabilities` in the screen list). One that says it shows pages, and says
nothing of playing, is offered for something to read and never for films or
music, in every list and by habit. One that has said nothing is still offered.
A learned screen is not checked for being awake: sending wakes
it, as a send to the aim always has. The list is ranked — the screen ▶ would
use first, then the screens this browser uses for that kind of thing, then
what is on now, then by name — and shows three before **More (k)** (see
[Long lists](#long-lists)); its send button stays on screen at the bottom of
the sheet.

**Preview is a look at the film, never a play.** On the info view a neutral
**Preview** control (film glyph, no fill, no ▶) plays the film muted on this
device inside the art (`browse/InfoPreview.jsx`). It exists only for
direct-play video files, through the plain progressive proxy URL; an item that
would need a transcode gets no Preview control at all. It goes through no
session, Player, dispatch or `play/log`: no queue or session change, no wake,
no resume, watched, Carry on, Recent or habit. Every send on the page (PLAY,
Play here, Play on…, queue verbs) stops it first, and Back stops it. Logs
`preview.started|stopped {contentId, seconds}` and `preview.failed`.

**The app prepares while you look, and starts at once on PLAY.** About 400 ms
after the info view opens on a screen destination, the app asks the server to
warm what it can (`cast/usePrepareStart.js`, `POST api/v1/device/:id/prepare`):
the queue and the Plex playback decision only. It never starts a transcoder and
never powers, wakes or commands the screen. The server keeps that decision for
two minutes against the screen and the item, and PLAY on that screen reuses it:
the start skips the queue and the decision and only starts the transcoder
(server log `play.prepared-reused {deviceId, contentId, savedMs}`). On PLAY the
item reads "Starting on <screen>" immediately, the list stays, and the bar at
the bottom follows the start — Starting → Playing, or why it did not start
with Retry and Play here (below).

### After PLAY: one bar, honest states (2026-11-26 addendum)

Eight patterns adopted from JellyBox, all inside the taxonomy above (none lets
a look reach outside this device):

1. **One bar follows the play.** After PLAY to a screen the handle at the
   bottom reads **▶ <title> · <screen>** at once: **Starting on <screen>…**
   (with the wake step, a spinner, Undo and Stop) while it wakes and loads,
   then **Playing** / **Paused** with pause, next and stop bound to that
   screen's own session controller — the same one its Remote uses. Tapping the
   title opens the Remote. The start is the outcome record the tray used to
   show; the tray now leaves that one record to the bar (and still announces
   it). This device's own playback keeps its own bar (`shell/MiniPlayer.jsx`);
   the screen's half is `shell/ScreenHandle.jsx`, its state rules
   `shell/screenHandleModel.js` (`pickHandlePlay`, `handlePlayView`). Once a
   screen that had reported goes idle, the start is over and the bar falls
   back to the screen last steered (STEER.1a).
2. **Picker states.** Play on… rows read **Off** (a tap still sends: waking
   it is the send), **Waking up…** or **Starting <title>…** with a spinner
   while a start is in flight there (disabled, its status line says why),
   **✓ Playing this** (disabled: Start over lives on the info view), else the
   plain status. The screen ▶ is aimed at shows its volume inline as **− 40 % +**
   in steps of 5 while it plays — never a slider (`castCopy.pickerRowState`).
3. **Specific failure, with a way out.** A start that fails says which screen
   and why — **Office Screen didn't start · The TV did not turn on**, **Office
   Screen may not have started** (no confirmation), **Office Screen is now
   playing Bluey** (another session took the screen) — with **Retry**, **Play
   here** and dismiss, on the same bar (`castCopy.failureReason`).
4. **Search pending placeholders.** Until the words typed are the words
   searched (debounce, a stream not yet started), the results list shows
   skeleton rows — desktop dropdown and phone sheet alike — and never "No
   results" for words nobody has searched (`useContentCombobox.searchSettled`,
   `SearchSkeletonRows`).
   A list opened from a row in the dropdown waits the same way. The phone sheet
   waits in its own result rows. When a search, or a source of it, fails with
   nothing found, a line says so and offers it again, and the rows keep their
   room, in both. Results are shown as soon as they are found; the leading rows
   go above them when they come, at most three seconds later, but only while
   nobody has taken hold of the list. From the first press, wheel, touch scroll or
   arrow key on it (a mouse that only crosses it takes no hold) the rows in sight
   stay where they are until the next search, and what comes later stands right
   under them, under **More results**, never behind **Show all**
   (`combobox/useHeldRows.js`). A press opens the row that was there when it began.
   It does nothing on a row that took that place less than 400 ms before; a row
   that did not move, the first list of a new search, and Enter work at once.
   The line that says sources are still answering keeps its
   place when it is done, and a failure line stands after the rows, not above them.
   While the devices are read, the header's "Plays on" holds the name of a
   remembered or usual device in a line's shape, and says "Reading which device
   this plays on" to a screen reader. When they can't be read, or take more than
   five seconds, a remembered device reads "Unknown device".
5. **Already playing is shown.** An item that is playing or paused on a screen
   right now reads **On <screen>** — in its search or Catalog row's line, on its
   tile, on its info view — and offers **Pause** (or **Resume**) there and
   **Open <screen>** (⋯ on rows and tiles, a button on the info view), never a
   fresh ▶. The info view's PLAY becomes the explicit **Start over on
   <screen>** (restart there). A game takes no pause. On a tile or a row its one
   button is **Open**, to the screen's page (`wordsOn` and `press` in
   `fleet/usePlayingOn.js`); its info view offers what the game itself says ends
   it (**Save and stop**), while that game is the one on there, beside **Open
   <screen>**. No remote draws Pause for a game, also before its screen has told
   what it takes.
6. **Only the pressed control spins.** The row ▶, tile disc and info-view PLAY
   of the item being started spin (and take no second press; PLAY beside its words) while that
   start is in flight; nothing else on the page waits
   (`useStartingOn().isStarting`).
7. **One menu table.** Every item menu — a search or Catalog row's ⋯, the ⋯ on a
   tile, Played earlier or a Now-on card, the info view's **More ⋯**, and Move
   to… — takes its entries and words from `actions/itemMenuTable.js`, keyed by
   item kind (leaf, collection, still) × surface (row, tile, title, detail). The words
   are **Play Now, Play here, Shuffle, Play Next, Play First, Add to Queue, Play
   on… / Show on…, Add on…, Open in a new window, Show briefly on…, Open detail, Quality…, More**, the
   household verbs, and Move to…'s **This browser** / **This phone**. A row or tile ⋯ shows four
   of them first, the rest behind its More (see [Long lists](#long-lists)); the
   info view's More ⋯ is its own surface and is not split again.
   Each of the four first entries carries a mark beside its words
   (`household/ItemMenu.jsx`), on two shared edges. Beside a pointer the ⋯
   opens a dropdown at the control, headed by the item's name; its first entry
   (what the row's ▶ does) is the one strong line and the other three step
   back to grey. When More opens the rest the dropdown is placed again, so it
   never runs past the window.
   On a phone (under 768px) it opens the shared bottom `Sheet`, titled
   with the item's name, over a page set well back: the first entry (Play Now,
   or Continue) is the sheet's one filled button across its width, the other
   three are plain rows 44px tall, and **More (k)** opens the rest in the
   sheet, below a hairline. A pick closes the sheet and returns focus to the ⋯.
   **Behind More the entries stand in groups, not in one more run of equal
   rows** (`ItemMenu.groupMoreEntries`): **Play** (Play here, Shuffle, Open
   <screen>, Open in a new window), **Queue** (Play First, Add on…), **This item** (Quality…, Open
   detail, Keep on Phone) and **Household** (favourites, watched marks, Remove
   from household list), each under its small label, a group with nothing in
   it left out. In the phone's sheet each entry of a group is a row like
   those above it, its mark and its words, one to a line and 44px tall (plain
   words two to a line read as careless there: 0.24 to 0.26 against a limit
   of 0.15). In the dropdown the entries of a group are plain words with no
   mark, two to a line, words longer than twenty letters taking the whole
   line (rows with marks read there as a grid of cards). The editions a tile stands for are a group
   of their own after This item ("3 editions": Open edition 1, …). The
   table's dividers are not drawn there: the labels part the groups. The
   entries, their test ids (`<id>-verb-<kind>`, `<id>-edition-<n>`; the groups
   are `<id>-group-<key>`) and what each does are the same in both forms, and
   the same as before the groups.
8. **Every title has its menu where it is drawn** (`household/TitleMenu.jsx`,
   surface `title`): a right-click, a press and hold on touch (half a second
   without moving), or the menu key or Shift+F10 on the focused title. It is
   the ⋯ menu, opened at the pointer; under 768px it is the sheet.
   - First comes the title's own verb at the chosen destination, by name:
     **Play on Den TV**, **Read on Den TV**, **Show on Den TV**. One press
     does it and the page stays. Then **Play here** and **Play on…**, then
     Play Next, Add to Queue and **More**, which also holds **Open in a new
     window**. With nowhere chosen, **Play on…**
     stands first. A game has what its page has: the one way to a screen, and
     a window of its own.
   - A destination that does not report has **Not reporting** beside the
     first entry.
   - One listener serves the whole Library. A cover drawn by `CoverArt` has
     the menu by itself; a row that is pressable beyond its picture spreads
     `titleProps(item)` (`household/titleAt.js`). An element that holds
     several titles answers only on one of them.
     A cover alone on its page answers for itself, so the text around it keeps
     the browser's menu.
     `media-title-menu.runtime.test.mjs` walks the pages and names each cover
     or row without it.
   - A click still opens the page, and the release after a hold is not a
     click. A ▶ keeps its own destination list. With Shift held, and in a
     text field, the browser's own menu opens. Escape gives the focus back to
     the title.

**The info view's actions (owner ruling 2026-11-26).** Under the art, facts
and description, and under the **On <screen> · Playing** status line with
Pause / Open (item 5, status rather than an action), row 1 is exactly
(consolidated 2026-12-01):

- the **Play control**, one filled split button. Its main part plays where it
  says: **▶ Play on <dest>**, **Play here**, **Resume on <dest> · 42:10**,
  **Continue S3E7 on <dest>**, or **Start over on <screen>** when the item is
  already on that screen; it takes focus when the view was opened with Enter
  from search, so a second Enter plays. When ▶ would ask it reads **Play on…**
  and opens the list. The words are one line and a long device name ends in an
  ellipsis. The saved time is whole; on a phone it is read out and not drawn, since the time left stands right above.
  A chosen device that does not report has **Not reporting** in a small line under the words, drawn in the height
  the button already has: the device's answer comes after the button is drawn, and nothing under it moves. It can
  still be played on. A device is said not to report after two minutes without a report, or when it was never heard;
  one that is only a report or two late is not, and a read of what it is used for that was lost or refused changes
  nothing (`fleet/fleetStatus.js` `notReporting`). A phone is not said to have its app closed for a late report.
  The button holds two lines at most. Its **▾** (a 44 px part joined to it, "Choose where to
  play <title>"; ↓ opens it too) opens the destination list for this one play,
  with This device and Choose several screens… in it. There are no separate
  Play here and Play on… buttons;
- on a container (playlist, album, show, season, collection), a **Shuffle**
  switch beside the Play control (`browse/containerShuffle.js`). It is
  remembered per container in this browser (localStorage
  `media-app.container-shuffle`), off by default. On, the Play control's main
  part and its ▾ both play the container shuffled (the `shuffle` item action)
  and the main part says so (**Shuffle on Office Screen**, **Shuffle here**);
  a row ▶ inside the page is unaffected. Logged as `browse.shuffle-toggled
  {contentId, on}`;
- **More ⋯**, a menu holding everything else, grouped: the queue (**Shuffle**
  for a collection, **Play Next / Play First / Add to Queue**, each named "on
  <screen>" when they go to one, then **Add on…**) · **Show briefly on…** ·
  **Quality…** (films and episodes) · **Add to / Remove from favourites**,
  **Mark watched / unwatched** (playable items). Pressing and holding Play
  Next there still offers **At the very front**.

There is no separate caption saying where the queue verbs go: their own words
say it. Tab goes PLAY, its ▾, More; Esc closes More's menu and returns
focus to More without leaving the info view. Opening More is a look — a
running Preview keeps playing until a verb is picked; a pick from the ▾ list
stops it. On a phone the Play control takes its own full-width line (normal
height) and More follows.
8. **Space = play/pause the current session**: the aimed screen's while it
   plays or is paused, else this device's. A game there is passed
   over: it takes no pause. It never starts anything, and it
   leaves Space alone in a text field, the search box, and on any control
   Space activates itself (a button, a menu item) (`shell/useSpaceToggle.js`).

**A send to a speaker** (a playback-hub speaker, `speaker-<colour>`, such as
the upstairs bulb) goes to the hub's play command, not through a screen's
wake and load ([technical §2.3](media-app-technical.md#get-apiv1deviceidload)).
The backend answers as soon as the hub takes it, but a speaker that is off can
take 12–60 s to page, switch its light on and start, so the same bar reads
**Starting on <speaker>…** (no wake step named) until that speaker
plays what was sent, then its session as for a screen. The song it played before
does not count, nor does that list going on to its next (`isAnotherPlay`,
`shared/contracts/media/hubSpeaker.mjs`, the same rule as the server's watch). Not playing within 120 s, it
reads **Didn't connect**, with Retry and Play here; nothing retries on its own,
and the speaker playing later clears it. For a list of unknown kind its queue is
read once the hub has taken it; with nothing in it that a speaker can play the bar
says so at once: **Nothing in <list> could be played on <speaker>**. A refusal reads **<speaker> didn't start · <why>**,
in the hub's own sentence when it sends one, else plain words for its reason
(**The speaker is busy with another request**, **The playback hub doesn't know
this speaker**, **This can't play on a speaker** for anything but a Plex item,
**The playback hub is not set up**); never a reason code. A hub that does not
answer in time is not a refusal: the bar reads Starting on… and the speaker's
own state decides. A speaker reports
the track it plays, not the playlist sent, so it is never read as "now playing
something else". The tray, when the bar is not showing it, says the same
(`cast/speakerStart.js`, log `outcome.speaker-resolved`). The 60 s count starts
when the start entered "sent", stored once.

**A move onto a speaker** (Move to… or Play on… from this device's own
playback, an `adopt` dispatch to `speaker-<colour>`) plays the session's queue
on the hub: the current item's container as the content, the current item as where to start, with its spot and repeat, and shuffled when the session was.
A hub that does not list the `start` feature (`SendHubCommand` `supports.start`)
would restart the container from track 1, so the move is refused with **A speaker
can't take over a session: send it something to play** (`no-handoff`). Only a session that
plays one whole album or playlist from Plex can move: every queue item from the
current item's container, more than one item. A queue built from search, a mix
of albums, or a single song started from an album page (moving it would play
the whole album) is refused with **A speaker can only take over an album or
playlist from Plex: send it something to play** (`handoff-unsupported`).

Known limit: a speaker already playing something when the play is sent
confirms at once (any playing state counts, because the hub reports the track,
not the playlist sent).

Logs: `screen-handle.play-state` (`status` starting / playing / paused / failed
/ preempted / ended, with the outcome `phase`), `screen-handle.retry`,
`screen-handle.play-here`, `picker.volume-step` / `picker.volume-failed`,
`playing-on.command` / `playing-on.failed` (pause, play, toggle, startOver, open),
`fleet.command-failed` (a Devices card's Pause / Resume / Stop; its words come
from the intent), `shortcut.space-toggle` / `shortcut.space-toggle-failed`.

### Long lists

One rule for every long list (spec addendum 2026-11-26 (b)): the top few,
ranked by what this browser actually uses, then one **More (k)** that opens
the rest in place (a menu opens them in the same dropdown, or on a phone the
same sheet, below a divider).
What is active, selected or current is always in the top part; a row once
shown stays while the surface is open; a More that would hide one row shows it
instead; once opened it stays open until the surface closes. Enter or Space
on More opens it and moves focus to the first new row. One shared component
(`lib/ui/TopMore.jsx`, `splitTopMore`), never a per-surface copy.

| Surface | Shown first | Under More |
|---|---|---|
| Play on… / Add on… picker, Fling, Move to…, Send elsewhere | 3 screens (Move to… also This browser / This phone) | the rest; asleep screens and browser tabs fall here first |
| Destination list (header control, a Play control's ▾, a ▶'s right-click) | 3 screens and the current one, then This device (and Choose several screens… for a one-off play) | the rest, and always another app's screen |
| Remote's Switch screen | every screen with something on, plus 3 | the rest |
| Search results (search box, full-screen search) | 8 (habit-ranked), then **Show all N** | the rest of the results |
| Queue panel | the current item and the next 5 | earlier and later items; opened, the whole queue in play order |
| Subtitles / Audio | Off, the current track and 3 in the languages chosen last | the other tracks |
| Item ⋯ menu (search and Catalog rows, tiles, Played earlier, Now-on cards) | Play Now (or Continue <part>), Play on… / Show on…, Play Next, Add to Queue — always these | every other verb, with its dividers (`splitItemMenu`) |
| A title's menu at the pointer (right-click, hold, menu key) | Play on <screen>, Play here, Play on…, Play Next, Add to Queue | the same rest |
| Played earlier | the 10 most recent | **Show more**, 20 at a time |
| Routine runs | the 10 most recent | older runs |
| Devices page | every device | nothing; Stopped partway shows three cards at most, together with what plays |
| Today's sections (Up next, Something for now) | the lead and four rows (eight when it is the only section), never a cut item | **See all (k)**, which opens the section whole on a page of its own (`TodayView`); nothing scrolls sideways |

Screens rank (`fleet/screenRanking.js`): the screen ▶ would use (aim or
learned), then habit weight (`habits/mediaHabits.js` `screensFor(kind)`, every
remembered choice with its faded weight; a screen in several choices sums
them), then what is on now (the Devices page's order, `liveRank`), then by
name. Browser tabs rank after every screen and take a top place only when
used before or chosen. A habit keeps an asleep usual screen on top. Lists are
kind-filtered: a film never lists a speaker. Track languages are a small
per-browser memory (`media-app.track-languages`, `shell/trackLanguages.js`,
written only when a track is chosen). The combobox's "Show all N" is a row of
its keyboard model: Arrow onto it and Enter opens the rest with the highlight
on the first new result.

Not collapsed: browse rows (natural order, paged), the Catalog's shelves, scope chips, rooms and short
fixed menus.

Logs: `list.more-expanded` `{ surface, shown, hidden }` (surface `play-on`,
`fling`, `move-to`, `send-elsewhere`, `aim`, `peek-switch`, `search`,
`search-mode`, `devices-play-search`, `queue`, `subtitles`, `audio-tracks`,
`played-earlier`, `routine-runs`, `devices`, `row-menu`, `item-menu`); the
start page's See all logs `home.see-all` `{ section, shown, hidden }`.

Logs: `item.opened` (a tap that looked),
`search.returned` (Back to the search), `dest.list-opened`, `dest.list-picked`,
`play.prepared`, `play.prepare-unavailable`, `preview.*`, `play.sent` (where a ▶ went and
whether the aim, learning or a one-off choice decided it), `habit.pick-recorded`,
`habit.screen-recorded`, `habit.results-ranked` (debug).

## Finding and starting things

- **Collections carry an inline play** (FIND.8b/AC2). A collection result (show,
  season, album, playlist) shows **Play**, or **Continue S2E7** when the
  household has that show under way (an unfinished episode, or the episode
  after the last finished one). Continue plays that episode, Play plays the
  whole collection as a queue — both where the row's ▶ says (Looking and
  watching). A collection tap still opens it.
- **Cameras and single photos** (FIND.8b/AC3) are the one tap that shows
  something: a tap shows them on this device (a camera in the player, a photo large over the page), and the second action reads
  **Show on…** (instead of Play on…) to send them to another screen.
- **Starting on…** (PLAY.1a/AC5). While an item's start on a screen is in
  flight (sent, not yet confirmed playing), the item itself reads **Starting
  on Living Room TV…** — in the result row, the start-page tile and the
  detail page — and a second tap does not send it again.
- **Play next, held** (PLAY.5a/AC3). Pressing and holding **Play next** (about
  half a second; a held Enter or Space works too) offers **At the very
  front**, which queues the item ahead of the other "next" items. Releasing a
  hold does not also run Play next. Play first remains in the menus.
- **An id for a source that does not exist** (`plex-main:12345`) settles within
  a second to "No results": the search names the unknown source instead of
  asking every library for the literal text.
- **A pasted video link** (both search surfaces: the phone's full-screen search and
  the dock's box). Words holding an http(s) URL, or exactly one 11-character video
  id, also ask the share router what the link is (`GET /api/v1/share/preview`;
  a bare id is asked as `https://youtu.be/<id>`), 350 ms after the last keystroke,
  aborted when the words change. A video it can describe gets ONE row above the results, from the same shared result row: its
  thumbnail, title, and channel · length. Its ▶
  names a screen (the aimed or learned screen for videos when a share reaches it,
  else the share default) and plays the link there AS A SHARE
  (`POST /api/v1/share/link`): the screen shows the share intro, the fetch, the
  failover to streaming, newest wins. ⋯ lists **Play on <screen>** for every screen
  a share target names (`GET /api/v1/share/targets` gives each target's household
  `device`; a screen with no share target is not offered). A tap on the row opens
  that list (looking, never playing). There is no Play here and no phone: the
  phone's own share sheet is the way to play a link on the phone. The row says
  **Sending to Office…**, **Sent to Office** or **Couldn’t play on Office**, and a
  play teaches the habits store that screen for videos. Ordinary words are
  unaffected: the server's "no preview" (404, or title, channel and length all
  null, as an 11-letter word gets) shows nothing extra, and normal search runs
  alongside. Logs carry the link's host or the bare id, never the link
  (`search-link`: `search.link.previewed | preview-failed | targets-failed | play |
  played | play-failed`). Code: `__app_modules/media/media-library/browser/search/link/`.
  Details: `__docs/reference/core/share.md` ("Played from Media's search").

## Catalog pages: headers and navigation (2026-11-27)

Legacy links under `files/audio/readalong/...` or `files/video/readalong/...` are
canonicalized to the readalong catalog before Catalog loads them. This preserves
the `readalong:` content id and its text renderer; ordinary `files/...` paths
remain generic filesystem media.

- **The Catalog lists everything the house has** (`catalog/CatalogView.jsx`,
  `/library/catalog`): under "Everything we have" a heading per kind with its shelves, in
  the order and by the names of `GET /api/v1/library` ([library.md](library.md)). A row is a
  sign, the name and the count, every count ending on one edge; a shelf whose size is not known
  has no number. The headings fill two columns from 900 px and follow one another below that.
  A row opens the shelf's page, or what the shelf `opens`. **Favourites** is the first row of the
  household's own lists, which have a heading ("Your lists") even when it made none. The last line,
  **Other sources**, leads to the sources no shelf names. Back returns to the row that was pressed.
- **A shelf is a page of its own** (`/library/catalog/movies`, read from
  `GET /api/v1/library/shelf/<key>` 200 rows at a time at most): its title, Play for the one
  source it is made of (none for several, for the household's lists, or for something to read),
  its panels as a row of tabs with their counts, then the rows in the server's order. The panel
  that lists one whole library has its latest arrivals and its letters. What is opened from it
  has "Catalog / Movies" as its trail. A key nobody has is the "That isn't in the Library" page.
- **Other sources is a page of its own** (`/library/catalog/source/sources`;
  `shelfModel.OTHER_SOURCES_PATH`, a path no source goes by), under
  Catalog, titled "Other sources" with how many there are. It reads the list of
  sources and leaves the featured source out. It is one table in bands by what a
  source is for (`shelfModel.groupSources`): **Watch and listen** (Live TV),
  **Sing and read**, **Pictures**, **Games and apps**, and
  **More** for a source the list does not know. A row is the source's icon,
  name, count ("704 channels", "3 folders") and first titles. A source small
  enough that its first page is all of it (`shelfModel.wholeShelf`: Sing-along's
  three folders) has those folders in place of the titles, each a link
  straight to that folder (`browse-first-<id>`; the breadcrumb then goes
  through the source). On a phone a source is words, as a library is: its
  name and its count over its first titles, with no icon; a small source's
  folders are that line of titles (they are the first thing on its own
  page). A source whose list could not be read keeps its row, which says
  "Couldn’t read this shelf". A source with nothing in it is not
  a row: they end the page as one sentence, **Connected, nothing listed:**
  and their names, each still a link to its page (on a phone the words are
  the last band's name, with the names as a short paragraph under it).
  Nothing on this page folds.
- **A source's own page** (Sing-along, Books, Live TV, Movies & TV) has
  its title and count, then the header's row of controls for the whole
  source (`BrowseHeader` with `titled={false}`): Play, Shuffle and More, the
  same row a library's page has. The source is the row the page was opened
  from, else its row in the list of sources. A source with nothing in it has no
  such row.
- **A source whose rows are all libraries** (Movies & TV) lists them the same
  way, a band per kind in two columns on a wide screen, under
  its own title and count ("22 libraries"), its row of controls and one rule
  the width of the page. The featured source's page ends with an
  **Other sources** line that names the ones that hold something.
- **An index row is a line of a table**: the shelf's name, its count (a bare
  "3,656" for a library, "704 channels" or "3 folders" for a source), then its
  first three titles. Names share one edge, counts the next, and the titles
  run on from there. A library's line holds as many
  whole titles as it has room for (one that does not fit is left out with
  its comma; the full line is the row's tooltip). The count and the titles come from one small read per
  shelf (`GET /api/v1/list/<path>?take=3`, six at a time, kept five minutes:
  `browse/shelfSummaries.js`); a row shows without them until they arrive. A
  library row has no picture or icon; a source row leads with its icon, unboxed.
  An index row has no chevron. On a phone a library is its name and its count
  (no titles; the lead keeps its line of titles); a source keeps its titles
  under its name.
- **One library leads each kind** (`shelfModel.groupLibraries`): the general
  one ("Movies" among the film libraries, "TV Shows" among the series, "Music"
  among the audio; without a library by such a name, the first in the server's
  order). It is the kind's first row: a larger name with its count beside it
  (at the row's end on a phone) over a line of its first titles. It has no
  pictures: a strip of first posters read as a grid of cards and told a person
  nothing the titles do not. The other libraries follow in the server's
  order.
- **An index row's ▶ and ⋮ wait for the pointer.** With a mouse or a keyboard
  they lie over the row's end and show when the row is pointed at or holds
  focus. On touch an index row has neither: a library's page and a source's
  page each open with Play, Shuffle and More for the whole shelf.
- **What is known by its cover is a grid of covers; what is looked for by name is a list**
  (`browse/coverGrid.js`). Films, series, books, comics, magazines, audiobooks, albums and
  collections are a grid when most rows of the first page are of such a kind and have a picture:
  - One frame for the whole grid (tall, wide or square: the commonest shape), each picture whole in it. The columns follow
    the room the grid has (container queries in `browse/Browse.scss`), covers from 128px wide, up to
    14 across; three across on a phone, two for wide pictures. At 1440 by 900 a library of films has 16 in sight.
  - Under a cover: its name (two lines at most) and one line that tells it from its neighbours: who made an album or a
    book, the year, the length. The kind is left out (`coverLine`). ▶ and ⋮ lie on the cover and show when it is
    pointed at or holds focus; with touch the ⋮ is always there, and its menu begins with Play.
  - Playlists, artists, genres, songs and folders whose rows say nothing but their name and facts are a list in as
    many columns as fit. Rows with a sentence about them (episodes) are one column, as below.
- **A long shelf scrolls like a short one** (`browse/LongRows.jsx`). Over 150 rows, only those within a window and a
  half of the view are drawn in full; the others keep their height and their name. The row that has focus, and the row
  the page was opened at, stay drawn. More rows are read before the end is in sight.
- **A row of a list** (a season's
  episodes, an album's tracks, a folder's hymns; `BrowseView.renderRow`,
  styles in `browse/Browse.scss`) is the item's picture in the
  frame its list shares (a list of
  several shapes has square ones), its name, and under it one dimmer line: its facts and, wider than a phone, what it is
  about, running on and cut at the row's end (`aboutLine`). Names share one
  edge. A watched item's name steps back to grey. Rows have no chevron: every
  row opens on a tap, a container as its page and an item as its info view.
  - **Rows that would all show one picture lead with their number**
    (`numberedList`: an album's tracks, a hymnbook's hymns). The header shows
    the picture once. Such a row is one line: number, name, length, and a
    note of what is particular to it (an artist who is not the album's,
    "Watched", "2 min left"); the kind and the album artist are said by the
    page. A numbered list that is all on its first page (50 rows or fewer) is
    two columns from 1200px, read down the first and then the second.
  - **A handful of pictured rows is larger** (`fewRows`: six or fewer, and not a grid: a
    show's seasons): a bigger picture, a larger name, the facts, and two
    lines of what it is about.
  - **A library's page opens with Recently added** (`shelfModel.recentPathOf`:
    `GET /api/v1/list/plex/library/sections/<n>/recentlyAdded?take=14`, read
    and kept like a shelf summary): one row of covers, or six names in a list,
    then **All (k)** over the whole library in the server's order. Curated
    before alphabetical. A library with nothing recent has no such lead.
  - **The row's ▶ and ⋮ are marks without a box.** With a pointer they lie
    over the row's end and show when the row is pointed at or holds focus. On
    touch a list does not draw them until one of them holds focus (a television's remote control
    moves focus and points at nothing): a mark on every row of a page read as a column
    of buttons. A tap opens the item, whose page has Play and every verb, and
    **pressing and holding a row opens its menu** (`household/TitleMenu.jsx`,
    as on every title). The ⋮ stays in the page at the row's end for a
    screen reader. An item that is on a screen keeps
    its "On <screen>" control with its pause in view.
  - **From 1200px with a pointer the listing has a second column, a look at
    one row** (`browse/BrowseLook.jsx`): the row the pointer or the keyboard
    is on, else the first row in view as the list scrolls. It shows the
    picture at a size worth looking at, the name, the facts, the whole of
    what it is about (eight lines at most), a numbered row's place ("Hymn
    15"), the year and studio when the row has them, and one link, **Open
    details** (or **Open** for a container). A numbered row's picture is the
    header's, so the look does not repeat it; a row that is a text to sing
    (`metadata.textKind`) shows its first verse there instead, read from
    `GET /api/v1/info/<id>` once the pointer has rested 150ms
    (`firstVerse`). It
    stays in view while the list scrolls, and the row it shows is tinted.
    Nothing in it plays. Only rows that say something about themselves have it: a grid, a list in
    columns, a handful of rows and an index page do not.
  - **A library with letters has a jump index** (`browse/letterIndex.js`,
    `browse/LetterIndex.jsx`). The letters are the library's own
    (`GET /api/v1/list/plex/library/sections/<n>/firstCharacter?take=50`, read
    and kept like a shelf summary), in its order, so "#" and any letter of
    another script it files titles under are there. From 1200px with a pointer
    they are a column beside the rows that stays in view while
    the list scrolls, and the letter being read (that of the first row in
    view) is in the text colour; elsewhere one button, **A–Z**, at the end
    of the line that says **All (k)** opens a sheet with all of them, each large enough for a
    finger, so the letters take no room from the covers. A letter opens its own
    page (`…/firstCharacter/<letter>`, a list like any other: the header, then
    **M (271)** over the letter's titles, the index still there with its
    letter marked, the breadcrumb Movies / M). From the whole library
    it is a new history entry; from one letter to the next it replaces the
    entry, so Back returns to the whole library in one step. In the whole
    list each letter is named, over a rule, above its first row
    (`letterStarts`: a leading The, A or An is set aside, a digit or a mark
    is "#", and a letter only moves forward, so a title the server files by
    its own sort name stays under the letter around it). A library with letters and
    nothing recent has **All (k)** over its list too. Resting the pointer on a
    letter, or focusing it, reads its page ahead (`prefetchBrowse`), so the
    jump paints at once. A letter is written
    into the path encoded twice (`letterPathOf`): the server's id for "#" is
    `plex:%23`, and sent bare it is read as a fragment. Logs:
    `browse.letter-opened`.
  - **A picture that will not load leaves the icon of its kind in its place**
    (`sourceIconFor`), in the row at the picture's size and in the look,
    never the browser's broken-image mark or a blank tile
    (`browse.row-picture-failed`). A picture still on its way
    (a large poster can take seconds) shows its tile, never a gap.
- **Every container page has a header** (`browse/BrowseHeader.jsx`), also one
  whose info says only that it lists (a hymnbook opened by its address).
  A library has no picture (the server's stock drawing of its kind is not
  shown: `browseHeaderModel.headerArt`). Otherwise: picture
  (round for an author or artist, else in the frame of the shape the server says,
  `art.shape`; a tall one is 160px wide above a phone's width, so it stands no
  taller than the words and buttons beside it), the name, the parent as a linked chip with its picture (a book's
  author, an album's artist, a season's show) also when the breadcrumb above
  names the same parent, a chip for any other container the page is in only
  where neither the breadcrumb nor that chip shows it, one muted facts line
  (`browseHeaderModel.headerFacts`: kind, year, content rating, up to three
  genres, country for people, seasons/episodes, books/albums, a book's length),
  and the summary clamped to 3 lines on the Mac and 2 on a phone, with **Show
  more** only when it overflows. On a phone the summary sits below the buttons.
- **The header's buttons are the info view's row 1** (`browse/ItemActionRow.jsx`,
  shared with `DetailView`): the one Play control (its main part, **▶ Play on
  <dest>**, and its ▾ destination list for this one play) and More ⋯ from
  `actions/itemMenuTable.js` (Shuffle and Add to Queue live there; a course, a
  book or another work that plays in order has no Shuffle; a playlist made of
  such works has it, and it shuffles them). With a
  saved spot PLAY names it — **Resume on <dest> · 42:10**, or **Continue S3E7
  on <dest>** for a show under way — and **From the start** moves into More
  (`itemMenuTable.resumeLabel`). A collection plays whole and replaces the
  queue (`playContainerAsQueue`, which also takes a one-off `targetIds`).
- **The page reads its own info** (`GET /api/v1/info/:source/:id`), so a page
  opened by its address gets the same header (a library too: its info names
  it a container by `metadata.category`). Plex containers carry
  `contentRating`, `genres` (shows, seasons), `art`, `leafCount` and a show's
  `seasonCount` (`PlexAdapter.plexContainerFacts`).
- **A show with one season lists its episodes under the show header** — no
  "Season 1" tile to open first (`browse.sole-season`).
- **An author's or artist's page lists by kind**: "Books (14)", "Albums (9)",
  natural order within each, ten shown then "More (k)" (`TopMoreList`), empty
  kinds left out.
- **Breadcrumb**: the trail you took, or for a page opened by its
  address the content's own parents (`ancestorsOf`). Every part is a link (the
  current page's goes to its top). The root's part reads **Library**. A page
  with its own title line (a shelf, a source, a kept list) leaves its own name out of the
  trail: the title under it says it, and the trail is the way back, **‹ Catalog**, in one form on all of them. It never names the app area you came from
  ("Devices") and never shows a raw id — "…" until the title arrives.
- **One tap to what an item is in** from the info view: a chip under the title
  for each (its album and artist, its season and show). Above them one line
  with the item's place ("Night Songs · Track 3 of 12", a film's year) and its
  facts, below them its makers when the chips do not name them. The words are the server's (media tech doc, `ContentInfo`).
  A poem's collection opens its Library page (`text:poem/<collection>`), which
  has a header and lists the poems. A talk's page has no such chip.
- **Focus on arrival**: Back returns to the row you left, scrolled where you
  left it, however far down (`useListBrowse.js` keeps the rows of the last three long
  lists while the app is open, shows them at once and reads only the 200 around that row
  again; a list whose rows or count changed is read afresh behind them, and no row shown goes for it.
  After a reload of the page a shelf's 200 rows around that row are read first and shown at their place;
  those above it follow, three pages at a time, each asked for again by itself when it fails, and the row
  stays where it stands meanwhile); otherwise a container page puts focus on its PLAY (unless you are
  typing). The focus ring is the keyboard's: a browser draws it on focus a
  page sets whenever no pointer has been used yet, so a page opened by its
  address showed a ring round PLAY that nobody had gone to. The ring now
  waits for the first key press unless the last input was a key
  (`focusOnArrival` in `lib/ui/keyboardModality.js`; a pointer never drew it).
  A search result opened by a click lands on its item's PLAY the same way. Going Back to a row
  clears the page's memory of having focused PLAY, so the next page opened
  from there focuses its own.
- **Eager, without outside effects**: resting the pointer on (or focusing) a
  container row, a breadcrumb or the parent chip reads that page's first list
  page and info into the shared resource cache (`browse/prefetchBrowse.js`,
  GET only, once per 30 s per page); opening it then paints without a skeleton.

- **Watch marks.** Show and season tiles carry a badge with the number of
  unwatched episodes (✓ when all are watched; a finished film's tile gets ✓);
  show and season rows add "8 unwatched" / "All watched". The counts are the
  household's own progress (90 % = watched), not the media server's:
  `GET /api/v1/content/query/unwatched?ids=…` (`ContentQueryService.unwatchedCounts`,
  ≤ 40 ids, kept a minute; read each time for a caller with content limits), batched on the page by `browse/unwatchedCounts.js`.
- **Episode rows on a show or season page** read "E3 · 12 min · 9 min left" /
  "E3 · 12 min · Watched" — no library name.
- **A show without a summary** shows its first season's, when that has one.
- **A one-file book** (its single track is the book itself) shows only its
  header, no list of itself.
- **Width**: Catalog runs to 1280px on a wide screen. Index pages are one
  table per kind; a grid of covers and a list of names use all of it; rows with a sentence
  are one column beside their look (above). A wide page has its title and its controls on one line. On a phone
  the controls are one line under it (Play as wide as its words, Shuffle, ⋯; a long device name takes a second), so that
  two rows of a library's covers are in sight at 360 by 780.
- **Kinds are named by library** (`content-catalog/browser/lib/kindLabel.js`,
  shared by the search rows, result subtitles and the headers): an audiobook
  library's track is an **Audiobook**, its album a **Book**, its artist an
  **Author**; a music track is a **Song**; a movie a **Film**; never "Track". A row
  tells an episode by its place, **S2 E4**. A kind with no word of its own has none:
  nothing is printed. History counts and "Untitled …" use the same words.

Logs: `browse.header-shown`, `browse.parent-opened`, `browse.crumb-opened`,
`browse.sole-season`, `browse.summary-expanded`, `browse.prefetched` (debug),
`browse.shelf-summary-failed` (warn), `browse.row-hold-menu`, `list.more-expanded` (`surface:
browse-section-<kind>`, `browse-other-sources` when the Other sources line is followed to its page),
`catalog.opened` (`{ key }`: the Catalog's row that was pressed).

### The info view's layout (2026-12-25)

`browse/DetailView.jsx`, styles in `browse/Browse.scss`.

- **Wide**: the art (380px); beside it the title, one line of place and
  facts, the links, where it stands (progress, kept on a phone, starting,
  already on a screen), row 1, then the tagline (semibold) and the summary
  (the text colour, a step under the title's), then the chapters. The third
  column holds, for a collection, its first rows, with its facts under the
  words below a hairline; for a single item (a film, a track) its facts,
  under **Details**.
- **While it is read** the page holds its own shape (`DetailShape`, a film's:
  art, title, facts, row 1, summary, Details) under the way back, and an
  album's or a season's first rows hold theirs (`DetailContentsShape`). The
  saved place is a second read: until it answers, the progress line keeps its
  room and Play works as Play (a press shows as starting and waits for the place, 1.5 s at most), already as
  wide and as high as "Resume here · 1:40:00", so nothing moves when it becomes that. A failed read keeps the space with "Couldn’t load
  this item" and **Retry**.
- **The summary** is clamped to six lines with **Show more**. A summary that
  runs over by three lines or fewer is shown whole instead
  (`HeaderParts.ClampedSummary`, also in the Catalog header).
- **The cover** (`shared/OwnCover.jsx`) is whole and in its own proportions, with no frame around it. Its room is
  kept by the shape the server says, so nothing moves when it comes. Where its source draws it larger than on a
  shelf (Komga, Audiobookshelf), the info names those sizes (`art.sizes`) and the browser takes the one this screen
  needs. The shelf's picture stands in the same place until that one is there, and stays if it fails.
- **Something to read** (an issue, a comic, an ebook) says its series and number, links the series, and has its day,
  pages, publisher or author under Details. Under those, for an issue, are the five beside it in its series, and
  **See all N**. If the series could not be read, that place says so, with **Retry**. Published says only what is
  known: a file that names no day has its month and year, and one dated January 1 its year alone, because Komga
  writes 1 for a day or a month it was not told.
- **The facts** (`browse/detailFacts.js`) are label and value pairs, a pair
  only for what the info carries: Author (something to read), Published, Pages, Publisher, Genres, Rated, Audio ("Français 5.1,
  English commentary"), Subtitles, Picture ("1080p"), Score ("9.1 out of
  10"), Studio, Collection, Added. For a single item they are a table in the
  third column, one fact a line under the heading **Details**
  (`DetailFacts table`); for a collection they wrap like words under the
  summary. The info read does not carry the id of a film's collection, its
  cast or its director, so the page shows the collection's name only.
- **A collection's first rows** (`browse/DetailAside.jsx`): five of them under
  what they are ("Seasons", "Episodes"), each a link to its own page, and
  **See all N** to the collection's Catalog page. It reads the same first page
  Catalog does and plays nothing.
- **Under 1200px** the rows, or a single item's table of facts, go under the words. **On a phone** the art is
  small beside the title; row 1 follows across the width (Play takes the room,
  More ⋯ keeps its own width at the right; with a Shuffle switch Play has the
  line and the switch and More follow), then the words, the facts and the
  rows. There the facts fold into one line: up to three values that need no
  label ("1080p · 9.1 out of 10 · TS Productions", `detailFacts.briefFacts`)
  with **Details** beside it, which opens the pairs in place (**Less** folds
  them). A single item's line, opened, reads **Details** as a heading with
  Less at its right, and its facts sit two to a line, each label over its
  value, without rules; a collection's stay pairs set like words.
- **Row 1's Play is white on the house blue** (`$on-accent`). More ⋯ is words and a mark, without a box.

### Playback failure notices on this device

- **One notice per failure.** A newer notice about the same item replaces the
  older one, and a notice whose "Now playing X" has itself just failed is
  withdrawn, so the tray never contradicts itself (`playback.notice-replaced`).
- **A failed item is not tried again from a copy right behind it** in the
  queue (Retry used to leave the failed copy queued): the session steps past
  entries for the same item after an error, stall or refused source
  (`playback.duplicate-skipped`).

## Covers shown together

**Covers shown together share one frame, and every picture fills it.** The
station says each item's picture and its shape by what the item is
(`art: {url, shape}`: tall for a film, a series or a book; landscape for an
episode or a video; square for an album, a playlist or a programme). No
picture is measured. One of another shape is cut evenly at its edges. The one
exception is an item's own page, where its cover stands whole (The cover, above).

A set of covers has one derived state, worked out once where the set is put
together (`browse/artMix.js`): `artMix(items)` gives `{ mix, shape, shapes,
missing }`. `mix` is `none`, `uniform` or `mixed`; `shape` is the commonest,
and between two that are equally common the one that comes first in the list;
an item with no art is counted in `missing` and changes nothing else. The
list's container is an `CoverArtSet` (`shared/CoverArtSet.jsx`), which
says the state on the page (`data-art-mix`, `data-art-shape`,
`data-art-frame`), and every cover in it is an `CoverArt`
(`shared/CoverArt.jsx`), the only component that draws a library item's
cover.

The **layout in use at that width** picks the frame, never the section:

| Layout | Frame |
|---|---|
| Shown together, in a column or a row | One size for all. A uniform set takes its frame from its one shape; a mixed set, or one with no art, is square. |
| A listing's grid of covers | One size for all: the shape most of the first page has (`coverFrameOf`). |
| Search results | Always square: sources answer one after another, and a later one never resizes the covers already drawn. |
| One large cover alone (a lead, a header, what is playing) | Its own shape, in a box of a set height (`alone`). An item's own page has its own rule: The cover, above. A shape that arrives after the picture is not taken if it would resize the box. |

In every frame:

- The picture is centred and fills the frame: no bands, and nothing drawn
  behind it. The exception is a picture the server marks `art.fit: 'whole'` (a
  game's box, which carries its title to the edges): it stands whole inside the
  same frame as its neighbours. The server says which (`mediaArt.mjs`) and
  the set decides (`CoverArtSet`): with one such picture in it, every cover in
  the set stands whole. No list decides for itself.
- The box has its final size and a neutral fill from the first paint, with the
  sign of the item's kind in it until the picture has loaded. No art, or art
  that fails to load, leaves the sign there.
- A list sets one size, `--art-size`: the side of its square frame. A tall frame
  is 0.83 of it wide and 1.25 of it high, a landscape one 1.5 by 0.84, so the
  three weigh the same.

People's faces, the TV menus (`menu/`), the player's side panels
(`surround/`), the content filter's cards and shared web links have pictures of
other kinds and their own designs.

## What can vary here

Every surface that shows more than one item assumes something about those
items: that they share a cover shape, that each has a title, that there are a
handful of them, that the read has answered, that each one plays, that a
finger can reach what a pointer can, that the screen named can take it, that
the viewer may see it. Where the code does not hold that fact as a state, the
view draws its default as though it were true.

**The standing question for any surface: what can vary here, and where is
that represented?**

**The rule.** A new multi-item surface gets a row in the table below, with
every cell filled, before it is built. A change to a surface updates its row
in the same change. A cell is one of:

- **handled**: the variance is a named state in the code; the evidence list
  says which state and where it lives.
- **unhandled**: the view draws a default; the cell names the piece of work
  that models it (legend below).
- **cannot happen**: the surface cannot meet this variance; the evidence
  list says why.

The nine variances:

| Variance | Question |
|---|---|
| Art shape | Can items here have different cover shapes? |
| Presence | Can art, title, duration or progress be missing? |
| Length | Longest title, name or label that fits? |
| Count | What shows with 0, 1 and 500 items? |
| Outcome | Loading, empty, failed, stale: each drawn? |
| Kind | Do the verb and the progress unit vary per item? |
| Input | Mouse, touch, D-pad, keyboard: is each action reachable? |
| Target ability | Can every listed target take what is offered? |
| Viewer | Signed out, not permitted, a child: what shows? |

### The table

Read from the code at `b15cdb254a`. `B/` is
`__app_modules/media/media-library/browser/`. In the table, **ok** is
handled, **n/a** is cannot happen, and a label (**C1**) is unhandled, naming
the work in the legend.

| Surface | Art shape | Presence | Length | Count | Outcome | Kind | Input | Target ability | Viewer |
|---|---|---|---|---|---|---|---|---|---|
| Today · Up next | ok | ok | ok | ok | ok | C3 | ok | ok | ok |
| Today · Usual for today | ok | ok | ok | C2 | ok | ok | ok | ok | ok |
| Today · Something for now | ok | A3 | ok | ok | ok | C3 | ok | ok | ok |
| Favourites | ok | A3 | ok | ok | A2 | C3 | ok | ok | ok |
| Today · a section opened whole (See all) | ok | A3 | ok | C2 | A2 | C3 | ok | ok | ok |
| Catalog | n/a | ok | ok | ok | ok | n/a | ok | n/a | ok |
| Catalog · library listing | ok | ok | ok | ok | ok | ok | ok | ok | ok |
| Catalog · Recently added | ok | ok | ok | ok | A2 | ok | ok | ok | ok |
| Catalog · look column | ok | ok | ok | n/a | ok | n/a | ok | n/a | n/a |
| Item page (Play row and contents list) | ok | ok | ok | ok | A4 | ok | ok | ok | ok |
| Search results (desktop) | ok | ok | ok | ok | ok | ok | ok | ok | ok |
| Search sheet (phone) | ok | ok | ok | ok | ok | ok | ok | ok | ok |
| History | ok | ok | ok | C2 | ok | C3 | ok | ok | ok |
| Devices list | ok | ok | ok | ok | ok | ok | ok | ok | ok |
| Plays-on list | n/a | B1 | ok | ok | B1 | ok | ok | ok | ok |
| Play-on picker | n/a | B1 | ok | ok | B1 | ok | ok | ok | ok |
| Remote · queue | n/a | ok | ok | ok | ok | n/a | ok | ok | ok |
| Now Playing · queue | n/a | ok | ok | ok | ok | n/a | ok | n/a | n/a |
| Played earlier (in both queues) | ok | ok | ok | ok | ok | ok | ok | ok | ok |
| Screens admin | n/a | B1 | ok | ok | A2 | n/a | ok | n/a | ok |
| Phone keeps | ok | ok | ok | ok | A2 | n/a | ok | ok | ok |
| Mini player | n/a | ok | ok | ok | ok | ok | ok | ok | n/a |

**Input, read narrowly.** "ok" in the Input column means every action is a
button that a pointer, a finger and the Tab key each reach. The Library has
no separate model of a D-pad or a keypad: on a TV they move the same focus
the keyboard does. Whether that focus order works at couch distance is
checked on the devices themselves (H3), and this column is corrected from
what that finds.

**Names and long titles.** A device is named through `nameAndPlace` or
`nameWithPlace` (`fleet/deviceDisplay.js`): its room follows only when the
name does not already say it, by whole words ("Office TV" in Office is just
"Office TV"). A title that may be cut carries the whole of it in `title`.

### Legend: the work each label names

| Label | The work |
|---|---|
| A2 | Every section has four drawn outcomes (loading, empty, failed, loaded) and a reserved slot. |
| A3 | Up next draws no provisional rows as final: no "Untitled", no nearly finished items, no rows that change between loads. |
| A4 | A waiting control says what it waits for: the item page's Play. |
| B1 | One screen-state rule (unknown, on, in use, unsure, off, each with an age) for the Plays-on list, Devices and Screens. |
| B3 | A "not found" from a content source answers 404; a shelf that cannot be summarised still has one row that says so. |
| C1 | Every collection knows its art mix (none, uniform, mixed) and gives a mixed one a square frame; one component draws every cover. Done for Art shape ("Covers shown together"); still open where another column names it. |
| C2 | Names, lengths and counts: no repeated name, no raw id or missing state word, long titles fit, long lists have a cap. |
| C3 | The verb and the progress unit come from the kind of item (play, listen, read, view). |
| D2 | A target that cannot take the item, or no longer exists, is never offered or used without saying so. |
| D3 | Row actions are reachable by touch, keyboard and D-pad, never by hover alone. |
| H3 | Accessibility and physical touchpoints pass (D-pad, keypad, hardware volume, reader settings). |

### Evidence, surface by surface

Paths are under `B/` unless they start elsewhere.

**Today · Up next** (`today/TodayView.jsx`, `browse/useHomeTiles.jsx`, `browse/HomeTile.jsx`, `browse/TileLine.jsx`)
- Art shape: the lead stands alone in its own shape; the rows are an `CoverArtSet` and share one frame (`browse/TileLine.jsx`).
- Presence: ok. The server leaves out what it cannot name, and a skeleton keeps the place of what it is still asking for. Missing art shows the kind's icon (`HomeTile.jsx:152`); no progress, no bar (`tilePresentation.js:143-148`).
- Length: two-line clamp with `title` (`Today.scss:638-647`, `HomeTile.jsx:170`).
- Count: none, no section (`today/placement.js`); at most five, nine alone, then "See all (k)" (`SECTION_LIMIT`, `TileLine.jsx:39-59`).
- Outcome: loading and failed hold the section's shape, the second with Retry (`shared/SectionSlot.jsx`); empty is absent, or one line when it was on the page already.
- Kind, C3: the lead's words are "Play" for every kind (`playWordsFor` in `browse/useHomeTiles.jsx`) and the meta line counts time (`tileMeta`).
- Input: ▶ and ⋯ are always drawn; choosing a screen is a right-click or long press and also an entry in ⋯ (`HomeTile.jsx:100-106,184`).
- Target ability: ▶ goes where `destinationFor` says, and and asks when a remembered aim cannot take the item (`habits/playDestination.js`).
- Viewer: signed out, not permitted and failed are drawn apart (`ReadSlot`).

**Today · Usual for today** (`today/OccasionTiles.jsx`)
- Art shape: a `CoverArtSet` with a square frame, whatever arrives, each cover the first its list has.
- Presence: the name falls back to the list's title, then "Occasion"; the device is left out when none is usual; an empty list keeps its row and offers nothing (`useOccasionOffers`).
- Length: a line is cut at its end and never wraps; the whole of it is its tooltip. A row has its lines' places before its list answers, so nothing moves when it fills.
- Count, C2: none, no section; every occasion the server sends is drawn, with no cap or See all.
- Outcome: as Up next, and each row has its own: loading, held, empty, or not read. The section is a failure when none could be offered and one was not read.
- Kind: `occasion.mode` chooses Play or Pick and its line.
- Input: one visible button per row.
- Target ability: Play asks where, with the reason, when the usual device is not among the devices or cannot take the list.
- Viewer: signed out, not permitted and failed are drawn apart (`ReadSlot`).

**Today · Something for now** (`today/PicksLine.jsx`)
- Art shape; Presence, A3; Length; Input: the same tile as Up next.
- Count: no picks, no section; at most five.
- Outcome: as Up next.
- Kind, C3: "Play" and Surprise me for any kind (`surprise` in `today/TodayView.jsx`).
- Target ability: as Up next; Surprise me also plays to the aim.
- Viewer: signed out, not permitted and failed are drawn apart (`ReadSlot`).

**Favourites** (`catalog/FavouritesView.jsx`)
- The same page as a section opened whole, below; empty says how a favourite is made and offers what has been playing.
- Kind, C3: "Play" for every kind; a show adds "Next: <part>" (`browse/useHomeTiles.jsx`).

**Today · a section opened whole** (`TileGrid` in `browse/TileLine.jsx:85-117`)
- Art shape: as Up next; the page's column widths follow the lead's shape (`today/Today.scss`).
- Presence, A3; Length (three lines on a phone, `Today.scss:770`); Input; Target ability; Kind (C3): the same tile. Viewer: as Up next.
- Count, C2: empty has its own words (`today/TodayView.jsx`), one item has a single-column grid (`TileLine.jsx:111`), the count sits by the title (`TileLine.jsx:106`); every item is drawn, with no paging.
- Outcome: its own shape while loading and after a failure with Retry (`TileGridShape`); only a confirmed empty answer has the empty words.

**Catalog** (`catalog/CatalogView.jsx`)
- Art shape: a row has a sign for its kind, never a cover.
- Presence: a shelf whose size the server could not say has no number; it never reads 0.
- Length: a long name is cut with an ellipsis; the count keeps its room.
- Count: every shelf is drawn, with no paging; a kind with none has no heading.
- Outcome: loading holds the page itself (`CatalogShape`): headings, rows and counts by the classes of the real ones. A failure keeps that space with Retry, and Favourites stays under it.
- Later visits: the browser keeps the last answer (`browse/shelfSummaries.js`, `localStorage`) and draws it at once while it reads again. A failed refresh leaves it with "Couldn't refresh the catalog" and Retry; it belongs to the person who was signed in, so a sign-out, another person, or a 401 or 403 removes it before anything is drawn.
- Input: each row is a button; nothing plays and nothing is sent.
- Viewer: signed out, not permitted and failed are drawn apart (`ReadSlot`). A person with content limits gets no count, and no name of a shelf with nothing they may see (library.md).

**Catalog · library listing** (`browse/BrowseView.jsx`)
- Art shape: each grid or list is an `CoverArtSet`, one frame for all its rows; a page that loads more keeps the frame it began with (`hold`).
- Presence: a missing or failed picture shows the kind's icon; a numbered list shows the number.
- Length: a list's line ends in an ellipsis; a name under a cover has two lines at most.
- Count: empty; more rows load as the end nears; over 150 rows, those far from view are drawn as a name only (`LongRows`); a letter index for long lists; a handful that is no grid is laid out as few rows.
- Outcome: its own shape while loading and after a failure with Retry (`ListingShape`), empty, and "More titles couldn't be loaded" with Retry (`:753-760,882-888`).
- Kind: something to read has no ▶; its menu names up to three screens ("Read on Den TV"), then "Another screen…".
- Input: ▶ and ⋮ appear under a pointer or focus; on touch a cover keeps its ⋮, a list row shows them only with focus, and a long press opens the menu.
- Target ability: as the header. Viewer: signed out, not permitted and failed are said apart, for the list, a shelf's row and the titles that follow.

**Catalog · Recently added** (`browse/BrowseView.jsx:522-527,840-855`)
- The same rows as the listing: Art shape, Presence, Length, Kind, Input, Target ability, Viewer.
- Count: none, no section; one row of covers, or six names.
- Outcome, A2: a separate read with no loading or failed state, inserted above a list already shown.

**Catalog · look column** (`browse/BrowseLook.jsx`)
- Art shape: one picture at a time, so no mix; it fills the frame of its `art.shape` (`browse/artShape.js`).
- Presence: a picture that fails shows the kind's icon (`:56-58`); facts, about and details are each left out when absent.
- Length: the title wraps; the about text clamps at eight lines (`Browse.scss:321`).
- Count: it shows one row, and is absent when the list is empty (`BrowseView.jsx:541-544`).
- Outcome: absent while the list loads or has failed (`BrowseView.jsx:541`).
- Kind, Target ability: nothing here plays; one link opens the row (`:86-88`).
- Input: drawn only for `(min-width: 1200px) and (hover: hover)` (`BrowseView.jsx:539`), beside rows that have a sentence about them, and follows the pointer or keyboard focus (`BrowseView.jsx:627-628`); touch gets the item page.
- Viewer: it shows a row the listing already holds.

**Item page** (`browse/DetailView.jsx`, `browse/ItemActionRow.jsx`, `browse/DetailAside.jsx`)
- Art shape: the page's own picture stands alone in its own proportions (`OwnCover.jsx`); the contents list is an `CoverArtSet` with one frame.
- Presence: a page with no title reads as its show or album, else "Untitled" and its kind (`readableTitle`), never its id. A contents row with no picture shows its kind's icon (`DetailAside.jsx:82-84`); facts, progress and summary are each conditional.
- Length: contents rows are cut with an ellipsis (`Browse.scss:830-831`); the title wraps.
- Count: no contents, no section (`DetailAside.jsx:62`); the first rows, then "See all N" (`DetailAside.jsx:68-73`).
- Outcome, A4: Play is a spinner over its label until the resume read answers (`ItemActionRow.jsx:228`). The page and its contents list hold their own shapes while they are read and after a failure, with Retry (`DetailShape`, `DetailContentsShape`).
- Kind: something to read gets Read and "Read on…", and its place is "Page n of m"; every kind takes its verb and its line from `shared/itemVerbs.js`. A game gets "Play on <screen>" or "Play on…" (`GameActionRow.jsx`).
- Input: all buttons; ▾ also opens with the Down key (`ItemActionRow.jsx:268-272`).
- Target ability: the ▾ list leaves out screens that cannot take the item (`search/DestinationList.jsx:67`); Play's main part asks when the aim cannot take it.
- Viewer: signed out, not permitted and failed are drawn apart (`ReadSlot`).

**Search results (desktop)** (`search/MediaContentSearch.jsx`) and **search sheet (phone)** (`search/SearchMode.jsx`); both draw `__capabilities/content-catalog/browser/combobox/ResultRow.jsx`
- Art shape: all results shown are one `CoverArtSet`, 44 px frames (36 px in the desktop list).
- Presence: a result with no title reads "Untitled", never its id. No artwork shows the sign of its kind.
- Length: one line with an ellipsis (`shell/MediaShell.scss:772-796`).
- Count: nothing found has its words, naming the scope when one is chosen (`SearchMode.jsx:475-479`); the first results, then "Show all N" (`lib/ui/TopMore.jsx`).
- Outcome: results are shown as they arrive, and the leading rows go above them when they come. Skeleton rows while nothing is found yet; after a failure with nothing found, a line with Retry over the rows' room.
- Kind: something to read has no ▶, nor has a console; a game's ▶ opens the dialog that asks where (`search/useRowLabels.js`). Every row takes its verb from `shared/itemVerbs.js`.
- Input: Up and Down move through results (`ContentCombobox.jsx:571-573`, `SearchMode.jsx:595`); row actions are buttons.
- Target ability: none. Viewer: signed out, not permitted and failed are said apart (`LoadErrorLine`).

**History** (`browse/HistoryView.jsx`)
- Art shape: the page's sittings are one `CoverArtSet`, an opened sitting's items another; the pane's picture stands alone.
- Presence: a missing or failed picture shows the kind's icon, and the image waits unseen until it has decoded (`:77-90,125`).
- Length: two-line clamp; one line on a phone (`History.scss:202,318,510`).
- Count, C2: none has its words, also for one device; every sitting the server sends is drawn, with no cap or paging.
- Outcome: its own shape while it is read and after a failure, with Retry; empty; and a failed refresh said under the rows it still holds.
- Kind, C3: goes on or again with the verb of its kind (`againLabels`); how far it got counts time.
- Input: rows and ⋯ are buttons; the layout follows two width queries (`:438-439`).
- Target ability: Play again follows the aim.
- Viewer: signed out, not permitted and failed are drawn apart (`ReadSlot`); plays of what a person may not see are left out by the server.

**Devices list** (`shell/FleetView.jsx`)
- Art shape: what is on across the devices is one `CoverArtSet` (`activityPicture`, `fleet/ActivityView.jsx`), each picture whole.
- Presence: every device writes its state under its name, and its room only when the name does not say it (`fleet/deviceStatus.js`).
- Length: names and titles clamp at two lines; a last-played title is shortened on its line and its time is not (`fleet/Fleet.scss`).
- Count: none has "No devices set up yet"; the rest are listed whole, in groups (`fleet/deviceGroups.js`).
- Outcome: one `DataSlot` for the page (its shape is `FleetShape`) and one for Stopped partway; an old report, "Not reporting" and the lost-touch warning are each drawn for what they are.
- Kind: the step buttons follow what is on, a player or a document (`STEP_BUTTONS`, `fleet/DeviceCards.jsx`).
- Input: a device's magnifier is always shown, a full touch target (`fleet/FindButton.jsx`).
- Target ability: the search it opens leaves out what that device can't take (`search/pickFor.js`).
- Viewer: signed out, one callout offers Sign in and the rows stay; a device whose activities this person may not read is listed without them (`activityAccess`, `fleet/FleetProvider.jsx`).

**Plays-on list** (`search/DestinationList.jsx`)
- Art shape: rows are screens, with icons.
- Presence: the same words as Devices, by its one rule (`fleet/fleetStatus.js`); a screen not heard from says so.
- Outcome: the rows' shape while the device list is read, and a failure with Try again.
- Length: the name and a playing title are cut with an ellipsis; what the play does is not (`search/Search.scss`, `.media-dest-list`).
- Count: three screens and the current one, then "More (k)" (`:202,293-307`); with no other screen, This device alone (`:323`).
- Kind: the list is built for the item's kind (`:67`).
- Input: a menu, with arrow keys, and focus moves to the first new row after More (`:159-160,218-222,283`).
- Target ability: screens that cannot take the kind are left out (`:67`); a phone whose app is not open is said so and disabled for a one-off (`:82-83`).
- Viewer: signed out, not permitted and failed are drawn apart (`ReadSlot`).

**Play-on picker** (`cast/DispatchTargetPicker.jsx`, `cast/useDispatchTargetPicker.js`)
- Art shape: rows are screens.
- Presence, B1; Outcome, B1: the same status words as the Plays-on list. A failed send has its note (`DispatchTargetPicker.jsx:460`).
- Length: ellipsis on name and meta (`cast/Cast.scss:206,226`).
- Count: "No screens are available." (`DispatchTargetPicker.jsx:369-371`); the first few, then More (`:377-384`); speakers fold under a counted line (`:318`).
- Kind: a document goes only to screens that show pages, and a game only to one that runs its system (`useDispatchTargetPicker.js`).
- Input: rows and the footer are buttons.
- Target ability: `canPlayOn` per screen (`useDispatchTargetPicker.js:140-142`); speakers are disabled for a film (`DispatchTargetPicker.jsx:293-300`).
- Viewer: signed out, not permitted and failed are drawn apart (`ReadSlot`).

**Remote · queue** and **Now Playing · queue** (`shell/QueuePanel.jsx`)
- Art shape: a row is its number and title; no cover (`:304-313`).
- Presence: a row with no title reads as `readableTitle` says, never its content id. A length is shown only when known (`:316-318`).
- Length: one line with an ellipsis (`shell/MediaShell.scss:586-600`).
- Count: empty has its words, different when one item plays alone (`:205-218`); a queue of only the current item lists nothing (`:233-244`); otherwise the current item and the next few, with earlier and later folded (`shell/nowPlayingModel.js:15`, `:423-448`) and "n items" (`:372`).
- Outcome: until the device has answered, the Remote's picture, controls and queue hold their shapes (`PeekPlayerShape`, `QueueShape`); then it says offline, out of date or unavailable and disables its controls. A queue nobody has reported reads "What is queued here is not known.", not empty. The local queue has no read to wait for.
- Kind: something to read is never queued (`browse/ReadActionRow.jsx:1-2`), so every row is a play with a clock length.
- Input: each row's ⋯ holds Play now, Move up, Move down and Remove; nothing needs a drag (`:268-279,327`).
- Target ability: the Remote's edits are off when the screen cannot be reached or its controls are locked (`:296,352`). The local queue plays here.
- Viewer: a refused command says so in its control's words (`peek/intent.js`), and a device this person may not read says that. The local queue is this browser's own session.

**Played earlier** (`household/PlayedEarlier.jsx`)
- Art shape: one `CoverArtSet`, 48 px frames.
- Presence: a readable title is worked out per row (`:75`); no picture, the kind's sign (`:89-91`).
- Length: ellipsis (`PlayedEarlier.scss:62,70`).
- Count: the ten most recent, then pages of twenty (`:8,22,105`); none has its words (`:69`).
- Outcome: its own shape while loading and after a failure with Retry; empty; Show more and a refresh keep the rows on the page.
- Kind: the row's menu is built from the item's kind (`household/ItemMenu.jsx:167`).
- Input: the row and its ⋯ are buttons.
- Target ability: Play Now from the menu follows the aim.
- Viewer: signed out, not permitted and failed are drawn apart (`ReadSlot`).

**Screens admin** (`house/ScreenAdminView.jsx`)
- Art shape, Kind, Target ability: rows are screens to name, merge or retire; nothing has a cover, plays or is sent.
- Presence: the same words as Devices, by its one rule (`fleet/fleetStatus.js`); a screen that never answered but played says when it last played. The folds give the day and time of the last sign.
- Length: names wrap (`house/House.scss:242`).
- Count: grouped by kind with a count each (`:386-392`), a count line (`:400-404`), and folds for unnamed browsers, screens not seen lately and retired ones (`:180-236`).
- Outcome: the list's shape before the first answer; a first read that fails says so with Retry and gives no count; a failed refresh keeps the list and says so.
- Input: the whole row is the control; only its chevron waits for hover (`House.scss:229,236-239`).
- Viewer: signed out, not permitted and failed are drawn apart (`ReadSlot`). A refused action says "This account can’t change the devices".

**Phone keeps** (`house/PhoneKeepsView.jsx`)
- Art shape: one `CoverArtSet`. A kept item comes with no shape, so its frame is square and its cover whole in it.
- Presence: no cover, a music sign (`:43`); size shown only when known (`:330`); a phone never seen says so (`:227-230`).
- Length: titles wrap (`House.scss:623`).
- Count: "Nothing kept." (`:275-278`).
- Outcome: `KeptShape` until the phone's report is known and after a failure with Retry; connected or not, not seen for 30 days and each item's own state are drawn; a failed refresh keeps what was known and says so.
- Kind, Target ability: only sound is kept, and only on a phone (`cast/phoneKeeps.js:8-11`).
- Input: buttons, 44 px high for a finger (`House.scss:293,327,355`).
- Viewer: signed out, not permitted and failed are drawn apart (`ReadSlot`).

**Mini player** (`shell/MiniPlayer.jsx`)
- Art shape: one item, so no mix; its cover fills the frame of its own shape.
- Presence: no picture, none drawn (`:185`); an empty session draws nothing at all (`:123`).
- Length: one line with an ellipsis (`MediaShell.scss:461-474`).
- Count: "2/5" while playing, "5 queued" before (`:202`); Next is disabled at the end (`:232`).
- Outcome: a stopped load is named (`:57`); hidden while the full controls show (`:149`).
- Kind: video and sound are told apart by format (`:113-115`).
- Input: buttons.
- Target ability: it plays here; sending it elsewhere goes through the Play-on picker (`:248`).
- Viewer: this browser's own session.

## Visual system

The app's look is one small system, defined in the Media pack
(`__app_modules/media/media-library/browser/theme/mediaTheme.js`) and surfaced
as `--media-*` custom properties on `<html>` (`__app_modules/media/media-library/browser/LibraryApp.scss`)
so portaled popovers and menus read the same values. It is a daily-use control
surface: the art is the interface, the chrome stays out of its way.

**Colour and type are the house's**, as in Admin and Health: `lib/theme/tokens.mjs` holds the
values, and the Media pack adds no palette and no typeface. `--media-ink` is the page, `surface` what is
raised above it, `line` hairlines, `text` and `muted` the two text tones. The filled blue
(`--mantine-primary-color-filled`, white on it) appears **only** on the one main action, such as Play or
Resume. `--media-accent` marks the rail's 3 px selected marker and focus
rings. Never on per-tile bars, filled pills or progress. Body text is Roboto Condensed, page and row
headings are Gabarito. Scale: row heading
1.25 rem / 600, tile title 0.9375 rem / 600 / line-height 1.3, meta 0.8125 rem /
400 muted, header controls 0.9375 rem / 500, body 1 rem. Sentence case
everywhere: no all-caps labels, no letter-spaced eyebrows, no arrow glyphs
(back links use a chevron icon).

**One left edge.** The content area is the full width minus the rail (72 px)
with a fixed gutter — 24 px on a laptop/tablet, 16 px on a phone. The header's
destination control, every heading, every row and every block start at that
edge. Rows run the full content width, scroll sideways with scroll-snap and **no
visible scrollbar**; with a pointer, ‹ › step buttons (44 px, keyboard
operable, hidden when the row fits) sit at the heading's right end.

**Tiles** (`browse/HomeTile.jsx`, rules in `browse/tilePresentation.js`):

- *Art first, always whole*: the lead stands in the shape the server says
  (`art.shape`: landscape 16:9, square 1:1, tall 2:3; read by
  `browse/artShape.js`) and keeps it from the first paint; the rows under it
  share one frame ("Covers shown together"). No picture is the sign for the
  item's kind.
- *Title* wraps to two lines (never a single-line ellipsis); *one* muted meta
  line carries the most useful fact — "2 h 39 min left · Garage", "Next
  episode", "Recently added", "4 editions". When screens stopped in different places, an Up next tile shows one short
  line per spot (at most two) instead.
- Tapping the art or the title opens the item (a look); the small filled ▶ disc
  on the art's bottom-right corner is the one deliberate play, named for where
  it plays ("Play Sonic on Office Screen"). There is no per-tile Play bar (a
  next part is "Continue …" in the ⋯ menu).
- ⋯ is a 44 px target on the art's corner: visible on hover/focus with a
  pointer, always visible but muted on touch (`@media (hover: none)`).
- *Progress*: a 3 px bar along the art's bottom edge in the text colour at 70 %
  for unfinished items.

Catalog keeps its list rows (focus restoration and per-row verbs depend on them);
they take the same tokens and type.

**Data presentation** (display layer only): a date-named item ("20261005",
"2026-10-05") reads "<show or source> · Oct 5", never the bare date;
editions of one thing in a row (same normalized title and type) collapse to one
tile whose meta says "4 editions" and whose ⋯ menu opens each; every device
label goes through `displayDeviceName()` (`fleet/deviceDisplay.js`) — a made-up
"Browser 4778f429" or raw browser id reads "a browser" (or "this device" for
the viewer's own browser).

**While something loads, and when it fails.** Every part of a page that waits
for an answer holds its own shape, by the common rule
(`__docs/reference/core/loading-shapes.md`): titles, tabs and filters stand at
once, the shape is drawn with the classes the content has, and it sits where the
content will. A read that fails keeps that space with "Couldn’t load …" and
**Retry**. What is already known stays during a refresh, and a refresh that
fails adds one line, "Couldn’t refresh …", with **Retry**. A read that never
answers is a failure too: after five seconds for the house's devices and what they
say, after fifteen for the catalog (`useOverdue` in `fleet/useConnection.js`,
`useEnded` and `WaitSlot` in `shared/waits.jsx`). An answer that comes later still
takes its place. Extra words, such as a header's facts, an occasion's line or what
last played, are left out instead; pages that could not be read say so with
**Retry** over the ordinary remote; Play stops waiting for the saved place. When another person
signs in, the shelves on the page go and are read again.

**Refused is not failed.** An answer of 401 or 403 is read in one place
(`shared/refusal.js`) and drawn over the same held shape, in place of the failure:

| Answer | What stands there | Asks again |
|---|---|---|
| 401, signed out | "Sign in to see …" with **Sign in** (`SignInModal`) | once somebody signs in, or on coming back to the page |
| 403, not permitted | "This account can’t see …", no button | once somebody else signs in, or on coming back to the page |
| anything else | "Couldn’t load …" with **Retry** | on Retry |

In the phone app a 401 never offers Sign in: the app signs its owner in by itself
([ownership](../devices/ownership.md)), so the line says "Couldn’t load …" with **Retry**, and the read starts again
once that is done. Where nobody is signed in, the page itself is named: "This browser can’t see …", "This phone can’t see …".
A read that is asked by the clock (device names, what plays, who started it, phone keeps, the shelves and their
place in the menu) stops the clock while it is refused (`clockFor`), and one refusal does not end it: coming back to the page asks again (what plays: after a
minute away from the refusal), and an answer starts the clock again. A household screen (`isStation`) has nobody to
sign in, so it keeps asking by the clock; for what one other device plays it waits for its own pairing or areas to
change. 401 and 403 are only for a caller who may not: a server that cannot tell answers 503, which reads as failed. `ReadSlot`
(`shared/ReadSlot.jsx`) is the `DataSlot` that takes the read's `error`; `WaitSlot`, `SectionSlot`
and `LoadErrorLine` draw through the same words, on the shelf pages, their settings and sheets, and the reader too. A command to a device that is refused says
"Sign in to use Office TV" or "This account can’t use Office TV". Only an answer from the server
draws any of this: a house whose access rules only warn refuses nobody at home, so nobody there is
stopped. A search stream does not tell a refusal from a lost line, so a stream that the server closes at once
is asked for its status (`useStreamingSearch.js`).

**What a child sees.** The Library has no children's version and asks nobody's age: a child sees what
their account may see ([content limits](../iam/content-limits.md)), and limits hide nothing while the rules only warn.

| Surface | A child with limits, once the rules are enforced |
|---|---|
| Today, Catalog, shelf pages, search, a collection's rows | What the limits hide is left out on the server, and counts leave it out; nothing says that something is missing |
| Item page | A hidden item answers 404, the same answer as one that does not exist |
| Carry on, History, Played earlier | What the limits hide is left out on the server, before anything is grouped or counted, so no number, time or gap tells of it. A title whose limits cannot be read is left out as well. A play they may see that was started from a list they may not see reads "A household list", without the list's name or id |
| Devices | What plays on a device now shows by its name, whoever started it; it does not open |
| Plays-on list, Play-on picker, a device's page | The same devices; one the account may not use says so when it is pressed |
| Rename or remove devices, Routine history, Phone keeps | Shown; without the right, "This account can’t see …" or "can’t change the devices" |

An empty answer has
its own words or gives its room up; a failure never reads as empty. The shapes
are named, and stand beside what they stand for: `CatalogShape`,
`ListingShape` (a grid of covers or rows, as the shelf's kind says before any row is known; a library's latest arrivals, its letters and the look),
`BrowseHeaderShape`, `DetailShape`, `DetailContentsShape`, `HistoryShape`,
`TileLineShape`, `TileGridShape`, `OccasionsShape`,
`PeekPlayerShape`, `QueueShape`, `PlayedEarlierShape`,
`RoutineRunsShape`, `DevicesShape`, `KeptShape`. Some parts depend on the last
visit in this browser: a start-page section is as long, and its pictures as
tall, as when it was last drawn (`browse/sectionShapes.js`: counts and frames,
no titles), and Today holds room for the sections it had (`today/placement.js`). A library's rows say their own letters, so the letter headings among
them do not wait for the jump index. The flagged routines, which are usually absent,
hold room only if they were there. A device that had nothing on
waits in the layout it had then (`PeekIdleShape`).

The person never sees an HTTP code, a server message or "failed to load"; the
detail goes to the log (`load.failed`, `household.load-failed`). The search
results' own line ("Couldn't load search results.", **Try again**) is
`shared/LoadErrorLine.jsx`. A source that merely
did not answer inside a search is said by scope (`failurePlacement`,
`combobox/StreamStatusLine.jsx`): a scoped search names its own library at the
top ("Plex did not answer", Retry); a source the scope does not ask for is
never mentioned; an everything search gathers its failures into ONE quiet line
under the results — "Some libraries didn't answer · Retry" (`SourceFailureNote`,
`search-failure-note`; Retry asks each failed source again) — never a row per
source. Same in the dock list, the phone search sheet and the Devices-page Play
search.

**Alignment details.** Tile titles reserve two lines so every meta line in a row
sits on one baseline; the gear rides the header's right edge whether or not the
house indicator shows; the Devices lines share one left edge for names and one right edge for magnifiers; Catalog names a
source by its human name ("Movies & TV", not `plex`) and its trail never starts at another menu page; a row without artwork shows the sign of its kind.

**One destination, one title.** The header's destination control (beside the
search box; in the phone's one-row header and its search sheet) is the only place the
aim is shown; rows do not repeat it; Catalog lists and Now Playing do not repeat "Playing on
<name>" (a phone keeps one aim line inside Now Playing, after the queue, where
the header is out of thumb reach). **Now Playing is one hero** (ruling
2026-11-27, `shell/NowPlayingView.jsx`, `shell/nowPlayingModel.js`): the video
inline (Expand fills the view; Esc and Back shrink it
before they leave the page) or the art, the title once, a
subtitle (show · S1 E3, or artist · album) and where it plays ("on This
device"); the state word only when it is not simply playing. A video shows its
own poster until it plays. On a wide screen the queue sits beside the hero; on a
phone the hero sticks with its transport and the queue scrolls under it. The
bottom bar never shows on Now Playing (one status). ← / → seek 10 s unless a
field or a control owns the arrows; Space per the Space rule. Expanded and
playing, the controls fade after 3 s without a pointer move (held while a bar
menu is open) and come back on any move, touch or key. Add only appears as
**Queue what others send** in More ⋯, with its one-line explanation; on this
device it is unavailable ("This browser only plays what you start on it").
Played earlier is not on this device's Now Playing while something plays or
waits in the queue (the History page lists plays per screen); a screen's Remote
keeps its own. **Nothing playing and nothing queued** (2026-12-25): the page
says "Nothing playing", names what this device played last ("Last here", with
its picture on a wide screen, which opens the item), offers one **Browse the
catalog** button, and lists Played earlier where the queue would be, so the page leads
somewhere. On a wide screen an audio item's cover sits over its titles with the
transport on its own line and the volume and menus on the next; the queue column
has the heading **Queue**, its count, and each waiting row's length. Catalog rows without artwork lead with a real icon per
source (`browse/sourceIcons.jsx`), never a letter tile (a library row on an index page is its name alone), and two source roots that
read the same are one row.

**Header, scope and house indicator.** The destination is its own 44 px
control after the search box ("Plays on Office Screen", at most 12rem to
18rem by the window's width, a long name ellipsised; the list it opens has it whole). The search
box is as wide as the longest name leaves room for (14.2rem to 56rem), so it is one width for every
destination and never runs past the bar; with something playing it is shorter by the
house indicator's one width. All three follow the window's width along one line, so
nothing jumps while a window is resized (`.media-dock` in `shell/MediaShell.scss`). With
"Name this device" beside them the house indicator's words are cut first, then the
search box, and the device's name never. Below 920 px "Plays on" gives its room to the name; below
900 px, with no room for a title, it says how many devices are on ("1 on"). The row counts its room in units of its
own text, so large text on a wide page gives up the same things, and last the
brand's words. The
open list starts at the box's left edge, or after the rail where large text puts the box above it, so it covers neither the brand nor the rail. On a phone the header is one row,
57 px: brand, destination, gear (`shell/Dock.jsx`). The
search filters (All, Films, Music…) are not in the header: they are the first
row of the open search, as outlined pills, the chosen one filled; a group
has an arrow, which turns over when it is open; its kinds are a row that starts
with its name ("Music:"), and it stays open while it holds the chosen one. Opening or
closing the search, or choosing a filter, moves nothing in the header. The house
indicator hides with nothing on; one thing on is named by its title ("The Paper Kite", "The Paper Kite · Paused"), more are counted ("2 playing, 1 paused, 1 in use"), with a small dot at the same height;
on a phone the bottom bar's Devices has the mark instead.

**Handle and rail.** The bottom handle names what is there — art, title, and
the state in words ("Ready to play", "Paused", "Playing on <this browser>") —
with **Resume** as its one filled control when ready or paused (the word shows
from 480 px up; on a narrower phone the filled play glyph, still named Resume,
leaves the title the room). The rail keeps the menu's pages (Today, On display, Catalog, Devices and History); the selected
item is text colour with a 3 px accent left marker, the others muted.

## What This App Is

The Library app is the household's **universal content front door and universal
remote**. It is one surface — opened in any browser at `/library` — where a person
can:

- find **anything** the system knows how to play (movies, shows, music, hymns,
  audiobooks, photos, livestream channels, camera feeds, apps),
- play it **right here** in this browser,
- or send it **anywhere** in the house,
- while seeing — and controlling — **everything** that is currently playing on
  every screen and speaker the household owns.

The app adds no content knowledge of its own. It is a thin dispatcher over the
content paradigm (`__docs/reference/content/`): anything resolvable by the Play
API is in scope, and a new content format landing in the platform appears in
this app with zero app changes.

## Objectives

1. **One front door.** A user never needs to know which backend system holds a
   piece of content. Search and browse span the entire catalog.
2. **The browser is a first-class playback surface.** Local playback is not a
   preview mode — it is a full session with a queue, transport, volume,
   shuffle/repeat, and persistence.
3. **Every screen in the house is one tap away.** Dispatching content to a TV
   or kiosk is as easy as playing it locally, including waking the device.
4. **Total session awareness.** The fleet view answers "what is playing in my
   house right now?" at a glance, live.
5. **Control without disruption.** A user can pause, seek, or re-queue any
   device's session from this app without touching what they themselves are
   playing (peek), and without walking to the device.
6. **Sessions are portable.** What's playing on the TV can be pulled to a
   laptop (take over); what's playing on a laptop can be pushed to the TV
   (hand off) — position, queue, and settings travel with it.
7. **Nothing is lost, nothing blocks.** Reloads and crashes resume where the
   user left off. A dead device, a failed dispatch, or an unreachable backend
   never takes the rest of the app down with it.

## Non-Goals

- **Running on the TVs themselves.** Kiosks and TVs run a separate
  screen-framework player app. This app dispatches to them and observes them;
  it is never installed on them.
- **Accounts, profiles, personalization.** No login, no watchlists, no
  recommendation engine. The start page works from what the household holds and
  has played (see [Jobs to be done](#jobs-to-be-done)): it offers picks from
  the household's own library with a stated reason, and learns nothing about
  one person. (A per-browser display name exists purely so external
  observers can label this client.)
- **Catalog management.** Read-only against the content APIs.
- **Livestream channel administration.** Programming a channel (DJ board,
  per-channel queue admin at `/media/channels/*`) is a separate app. This app
  consumes channels as tunable content only.
- **Surveillance UI.** Camera feeds are tunable content; PTZ, detection
  overlays, and other camera-specific controls belong elsewhere.

---

## Jobs to be done

Every surface in this app is designed from the job a person is trying to get
done, then from the stories that make the job concrete, and only then from the
data that happens to exist. A section earns its place because a job needs it.
A list the backend can produce is not a reason for a section.

This section is the standard that the User Stories and the start page are held
to. Where the built page differs, the difference is listed under
[Where the start page stands](#where-the-start-page-stands).

### The method

Apply these steps, in order, to the whole view and then to each section on its
own. A section is analysed independently: it does not inherit its neighbour's
container, card size or count.

1. **Name the job** in the person's words, as situation, want and outcome:
   "When …, I want …, so I can …". If no situation can be named, there is no
   job and no section.
2. **Write the stories**: who is asking, on which device, at what time of day,
   and what they do next. A story that never ends in an action is a report, and
   belongs on a history or admin page.
3. **Decide what qualifies.** State what the section includes and what it must
   leave out. Exclusions are part of the design.
4. **Decide the order.** Say which signals rank the items and why the first
   item deserves to be first. A section sorted only by time is a log.
5. **Choose the interface for that job**: how many items, what size, the one
   fact each item shows, the one action it leads with, and where the rest go.
6. **Say how it will be measured.** Every play and open started from the start
   page logs the section and the position it came from. A section whose items
   are never used is removed or redesigned.

### The jobs of the app

| # | Job | Situation |
|---|-----|-----------|
| 1 | **Control what is on** | Something is playing in another room; I want to see it and stop, pause or steer it without walking there. |
| 2 | **Pick up where we left off** | I was partway through something; I want back in, at my spot, on the right screen. |
| 3 | **Start an occasion** | We are about to do something we do regularly (the morning programme, family movie night); I want it going, on its screen, without assembling it. |
| 4 | **Find a specific thing** | I know what I want; I want to reach it without knowing which system holds it. |
| 5 | **Find something for now** | I have time and no plan; give me a few good options, or just pick. |
| 6 | **Look back** | I want to know what played (that song, what the children watched) and maybe play it again. |

Jobs 1 to 3 are answered by the start page without typing. Job 4 is search and
Catalog; the start page's part is to make both reachable at once. Job 5 is a
few picks and a way to be surprised. Job 6 is occasional and belongs on its
own page.

Two things a media library can easily list are not jobs here, and have no
section: **what was added lately** and **what usually plays at this hour**.
Nobody in the household opens this app asking either question. Being new is
at most one reason a pick is offered (job 5), and the time of day is at most a
signal for which occasion comes first (job 3).

### Two kinds of play

A play means one of two things, and the household's memory has to keep them
apart.

- **A media play.** Someone chose to watch or listen to the item. The item is
  the point. "Carry on with this" is a real job.
- **An app play.** Another app played the item as part of its own activity: a
  ride video behind a Fitness workout, a lesson video as a step in a Piano
  course. The activity is the point. That app already decides what comes next,
  under its own rules (workout governance, lesson credit, course order), and on
  its own device.

Offering to carry on an app play from the Media start page answers a question
nobody asked. Nobody wants the last fifteen minutes of a ride video on the
office TV; they want to ride again, in the Fitness app.

The distinction is how the play was started, never which library the item is
in. Someone who deliberately puts a piano lesson on the living-room TV from
this app has made a media play, and it is treated as one.

| Surface | Media plays | App plays |
|---------|-------------|-----------|
| Playing now | yes | yes, named as the activity ("Piano lesson on Piano Tablet") |
| Up next | yes | no |
| History | yes | yes, named as the activity |
| Search and Catalog | always | the item is always findable and playable |

Media play and app play are the two commonest readings of a play's context.
The full set, and the facts behind them, are in
[The context of a play](#the-context-of-a-play).

### The context of a play

The item's own metadata says what it is. It cannot say why it played: the same
lesson video is a step in a course on the piano tablet and a deliberate choice
on the living-room TV. That belongs to the play, so every play carries a
context, and the start page and History read the context before they decide
anything about the play.

The household's plays come from many places, and each means something
different:

| Context | Example | What the play means |
|---------|---------|---------------------|
| Picked in Media | a film chosen from search and sent to a TV | a media play; the item was the point |
| Fitness | a ride video behind a workout | part of a workout; Fitness owns what is next |
| Piano | a lesson video in a course, a backing track | part of a lesson; Piano owns what is next |
| A household list | a clip played from the Family Home Evening list | part of that occasion; the list was the point |
| A routine | the office morning programme | scheduled; nobody chose the item |
| Phone or car listening | songs and radio on the phone app or in the car | ambient; a sitting of many short items |
| Speaker listening | a playlist sent to a bulb speaker, its songs playing on | ambient, like phone music: background listening, a sitting of many songs ("Music · 20 songs") |
| A queue running on | shuffle, "keep similar things playing", the next episode starting by itself | a consequence of an earlier choice |
| Development and testing | a demo clip played while building or checking the app | not household use at all |

**Recorded facts.** Written once, when the play happens, by the surface that
started it. They are never guessed afterwards, and a play that predates them
simply lacks them.

| Fact | Answers | Values |
|------|---------|--------|
| Surface | Which app or system started it | Media, Fitness, Piano, School, a routine, a share, the phone app, the car, a development build or test harness |
| Initiation | How it started | picked by a person, resumed, advanced by a queue, scheduled, sent from another device |
| Entry point | Where the pick was made | search, Catalog, the start page with its section and position, a details page |
| Launched from | What it was playing as part of | a show, album, playlist, station, course, workout, or household list (named: "Family Home Evening") |
| Who | Who started it, and who was there | the starting device or person; the audience when the screen knows it |
| Outcome | How it ended | finished, stopped, skipped within seconds, replaced, screen went off, failed; and the time actually played |

`audience` is the household members using the screen when the starting app knows them (the Piano app's current pupil, the Fitness riders), recorded as user ids.

**Declared context.** Whoever starts a play may also state its context
outright, as optional tags that ride with the play: "this is development",
"this is Family Home Evening". A declared tag is a recorded fact and wins over
anything worked out. This is how a test on a real screen through the real app
is kept out of the household's memory: the person testing says so (a switch in
the app, a parameter on a link or an API call), and every play made that way
carries the tag. Development builds and test harnesses set it by themselves.

**The car.** The phone app already knows when Android Auto is the one driving
playback (`DrivingRadio.isCar`, by the controller's package), so the car is a
surface the phone reports and not something to infer from the songs.

"Launched from" is the distinction Fitness already draws between an item's own
identity and its launch context
(`__docs/reference/fitness/item-identity-vs-launch-context.md`); it is one
idea across the apps, not a second one for Media. The ledger's `origin`
(a routine or another device) becomes two of these facts, surface and
initiation.

**Readings.** Worked out from the facts, by rules that can change and be run
again over the same facts. Nothing here is stored as if it were recorded.

- *Kind of play*: a media play, an app play, an occasion, ambient listening,
  scheduled, or not household use.
- *A sitting*: plays that share a surface, a screen and a launched-from, close
  together in time, read as one thing ("In the car · 8:28 to 9:08 · 7 songs").
- *Resumable*: whether the item is something a person goes back to. This is
  the one judgement the typed-decision gateway makes (see Ranking).

**What each surface does with it.**

| Kind of play | Playing now | Up next | History |
|--------------|-------------|------|---------|
| Media play | yes | yes | yes |
| App play (Fitness, Piano) | named as the activity | no | named as the activity |
| Occasion (a household list) | named as the occasion | the list as a whole when it was left unfinished, never one clip from it | one entry for the occasion |
| Ambient listening | yes | no; its station or album is reached through its occasion | one entry per sitting |
| Scheduled | named as the routine | no | named as the routine |
| A queue running on | yes | counts for its series or album | inside its sitting |
| Not household use | marked as a test | no | no; a debug view only |

History is where context matters most. Without it History is a list of titles
and times; with it, it reads as what the household did: "Family Home Evening ·
Living Room TV · Sunday evening", "Piano lesson · Piano Tablet", "Workout ·
Garage", "In the car · 7 songs".

### Why a play counts toward carry on

Carry on (the web's Up next, the phone's Continue watching) reads each
candidate's newest play in the ledger and asks the carry-on rules
(`domain/continuePolicy.mjs`) what the play counts as:

| Count | Up next | History and Recent |
|-------|----------|--------------------|
| `continue` | the item itself | yes |
| `parent` | the household list it was queued from, one row per list (`reason: resume-parent`), never the item | yes |
| `history` | nothing | yes |

**Queued plays say where they came from.** `GET /api/v1/queue/<list>` on a
household list (`menu`, `program`, `watchlist`, `query`, `list`) stamps each
item with `playContext: {initiation: 'queue', launchedFrom: {kind, id}}`
(playback `queuedPlayContext.mjs`). The Player reports it as the play's
`context`, so a TV menu's queue is recorded as the list's, not as a pick of each
song. A context the item already has wins. A show's or season's queue is not
stamped: its episodes resume as themselves.

**Rules.** The household's policy is one ordered list; the first match wins.
Two rules are built in:

1. Launched from a household list with no entry point (no pick at a place in
   an app) → `parent`. A Media tile picked on a list page carries an entry point
   and stays `continue`. `initiation` is not used: Play on a held queue makes the
   first item `picked`, a move makes it `resumed`.
2. A clip of a recording (`<id>#<n>`, a surround-segments query's song) that no
   list explains → `history`. These are plays recorded before queues carried
   context.

The built-ins apply only when the household has no valid rule. A policy with
any valid rule replaces them, so a household that wants them lists them
itself, in the place it wants them.

Continue listening rows (books, talks) are not judged by these rules: listened
time decides them, and a book heard from a list or in bed is still resumed. A
`parent` rule meeting a play with no list id counts it as `history`. A rule
that matches and says `continue` wins over an occasion, an app play, a routine
and ambient listening, never over a test play (`not-household`); the song,
finished, too-short, barely-started, credits and stale checks still apply.
With no matching rule, kinds apply as before. A next episode left out by a
rule is not offered by Something for now either.

**The household's policy** lives in its own file. The media config
(`household/media/config.yml`) holds a reference:

```yaml
continue_watching:
  $ref: continue-watching.yml
```

and `household/media/continue-watching.yml` is the whole ordered policy:

```yaml
rules:
  - device: [fleet:speaker-red, fleet:speaker-yellow, fleet:speaker-white, fleet:speaker-green, fleet:speaker-blue]
    hours: 20:00-07:00
    count: history
  - list: query:christmas-ambiance
    count: history
  - from: [menu, program, programme, watchlist, query, list]   # built-in
    entry: false
    count: parent
  - clip: true                                                  # built-in
    count: history
```

A rule matches on any of `device` (ledger device id, `*` wildcard), `list`
(the launched-from id, e.g. a timer's `query:christmas-ambiance`), `surface`,
`from` (launched-from kind), `initiation` (a value or a list each), `hours`
(local time of the play; may wrap midnight), `clip: true` and `entry:
true|false`, and needs at least one matcher other than `entry`. `count` is
`continue`, `parent` or `history`. Only the first 32 entries are read; later
ones are ignored. Invalid rules are skipped.

The built-ins apply when there is no file, the `$ref` does not resolve (a
`config.ref.*` warning, see `__docs/reference/core/configuration.md`,
"Referencing another YAML"), or every rule is invalid. The last case logs
`media.carry-on.policy_invalid` with the number of rules given. Without the
built-in `from` rule, a play queued from a list is judged as itself: no
`parent` row is offered for the list. If no other rule matches it, its kind
then decides: a play from a household list reads as an occasion, which carry
on leaves out. A rule such as `from: query` with `count: continue` offers it
as itself instead.
The policy is read per request, so `/system/reload` applies an edit.

A saved query is named by its file's `title:` (without one, its id), which is
what the parent row shows.

### The start page, section by section

**Whole page.** Job: "When I open Media, show me the one or two things I most
likely came for, and get me to everything else in one step." The page is
ordered by job: what is next, what is usual about now, something for now. What is on now is the Devices page's
to say. A section with nothing to say is absent, and a page with nothing up next is correct.

**Playing now** (job 1)

- *Stories.* "The TV downstairs is still on after bedtime; I want to stop it
  from my phone." "I can hear music in the office; what is it and who put it
  on?" "A film is on in the living room; I want it on my tablet instead."
- *Qualifies.* Every screen with something on, app plays included, this device
  excluded (it has its own bar).
- *Shows.* What, where, who or what started it and when, how far in and how
  long is left, who is in the room when the screen knows.
- *Leads with.* Pause and stop, then Remote and Move here. An app play shows
  only what its app allows to be steered from outside.
- *Interface.* The Devices page, and the sign in the header that leads to it.

**Up next** (job 2; the rule and the API call it carry on)

- *Stories.* "We stopped the film last night with half an hour left; put it
  back on the same TV." "We are three episodes into a series; next one."
- *Qualifies.* Media plays only. Left out: finished items; anything too short
  to resume (clips, idents, single songs); items barely started, which were
  browsed and not watched; items within the credits; test and shared clips;
  items gone stale for their kind; anything playing now.
- *How it is decided today* (`domain/carryOnRules.mjs`, called from
  `HouseholdMediaMemoryService.carryOn`). The kind of an item is the reading
  (`kindOfPlay`) of its newest play-ledger row in the last 45 days, with
  `play_reading.app_screens` for plays recorded before contexts existed; an
  item the ledger never saw is kept, so nothing vanishes for lack of history.
  A next episode takes the kind of the episode it follows, so the next ride
  video after a workout is not offered either. Then, in order, an entry is
  dropped as: `kind:<kind>` (any kind but media), `song` (type `track`),
  `finished`, `too-short` (under 5 minutes long), `barely-started` (under a
  minute or under 3% in), `stale` (last played more than
  30 days ago for a film, 21 for an episode, 14 for anything else; a next
  episode by when the one before it was finished). A Continue listening row
  (a book, a talk) has already been judged by
  Continue listening's own rules (`domain/continueListening.mjs`;
  [technical reference](media-app-technical.md#get-householdcontinuelimit20)),
  which leave out a book whose newest play was an app's or a test's, for the
  phone's Continue and here alike. Ambient (the car, a phone), scheduled (a
  routine-started bedtime story) and occasion (a talk from a household list)
  plays keep it: carry on's own kind rule would drop every book. A book is
  finished when every part of it is, never by its last part alone.
  "Finished" is the library's own completion rule (`watch_completion`, by the
  progress namespace and the length; 90% where the household set none), and
  nothing else ends an item: the next episode is offered by the same rule, so
  a series always has one or the other. A place left on another screen holds
  the next episode back only while its own row would show: once it is too old,
  or was removed, the next episode comes. A next episode always starts at its
  beginning; an old place of its own is the second choice on its page. An item
  that Play would start at its beginning (a short look) has no row: a row, here
  and in Continue listening, always says the place its press plays.
  Forty candidates are read before the cut so
  dropped ones do not starve the list.
- *Never provisional.* An item is a row only once it has a name: from the
  catalog, or as the play ledger wrote it down. The name is its own title (an
  id is none), else the show, album or container it is in
  (`shared/contracts/media/itemName.mjs`); the server applies this one rule to
  Carry on, the next episodes, Favourites and Something for now, and the page
  names what it draws by the same function. One whose lookup has not
  answered is left out and counted (`unresolved`, after the same rules and
  limit), and the answer is `degraded`. The page keeps that many places in
  skeleton after the rows; the one more read, ten seconds later, fills them
  without moving a row already drawn (`browse/useFilledRows.js`), and a place
  nothing came for goes. What the reader has just played themselves (on this
  browser, or started from this page) does move: it leads at once. One nothing
  names, or the library no longer holds, is dropped as `gone`.
  A tile that still comes without a name reads "Untitled" and logs
  `home.tile-untitled` with its id.
- *Order.* How recently, how much time was put in, how much is left, whether a
  series has momentum (several parts this week), whether it played on this
  screen or the one this device plays to, whether this is its usual time, and
  who started it. Today the score is 0.45 recency (halves in about five days)
  + 0.2 time put in (full at 30 minutes; a next episode counts half) + 0.15
  momentum (distinct media plays of the series in the last 7 days, full at 3)
  + 0.1 fit (an hour or less left) + 0.1 this screen (the asking device or any
  duplicate merged into it: `?deviceId=`, else the page's `X-Dayside-Device`
  header; suggestions rank for the screen they answer). After sorting, only
  the best entry of each series is kept. The usual time and who started it are
  not yet used. An answer that dropped something logs
  `media.carry-on.ranked {kept, dropped: counts by reason}` at info; one that
  dropped nothing is sampled.
- *Shows.* One card per series, course or album, never several parts of the
  same thing. Each card says why it is here: "S2 E4 · 27 min left" and "Living Room TV,
  last night", or "S1 E6 · Next episode".
- *Interface.* A few items, the first one leading. Never a long row. Often
  empty, which is correct.

**Usual for today** (job 3: occasions)

An occasion is something the household does with media, by name: the morning
programme, the evening programme, family movie night, Family Home Evening,
cartoons, music while working. It is the same idea as "launched from" in
[The context of a play](#the-context-of-a-play), seen from the front: the
contexts plays come from are the things the start page offers to start.

- *Stories.* "It is 7 am in the office; start the morning programme." "It is
  Friday evening; movie night, help us pick." "Put the cartoons on for the
  children while I cook."
- *Qualifies.* Occasions are worked out, never asked for. The household's own
  lists (programmes, menus, watchlists, queries) are the strongest statement
  of what it means to do, so every one is a candidate; a pattern in the play
  history that no list names is a candidate too. A candidate becomes a tile
  only on evidence: how many days it was used, whether it keeps a rhythm of
  weekday and hour, on which screen, and what its sittings are made of. The
  typed-decision gateway then classes each candidate from that evidence:
  a living occasion (a tile), automatic (it starts by itself or belongs to
  another app: no tile), seasonal (a tile in season), dormant (a list nobody
  uses: no tile), or a one-off or a test (no tile). A list is never shown
  just because it exists, and the set is worked out again as habits change.
- *Order.* By how likely it is now: its usual days and hours, and this
  device's usual screen. This is all that remains of "usually at this time".
- *Shows.* The occasion's name, its screen, and what starting it would do:
  "Next: Genesis 12 · 3 items · 22 min" for one that knows its sequence;
  "Pick a film" for one that needs a choice.
- *Leads with.* **Play on <its usual device>**, for an occasion with a sequence: one press. **Pick**, for one that needs a choice: it opens a short list
  made for that occasion (for movie night, family films not yet watched, a
  few suggested first, and **Surprise us**).
- *Interface.* A short list of named occasions, the likeliest first. They are habits, not plans: no clock time.
- *Built* (2026-12-01): `today/OccasionTiles.jsx` on the start page,
  between Up next and Something for now; the rules in
  `server/domain/occasions.mjs`, the nightly work in
  `server/application/OccasionsService.mjs`
  ([technical reference](media-app-technical.md#29b-occasions-job-3)).
  - *Candidates.* Every programme, menu and watchlist with something to
    play, except a screen's own home menu (most of its entries open other
    lists or apps). A weekly list (Family Home Evening, now one Agenda list per
    week) is one occasion across its weeks: a week's own hymn or clip still
    counts for it, through the hymn and clip collections its entries name.
    Then patterns in the history that no list names, by screen and what the
    sittings hold, seen on five days or more.
  - *Evidence* from 60 days of sittings: days used, weekdays, usual hour,
    screens, what a sitting holds, and days that were only a burst of quick
    starts (someone trying things).
  - *Classed once a night* (03:20, and after a restart when a day old). The
    rules settle what they can without asking: never played, or played on
    fewer than three days and not in the last two weeks → dormant (a list
    used once or twice lately is asked about: it may be coming into
    season); only bursts → a one-off; only started by
    a routine or another app → automatic; a pattern with nothing to open
    (songs on the phone, "films on this screen") is kept but not classed.
    Each of the rest is one typed decision over the six classes; below 0.6
    confidence it is uncertain. Only living occasions, and seasonal ones
    played in the last three weeks, become tiles. On the household's data of
    2026-12-01: 45 candidates, 15 decisions a night.
  - *Order.* Usual weekday, usual hour within 90 minutes, and usual screen
    being this device's or the one it plays to; then how many days. At most
    six.
  - *Shows.* Name, screen, and what it would do, read from the list itself:
    "Next: Genesis 12 · 3 items · 22 min" for a programme or watchlist;
    "Pick from 33" for a menu; "This week's list" for a weekly list. No
    tile while its list cannot be read or holds nothing (a week not yet
    published counts as nothing); the section is absent when there is nothing to show, and
    says so with Retry when the read fails.
  - *Leads with.* **Play** for a programme or watchlist: the list sent to
    its usual screen, which is always a screen of the household's fleet,
    never someone's browser, a phone or a speaker (by its type in
    `devices.yml`), or another app's screen (one with no such screen is
    offered as Pick), recorded with the list as launched-from, so the play
    reads as that occasion. **Pick** for a menu, a weekly list or a series
    pattern: opens its page. A weekly list is Pick, not Play: its steps
    include apps (Charades, Gratitude) that only the screen's own menu runs,
    and Media has no action that opens a menu on another screen.
  - Logged: `home.occasions-shown {offered, shown, ids}`,
    `home.occasion-started`, `home.occasion-picked`, and on the server
    `media.occasions.rebuilt {candidates, living, dormant, calls, ms}`.

**Something for now** (job 5)

- *Stories.* "I have an hour and no plan." "Just put something good on."
- *Qualifies.* Things in the household's own library, each with a reason it
  can state: not watched yet, a favourite not seen for a long time, the next
  thing by someone whose work was just finished, added this week. Nothing is
  suggested that the household does not hold.
- *Leads with.* Play, and **Surprise me**, which picks one and can be pressed
  again.
- *Interface.* A handful of picks, different each day and the same all day.

**Favourites** (job 3)

- *Stories.* "The things we always come back to, without searching."
- *Interface.* The first of the household's lists in the Catalog, on a page of its own. A
  favourite that is also in progress appears once, in Up next.

**Find** (job 4)

- *Stories.* "I want a film but do not know which." "Take me to Music."
- *Interface.* Search stays in the header. The Catalog, in the menu, names every
  shelf by kind with how much it holds.

**History** (job 6)

- *Stories.* "What was that song an hour ago?" "What did the children watch
  this afternoon?" "Play yesterday's story again."
- *Shows.* Plays grouped into sittings ("In the car", from 8:28 AM to 9:08,
  "Phone · 7 songs"), app plays named as their activity.
- *Interface.* Its own page, with its own entry in the menu.
- *Built* (2026-12-01): `browse/HistoryView.jsx`, `browse/historyModel.js`,
  `browse/History.scss`, at `/library/history` (a menu page, so it has
  no Back button). It reads `GET /api/v1/media/household/history?days=14&limit=60`
  (technical doc §2.4): two weeks of plays, grouped into sittings and named
  on the server (`sittingLabel` in `server/domain/playReading.mjs`).
  - One vertical list under the title "History", grouped by the household
    date a sitting started on (its `localTime`): "Today" and "Yesterday", each
    followed by the date it stands for ("Friday, December 25"), then dates
    ("Mon, Nov 30"). Days and clock times are the household's (the
    response's `tz`), whatever zone the browser is in.
  - One row per sitting. A day reads down the clock: its sittings are in the
    order they started, newest first (the server sends them by their last
    play, which put a long sitting above a later short one). A row has, in
    this order on a wide screen:
    - when it started ("6:36 PM"), and under it "to 6:42" for a sitting of
      more than one play: when its last play started (the ledger records
      starts only), not when it ended, with its half of the day only when
      that differs from the start's ("11:58 AM", "to 1:50 PM");
    - one picture, its first item's that has one, else an icon for its kind
      (a car, a note, a piano, a barbell, a school, a calendar, a list, a
      film). The frame holds that icon until the picture has decoded, so a
      slow cover is never a blank tile, and a picture that fails to load
      leaves the icon there. Music rows
      have a lighter name than a film, a show, a list
      or an app's sitting, so an evening's film stands out from the songs
      around it;
    - its name, then "<device> · 7 songs". A sitting of one item says after its device its place in the
      series ("S2 E4"), then its title, or, when the name is already that title,
      who or what it is from ("<device> · <artist or show>"), else its kind ("Film"); and last how far it got,
      where that is known: "Stopped 10 min before the end" or "Finished" (`placeWords`; not for what ran beside a workout, nor for one
      chapter of a longer video), with the device when the place is on another
      one ("Stopped 10 min before the end on Den TV"). A browser
      nobody named is "A browser", the one in use "This browser". Counts use the item kind (songs,
      episodes, films, videos); an item with no kind takes the kind its file
      name shows, and does not hide what the rest are; "plays" when the
      kinds are mixed or unknown.
    Three tones of text: near-white for the page's titles and the names of
    what a screen showed, a softer grey for music's names and an opened
    sitting's items, and the dimmest (still over 4.5:1) for where, when and
    how many. A day's heading stays at the top while its rows scroll under
    it, and the list fades out at the lower edge.
    On a phone (under 768px) the row is picture, then the name on the
    row's full width, then the support line ending in the start time. A
    closed row's name keeps to two lines and the open row shows it whole; a
    long support line breaks into two even lines. A run of music named by
    its first song says only where it played ("Yellow musiCozy Headset"):
    the "+4" after the name already counts the songs, and opened, "5 songs"
    stands beside Play again. A day that ran through
    more than one part is headed by them, newest first: "Night" (from 9 PM),
    "Evening" (5 PM), "Afternoon" (noon), "Morning" (5 AM), "Early morning"
    (`groupByPart` in `browse/historyModel.js`); there is no clock column
    to read down. The newest day has its heading also when it is one part, so
    that the list's shape can hold the line. When the sitting's last play started is in the opened
    sitting, where each item has its time.
  - **One select beside the title shows a single device's plays** ("Every device" first, then the
    devices of the 14 days, each name once, unnamed browsers as one "A browser" at the end; `sittingDevices`).
    It filters what was read; when the server had more sittings than the 60 it sent (`more`), that device's are asked for
    (`devices=`), and its newest stay in view until they are there. Days left empty go. With one device there is no select, and the
    title's row is as tall. A chosen device that a refresh leaves with nothing stays chosen: "Nothing played on
    Den TV in the last 14 days."
  - Names: an occasion by its list ("Family Home Evening"), a routine by its
    name, an app by its activity ("Piano lesson", "Workout", "School"),
    listening in the car as "In the car", a media sitting by
    its first item's series or title. Where the server's name is the same
    for every row of a kind, the page says more (`sittingTitle` in
    `browse/historyModel.js`): background music ("Music") is named by its
    first song, with "+4" after it for the rest, and a list the server could
    not name ("A household list") by the words of its own key
    ("query:christmas-lookback-long" reads "Christmas lookback long") until
    the server sends the list's title. Playback-hub speakers are recorded like
    screens (the backend reads the hub's status, since a speaker sends no
    progress of its own), so songs on a bulb are background music: a
    playlist sent there reads as its first song under the speaker's name, with its
    count of songs, and a cast someone sent shows who sent it. When the plays recorded who was there,
    their names follow ("Piano lesson · <name>") and their photos
    (`/static/img/users/<id>`, the generic user photo if one is missing) sit
    after the name. Only members of this household are named: an id whose
    profile is missing or belongs to another household is left out of the
    name and asks for no photo.
  - An item known only by its file name reads as words (`readableTitle` in
    `household/householdModel.js`, which every list and Devices use):
    "2022-12-24 Christmas Message.mp4" is "Christmas Message", and a
    recording named for its timestamp alone ("2020-12-18 15.57.16.mp4",
    "20261222") is that date ("Dec 18, 2020, 3:57 PM"), after its programme
    or its kind where neither stands beside it ("Video, Dec 22, 2026").
  - A press on a row opens the sitting (one open at a time). From 1100px
    wide it opens beside the list, in a pane that stays in view while the
    list scrolls: a picture (128px), the name, "<screen> · Today, 4:48 to 5:31
    PM · 2 episodes" and who was there. The pane is never empty: the newest
    sitting is shown until one is chosen, and a second press leaves it open.
    A sitting longer than the pane scrolls inside it and fades out at the
    pane's lower edge, as the list does.
    Below that width it opens in place under its row, and a second press
    closes it.
  - An opened media, occasion or ambient sitting has one main button, **Resume** or **Play
    again**, in the verb of its kind ("Continue" and "Listen again" for a book; there is no ▶ on every row), and it replays what the sitting
    played, nothing else (`sittingPlayTarget` in `browse/historyModel.js`):
    - a show or a season (a media sitting whose items are all episodes of
      one series) whose last played episode was left unfinished resumes that episode where it was left;
      else it plays again as below. A sitting of one item resumes the same way, and
      finished, or with no saved place, starts over (`playStart`). The server sends the saved place with an item's
      newest play only: where a play of it goes on from, by the one rule every play goes by, so 40 minutes on
      Den TV still count after a short look here; listening counts from 30 s in, watching from 3 minutes. The play starts at exactly that place and never asks. One chapter of a recording
      (a song of a concert) has its place in the whole of it, so it is played again from that chapter's own beginning to its end. How far an
      earlier play got is not kept. A song has none and starts at its start. What is on a device now says "Playing now"
      or "Paused now" in place of how far it got, on the row of the device it is on (`now`);
    - anything else (an occasion such as a household list, ambient listening,
      an album, a playlist, or a mix) plays the sitting's own items as one
      queue, in the order they played (one that came round again plays again: `played`), the first from its start, at most 50
      (`useContentDispatch.playItemsAsQueue`: one item action with
      `collectionItems`, here or on a screen, compacted to ids, short
      titles and where the first starts, with one shared play context so it fits the load URL; with no
      screen chosen yet, Play on… sends the same list). A speaker has no
      queue and refuses it in plain words.
    - A list, album or playlist id is never played: what a list holds today is
      not what was played that evening.
    App and routine sittings have no Play again: that app or routine decides
    what plays next.
  - Under Play again are the sitting's items, each with picture, title, what
    it is from and the time it started, a press to open it, and the full ⋯
    verbs (`useItemVerbs`). An item with no picture, or one that fails to
    load, has the icon for its sitting's kind.
    - A sitting whose items share one cover (an album: two or more items,
      and every picture the read gave is the same; `sharedCover`) is read as
      a track list. The cover is shown once, on the sitting (its row, or the
      pane's picture), and each item is one line: its number, its name, who
      it is by only when that differs from the rest, its time at the row's
      end, and its ⋯. Who the items are all by (`sharedFrom`) is said once:
      under the pane's title, or beside Play again when the sitting is
      opened in place.
    - A sitting of more than ten items shows eight at a time (`itemWindow`).
      Under them a line moves on ("9–16 of 35 songs ›") and back ("‹ 1–8")
      and ends with when the last item began ("to 10:04 PM"), so the page
      keeps its length and a long sitting is never a wall of rows. Only the
      items in sight are looked up. Play again still replays the whole
      sitting.

    The history read describes
    only each sitting's first three items; the rest arrive as the player
    reported them, with no picture and sometimes a name cut short ("Nocturnes:
    No. 10 in A flat Op"). Such an item is looked up as its row comes into
    view (`GET /api/v1/info/<source>/<id>`, the read Detail uses; `describedRow`
    in `browse/historyModel.js`) and then shows its whole name, its picture and
    what it is from; one whose lookup fails keeps its stored name and the
    icon. The same goes for a closed row none of whose items has a picture
    (the catalog did not answer in time): its first item is looked up when the
    row comes into view, and a name that was only that item's id is replaced
    by its title, or reads "Untitled" until then (`describedSitting`,
    `sittingTitle`). On a phone the opened
    sitting starts at the names' left edge, Play again is as wide as its
    words, and an item's time starts its support line ("4:48 PM · Mega
    Man"). A play from there records the entry point
    `{ point: 'history', position }`. A sitting of one item has no list
    repeating its row: Details (open it) sits beside Play again, and in the
    pane its ⋯ too. Opened in place there is no ⋯: the item's own page has
    the same verbs under More. An app's or a routine's sitting of one item
    has nothing to play again: in the pane Details is its one filled button,
    and in place its row does not open at all, a press on it opens the item.
  - A read the server marks `degraded` (catalog lookups ran out of time, so
    some pictures are missing) is read once more ten seconds later, like the
    start page's (`household/useRetryDegradedResource.js`).
  - The first read holds the shape of a day (its heading, eight sittings,
    and on a wide screen the opened one: `HistoryShape`,
    `HistoryPaneShape`) under the page's title. A failed read keeps that
    space with "Couldn’t load history" and Retry; an answer without a
    list of sittings counts as failed. Nothing played says "Things
    played on any device will show up here."
  - Rows from before play contexts (2026-12-01) have many null kinds and
    some missing titles. They still read as words: "Something played", "2
    plays", "Untitled"; no id or "undefined" reaches the page.
  - Logged: `history.shown {sittings, days, kinds, degraded, tz}` and
    `history.sitting-opened {kind, surface, count, position}`, and
    `history.filtered {device}` (info).

### The header: what, and where

The header holds two jobs, and each gets its own control.

**What** (job 4): "What do I want to see, play or explore?" This is the search
box. Everything inside its border is about the query: the text and,
once one is chosen, the name of its scope. The scopes to choose from open with the search.

**Where**: "Where will this play?" It has two parts, and the first is far more
common than the second.

- *Know before pressing.* "If I press ▶ now, which screen starts, and what
  happens there?" A press late at night must never wake a TV in another room
  by surprise.
- *Change it.* "Put the next thing on the living-room TV."

Where applies to every ▶ in the app (start-page tiles, Catalog rows, details),
so it is a setting of the whole app and not a part of a search.

- *Stories.* "I am at my desk and want this on the office screen." "I picked
  the living-room TV yesterday; today I want it here." "Is that screen in use?
  I do not want to replace what someone is watching."
- *Shows.* Always, in words: the screen ▶ plays on. In the list, each screen's
  state, by the one rule Devices uses (`fleet/fleetStatus.js`): on, off, busy
  with a named item that would be replaced, or when it was last heard. A device
  not heard from is never called ready (ruling of 2026-12-29).
- *Leads with.* One press opens the list of screens. A press never changes the
  destination by itself: a choice is made from options the person can see.
- *Interface.* Its own control in the header, beside the search box and
  outside its border, reading as a statement ("Plays on Office Screen"). One
  target, not a label and a separate arrow. **This browser** (**This phone** in
  the phone app) is always in the list and always one press away.
- *One play somewhere else.* Any ▶ can be asked where instead: a right-click
  or a long press on it, or the ▾ of a Play control, opens the same list for
  that one play, and the remembered destination stays as it was
  (`search/PlayChoice.jsx`, 500 ms hold, built from the start-page tile's
  disc; logged as `dest.list-opened` with `via` and `oneOff: true`); not
  offered while the item is already on a screen, where the ▶ is that
  screen's pause.
- *Remembered per device.* The choice belongs to the browser it was made in
  and is kept there (local storage), with no expiry. The laptop in the office
  keeps pointing at the office screen; the phone keeps its own choice. One
  device's choice never changes another's, and nothing about it is stored for
  the household.
- *Qualifies.* Screens that can play media for anyone. A screen that belongs
  to another app's activity (a kiosk running Piano or Fitness, configured in
  `play_reading.app_screens`) is offered under More, and is never where a
  default, a habit or a restored choice lands; only a pick in this page aims
  at it.
- *Built* (2026-12-01): `search/DestinationControl.jsx` (the control),
  `search/DestinationList.jsx` (the list), `search/PlayChoice.jsx` (the ▶
  gesture), `browse/ItemActionRow.jsx` (the Play control), `fleet/appScreens.js`
  and `cast/aimState.js`.

### Layout rules that follow

- **No endless sideways rows.** A sideways list with no order and no end
  serves no job. A section shows a short list (its lead and a few rows), then
  **See all (k)**, which opens a page of its own. This is the
  [Long lists](#long-lists) rule applied to the start page.
- **Size follows importance.** The most likely next thing is the largest thing
  on the page. Equal tiles claim equal importance.
- **Every card gives its reason** in one line, and leads with one action.
- **Space is spent on jobs.** What sits above the fold on the common screens
  (a laptop or desktop in landscape, then a phone in portrait) is decided by
  job order, never by which list loaded first.

### Widths

One switch changes the page's structure: at **768 px** the tab bar becomes the rail, and everything laid out for a
phone changes with it. Below it every page has its phone layout, whatever the width. Above it nothing at the
top of a page moves by more than 40 px between two windows 10 px apart. The space at the page's edges grows with the
window from 16 to 24 px. Today's columns go by the room the page has, not the window (`today/Today.scss`).

The canvas is the window less a rail of fixed width, so the other widths below are widths of room. Each is where
something first fits beside something else. A new one belongs in this table with its reason
(`browser/theme/breakpoints.test.js` compares the table with the styles). Container widths, where a part of a page
goes by the room it stands in (`@container`), are not in it.

| Width | Reason |
|---|---|
| 768px | The structural switch: tab bar and phone layout below, rail above. |
| 390px | Under it two words of a link in Today's headings have no room for their sign as well. |
| 26.9rem | Under it a remote's photo leaves its buttons too little height; it goes by the text's size. |
| 368px | A small window's remote has room for its volume on the transport's row. |
| 30em | From here the word Resume fits beside its sign in the bar of what is on; it goes by the text's size. |
| 900px | Two columns of short lines fit: the Catalog's groups, an opened section's lead beside its rows, a device's last play. |
| 1000px | A side column of 300 px fits beside a list (Routines, what is on a phone), and a band's name beside its table. |
| 1100px | An opened sitting fits beside History's list, the queue beside what plays, and the two empty offers beside each other. |
| 1200px | Rows of words fall into two columns, so none becomes a ribbon; Devices has what is on beside the devices. |
| 1280px | The list of devices fits beside a phone's two columns of what it keeps. |
| 84.4rem | The header has room for "Name this device" beside the title of what is on; it goes by the text's size. |

### Ranking and typed decisions

Qualification and order are rules and a score, computed on the server, the
same on every visit until something changes. An order that moves between
visits with no cause reads as broken.

The typed-decision gateway (`IDecisionGateway`, Jev) is for judgements a rule
cannot make from fields, asked once per item and kept: "Is this something a
person resumes (a film, a lesson, an audiobook), or something played once (a
song, a backing track, a clip, a demo)?" It never runs while a page loads.

### Where the start page stands

The start page is laid out by job as described in
[The start page and the household's memory](#the-start-page-and-the-households-memory):
Up next, Usual for today, Something for now,
with no sideways rows. What still differs from the standard above:

- **Occasions** (job 3) are built from lists and history (2026-12-01), but
  family movie night has no tile yet: the household's films play as a
  pattern ("films on the living-room TV") that no list names, and the short
  pick list the standard asks for (family films not yet watched, a few
  suggested, Surprise us) does not exist, so there is nothing for Pick to
  open. Such a pattern is kept with its evidence and not classed. A weekly
  list opens its page instead of starting on its screen (see Usual for today).
  Plays recorded before queues carried a context have no launched-from, so
  occasions are also matched by the items they hold.
- Up next keeps only media plays someone would resume, one per series,
  ranked (see Up next above); its usual time and who started it are not yet
  part of the order.
- **Something for now** draws its "next" reason from carry on's next-episode
  candidates that carry on does not show (often a series left for a few
  weeks), not yet from "the next thing by someone whose work was just
  finished" (a director's or author's next work); "not watched yet" reads
  only Plex films and shows from the libraries the search scopes name.
- **Playing now** steers an app play not at all; which apps may be steered
  from outside is still open (see below). Audience names come from the play's
  recorded `audience`, so a screen whose app sends none shows no faces.
- A play records its device, item, start time and, for routines and casts
  only, an `origin`. `play/log` accepts and stores a `context` (surface,
  initiation, entry point, launched-from). Piano and Fitness send one on every
  report: their surface, `initiation: 'app'`, the course (Piano) or launch
  context (Fitness: the show, season or playlist the episode was launched
  from) as launched-from, and the pupil or the household riders as audience
  where known. The Library app sends one on every play it starts, here or on
  another screen: `surface: media`; `initiation` `picked`, `resumed` (a saved
  spot), `sent` (another screen) or `queue` (reached by the queue, not the
  tap); the entry point (home with its section and place in it: `now-on`,
  `carry-on`, `picks`, `favourites`; Devices, from `stopped-partway`; search with the result's place, browse,
  details, history, link); and the show, album or playlist as launched-from
  when it was played as a whole or from inside its page. A household list's
  queue carries its own (see [Why a play counts toward carry
  on](#why-a-play-counts-toward-carry-on)). Outcome is not recorded, and time
  actually played is unknown.
- A Library app play records the section it started from (`context.entry`, and
  `entry` on the `play.sent` log line), so a section's use can be counted.
  Plays from before 2026-12 and from other surfaces have none.

### Not yet decided

- Whether a person can pin or dismiss an occasion by hand (today the set is
  worked out again every night).
- Which other apps make app plays (School media lessons, living-room reading
  sessions) and whether Playing now may steer them.
- Where audience ("who is in the room") comes from and which screens have it.

---

## User Stories

Each story below serves one of the [jobs to be done](#jobs-to-be-done).

### Discover
- As a household member, I want to type a few characters and see live results
  from every source at once, so I can find content without knowing where it
  lives.
- I want to narrow a search to a scope ("Movies", "Music", "Books") from the
  search box itself. Every new search starts catalog-wide; scope is
  deliberately never carried over between searches or reloads.
- I want a home screen with my in-progress item and recent plays, so the
  common case is zero typing.
- I want to drill into any category, folder, or collection and page through
  it, with containers and playable items distinguished.
- I want a detail page for any item showing artwork, description, and every
  action I can take on it.

### Play locally
- I want to play anything in this browser immediately, and keep browsing,
  searching, and queueing while it plays.
- I want playback to continue uninterrupted no matter which view I navigate
  to — a persistent mini player tells me what's playing and lets me
  pause/stop from anywhere.
- I want a full Now Playing view with seek, transport, volume, the queue,
  and a hand-off control.

### Queue
- Against any search result, browse row, or detail page, I want the four
  queue actions — **Play Now**, **Play Next**, **Play First**, **Add to
  Queue** — without leaving where I am, with instant visual confirmation.
- I want to see the queue, jump to any item, remove items, clear it, and
  toggle shuffle and repeat (off/one/all) — whether or not anything is
  playing.

### Cast
- I want to send any item to one or more devices in a single action, choosing
  per dispatch whether my local playback **transfers** (stops here) or
  **forks** (keeps playing here too).
- I want to watch the dispatch progress live (wake → prepare → load), and
  retry a failed dispatch without re-entering anything.
- I want to set a preferred cast target once so subsequent casts are one tap.

### Observe and control the fleet
- I want one view listing every configured device with its live state:
  online/offline, what's playing, position, and queue — marked stale when the
  connection drops rather than silently lying.
- I want to open a remote-control panel for any device (peek) and drive its
  transport, seek, volume, and queue — and have controls respond instantly
  even though the device confirms asynchronously.
- I want to pull a device's session to this browser (take over) and have the
  device stop while I continue from the same position with the same queue.
- I want to push my local session to a device (hand off) with everything
  intact.

### Trust it
- When I refresh or my browser crashes, I want my session — item, position,
  queue, settings — exactly where I left it, with an explicit, confirmable
  way to reset to a clean slate when I want one.
- When something fails to play, I want the app to move on to the next queue
  item and tell me, not freeze.
- As a home-automation author, I want to open the app with `?play=…`/
  `?queue=…` deep links and to observe/control the browser session over
  WebSocket, so the app composes with the rest of the house.

---

## Primary User Journeys

All journeys are concurrent and non-exclusive — the app never forces a mode
switch. (These J-numbers are referenced by the requirements doc.)

### J1. Discover and play locally
Search or browse → pick an item → it plays in this browser. Browsing,
searching, and queueing remain available before, during, and after playback.

### J2. Build and manage the queue
From any item: Play Now / Play Next / Play First / Add to Queue. Against
the queue: remove, jump, clear, shuffle, repeat (off/one/all). Available at
all times, for the local session and for any peeked remote session alike.

### J3. Dispatch to a remote device
Find content → pick target device(s) → choose Transfer or Fork → dispatch.
The device wakes if needed; progress streams live; failures are retryable.

### J4. Observe the fleet
One view, every device, live: state, current item, progress, queue. Offline
devices stay visible with their last-known snapshot.

### J5. Peek and control a remote session
Open a device's remote-control panel and drive its transport and queue
without altering the local session in any way.

Something to read, sent to one screen from anywhere in the Library, opens that
screen's remote at once (`cast/pagesSent.js`). The page says "Opening <title>
on <screen>…" until the screen shows it, then has its pages: next, previous,
zoom, drag, close. A send that failed says so there, with Retry. A book alone
on a screen has no queue beside it. On the Devices page a card of something to
read has **Zoom and pages**, which opens the same controls inside the card.

### J6. Take over a remote session
Pull a device's session to this browser: the device stops, the local session
adopts its item, position, queue, and config, and resumes seamlessly.

### J7. Hand off local to a remote
Push the local session to a device, Transfer or Fork. The device adopts the
full session state and resumes within seconds of where local was. The fast
path is **Play on a screen** on the handle: one tap on a screen moves what plays
here, starting from the beginning unless "Start where I am" is chosen.

### J8. Resume after disruption
Refresh, crash, or network blip → the session restores from persisted state.
An explicit reset action (with confirmation) returns to a clean slate.
A session that was persisted as **ended** (the queue played out, or an end was
held) replays from the start of that item when you press Play after a restore.

### J9. External trigger
An external system opens `/library?play=<contentId>` (plus optional shuffle/
shader/volume) and the content autoplays locally — exactly once, idempotent
across refreshes. A course or a book opened with `shuffle=1` still plays in its
order. Remote dispatch from external systems goes through the Device API, never
through this app's URL.

---

## High-Level Design

### One shell, three regions

The app is a single-page shell with a persistent **dock**, a primary **nav**,
and a **canvas** that shows exactly one view at a time:

```
┌────────────────────────────────────────────────────────────┐
│ DOCK  brand  [search…………………………………]   Plays on Mac ▾       │
│                                   • 2 playing, 1 paused   ⚙│
│ phone: brand · Plays on Mac ▾ · ⚙  (one row)               │
├──────┬─────────────────────────────────────────────────────┤
│ NAV  │  CANVAS                                             │
│Today │    one of: Today · On display · Catalog · Detail ·  │
│On dis│            Now Playing · Devices · Remote · History  │
│Catal.│            (+ the house pages)                      │
│Devic.│                                                     │
│Histo.│                                                     │
├──────┴─────────────────────────────────────────────────────┤
│ outcome rows (overlay: one per attempt, never in the page)  │
│ handle: art · title + state · Resume/Pause · next · stop ·  │
│         Play on a screen (while playing here) · ⋯            │
│ phone only: Today · On display · Catalog · Devices ·        │
│             History │ Search                                │
└────────────────────────────────────────────────────────────┘
```

**The dock is the app's constant.** It carries:

- the **search bar**; its filters (All / Video / Music / Books) are
  the first row of the open search, never in the header at rest — search is always
  one keystroke away (`/` focuses it on a laptop and opens it on a phone),
  never a destination page; results drop down inline, with what this person
  picked for these words before first. A row tap opens the item (its detail
  page, or a container in Catalog); every row carries a trailing ▶, an icon
  whose accessible name says where it plays (a container's plays the whole thing) and a ⋯ (**Play on
  Office Screen** / **Play**, **Play here**, **Play next**, **Add to queue**,
  **Play on…**, Open detail, favourite and watched marks),
- the **house indicator** — the title of the one thing on, or "2 playing,
  1 paused, 1 in use", an at-a-glance summary of the house that opens
  **Devices** and counts what is there under "Playing now"; it is hidden when nothing is
  on, and its words, not the small dot, carry the state. A
  phone's header has no room for it: the bottom bar's **Devices** carries a
  small mark (green while something plays, grey while something is paused or in
  use, hollow and dashed while that is not known), with the words in the
  button's name ("Devices (2 playing, 1 paused)"). The mark never changes the
  bar's size (`houseMark` in `shell/PrimaryNav.jsx`),
- the **destination control** — "Plays on <name>", beside the search box (on
  a phone, between the brand and the gear; see Looking and
  watching): where a plain Play goes (This browser or This phone, the named screen, or
  "Kitchen + Living Room" for a stored aim at several). A press opens the
  destination list; a pick changes it; Escape closes the list and keeps the
  choice. The same destination line
  ("Playing on …") opens the one destination picker
  in Search Mode, on Catalog and Detail, and on **Now Playing**. A machine name
  ("Browser 4778f429") is never shown: an unnamed browser reads "This browser" in this
  control, on Devices, in the lists of devices, in the bottom bar and in what is said of a play, and
  "A browser" to everyone else (ruling of 2026-12-29). An
  aim is sticky: nothing expires it, so the destination chosen stays until
  changed. Opening or leaving
  a screen's **Remote** never changes the aim,
- the **gear** — Rename this browser (this phone), Rename or remove devices,
  What started by itself, Start over in this browser (itemised and confirmed).
  A page it opens has the same title as its line.

The same words are used everywhere: **Play**, **Play next**, **Add to queue**,
**Play on…**, **Move to…** and **Remote**.

Below the canvas, at every width, the shell stacks:

- the **dispatch progress tray** — live step-by-step progress of in-flight
  casts, with each failure row retrying only its original target, content,
  options, and hand-off snapshot,
- the **mini player** — current local item, live progress strip, queue
  position counter, play/pause/next/stop, **Play on a screen** while
  something plays here (a small live picture for video);
  tapping the title opens Now Playing. **Stop on the bar clears the item**
  (ruling 2026-11-27, `shell/handleStop.js`): the spot is saved, the session
  ends, the bar leaves at once and a reload restores nothing; the tray says
  "Stopped <title>" with Undo for 5 s (restores it paused). The screen
  handle's Stop is optimistic: it hides at once, stays hidden while the screen
  still reports the stopped item, and comes back as "Couldn't stop on
  <screen>" with Retry if the stop fails. Now Playing's own Stop (More ⋯) keeps
  the queue.

Local Now Playing and a remote Peek use the same ordered controller frame:
seek, transport, then queue. The queue is the whole play order: what already
played folds into one "N played ›" row that opens in place, the current row
reads **Now** (plain words on a filled row, no pill), each waiting row shows its
length, then the next five and More (k). The panel is headed **Queue** with its
count; Shuffle, Repeat and Clear are plain grey tools (Shuffle and Repeat fill
when on). An empty queue says "The queue is empty." (on this device, "Add
something from Search or Catalog." follows). A row opens the item's info
view; its ⋯ holds Play Now, Move up / down, Remove from queue and Open detail
(`actions/itemMenuTable.js` surface `queue`). A queue holding only what plays
now lists nothing (peek UX, 2026-11-27): its one row, count, Shuffle and
Clear repeated the player above, so until a second item is queued
`queue-panel` holds **Repeat this** (on or off; on asks for `one`, so a single
clip loops), the end choice (not while it repeats) and Played earlier. "When the queue ends" is one
compact segmented control under the queue. Capability differences do not remove controls;
the control stays visible and states the receiver-provided reason it is
unavailable. Stop retains the queue and Clear remains a separate action.

A destructive Move is a two-owner transaction. Its request binds an
`operationId`, destination, captured snapshot, and the source owner/revision.
HTTP or command receipt is never adoption proof. The destination must return a
typed started receipt bound to that operation, queue/current-item identity,
destination revision, and an admitted native renderer that is ready and
advancing for a playing source, or ready and still paused at the captured
position for a paused source. Paused adoption is issued without autoplay.
Rejection, timeout/uncertainty, or any newer source revision keeps
the source playing. Only confirmed adoption may conditionally stop the exact
unchanged source; **Keep playing here too** never stops it. The Now Playing
hand-off uses the same destination as the Remote's Move to…: the typed
hand-off when the screen has a playback owner to capture, else (an idle
screen, which answers `INVALID_CAPTURE`) the ordinary adopt load, counted as
adopted only once the screen itself reports the same item playing
(`cast/screenMove.js` `createScreenMoveDestination`, shared by `useHandOff`).
The screen's copy starts at this device's spot, not at 0:00 (PLACE.8a/AC2),
unless the hand-off names a start: **Play on a screen** (`shell/FlingButton.jsx`)
calls `useHandOff(id, { mode: 'transfer', startAt })` with `startAt: 0` (from
the beginning, the default) or the hot-tier position read at the tap ("Start
where I am", offered at ≥ 10% of a known duration, `cast/flingStart.js`). The
start rides the snapshot `position`, which both destinations already honour —
no new wire field.

A Remote names its screen once, in the header (name, then room, then
what Devices says of it, as outlined words, when it is not there: "Off", "Not sure, last heard 6 min ago"); the hero's
state line is the state alone ("Playing", "Paused"). A screen with nothing on
says "Nothing playing right now" and, under it, what it last played and when
("Last on", `shell/PeekLastOn.jsx`, the first row of its Played earlier read)
with that picture; its **Add to <screen>’s queue** is then the page's one filled
button. A screen with no media item on that is in use for something else (a lesson at
the piano, a workout) says that instead: its picture, title, place and progress
(`fleet/ActivityView.jsx`) with "In use" under them, by the rule of Devices
(`deviceNow`, `fleet/houseNow.js`). The next report without it brings the idle
page back; a report that is only late or old does not, and the header then says
"Not sure, last heard 6 min ago" in place of "In use". An app that is
only open is named in the state line ("In use: <app>"). A speaker that is off or out of range reads "Not connected" instead, and what to do about it. The Remote names no other device: where this page's own plays go is said by the header alone. A reachable screen with nothing on shows no "controls are unavailable"
line (the disabled transport says it), and the end-of-queue and sleep controls
appear once the screen has reported a session. Played earlier reads
titles, never ids (`householdModel.readableTitle`: a row whose title is its own
id reads as its show or album, else "Untitled <kind>"). Hidden screen-reader
text (`.media-sr-only`) is `user-select: none`, so a copy of the page carries
only what is on screen.

Aim labels always read the one persisted global aim, including while a person
is steering a different screen in Peek. A Remote shows the aim label only when
the aim is somewhere other than the screen it steers: aimed at that screen it
would repeat the header, and its busy note would repeat the Started by line. A busy origin is shown only when a
fresh receiver snapshot carries explicit `meta.origin` provenance: either a
known `{ kind: 'device', id }` belonging to a different client/device, or a
named `{ kind: 'routine', name }`. The current browser client and configured
fleet-device identities are compared by their canonical IDs, never by display
name; canonical `fleet:<id>` provenance and the roster's bare `<id>` identify
the same configured device. Receiver ownership metadata is not sender
provenance and is never presented as such.

**On phones the header is one row**, 57 px with its line, at 360 px and wider:
the brand, where it plays, the gear (`Dock.jsx`). It never wraps and no control
has a row of its own; large text makes the row taller. There is one way into
search on a phone, the **Search** button in the bottom bar. The `/` key opens
the same search, and closing it puts focus on that button. It mounts
**Search Mode** (`search/SearchMode.jsx`) — a full-screen overlay, not a
route, rendered by the shell alongside the current canvas view (which stays
mounted underneath, untouched) — giving search the whole screen instead of a
shared row:

```
┌────────────────────────────────────────┐
│ ✕  [ search…                        ]   │
│ [All] [Video] [Music] [Books]           │
│ ▢ Plays on This browser ▾               │
│ results…                                │
└────────────────────────────────────────┘
```

Search Mode resets scope to catalog-wide ("All") on every open (except the
return from an info view it opened: `keepScope`), autofocuses
the input, and reuses `useContentCombobox` (the same search state/transport
machine `MediaContentSearch` uses) but renders its own plain results list
rather than mounting the Mantine `Combobox` popover, which doesn't fit a
full-screen surface. It mounts `ScopeChips` and `DestinationControl` unchanged —
the same components the header and its search use — so "where does a
tap go" reads identically everywhere. A row tap dispatches through the same
`useContentDispatch` path as the desktop search bar: it opens the item, so it
closes search and replaces its history marker. A row's ▶, explicit container
playback and queue actions retain the search surface, query and narrowing. Browser Back or explicit close consumes the one marker pushed
on open, so repeated playback actions do not add extra Back presses. The
**Play on…** (send one item to a screen other than the aim) is in every
result's ⋯ menu; the tap on a screen sends it (three taps: ⋯, Play on…, the
screen), and the outcome row names where it went with Undo. A screen that is
busy asks "Replace …?" in its own row first; several screens take a confirm
button. Search is in the phone's bottom bar, so
the one-handed reach to search, play/pause and the aim does not depend on the
top of the screen.

Every search surface consumes one lifecycle value:
`SearchState = { query, scope, sources, results, phase, failedSources }`, where
`phase` is exactly `idle | loading | partial | complete | failed`. A new query
generation retires older callbacks, while widening may retain already observed
source failures. Pending, partial, failed and widened states therefore use the
same wording and ordering on the dock, Search Mode and destination picker: a
named source failure and its Retry action appear before any wider result claim,
and a settled empty result cannot still present as loading.

A scope the person picked is honoured (2026-11-27). When it settles empty the
search stays in that scope: the list reads "Nothing for “words” in ‹scope›"
with one action, **Search everything** (a row of the dock's keyboard model:
Arrow onto it or just press Enter; a button in Search Mode). A search of
everything that finds nothing reads "Nothing for “words” in the library"
(`search/nothingFound.js`). Only that action
widens; the widened list then carries the "Not in ‹scope› — From everything"
line. A source that errored is still retried in the scope first; if it is still
down, the line reads "‹scope› couldn’t be searched" ("Part of ‹scope› …" when
another source answered) with **Retry**, never "Nothing for …". Logs:
`search.scope-empty {scopeKey}` and `search.widened-by-user {scopeKey, via}`.
The combobox's `widenOnEmpty: 'offer'` does this; the music picker behind a
slideshow keeps `'auto'` (a scope the app chose, widened on its own).

The empty box (owner ruling 2026-11-27): focused and empty, the dock list and
the phone sheet show **Continue** (up to 4 unfinished items, most recently
played first, from the same `household/carry-on` read Today uses, shown from its
cache with no spinner) and **Recent searches** (the last 5 distinct words, each
with its scope tag, "nephi · Scripture"). Continue rows are ordinary result rows
(select opens the info view, ▶ plays to the destination). A recent search
refills the box and reruns it in its scope; × forgets one, Clear forgets all.
Words are remembered (localStorage `media-app.recent-searches`, cap 20, one per
words case-insensitively, newest scope wins) only when a result was opened or
played. Both are rows of the keyboard model (↓ in, Enter picks); typing
replaces them; with both empty the quiet placeholder stays. Code:
`search/recentSearches.js`, `search/useSearchRecents.js`, the combobox `idle`
prop. Logs: `search.recents-shown {continue, searches}`,
`search.recent-picked {kind}`.

At tablet-up widths the dock shows the persistent search box, the aim line and
the house indicator. On a laptop the aim label and field get room to read in
full.
The left search icon remains `pointer-events: none` — it is decoration, never
a tap target.

### Comfortable use, size parity and screen input

Measured on the running app at 360, 390, 820 and 1440 px by
`media-app-p0-accessibility.runtime.test.mjs` (RELY.11a, RELY.12a, RELY.13a,
NF-A11Y, NF-DEV):

- **Every function at every size.** Search, the aim, play/pause, the house
  menu, favourites, Remote, Move to…, the sleep timer and the rest are present
  at phone width; layout differs, capability does not. No page scrolls
  sideways.
- **44 px hit targets**, portalled menu items, dialog buttons and tray rows
  included (the Mantine theme sets the floor for Buttons, icon buttons, inputs,
  menu items, checkbox rows and the dialog close). A disabled control is not a
  target.
- **Keyboard.** Tab reaches every enabled control in reading order with a
  visible focus ring; `/` focuses search (or opens it on a phone); Esc closes a
  menu, dialog or search and returns focus to what opened it. /library has no
  gamepad layer — that requirement belongs to the arcade menu only.
- **Announcements.** Each outcome is announced once through one polite live
  region (the outcome tray's announcer); ticking values (a sleep time left, a
  countdown's seconds) are `aria-hidden`; every state is also written in words
  (Playing, Paused, Off, Uncertain, …), never by colour alone. What a device
  came to is said by the bar at the bottom for the device it shows; a page's own
  line about that device then only shows it (`shell/spokenFor.js`). Devices says
  the changes of the others ("Den TV: paused"), whoever made them
  (`fleet/ChangesSaid.jsx`); the same words a second time are said a second
  time. A title asked for on this page is said when the device reports it
  ("Playing Two on Den TV"); one that comes by itself is shown and not said. The steps of a start are the tray's to say, so the bar only shows
  them. That a change is on its way is shown, not said.
- **Reasons in words.** Why something could not be done is a sentence, never a
  code, a status or an address (`wordsOfReason`, `cast/castCopy.js`). Nobody
  answered: "It did not answer."; not allowed: "You can't use this device from
  here."; a code without words, or a program's own text: "Something went wrong.
  Try again."
- **Large text.** At 200 % text nothing is clipped or overlapped: the dock
  grows taller (on a phone still one row, the brand and the device's name on
  two lines each), the seek bar keeps its track and puts a reason on its own
  line, the handle's controls stay on screen. History shows every name whole, and the page of an item
  puts its art small beside the title and the rest across the page once the words have no room beside it.
- **Page names.** The window's title starts with the page's name ("Movies · Dayside Library"), also after Back
  (`shell/PageName.jsx`), a reader opened by its address goes by the title of what is read, and a page whose item
  is gone is named "Not in the Library" (`showMissing`). A change of page is said once to a screen reader.
- **Contrast.** Facts on a row are at least 4.5:1, also on a row that is raised or stepped back.
- **Reduced motion.** Under `prefers-reduced-motion` the shell, menus, dialogs
  and the search dropdown stop animating (spinners keep turning), the TV menu,
  the shared-link confirmation and its lists hold still, and a list jumps to its
  place instead of gliding there.
- **Large text.** Every text size of the Library is in `rem`, so all of it grows
  with the reader's own setting (`browser/shared/readerSettings.test.js`).
  Names on buttons take a second line before anything is cut, except on an item's Play, which keeps one line. On a phone with
  large text the brand's words make room for the device's name, and a shelf's
  facts go under its name.
- **Contrast** of text and confirmations is at least 4.5:1; the aim line is
  14 px or more. The edge of every control you press or type in (search field,
  destination control, secondary and transport buttons, scope chips) is at
  least 3:1 against what is behind it. The phone header's destination control
  has no edge: its words and icon carry it. The edge uses `--media-control-line`
  (the ramp's dimmed grey, no new colour and no accent); the quiet `--media-line`
  hairlines between regions are unchanged.
- **One thumb on a phone.** Search (tab bar), play/pause (handle) and the aim
  (tappable on Now Playing, and its picker) are all in the lower 60 % of the
  screen; none needs two hands.
- **Notices never take page space.** Measured layout shift while an outcome
  row leaves is under 0.02.

**Screens on the TV (Shield) accept only the D-pad, OK (Enter) and an
unreliable Back** (the kiosk may swallow Esc). Every prompt a screen shows is therefore
operable with arrows and OK alone: the next-episode countdown takes focus on
**Cancel** (arrows move to **Play now**, OK presses, Back cancels as well);
**Put it back** is pressed by OK while it is on screen; the sleep fade offers
**Keep playing** (OK); **Show briefly** holds focus on **Close** (OK or Back closes
and the programme returns; arrows and play/pause still reach the Player, so a
call or doorbell overlay appearing meanwhile keeps the D-pad). OK on a prompt
yields to any other control that holds focus or any overlay that is up, and
**Put it back** on a "paused by" note is not claimed (OK already resumes). The end-of-queue notices and the music plaque are
informational and need no input. Journeys: `screen-tv-input.runtime.test.mjs`.

### Views

| View | Purpose | Reached from |
|---|---|---|
| **Today** | The start page by job: Up next, Usual for today, Something for now (picks with Surprise me); a short list per section, See all for the rest — see [The start page](#the-start-page-and-the-households-memory). A section's See all opens it whole. | Default; nav; breadcrumb. |
| **History** | The household's plays on every screen over two weeks, as named sittings grouped by day; a row opens to its items with the full verbs (see "History (job 6)"). | Nav. |
| **Catalog** | Everything the house has: its shelves by kind, each with its count, Favourites first among the household's lists. Below it a page per shelf, and a hierarchical catalog listing with artwork or a recognisable placeholder, kind labels, natural part ordering, and a breadcrumb containing every parent. Long collections page automatically as the end approaches; there is no separate load-more hunt. Pages are 50 titles: `GET /api/v1/list/...?take=50&skip=N` returns `{ items, total }`, and for Plex path containers (e.g. `library/sections/6/all`) the page is fetched from Plex itself (`X-Plex-Container-Start/Size`), so a 2,800-title library opens in ~0.3 s instead of sending every title. Each history entry owns `{ path, scrollTop, focusedId, loadedCount }`, captured before drilling into a container or opening Detail through either Details or More → Open detail. Back re-fetches `loadedCount` rows in one request (capped at 1,000) so a row the person had scrolled to exists again, then restores the exact prior collection viewport and triggering row focus. `loadedCount` is a viewport snapshot like `scrollTop`: re-selecting the Catalog area ignores it when matching the original root entry. A specific container adds Play / Shuffle / Add at the top and names the current destination. | Nav; container rows; container taps in search. |
| **Detail** | One item: artwork, what it is and how long ("Movie · 1 hr 56 min", "TV Show · 12 episodes"), how far each screen has got, one primary Play that names where it plays ("Play on Office Screen" / "Play here"), Play here (when it goes elsewhere) and Play on…, then **More ⋯**, then its tagline and description (the source's summary when it has no description), a table of its facts and, for a collection, its first rows. More ⋯ comes with the queue verbs named for their screen, Add on…, Show briefly on…, Quality…, favourite and watched marks. Opening it never plays. | A tap on any row or tile; ⋯ Open detail. |
| **Now Playing** | Full local transport: seek bar, prev/play-pause/next/stop, volume, the queue panel, the tappable aim line, and the same session controls as a screen's Remote. Hosts the visual output of the player. | The handle; Escape/Back returns (the Back button names where it goes, e.g. "Today" with a back chevron). |
| **Fleet** | Configured devices and named browser screens, live: what is on now large and first, from 900 px what was stopped partway, then every other device as a line in its group. Each device's name opens its **Remote**; the magnifier at its end opens the search for one pick there. While active a device shows **Pause**/**Resume** (filled on the first, the page's one filled button), **Stop**, and **Move to this browser**, disabled with its reason when it can't be moved. A device silent for two minutes says when it was last heard. Rows also carry start status, Started by, Add only, notes and "(was …)"; the view offers Pause all / Stop all / Resume all (see "The house view"). | Nav; fleet indicator. |
| **Rename or remove devices** | Screen admin: one row per named screen, opened in place for name and room, merge/unmerge and retire after the routines are shown; add a screen; room neighbours; folds for unnamed browsers, "Not seen lately" and retired screens (restore), a line per screen by day with a day's unnamed browsers gathered into one. | The gear. |
| **What started by itself** | Routine history (a routine named once per run of starts), a per-routine summary, and the routines flagged before they run. | The gear. |
| **Peek** | Remote control for one device: transport, seek, volume, and the same queue panel bound to the remote session. Controls show the asked value at once and stay live until the device confirms it (see **Intent versus actual**); a newer press supersedes, and a second Next steps on from the item the first asked for. | Fleet cards. |

The queue panel is **one component used twice**: bound to the local session in
Now Playing, bound to a remote session in Peek. Queue semantics are identical
either way — that symmetry is a core design intent, not an implementation
convenience.

### Navigation model and paths

Every page has an address of its own under `/library`. `browser/lib/routes.js` is the
one table of them, both ways, and the only place an address is written:

| Address | Page |
|---|---|
| `/library` | Today |
| `/library/today/up-next`, `/library/today/for-now` | One Today section opened whole (its See all) |
| `/library/favourites` | Favourites |
| `/library/on-display` | On display, at the tab last open today on this device, else the first |
| `/library/on-display/<tab>` | On display at a tab. A switch replaces the address, so it adds no step for Back |
| `/library/on-display/shelf/<display>` | One shelf of On display opened whole |
| `/library/on-display/arrange`, `…/arrange/<tab>`, `…/arrange/<tab>/<display>` | Arranging what is on display |
| `/library/on-display/shelf/<display>/arrange` | Arranging one shelf, reached from its own page |
| `/library/catalog` | Catalog |
| `/library/catalog/<shelf>` | One shelf of the Catalog, by its key in [library.md](library.md) |
| `/library/catalog/source/<name>` | One source's page |
| `/library/catalog/<source>/<id…>` | A folder, album, show or series |
| `/library/item/<source>/<id…>` | An item |
| `/library/read/<source>/<id…>` | The reader |
| `/library/picture/<source>/<id…>` | One picture, large |
| `/library/devices` | Devices |
| `/library/devices/here` | Now playing, here |
| `/library/devices/<device>` | A device's remote |
| `/library/devices/<device>/kept` | What is kept on a phone |
| `/library/history` | History |
| `/library/settings/devices` | Rename or remove devices |
| `/library/settings/started-by-itself` | What started by itself |
| `/library?play=<contentId>&shuffle=1&shader=<s>&volume=<v>` | Deep-link autoplay (J9), on any page's address |
| `/library?queue=<contentId>` | Deep-link queue append, no autostart |

- **A play or queue link brings an id and no name.** The session reads the name at once (`attachNames`,
  `session/attachments.js`), also of an item that waits in the queue. Until it is read the queue, the
  mini player, Now playing and the device's card draw the title as loading (`household/ItemTitle.jsx`);
  "Untitled" is said only when the read is over and gave no title.
- **An id's source is a part of its own, and an id keeps its slashes**: `plex:12` is
  `/library/item/plex/12`. Each part is encoded alone, so no address shows `%2F`. The form
  with the colon (`/library/item/plex:12`) is read for ever and never written. An id with
  an empty, `.` or `..` part has no address; its page shows the address it was opened from.
- **A phone app installed before 2027 keeps a page only when nothing in its path needs an
  escape**: letters, digits and `._~-` between the slashes (`Backend.pagePath`). An ordinary
  id fits. One with a space, a colon inside it or an accent does not: that app answers "not
  a page path" when the page is bookmarked, and does not open a link to it. The page itself works.
- **A library's section number is not an address of ours.** `/library/catalog/plex/library/sections/6/all`
  (and the `?view=browse` form of it) ends at `/library/catalog/movies` when exactly one shelf is
  made of that section alone; with none, or two, or when the shelves cannot be read, the folder
  opens. A letter's page and a genre's or decade's rows still have the number in theirs.
- **A shelf's panel is not in its address**: Collections, All, Genres and Decades replace each
  other in place, so one Back leaves the shelf. Back from an item returns to the panel it was on.
- **Capitals in the fixed words are read** (`/Library/Item/…`); an id, a tab and a shelf are
  taken as they are written.
- **Words that name a page are taken**: `source` after `/catalog`, `here` after
  `/devices`, `shelf` and `arrange` after `/on-display`. A tab whose id is one of the
  last two is reached as the first tab.
- **An address from before opens the same page, for ever.** The app used to write
  `/library?view=…` (and `/media?view=…` before that, which redirects). `routes.js` reads
  each of those and the page puts its new address in the bar, with no step for Back.
  Nothing writes them.
- **The station answers every path under `/library` with the app**, also one that ends in
  a file name (`CONTENT_PAGE` in `platformHttp.mjs`), so a reload works everywhere. Parental supervision
  takes all of them for one activity (`frontend/src/lib/supervisedPath.js`).
- **An address that leads nowhere says so** (`shell/NotFoundView.jsx`): "That isn't in the
  Library", what was asked for, and Catalog and Search. So does a page whose item, document,
  source or device the house does not have. A tab of On display that is gone gives its address
  to the first tab, which is shown in its place. Only an answer counts: a 404, or a device list
  that was read and has none by that id. A failed read keeps its Retry.

Rules of the navigation model:

- **The menu has five pages**: Today, On display, Catalog, Devices, History (`AREA_LABEL` in
  `shell/navContext.js`). **On display** is there only while something is on
  display for the person signed in (`browse/DisplaysProvider.jsx`); it holds its
  place from the first paint when it was there last time. On a phone **Search** follows them in the bottom bar as
  a button of its own: a line before it, its icon in the accent, never lit, and
  `aria-expanded` while the search is open. On a wider page the header's box is
  the only search, and the rail has none. The six words keep one line at every
  text size: they grow with it until they would no longer fit side by side at
  that width, and `--media-tabbar-h` stops growing with them. Pressing the lit
  entry goes to the top of its page.
- In-app navigation is a **stack** (push/pop) kept in `history.state`, so the
  browser Back button, sharing an address, and refreshing all do the right thing. The
  address wins: a remembered trail to another page is dropped.
- **The lit entry is the last menu page on the trail**, so an item opened from
  Today keeps Today lit. A page opened by a link lights the entry it belongs to,
  and its Back goes to that entry's page.
- **A Back button names the page before by that page's own title** ("Movies",
  "Kitchen display", "Arrival"). A page opened by its id says its title once it
  has read it (`nameEntry`); until then the button reads "Back".
- **Browser Back closes what is open first.** The dismiss stack sits outside
  `NavProvider`, which asks it on each Back: an open list, menu or dialog
  closes and the page keeps its history entry; the next Back leaves the page.
  A dialog that is busy saving stays, and so does the page. Phone Search has an
  entry of its own, which Back uses up. On the first entry of a tab Back leaves
  the Library, and no page can stop that. The Back button on a page goes back
  whatever is open.
- **A page reached afresh starts at its top**, whatever the page before was
  scrolled to, and so does pressing the lit menu entry. Only Back puts a page
  where it was left.
- Reselecting a primary area traverses to its existing root entry; one Back
  then reaches the prior area. Saved browse scroll and focus do not change
  that root's route identity, and are dropped: the area's first page shows its top.
- The path says which page it is; the playback parameters (`play`, `queue`, `shuffle`,
  `shader`, `volume`) say what to do there. Neither writes over the other.
- A play in an address runs **once** and leaves the address, so a reload, Back or
  the address passed on never plays it again; following the link again does. One that cannot
  run says so in the outcome tray. When the phone app turns out to be signed out
  before the play has started, it is kept for the next sign-in: once, for at most five minutes, and only
  for the person whose sign-in ran out when there was one. Unknown parameters are ignored and logged, and stay.
- Remote-dispatch parameters (e.g. `device=`) are deliberately **not** part of
  the URL contract; external remote dispatch uses the Device API.
- `/media/channels/*` belongs to the separate livestream-admin app.

### Playback is ambient, not modal

The defining architectural intent: **playback belongs to the session layer,
not to any view.** The player renders into a hidden mount that lives above
the view layer; navigating between Today, Catalog, Fleet, or Peek never
unmounts or interrupts it. The Now Playing view doesn't *own* playback — it
merely re-hosts the player's visual output while open. The mini player is the
always-visible handle on the ambient session.

Consequences this design must preserve in any rebuild:

- Audio continues across all navigation.
- The session (item, position, queue, config) outlives every view.
- Format-specific rendering is delegated entirely to the platform's playable
  format registry; the app never branches on content format.

**How re-hosting must be implemented.** `PlayerBridge` owns exactly one DOM
node, always portals the player into it, and re-parents that node with
`appendChild` as views claim and release the host (`usePlayerHost`). Views
never receive the player as portal *target* directly. Rendering the player
inline when unhosted and portalling when hosted reads as equivalent but is
not: React treats a portal and a plain element at the same position — and two
portals with different `containerInfo` — as a type change, so every host
transition unmounts the media element and kills in-flight playback with
`AbortError: The play() request was interrupted because the media was removed
from the document`. Audio claims no host at all (the mini player's dock claim
is video-only), so an audio track dispatched from search mounted in the
off-screen park and was then remounted by the arriving claim; recovery fell to
the 15s stall watchdog, 19s after the tap. Guarded by
`PlayerBridge.test.jsx`.

The bridge initializes from the local controller’s snapshot and observes its session-store transitions. The action identifies an explicit restart even when the content ID stays the same.

`contentId` is the bridge's playback identity. Resolved metadata, duration,
position, and native paused/playing state are reconciled into the current
session and matching queue entry without replacing the active Player item.
Transport commands do not claim a state or position change until Player or
native-media evidence arrives. The bridge follows Player's native media
accessor (including the video element inside the DASH player's shadow root),
so host changes and focused-video presentation retain the same media element.
Native `seeking` updates the transient position display from the element's
observed position, without persisting it or claiming decoder completion.
Native seek completion publishes the element's actual position even while
paused, when another progress tick may not arrive. Seek completion does not
prove that a buffering decoder has resumed playback. Discrete native events
must match the active playback generation, accessor node, and mounted content
identity before updating the session, so a pending source replacement cannot
attribute the previous source's events to the newly selected item.
Mounted identity comes from resolved renderer metadata (`contentId`, or the
`id` field returned by `/play`), never from an unresolved playback request.
Host claims can request Player's existing `focused` shader without moving
playback ownership out of the bridge.

DASH's initial autoplay probe expires as soon as the native element emits
`play` or `playing`. A successful start followed by a user pause therefore
cannot be resumed by the delayed startup check, including a pause while the
first frame is still buffering. A source that has never accepted playback
keeps its startup probe so browser autoplay rejection can still be detected.

Plex DASH fallback streams explicitly disable stream-copy at both decision
and start. Copied source GOPs were observed at timestamps different from the
fixed-duration MPD, leaving a seek permanently without a decoded frame.
Re-encoding restores the advertised segment timeline; eligible original MP4
direct play, audio URLs, and non-DASH copy remain available. This is a global
DASH policy, not a Media-only setting: it adds encoder load and may reduce
quality/frame rate (existing defaults: 8 Mbps, 1080 resolution, 30 fps).
The historical garage 60 fps software-transcode/throttle stall remains a
regression risk; passing two movie seeks does not verify those other clients.

### Concurrency: nothing blocks anything

Every capability runs in parallel with every other: search while playing,
dispatch while browsing, peek one device while local plays and a second
dispatch is in flight. There are no modal "now casting…" states; long-running
operations surface in the dock tray and the user keeps working.

### Filter rehearsal (Remote, 2026-12-01)

When the screen a Remote steers is filtering the film it plays, the Remote shows a **Filter rehearsal** panel:
the film's filtered parts (the ones that act; start time, effect), so a grown-up can see them on the real
screen. Look-only except for the flag. The screen publishes `snapshot.filter`
(`{ contentId, on, profile, level, part }`, see media-app-technical.md) from the Media video presentation; the
panel shows only while `filter.on` is true and `filter.contentId` is the same title as `currentItem.contentId`.

- **Jump.** A part row or **Next** seeks the TV to 4 s before the part. **Replay** goes back to the part in hand.
  **Start over** forgets what this browser checked. Keys, only while focus is inside the panel (the Library app has
  keys of its own): Enter jump, N next, R replay, F flag.
- **Checked.** A part is checked once the live position passes its end, counted only after the position has been seen
  at or just before the jump target (the seek itself is not a pass; checks read the live position). Checks are kept per film in this browser (`media.cf-rehearsal.<ratingKey>` in local
  storage), never on the server.
- **Copy.** The screen's `part` against the review's `copyPart`: unconfirmed ("Copy unconfirmed") when the screen
  does not say, mismatch ("This screen is playing a different copy; times may not line up", which also blocks
  the flag), else silent.
- **Flag.** A signed-in grown-up flags the part in hand's timing; the row reads flagged and **Undo** removes it
  (rules in [content-filter.md](../core/content-filter.md), "TV rehearsal flags"). Without a grown-up token the button asks
  to sign in (an in-panel sign-in dialog). The flag is blocked, with the reason shown, while the list is being
  rebuilt, a refine runs, the copy mismatches, or nobody is signed in. A part waiting for redo reads "Waiting for redo".
- **Reads.** One review read per film (and on **Reload the list**), never a poll; failure shows **Try again**.
  Log events: `content_filter.rehearsal.opened`, `.jump`, `.checked`, `.flagged`, `.unflagged`, `.flag-failed`,
  `.load-failed` (app `media`); the screen logs `content-filter.screen-state.published`.
- **Before family viewing.** A read-only readiness CLI and the flag round-trip are in
  [content-filter-tv-rehearsal.md](../../runbooks/content-filter-tv-rehearsal.md). A flag withdraws a standing parent approval;
  undo restores it only when the certification stamp is unchanged and no other TV flag is open.

### Remote control feels local

Every remote command takes a network round trip before the device's
broadcast state reflects it. The peek surface therefore renders
**optimistically**: the affected control shows the asked value at once and
stays live until the device's real state arrives or a short timeout expires; a
newer press supersedes (see [Intent versus
actual](#intent-versus-actual-a-screens-remote)). Conflicts between concurrent controllers
resolve by last-writer-wins at the device; the device's broadcast state is
always ground truth and the app always converges to it.

Previous and restart-current are separate transport meanings: Previous moves
to the preceding queue entry, while restart-current is an explicitly named
seek to zero. Seeking exposes `seekable`, `live`, and an unavailable `reason`
for both local and remote sessions, so live or duration-unknown playback shows
why a position control is unavailable instead of silently doing nothing.
Queue Add likewise resolves only after authoritative session state reports
the increased queue revision and appended ordinal; a transport HTTP ACK alone
is not an Add outcome. Confirmed Add receipts name the item and screen and show
that ordinal (for example, “2nd in queue”).

### Config-driven surfaces

What scopes search exposes is household configuration, not code: it comes
from the media app config
(the household `media/config.yml`, falling back to the legacy `media/app.yml`
where the scopes live today; served at `/api/v1/media/config` —
`searchScopes` becomes the scope tree; see
[`search-scopes.md`](./search-scopes.md)). Adding a search scope is a config
edit, not a deploy. `browse` entries in that file are not read.

### Conceptual subsystems

A rebuild should preserve these seams (each is an independent concern with a
narrow interface):

| Subsystem | Responsibility |
|---|---|
| **Client identity** | Persisted per-browser `{clientId, deviceId, name, room?, connectedAt}`; the stable ID owns logs, canonical broadcasts, rename-safe routines and external control. |
| **Local session** | The playback engine: queue state machine, transport, config, persistence to `localStorage`, stall detection, auto-advance, position heartbeat. |
| **Fleet observation** | Device roster + live per-device session snapshots over WebSocket, with staleness and offline synthesis. |
| **Peek control** | Command issuance to one remote session (transport/queue/config) with ack correlation and optimistic overlay. |
| **Cast / dispatch** | Target selection, fork/transfer choice, multi-target fan-out, wake-progress tracking, retry. |
| **Session portability** | Take over (claim remote snapshot → adopt locally) and hand off (push local snapshot → device adopts). |
| **Search** | Streamed multi-source search with scope filtering and inline-actionable results. |
| **External control** | URL deep-link command processing and inbound WebSocket commands targeting the local session. |
| **Shell & navigation** | Dock, nav, canvas, view stack ↔ URL sync. |

The local session and each peeked remote session present the **same
controller interface** (snapshot + transport + queue + config) to the UI;
panels like the queue and transport are written once against that interface
and bound to either side. This symmetry is what makes J2/J5 "identical
semantics" cheap, and it should survive any rebuild. A stopped session keeps
that same queue reachable through the mini-player's explicitly named queue
handle until clear/reset removes it.

React components observe a resolved controller through `useControllerSnapshot`.
It returns the current durable snapshot, or `null` while the controller is
unavailable. `useSessionController` resolves the local or remote target and
exposes its commands. Progress displays subscribe to the separate position
channel through `usePlaybackPosition`.

### Platform relationships

- **Content paradigm** (`__docs/reference/content/`) — defines content IDs,
  formats, the Playable Contract, and the Play/Queue/Info/Display/List APIs
  this app consumes. This app restates none of it.
- **Playable format registry** — renders every format; the extension point
  for new content types (N5.1: new format = zero app changes).
- **Screen framework** — what the *devices* run. Not a dependency of this
  app; it is the other end of the command/state contracts in the technical
  doc.
- **Device session APIs & WebSocket topics** — transport/queue/config/claim
  endpoints and `device-state` / `device-ack` / `homeline` / `playback_state`
  / `client-control` topics, specified in
  [`media-app-technical.md`](./media-app-technical.md).
- **Logging framework** — all diagnostics are structured events per the log
  taxonomy in the technical doc; no raw console output.

---

## Code & Doc Pointers

- App entry: `__app_modules/media/media-library/browser/LibraryApp.jsx` (route `/library`)
- Modules: `__app_modules/media/media-library/browser/` — `shell/` (dock, nav, canvas,
  views), `session/` (local session), `fleet/`, `peek/`, `cast/`, `search/`,
  `browse/`, `externalControl/`, `logging/`, `house/` (house view rows,
  house-wide actions, screen admin, routine history; events `house.*`),
  `identity/` (browser identity, registry naming, first use), `habits/`
  (what this browser learned, where a ▶ goes — "Looking and watching")
- Requirements: [`media-app-requirements.md`](./media-app-requirements.md)
- Contracts: [`media-app-technical.md`](./media-app-technical.md)
- Search scopes: [`search-scopes.md`](./search-scopes.md)
- Content paradigm: `__docs/reference/content/`

### Audiobook chapters

A chaptered book occupies one queue slot. The saved position, handoff position
and seek commands always use seconds from the start of the book. The chapter
clock starts at the current marker. Blank names use one-based chapter numbers.

Now Playing, the screen remote and fullscreen audio share the Surround accordion.
Each chapter reserves a numbered chip. The remaining width follows duration,
then the active segment expands to fit its label. Finished segments fill completely,
the active segment fills as it plays and upcoming chapters remain unfilled.
Tap a segment to start it. Drag across the rail to preview a time using the
widths visible at pointer-down. Release to seek once. Cancel to keep listening.

When the chips and active label cannot fit, a chapter slider and segmented
overview replace the accordion. The contents list stays available at both sizes.
Previous restarts the chapter after five seconds and otherwise goes back one.
Next advances within the book before moving through the queue. Without usable
markers the ordinary player stays in place.
