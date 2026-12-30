# Arcade save progress

How the browser arcade loads, saves, restarts and recovers a player's game.
Code: `__app_modules/games/emulator/browser/core/` (`resumeSource.js`,
`checkpointSession.js`, `recoveryChoices.js`) and
`__app_modules/games/emulator/browser/EmulatorConsole.jsx`; server contract in
`__app_modules/games/emulator/server/`.

## The rule above all others

**An in-game save the player made is never deleted and never overwritten by
anything they didn't do in the game.**

A game has two kinds of progress:

| | In-game save (battery, `.srm`) | Snapshot (save state) |
|---|---|---|
| Made by | the player choosing SAVE in the game | the console, every `autosaveSeconds` (15s) and on exit |
| Means | "I meant to keep this" | "where the machine happened to be" |
| Loaded by | the game's own Continue | the console, restoring the exact moment |

A Game Boy snapshot carries **its own copy of the in-game save from when it was
taken**. The Game Boy Advance and Genesis cores leave it out, so a snapshot is
loaded together with the in-game save of the same capture (`resume.battery`);
without it the cartridge would be blank, and the next capture would keep it so.
Either way, loading an old snapshot puts an older in-game save back, and the
next capture would then store it over the real one. So a battery game never
loads a snapshot over an existing in-game save unless the player picks it.

## Save modes (`save_mode` in the system manifest)

| Mode | Resumes from | Notes |
|---|---|---|
| `none` | nothing | always boots fresh |
| `state` | the snapshot | no in-game save exists for these games |
| `battery` | the in-game save | the snapshot only when no in-game save exists yet (a legacy `auto.state` with no `.srm`) |

`resumeSource(saveMode, record)` is the single rule; launch, restore
verification and recovery all use it.

## Launching

The start card stands before the game when there is something to choose or to
know. `launchCardCopy()` (`browser/ui/launchCardCopy.js`) is the single source of
its words, and answers null when there is no card to show; `LaunchCard.jsx`
draws it, on every host but the garage arcade (below). It is headed "<Name>'s game", with the game's title and
cover, the person's picture when there is one, and when and where the game was
last played.

| Choice | Offered when | What it does |
|---|---|---|
| **Back to the exact moment** (first, focused) | the snapshot is from the same console capture (`kind: 'save'`, or `oneCapture` on one that was put back) and is not the same bytes | restores the snapshot with that capture's in-game save. Nothing is lost |
| **Continue the saved game** | the save has an in-game save | boots the ROM with it; the game's title screen Continue loads it. Anything after that save is left behind |
| **Continue where you stopped** | the snapshot is all there is | the same |
| **Back to the save from <time>, before <Name> started this game** | the server answers a `restorePoint` (see [The way back](#who-played-and-the-way-back)) | an ordinary recover of that whole capture, opened at its exact moment, or at its in-game save when this core cannot load that moment; the later saves stay in the history |

A game somebody else sent here adds "Started by <Name>. What you play is saved in
<Player>'s game." A game that cannot be saved, on a screen or on `/games/play`, says that before it
starts, once, with **Play** as its choice. With one way on and nothing else to
say there is no card.

The newest progress comes first and has the focus, so A pressed without reading
loses nothing. The exact moment holds the in-game save of the same capture, so it
is never the older one; where that is not certain, only the in-game save is
offered. Both load on this core and version, or the game asks for a recovery
instead of showing the card. The save's line says that anything after it is left
behind, unless the record says that the save was made in that very capture
(`batteryIsNew`), at most one autosave before it. Equal times do not say so: a device with a slow clock can give a
later capture the time of the save.

**The garage arcade keeps its own card**, as it was before games could be sent to screens: **Continue your save**
first and focused, **Back to where you stopped · <time>**, **Exit game**, and nothing else. A pressed without reading
opens the in-game save there. The second line stands only beside a capture the console made itself (`kind: 'save'`).
Its host says `startCard: 'save-first'`; `saveFirstChoices()` has the rule, `SaveFirstCard.jsx` the words, and
`EmulatorConsole.garageCard.test.jsx` holds the whole card.

Every time on the card is when that progress was made. A device without a
connection keeps its saves and sends them later, so each names when it was
captured (`capturedAt`). The server keeps that time between the save before it and
now (`captureTime`); `createdAt` is the arrival, and only orders the saves. A
migrated save has the time of its old file. A time nobody knows is left out.

The time beside the in-game save is when the person saved in the game, not when
the console captured it. The server works it out (`inGameSave`, kept on the
record as `batteryAt`): the capture that first holds other save bytes, once those
bytes were seen to stay the same. A game that writes to its save memory all the
time never shows such a time, and the card then gives none.

While the card is up, Back does nothing and the power switch and game menu
stay closed: nothing has booted yet.

No card after a reset, for a new game, on a recovery hand-off, or on a
Restart. A migrated (`baseline`) or `import`ed pair is never offered
as "the exact moment": its snapshot may be older than its in-game save. `resumeChoices()` decides this.

## Who may save

The server decides whose saves a request touches (`EmulatorAccessPolicy`,
`games/emulator/server/application/`). The `?user=` the page sends is the
question it asks, never the answer. The same rule covers `/save`, `/state` and
`/checkpoint`, reads as well as writes:

| Caller | May touch | Refusal |
|---|---|---|
| Signed in (Bearer token or the `dayside_session` cookie) | their own saves, and a child's whose game they may start (`gamePlayers.mjs`: a parent or guardian); `?user=` may be left out | anyone else's, a sibling's included → 403 `save_identity_mismatch` |
| A screen a game was sent to | the saves of the player it was sent for, for that game only, until 2 hours after the send or the last accepted save, and never more than 12 hours after the send; a screen known only by its header must be at home | another game or player, or a game sent for nobody → the next row's rule |
| A screen whose send has ended, naming that send (`sendId`), while the same game is sent to it for the same player again | that player's saves of that game; the save says nobody started it (`actor: null`) and renews no grant | the game not sent again → 409 `game_not_sent` |
| A declared screen listed in `settings.yml` `identityScreens` (the garage: `fleet:garage-tv`) | a player whose fingerprint the house reader matched in the last 10 minutes; each accepted save keeps that player open for 2 hours | not verified → 403 `identity_not_verified`; a screen with no reader → 409 `game_not_sent` ("To save here, send this game to this screen"); no `?user=` → 400 `player_required` |
| Anyone else (anonymous play) | nothing: anonymous play is `persist: false` and writes no save | 401 `identity_required` |

There is no guest save scope: anonymous play is unsaved, as it already was in
Fitness before anyone scans. The reader's matches arrive on the
`fitness.identity.detected` bus topic (the identity relay). The 10 minutes run
from the scan (the event's `at`), not from when the event arrived. A detection
that is late, repeated, out of order, from the future or without a time opens no
new window, and a scan never shortens the 2 hours of a player who is saving. The windows are
kept in `emulation/_state/players.json` (written on a scan and at most once a
minute while saving), so a deploy mid-game does not refuse the next save. The
save owner rule (`save_owner`, `ESAVEOWNER` → 403) still applies on top.

### Games sent to a screen

Each send leaves a grant (`sentGames.mjs`): screen, game, player and who sent it, or that
nobody is known to have sent it.
A screen can hold several, so the game that was running when another was sent can
still write its last save. A save under a grant renews that grant and never the
player's fingerprint window, which would open their saves on every fingerprint
screen; this holds even when the player was also scanned. 
A page names the send it plays under (`sendId`) in every save, and the server checks
that name against the grants. So a save that arrives late, even the first of its
sitting, is recorded under its own send and never under a newer one. A save kept on
the device keeps the name of the send it was made under. An unknown name opens
nothing.

Grants are kept in
`emulation/_state/sent-games.json`, in the order they were sent. If the clock is
set back by more than a minute, the grants from before have ended. A damaged file
gives no grants and one warning (`emulator.sent_games.unreadable` or
`emulator.sent_games.rows_damaged`).

#### Closing ends the send

Closing a sent game ends its send, so nobody can open it again on the sender's time. The
record keeps `closed: { at, why }` (reasons in
[What a page reports](./arcade-game-sessions.md)), and `sentGames.read(sendId)` answers it
until the grant would have ended. From then on the send is not in `viewer.sent`, pays for
nothing and opens no saves. One thing is still taken: a save that names it, so the last
save arrives however late it was sent within that time. The first report counts.

A last report that is not heard is said again every 10 seconds, for up to two hours, while the page is
open. A refusal (4xx) ends that. The server also closes a send by itself, as `screen`, when its screen had
shown the game and now reports another one (`sentGames.seen`). A send whose game has not been on the screen
yet is left alone.

A reload keeps the send, and so does a page that crashed: the play goes on where it was. A page that
dies before its last report, on a screen that then opens no other game, leaves the send to end by its age,
as above.

`GET /library` answers `viewer.sent`: the game last sent to the asking screen and not closed
(`sendId`, `system`, `gameId`, `player`, `startedBy`, `start`), or null. `start` is
`new` until a reset under that grant is accepted, then `resume`. A plain save does
not change it, because the page that is closing may still write one. A page that
starts a `new` game therefore always sends the reset, even with no save yet.

A new game (`prepareNew` in `checkpointSession.js`) starts in this order:

1. Captures the last sitting kept on this device go to the server, under their own send.
2. The reset is written on top. Every older revision stays in the history. A damaged
   save, or copies a person would have to choose between, are kept and passed over.
3. The game starts at the beginning, with no launch card.

If the reset fails, the older save still leads and the page shows the error with
**Retry**. The reset has one capture id for the life of the page, so a lost answer does
not lead to a second one, and Restart or Retry after it resume the new game. A page
reloaded before the reset was accepted sends it then; one reloaded after resumes.

Which screen is asking:

- Under scoped sign-in, the paired screen's own cookie says it. The
  `X-Dayside-Device` header counts for nothing there.
- Without it, the header names a declared screen. The check behind that
  (`req.isLocal`) sees only the last hop, so a visitor whom the reverse proxy
  passed on also counts as local and can name any screen.
- A signed-in page names its device in the same header. At home, or on a paired screen, it
  is that screen, **whoever is signed in on it**: the send was checked when it was sent, so
  it opens the game and the named player's saves there, and the play is the sender's.
- A signed-in page anywhere else is matched by the device id it sends and by `startedBy`.
  The id only picks among games that person sent.

So a screen known only by its header must also be at home (`arrivesFromHome`,
`homeArrival.mjs`). Otherwise its `viewer.sent` is null and the grant opens no
save. Such a screen may use the station's public name when that name leads to the
house's own proxy. When the name leads through the outside edge network
(Cloudflare), its request cannot be told from a visitor's and is refused: it needs a
name or address that stays in the house. Any device in the house can still name any
screen.

A signed-in person and a paired screen may use their grants from anywhere, because
the server knows who they are: away from home a person sees only their own sends, and the
cookie proves the screen. The fingerprint rule does not check for home.

Players are named by member id (`personId`), which in lower case is also the save
folder's name. Where a member's storage key differs from their member id, scoped
sign-in refuses the save routes. It also refuses a signed-in person who names
anyone but themselves (`personalDispatch.mjs`), a parent included.

### Whose saved game to start

`GET /games/:system/:gameId/players` (action `emulator.players.read`) tells a
signed-in person whose saved game of one title they may start: their own, and that of
a child they may start games for ([who may start whose
game](../iam/README.md#starting-a-game-for-someone-else)). When nobody is signed in, a
page at home is told every member's until the access rules are enforced, as
[a send](../devices/commands.md#sending-a-game) allows; anywhere else it gets empty
lists. Every member holds the action for themselves, and the answer is limited to
the rows the caller may start. A child can ask only without scoped sign-in: scoped
sign-in admits adults alone (`tokenResolver.mjs`). When the household members cannot be
read the answer is 503 (`unavailable`), never an empty list, and asking again can help.
Someone signed in who is no active member, such as a person who left, gets empty lists.

- `players`: one row per saved game, the caller's own first, then the latest played.
  `lastPlayedAt` is when the current save was made. `lastDevice` comes from its
  `origin`; it is null for older saves and for a screen the household no longer knows.
  A browser nobody named is "A browser".
- `openOn`: the screen that has it open now, `{ id, name }`, when a game was sent there and
  that screen said within the last minute that it shows it; otherwise null. It stops nobody
  from starting it.
- `has.save` is the game's own save and `has.moment` the exact point where play
  stopped, by the launch card's rule: a migrated, imported or recovered pair does not
  offer the moment beside the save. `has: null` means a saved game is there but cannot
  be read.
- `mayStartNewFor`: everyone the caller may begin a new game for, as
  `{ id, name, avatar }`, with or without a saved one.
- `ownedBy`: the person a game is kept for (`save_owner`), in the same form, also when
  the caller may not start it. `mayJustPlay` is then false, unless the game cannot save
  here.
- A game that cannot save here (`savesHere: false`) lists nobody and may always just be
  played.

Reading it changes nothing. Saves from before versioned saves (`saves/<player>/<game>.srm`
and `states/<player>/<game>/auto.state`) are listed with the time of the file and are
taken over only when the game is opened. The saved bytes are read and checked as they are
when the game is opened, so a save that would not open has `has: null` here. An old file
that changed size after it was taken over no longer gives the time; the time it was taken
over does.

`GET /saves/:system/:gameId` (who has a save) needs a signed-in person or a
declared screen. Every refusal logs `emulator.access.refused` with `route`,
`code`, the user or screen, and `deviceId`/`deviceIdSource`.

`settings.yml`:

```yaml
identityScreens: [garage-tv]   # screens with a fingerprint reader
```

## Saving

The console captures snapshot + in-game save every 15s and on exit, as one
revision. Captures are not deduplicated: games such as Pokémon Crystal use
cartridge SRAM as scratch during play, so the captured bytes change between
real saves and their hash says nothing about whether the player saved. The
game's own checksummed save slots decide what Continue loads.

### When the save server blips

A save server that is briefly unreachable (an app restart's 502 page, a
timeout, a 5xx) does not stop the game. The capture is already in the
on-device journal, so the upload is deferred (`status: 'deferred'`) and the
game keeps running. A small "Saving…" chip appears in the corner, and the
next autosave uploads every queued capture in order (each names the one
before it as its parent). The server accepts a repeated capture without
creating a second checkpoint, so a save whose response was lost is safe to
send again. Events: `emulator.progress.deferred` once when saves fall behind,
`emulator.progress.caught-up` when they land again.

Play stops for a review only when no save has been confirmed for 10 minutes
(`SAVE_BEHIND_LIMIT_MS`, code `ECHECKPOINTSTALE`): the game pauses with
**Retry saving**. Real faults still stop it at once: a conflict, a capture
that could not be read, or a journal that cannot write. In the arcade, exit waits for
its final save, so a blip at exit shows **Retry saving**.

On a screen a game was sent to (`leaveWhenKept`), exit waits for the save too, but a
server that cannot be reached does not hold the TV: once the last capture is in the
on-device journal the game may close. Closing waits 8 seconds for a server that does not
answer (`CLOSE_LIMIT_MS`): whoever sent another item gives up after 15.

When the send itself has ended (`game_not_sent`, at most 12 hours after it), the game
stops and says that it is kept on this screen until it is sent here again. It may then
close; if the last save is the first to be refused, the words stay for 3 seconds. Any
other refusal, such as a conflict, keeps the game open with the refusal's words.

### Saves kept on a screen

The page itself sends them later (`core/keptSaves.js`), after such a close and again when a screen's page starts:
the captures of one game and player in the order they were played, each under its own send, every 30 seconds until
the server answers. It only writes: by then the send is closed and may read nothing, but its captures are taken for
as long as it would have lasted. A game that is open in the page sends its own, and one that is opened meanwhile
waits. The sender leaves a capture alone when the server refuses it, or when a person has to choose between
branches. It then goes out, or is asked about, the next time that player's game opens on that screen, before
anything is resumed.

## Who played, and the way back

Each save records where it was played and who started it:

```js
origin: { runtime: 'web', deviceId, actor, madeBy: { core, build } }
```

The server writes it; one in a request is ignored. `actor` is a member id: the
sender of a sent game, the signed-in person, or the player whose finger was read.
`deviceId` is the screen, or the id a signed-in person's page gives, or null. Older
and migrated saves have no `origin`, and count as the player's own.

A sitting is every save with the same `sessionId`, which the page makes anew each
time it opens a game. A save that follows one of its own sitting keeps that
sitting's `actor`. So a late save still belongs to whoever started it, even when a
newer send names someone else. The first save of a sitting has nothing to follow, so
its `sendId` says whose it is.

When someone other than the player saves on top of the player's own save, that own
save becomes the restore point: `{ revision, actor }`, where `actor` is who
played after it. Each save carries it in its own sealed
record, so the current save and its way back are published together and cannot
disagree. A send is not needed: a parent who opens the child's game on their own
computer sets the restore point the same way.

- More saves by anyone else, in the same sitting or a later one, leave it alone.
- It also stays on offer while the player plays on, and still leads to the older save.
  Going back then leaves the player's newer play behind too (it stays in the history).
- After the player has played on their own, the next save by someone else moves it.
- With no earlier save there is no restore point.
- It ends when the player goes back to it and plays on.

`GET /checkpoint/…` answers it as `restorePoint`, or null when there is none, the
game is already back there, or that save is damaged or cannot be opened here. The answer
adds what it opens (`resumes`) and when that was made (`at`, null when nobody knows):
`moment` when this very core and game file made it, else `save`, the last save made in
the game. Going back is an ordinary
`recover` with its `revision`, and every save stays in the history. The store never
deletes a revision; if that changes, the one named here must be kept.

Two limits:

- What the player plays under someone else's send counts as that person's sitting,
  because the server cannot tell who holds the controller. The way back can then
  lead to before the player's own play, so whatever offers it must show its date
  (`at`).
- After a rollback of the server the point can be missing. An older server writes
  saves without `origin` or restore point, and nobody can say who played them. The
  same holds after a repair with a damaged record. There is a point again once
  someone else plays after the player's next own save.

## Restart vs Erase (the power switch)

For a battery game with a player:

- **Keep playing** (focused) closes the dialog.
- **Restart game** stores the latest capture, then reboots to the title screen
  from the in-game save. No reset is written.
- **Erase saved game** opens a second confirmation (it ignores input for
  500ms after appearing, so a double tap cannot confirm it), "Erase {name}'s saved
  game?". Only **Erase and start new** writes a `reset` record. The erased
  save is not deleted: it stays in the history and in recovery.

State games and anonymous games keep the single **Start over**.

## Recovery

For a battery game the recovery dialog collapses copies with identical battery
bytes into one entry ("In-game save N · {date}"), restoring and dated by the
newest copy carrying those bytes, plus "New game started" for resets, newest
first (`recoveryChoices()`). Because SRAM changes during play (see Saving), an
entry is a distinct battery copy, not necessarily a distinct in-game save. A
copy with no battery (a legacy snapshot-only baseline) is labelled "Restore
saved copy", since restoring it loads a snapshot.

## Legacy files

`media/emulation/{system}/saves/{user}/{game}.srm` and
`states/{user}/{game}/auto.state` are migrated once, on first launch, into a
`baseline` revision under `_checkpoints/`. After that the save resource
prefers the checkpoint artifact and the legacy files are inert. They are not
deleted.

## Restoring an in-game save by hand (operator)

When a player needs a specific in-game save back and the recovery dialog is
not an option, publish it as a battery-only head. With no snapshot, the next
launch boots straight to that save.

1. `GET /api/v1/emulator/checkpoint/{system}/{game}?user={user}&variant=wasm`
   gives `head.revision` and `provenance`.
2. Take the wanted battery bytes from
   `_checkpoints/{system}/{user}/{game}/blobs/{hash}.bin` (read via the
   container), base64-encoded.
3. `POST /api/v1/emulator/checkpoint/{system}/{game}/import?user={user}` with
   `{ expectedRevision: head.revision, captureId: <uuid>, sessionId: <uuid>,
   sequence: 0, provenance, snapshot: null, battery: <base64> }`.

Do it while the game is closed: a running console's next autosave would
conflict with the new head. Confirm with `emulator.progress.restored`, whose
`artifactHash` should equal the imported battery hash.

## Check on the real cores

The other tests use a stand-in core, and cannot see what a real one leaves out of a
snapshot. This check is **required** before a release, before a new core build goes live,
and after any change to saving, restoring or the start card:

```bash
EMULATOR_ENGINE_ROOT=<a copy of media/emulation/_engine> \
  npm run test:browser-platform -- emulator-core-moments --project=chromium
```

It needs `loader.js`, `emulator.min.js`, `emulator.min.css`, `compression/`,
`localization/` and the six `cores/*.protected-v1.data`; no ROMs and no server data. All
six tests must pass: each core opens a moment and an in-game save in a new boot. The cores
are not in the repository, so no automatic run does this. Without the variable the
browser-platform run prints one line that starts with `SKIPPED: saved games`, and that run
does not count.
