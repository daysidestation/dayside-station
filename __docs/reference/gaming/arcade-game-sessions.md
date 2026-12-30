# Play Sessions — metered arcade time

How the house knows a game is being played, for how long, by whom, and what
happens when purchased time runs out.

---

## What a play session is

A **play session** is a period during which someone is actually playing a game on
a device. It is not the period a game was open, and it is not the time between
launching and quitting. It is the time the surface was observed *playing*.

That distinction is the whole point. A game paused, backgrounded, or sitting on a
title screen is not play, and billing it would charge a child for a game they
were not playing.

## The two surfaces

Games run on two unrelated surfaces, and the house treats them identically.

The **console emulator** on the living-room screen is a third-party application
that cannot be instrumented. It exposes no remote-control interface at all, so
play is *inferred* from outside: the kiosk reports which application is in front,
and the process's CPU consumption says whether it is emulating or merely open.
Both signals are needed — a misconfigured core leaves the emulator foregrounded,
alive, and burning no CPU with no game loaded, and the foreground signal alone
calls that play.

The **in-browser emulator** in the fitness app is ours, so it reports its own
lifecycle exactly and pushes observations over HTTP. It heartbeats while both
playing and paused: playing samples advance the meter, while paused samples
prove the loaded session still exists without adding time.

Both produce the same three events and are consumed identically. The only
difference visible downstream is **confidence**: an inferred observation is
accurate to the polling interval and says so; a self-reported one is exact.

Game identity and load state are separate facts. Every observation carries
`loaded: true | false | null`: a confirmed load may open a session even before
the title is known, while an unknown title never means that the game ended.
Each load also carries a stable `loadId` (the device log filename or browser
launch key), so switching two unidentified games still produces a real end and
start. The load time is retained separately from `startedAt`; billing begins
only with the first confirmed playing observation.

A page whose game did not start says so once, with `loaded: false` and
`failure: { code }`. The codes and their words are one list,
`shared/contracts/media/gameStartFailures.mjs`: `NO_COPY` (the game file is not
here), `ROM_REFUSED` (this screen may not read it), `SAVE_UNREADABLE` (the saved
game is damaged; it is left as it is) and `CORE_FAILED` (anything
else that kept the first picture away). The page sends the code only; the route
refuses an unknown one and drops any words. Such a report opens no session and
bills nothing. It is logged as `arcade.game.start_failed` and handed to
`onStartFailed({ deviceId, contentId, code })`, so that whoever
[sent the game](../devices/commands.md#sending-a-game) reads why. The heartbeat stops with it, and starts
again when "Try again" puts the start card or the game on the screen.

A page that closes a game which was sent to it says so in its last report, with
`loaded: false` and `closed: { sendId, why }`. The reasons are one list,
`shared/contracts/media/gameCloseReasons.mjs`: `player` (Exit game in the menu), `sender`
(stopped from another device), `time-up`, and `screen` (Back, or something else opened in
its place; the screen cannot tell who asked). The session ends first, and then the send
([Closing ends the send](./emulator-progress.md#closing-ends-the-send)). A page that is
reloaded, or a save loaded in the middle of play, sends no `closed`. Such a report is
repeated until it is heard, so it can come after another load has begun there (`loadedAt`
tells them apart): it then ends the send, and leaves the session of the newer load alone.

A page that shows its own device activity for the game says `activityBy: 'screen'`, asked anew for each report
(`activitiesTakenAs`: the station has given this page a lease). The fleet then adds no `game.session` row of its own, so
there is one row and it carries the page's controls. The device state goes on as before.

## What is published

Sessions are announced on both `arcade-session:<deviceId>` and the house-wide
`arcade-game-sessions` topic as `arcade.session.started`, `arcade.session.progress` and
`arcade.session.ended` — one definition, `ARCADE_SESSION_EVENTS` in
`shared/contracts/media/topics.mjs`. Both clocks also accept the older
`play.session.*` names, and each logs an `unknown-event` warning for anything
else on its topic, because a clock that filters on a wrong name shows no timer
and gives no other sign. Both topics replay the current open session(s) when a
client subscribes, so a page mounting during a pause does not wait for another
heartbeat to learn what is open.

Each message carries the session's identity (device, session, status), what is
being played (content id, title, emulated system and its label), whose time it
is (user id and display name: the [payer](#attribution)), how many compatible controllers were connected,
cumulative played time and its accuracy bound, and where the countdown may be
drawn on this system's bezel. When enforcement emits a warning, that progress
message also carries granted/remaining time and warning copy.

Played time is always the **cumulative total** for the session, never an
increment. A duplicated, retried or replayed message therefore cannot double
count, and a dropped one costs nothing because the next carries the truth.

The same sessions are also projected into `device-state:<deviceId>`, so a device
playing a game appears in the media device view exactly as a device playing a
video does. That projection is the authoritative writer until the play session
ends; generic kiosk heartbeats are suppressed during that window so they cannot
make an active game flicker to idle. A game is content on a device; it needs no
separate view.

A game has one id on every surface: `arcade:<system>/<game-id>`, its place in the
household's catalog. The living-room console reports that id. The web library reports it
for a game whose manifest names its `catalog_id`, and `arcade:<library system>/<library id>`
for a game that has none (`playedGameId` in `shared/contracts/media/itemFormat.mjs`).

Sessions recorded before a game was linked keep the id they were written with; nothing is
rewritten. What reads an id:

| Reader | Old ids |
|---|---|
| `GET /devices/:deviceId/history`, `GET /usage` rows | Shown as recorded, so a linked game can appear under two ids across the day it was linked |
| `GET /usage`, played time by title | Groups by the title text, never by id. A game with one title in both libraries is one row, before and after |
| `arcade_session_policy.titles.<content id>` | Matched against the id the start check was asked for (`retroarch:<system>/<game-id>` from a launch). The web player does not ask with its meter id, so no limit changes |
| The Library and device state | Know a game by the form of its id (`isGameId`), which both ids have |

### A game that is open but not played yet

A game opens on a start card ("Continue the saved game"), on the question which recovery copy to use,
or on its first picture. From then on
every report from the page carries `opened: true`. The first report goes out while the game is still loading
and says `opened: false`; an older page leaves the field out, which means the same.

An opened game with no session is projected into `device-state:<deviceId>` as `paused`, with the game as its
current item, on every beat. So the screen counts as busy ("Replace it?") and whoever sent the game can see
that it opened. No session is opened and no time is billed: that still takes the first playing report.

| What happens | The device state |
|---|---|
| The game is played | The session takes over, under its own session id |
| The game is closed first, or another one loads | `idle`, once |
| The page is reloaded, with no close heard | Free with the page's own first idle beat 15 seconds or more after the last game report |
| The page is gone, or the screen lost its connection | Offline, and so not busy, 45 seconds after the last report. The next report brings the game back |

The log has one line when a game opens (`arcade.game.opened`) and one when it goes unplayed
(`arcade.game.closed_unplayed`), and none for the beats between.

## How played time is counted

Time accrues only across consecutive observations that both saw play. Pauses,
backgrounding, idle title screens and the gap across a relaunch contribute
nothing, because they never form such a pair.

Two rules protect the count:

- **A launch is an intent; playing is an observation.** A session becomes
  billable only when play is confirmed, so a launch that never produces a game
  never charges anyone.
- **A silent observer cannot bill the silence.** An interval longer than the
  trusted window is credited only up to that window; the rest is recorded as a
  blind spot rather than quietly becoming time played.

## When the house cannot see

`unknown` is a first-class state. When a device cannot be reached, the meter
neither accrues time nor ends a session nor stops anything — "I could not tell"
is neither "playing" nor "stopped".

That is safe only because blindness is actively fought rather than tolerated.
Observation degrades through alternate channels before giving up, a watchdog
raises an alarm when a device goes stale, ticks are failing, the meter can no
longer distinguish playing from paused, or confirmed play fails to produce a
durable session for two consecutive observations. Alarms fire on transitions
rather than repeating every interval.

The kiosk app's report of what is in front (`GET /lockdown` on the Android kiosk
app's control port) is the primary presence signal. If that REST call fails, the observer reads Android's focused activity over ADB and continues with
the same process/CPU confirmation. Only when neither presence channel can answer
does it publish `unknown` from channel `none`.

An open session also has its own house-wide liveness owner. If any surface stops
reporting beyond the configured tolerance (60 seconds at the normal ten-second
poll), the durable record is settled as `lost` with only witnessed time and the
normal `arcade.session.ended` event is emitted. This covers browser tabs and other
push reporters as well as configured console pollers. `lost` is no word that the game is
over, so the fleet is not told `idle`: the device state goes "Out of date" and then offline,
as for any screen that is not heard from, until the game or the page's own idle beat is
heard again. At startup, reconciliation
discovers every persisted device id, so a browser-only session cannot survive a
backend restart indefinitely merely because it is absent from the ADB polling
configuration. Override the tolerance with
`games.yml → arcade_sessions.stale_after_ms` when a surface has a deliberately
slower heartbeat.

Afterwards, the device's own session logs are compared against what was
observed. Those logs give an exact start time and name the content that was
loaded — but they do **not** give an end: across the living-room device's
history, the median session stops writing 28 seconds in, and most stop within a
minute. So a session the meter missed is reported as a gap with a known
beginning and an unknown duration. The device log filename is persisted as
reconciliation evidence, so the same missed session alarms once rather than on
every backend restart. Unseen time is surfaced, never invented. This comparison
reads the logs over ADB, so it runs in the background once the trackers have
started, with every device read in parallel: an unreachable kiosk costs tens of
seconds of ADB timeouts and must not hold backend startup.

## Attribution

A session is charged to one person, the payer (`userId`). `participants` names who plays
when the server knows it. Whoever started the game pays:

| How it started | Payer | `participants` |
|---|---|---|
| Sent to the screen, for a player | The sender | The player |
| Sent to the screen, for nobody ("just play") | The sender | Nobody |
| Launched on a console, by a [sender the server knows](#who-is-asking) | The sender | Nobody |
| Launched on a console, by somebody unknown | Nobody; logged as `arcade.session.payer_unknown` | Nobody |
| Opened by hand in the browser player | The player the page names, or nobody | Nobody |
| Opened by hand on a console | Nobody, or whoever an authorisation at the reader names | Nobody |

The server takes the sender from its own record of the send (`sendFor`, joined in
`app.mjs`), which lasts two hours after the send or its last save, or until the game is closed. While
that record lasts, the same game after a reload is still the sender's; after a close it is
opened by hand. A name from the
page never decides who pays for a sent game, and a payer never changes once there is one.

`LaunchService` reports every start it allowed (`recordStart`), and the arcade keeps the
latest one per device (`LaunchedGames`). A launch pays for one load: the first one of that
title seen within five minutes, for as long as it runs. The same game opened again by hand
is a new load, and is charged to nobody. The record is in memory, so a restart between the
launch and the first sight of the game leaves the payer unknown. Later on a restart changes
nothing: when a session was closed as lost while its game ran on, the next one of the same
load (`loadId` and `loadedAt`) keeps its payer and participants.

While a game has no content id yet, nobody pays, whoever the page names; the question is
asked again when the id is known.

Live activity names the player, not the payer.

A parent's time has no limit, and a child's is counted, whichever way the game started. A
parent is who [play hours do not bind](#before-a-game-starts), or a holder of
`arcade.play-unlimited`. The market's arcade grants ask the same question about parents, not the market's own list; there the permission alone is not enough.

Shared play — several children
on the couch — is attributed to an admin, who has unlimited time; that removes
any need to work out who is holding a controller.

Identity is confirmed at the household fingerprint reader. Because the reader is
in a different room from the screen, authorisation and play are separated in
space and time, so an authorisation names what it permits, expires if unredeemed,
and is recorded on the session it opens. A walk to the reader is not a blank
cheque.

The browser arcade asks for an admin's fingerprint before the first launch of a
session, on every browser in the house — the garage kiosk, a tablet, a laptop.
A developer's own localhost is the only exemption. A household may switch the
approval off in the emulation settings (`adminGate: false`); the arcade then
opens to anyone, and both the backend and the arcade log a warning on every load
and launch it lets through, so an approval that is off is never silent.

Controllers are counted as supporting evidence, not as proof of participation:
a pad paired but idle is not a player. On Android, counting requires looking for
an analog stick — the television's own remote reports itself as a gamepad, and
the air-mouse reports a joystick.

The Shield's AudioBridge companion is deliberately not a gameplay signal. Its
current port is a single-client microphone PCM stream: opening it starts audio
capture and occupies the client slot, and its protocol exposes no application,
content, controller or heartbeat state. Treating “AudioBridge process exists” as
“a game is playing” would recreate the same foreground-only false positive this
meter was built to avoid. A future companion telemetry endpoint can be an
additional independent rung, but it must be separate from the audio socket and
must report evidence rather than mere APK liveness.

## Budget and ending

The gaming side never sees currency. It asks for a **grant** — "this session may
play this long, for this person" — burns it, and reports what was played.
Coins, tokens, exchange rates and expiry all live in the economy, so pricing can
change without touching the arithmetic that bills a child.

What the grants port (`IArcadeGameTimeGrant.forSession`) may answer, and what
the enforcer does with it:

| Answer | Meaning | Enforcer |
|---|---|---|
| `null` | no grant: this source has nothing to say about the session | enforces nothing |
| `{ grantedMs: null }` | unlimited, said explicitly | never warns, never stops |
| `{ grantedMs: 0 }` | no time at all | stops the game |
| `{ grantedMs: <ms> }` | a ceiling on the session's cumulative play | warns on the ladder, stops at zero |
| a grant with `grantedMs` left out, not a number, or negative | malformed | enforces nothing on that check and logs `arcade.budget.grant_malformed` (error) |
| throws | the source failed | skips that check and logs `arcade.budget.grant_unavailable` (warn) |

Leaving the time out is not a way to say unlimited: only an explicit `null`
is. `assessBudget` throws `MALFORMED_GRANT` for a missing time.

The arcade's own grant ledger (`LedgerArcadeGameTimeGrants`) abstains on
purpose: a person with no time granted today, or with a total of zero, gets
`null` (no grant), not zero, so a game is not stopped the moment it starts
for somebody nobody has granted time to yet. A ledger that cannot be read
also answers `null`. An adult gets `{ grantedMs: null }`.

Whether play may begin at all is a policy question answered by the state gates:
time of day, schoolwork finished, which title, which child, how many controllers
are live — with affordability as one input among those, not the gate itself.

Enforcement is explicitly configured at `games.yml → arcade_sessions.mode`.
The default is `observe-only`: sessions, history, event traffic and clocks all
run, but nothing warns or stops a game. Set the mode to `enabled` only when the
grant policy and termination behavior have been intentionally commissioned.

When enforcement is enabled and time runs out, the player is **warned before
anything is taken away**, at
five minutes, one minute and twenty seconds, on screen and out loud together.
This is a requirement, not a courtesy: stopping an emulator from outside cannot
make it save first, so ending a session destroys unsaved progress. After a blind
spot that crossed several rungs at once, the most urgent one is announced — the
useful thing to say is the one still true.

At zero the game is stopped and the screen returns to its kiosk. A stop that
fails does not settle the session, because the game is still running and
recording it as finished would stop the meter while a child keeps playing.

### Market-priced time

The household market (`__docs/reference/economy/market.md`) is the grants port
the backend wires (`grants: economyApi.market.arcadeGrants`). The order the
two sources are asked in belongs to one adapter,
`CompositeArcadeGameTimeGrants`: the market answers first, and the arcade's
own grant ledger is asked only when the market abstains with `null` (market
config invalid, market not live, or `market.arcade.unpaid: allow`). A denial
(`grantedMs: 0`), an unlimited grant and a limited grant each stand as the
answer with one source asked. A market that throws is a failure, not
abstention: the error is passed on, the ledger is not asked, and the enforcer
skips that check. `mayStart` and `sessionEnded` go to the market only.

The market keeps each session's offset on the paid sitting with the grant, so
a restart of the server, a switch to another game and a repeated report each
charge play once ([Sessions on a sitting](../economy/market.md#sessions-on-a-sitting)).
A grant carries its own
warning rungs (`ladderMs`, from `market.metered.warnings`), so the spoken and
on-film warnings follow the market's config. After a blind spot every rung at
or above the one announced counts as said, so "twenty seconds" is never
followed by "one minute". When a session ends the port is told
(`sessionEnded`): a game switch keeps the paid sitting, an expiry closes it.
The browser emulator meters its own market grant (`meter: self`), so the
arcade enforcer never tries to stop it.

### Before a game starts

Every path that starts a game asks `LaunchService.authorizeStart({contentId,
deviceId, senderId, accessContext})` first: `POST /api/v1/launch` (ADB) and
`GET /api/v1/launch/intent/<contentId>?device=<id>` (the kiosk starts the
intent itself, so without a yes it is never handed over), and
[a game sent to a screen](../devices/commands.md#sending-a-game), for the page that
will show it. `senderId` is the
member who asks, when that is known ([who is asking](#who-is-asking)). The first
refusal wins, and nothing is prepared or launched after one:

| Order | Question | Refusal |
| --- | --- | --- |
| 1 | Which device? | 400 `NO_TARGET_DEVICE` |
| 2 | Supervision, when it is on: may this game start on that screen? An approval counts only when it was given for that screen. | 403 with the supervision code |
| 3 | Play hours | 409 `OUTSIDE_SCHEDULE`, `details.nextWindow` and `details.opensAgain` (the same in words); or `SCHEDULE_UNREADABLE` |
| 4 | The launch gate | 409 `PLAY_TIME_NEEDED` or `NOT_ELIGIBLE`, `details.reasons` |

An intent asked for without `device` comes from a page loaded before pages named
their device. With supervision off it is not refused for that: the device and the
sender are unknown, so the play hours apply, and the log says
`launch.service.unknownDevice`. The gate is still asked, but cannot judge paid time
for a device it does not know.

**Play hours** are `schedule` in the household's `games.yml`: per weekday, a list
of `{start, end}` in the household's timezone. They bind children, not parents.

- No `games.yml`, or no `schedule` in it: no limit for anyone.
- A malformed `schedule`: closed all week, except to parents.
- A `games.yml` that cannot be read: closed, except to parents, with
  `SCHEDULE_UNREADABLE`. The log names the cause and the line once
  (`launch.service.scheduleUnreadable`), without the file's text.

A parent is a member who holds `games.start-for-member`, who is someone's guardian,
or whom the member list calls owner or parent, and who is no child or teen
(`isParent` in `gamePlayers.mjs`,
[who counts as a parent](../iam/README.md#starting-a-game-for-someone-else)).
If the look-up fails the sender is bound, and is looked up again at the next start.

When a rule for games refuses a send (400 or 409 from `GET /device/:deviceId/load`), the
reason is in `error` and once more in `message`. Phone apps from before these rules read only
`message`, and without it say that the screen is off.

#### A game opened by hand in a browser

The web player asks before each start, `GET /api/v1/emulator/games/<system>/<game>/start`.
The answer is `{ allowed: true }`, or `{ allowed: false, code, opensAgain }`, where
`opensAgain` is the next opening in words ("today at 3:00 PM"). Only the play hours are
asked (`LaunchService.authorizeOpened`): supervision guards the page's own app, and the
launch gate is for consoles.

| Who opens it, outside the hours | |
| --- | --- |
| Anyone at a TV, a panel or another shared screen, also when a parent is signed in there or unlocked it with a finger | Refused |
| A parent, signed in on their own phone or computer | Allowed |
| A child, or nobody signed in, on any device | Refused |
| Any screen, for a game that was [sent to it](./emulator-progress.md#games-sent-to-a-screen) and not closed, whoever is signed in there | Allowed: it was checked when it was sent |
| Any screen, for the game it was playing up to five minutes ago | Allowed: a page that was reloaded goes on, and is no new start |

The last row reads the device's last session (`wasPlaying.mjs`): still open, or given up as
`lost`. One that was closed, changed for another game or ran out of time is over.

This covers every page that hosts `GamePlayer`, the game app on a screen
(`/app/game/…`, or opened there by its id) and `/games/play/…`, with one exception by name.
**The garage arcade in Fitness is not asked** (`playHours: 'fitness-arcade'` in its host):
it checks who is there itself, so an admin's finger opens a game at any hour, on Sundays
under the [Sunday rule](../fitness/sunday-game-access.md). No other value has this effect,
and it has none in a host without an admission check. A game that is running when the hours
end goes on; its time is the meter's. Games earned by piano practice do not
use this player and are not bound.

The page asks and obeys, as a kiosk does for an intent. The game file itself is not
refused outside the hours, so this holds back people, not programs.

`arcade_session_policy.windows` in `games.yml` is a second, older set of hours, for
RetroArch titles only and with its own form (`{days, from, to}`). It follows the same
rule and the same timezone. **Use `schedule`.** Use `windows` only under
`arcade_session_policy.titles.<content id>`, to give one title hours of its own; where
both are set, both must allow the start.

### Who is asking

A page never names a sender. The server knows one in these cases; otherwise the
sender is unknown and is bound like a child.

| The start comes from | The sender |
| --- | --- |
| A person's own phone or computer, signed in, also for a game opened there | The session's member |
| A shared screen's own page | Unknown, whoever is signed in there: a session does not prove who is standing at the screen |
| A game sent to a screen | The member signed in on the device it is sent from, when that is their own |
| Admin, sent to a tablet | The member signed in on the socket the launch came on |

The page says where it runs in `X-Dayside-Device`. `fleet:<id>` is the person's own
only when `devices.yml` gives that device to them (`owner:`) and it is a phone or a
computer: a TV, tablet or panel stands in a room for everybody
([who a device belongs to](../devices/ownership.md)). Without the header the sender is
unknown.

Any other id (`browser:…`, `ephemeral:…`) counts as the person's own. The server takes the
page's word for it, so a shared computer, or a household screen on a page that does not
name it, passes as a personal one while a parent is signed in there.

A screen that asks for an intent asks for itself, so there the `device` it names must be
the person's own as well.

For a launch from Admin the tablet asks for the intent, and cannot know who pressed the
button. So when the server relays `kiosk.launch` it reads the session of the socket and
notes an order (`LaunchOrders`): device, title and sender, in memory, for one use within
a minute. It writes the order's id into the message, in place of any the page wrote, and
the tablet hands it back as `?order=`. An order that is used, ended or meant for another
device or title names nobody.

The socket does not say which device it belongs to, so Launch pressed in Admin on a shared
screen still counts as the member signed in there. Telling the two apart needs the
screen's verified pairing on the socket, which is not built.

### The launch gate

Launching a RetroArch title (`retroarch:*`) is itself a start of play, so the
gate asks `CheckArcadeGameEligibility`, for the sender and the device the game
would start on.

On a metered device (`arcade_session_observation: true`) with
`arcade_sessions.mode: enabled`, eligibility includes paid time: the grants
port's optional `mayStart({deviceId, userId})` answers before launch, with no
side effects. The household market says yes when the device has an open grant
(a child's paid time, or a grown-up's family time from the Bank's grown-up
panel) or a remote-start a child confirmed at the reader for that device in
the last 15 minutes (the Bank's **Play on another screen**); otherwise
`no_play_time`. It has no opinion (`null`, allowed) while the market is not
live or `market.arcade.unpaid: allow`. In observe-only mode it is not asked.

A refusal answers 409 with `code: PLAY_TIME_NEEDED` (no paid time) or
`NOT_ELIGIBLE` (any other reason: `arcade_session_policy`, blind meter) and
`details.reasons` (`launch.service.refused`).
The TV's launch card shows "No game time on this screen yet" with how to get
it, or "Games are not allowed right now" (`launch.blocked.gate`).

RetroArch opened some other way (the device's own launcher) is not gated at
launch; the enforcer catches it as unpaid play (`grantedMs: 0`) and stops it.

## The countdown overlay

A device shows a countdown only if its configuration declares one. The overlay is
durable device state that renders over everything that screen shows, not only
over games, so nothing infers it from "has a screen" or "can launch a game".

It is armed when play is confirmed and torn down when the session ends, rather
than left mounted and blank — it is a live view holding an open connection and
compositing over every frame. Arming on confirmed play also means a launch that
never produces a game puts nothing on screen.

It cannot take focus or absorb input, so it sits over a running game without
pausing it.

With no budget (observe-only) it counts **up**: time played, labelled
`played`. Between the ~10-second progress messages it extrapolates only while
the last message said the game was playing, and never more than 25 seconds past
it; a `paused` or `unknown` message freezes the number (labelled `paused` when
paused). Only session messages count as contact — the socket's own heartbeats
do not — so a backend that stops publishing turns the film grey after 45
seconds, and the next message restarts the clock. The timer field is always
shown, whatever the overlay config lists. A system with no bezel placement gets
a small pill in the top-right corner rather than a full-width bar across the
bottom of the game. Past an hour the clock reads `h:mm:ss`.

The film has no bundle, so it ships its own logs over its socket as
`arcade.film.*` (`context.app: arcade-film`): `loaded`, `subscribed`, `shown`
(clock, label, state, zone, rect, fit, shed), a `sample` once a minute,
`stale` / `recovered`, `disconnected`, `ended`, and `unknown-event` /
`handler-failed` / `page-error`. It renders nothing when it has nothing to say, and if it loses
contact it visibly degrades instead of continuing to tick: a frozen clock that
still looks authoritative would tell a child they have time they may not.

The film is a web page the kiosk draws over other apps. A device whose
`content_control.provider` is `dayside-android` gets
`DaysideAndroidArcadeGameOverlay`, which arms it with
`POST /kiosk/overlay {url, gravity}` and disarms it with
`POST /kiosk/overlay {url: ""}`. It checks that the page resolves before arming
and refuses to arm when it does not. On the Android kiosk app the web overlay and the text message are
separate layers: the film counts as armed when the answer says the web layer
is showing, and disarming clears that layer only, so a message put up from the
Admin console stays. A declared device on another provider, or with no usable kiosk address, is left
unmetered (`arcade.kiosk.unconfigured`) and the rest carry on. The kiosk client for each device
is chosen in `__app_modules/games/arcade/server/composition/kioskClients.mjs`.

Startup clears any overlay on a device with no open session, so a process that
died mid-session cannot leave a countdown on the family television.

The browser emulator subscribes to its own `arcade-session:<deviceId>` feed and
draws the same server-authoritative clock directly in its React tree. It follows the
same count-up and freeze rules, labels the number `played` / `paused` /
`offline`, and logs `arcade.clock.*` (`subscribed`, `first-message`, `stale`,
`fresh`, `ended`, `unknown-event`). It never
uses the Android device overlay. Paused messages freeze that clock, and a stale
feed is labelled offline rather than continuing to extrapolate.

## Live inspection

The HTTP surface is available under `/api/v1/arcade-game-sessions`:

| Endpoint | Answer |
|---|---|
| `GET /open` | Every currently open session in the house |
| `GET /devices/:deviceId` | The open session on one device, or `null` |
| `GET /devices/:deviceId/history?since=<ISO>` | Durable history for one device |
| `GET /usage?since=<ISO>&until=<ISO>` | Played-time rollups across devices |
| `GET /health` | Tracker state, failures, degraded/unrecordable status, blocked devices, and open-session monitor health |
| `GET /placement[?system=<id>]` | Validated countdown geometry |

What each clock was told is in the log store as `arcade.session.published`
(sessionId, playedMs, state, system, placement zone, display name): every
started/ended and every change of state at once, steady progress once a minute
per device. The overlay logs `arcade.overlay.arming` / `armed` (with the URL) /
`disarming` / `disarmed`. The deploy gate blocks while `GET /open` lists any
session, on either surface.

For live consumers, subscribe to `arcade-game-sessions` for the house or
`arcade-session:<deviceId>` for one surface. Every progress message is
self-contained; consumers do not need to retain the start event to interpret
the latest state.

## Where the countdown is allowed to draw

An emulated console does not fill the television. It is framed by bezel artwork —
a Game Boy shell, a Super Famicom fascia — with the game showing through a hole
in the middle, and that hole is a different size and in a different place on
every system. "Put the timer in the bottom third" is therefore not a placement:
on a Game Boy the bottom third is moulded plastic, and on an NES it is the game.

So placement is stated per emulated system, and the source is the bezel art
itself. For each system the configuration records the **game screen** — the hole
the art leaves — and an ordered list of **zones**: bands of surrounding chrome,
each carrying the largest patch of genuine negative space inside it. Negative
space means flat art: an empty moulded face, a painted panel, the black beyond a
letterbox. A logo, a button, a grille or a label all disqualify a patch, so the
countdown sinks into the design rather than sitting on top of it.

Every rectangle is `[x, y, w, h]` normalised to 0..1 of the output, so it means
the same thing at any resolution and to a screenshot as to the overlay.

The invariant that carries the value: **a zone never intersects the game
screen**. That is checked when configuration loads, not trusted, and a system
whose geometry has drifted is named and dropped rather than used — losing a
countdown's position must never cost the meter, and a countdown on top of the
game is worse than none.

The emulated system comes from the launcher catalog, never from the emulator
core: one core serves both Game Boy and Game Boy Color, and those have different
bezels. A session started by hand at the device opens without a title, so the
device's own logs are read while it is still running to fill the blank in — which
is what lets a hand-started game be placed at all, instead of waiting for the
next restart.

The surface is told where it may draw rather than knowing it. Given a zone it
fits its contents to the rect, and where the zone is too small to hold everything
legibly it sheds detail — supporting fields first, then the progress bar, then
the portrait — rather than clipping or shrinking type into illegibility. The
clock and the player's name always survive.

`GET /api/v1/arcade-game-sessions/placement` returns the whole table, `?system=` one of
them, so what the surface was told can be checked without reading the
configuration file.
