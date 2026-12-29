# Reflex Ball

A Fitness game on the punching ball: keep the longest streak going. The player is picked first; the first hit starts a **round**. The screen counts the round's **hits** (the ball's own hit counter) and the current **streak** (hits each within `streak_window_ms` of the last). A broken streak flashes "Missed!" and play goes on. The round ends when the player stops. Opens at `/fitness/module/reflex_ball`.

Code: the round/streak engine, anti-cheat and record codec in `__app_modules/wellness/fitness/shared/reflexBall.mjs` (pure, used by the browser and the server); the widget in `browser/widgets/ReflexBall/`; the admin review in `browser/admin/ReflexBallReview.jsx`; server in `server/` (`YamlReflexBallRunDatastore`, `ReflexBallRunService`, `ReflexBallProvider`, `api/fitness.mjs`). The ball itself is described in the punching-ball sensor layer (`type: punching_ball` equipment, `ble_punching_ball` frames on the `fitness` topic).

## Play contract

- **Who.** The start screen shows the people in the workout, **Guest** and **Someone else** (everyone). The who and roster screens say up front that a signed-up player touches the fingerprint reader, and an unrecognised touch shows "Didn't recognise that finger" for 3.5 s. A recognised fingerprint on any start screen (who, roster, ready) selects that player. **The fingerprint selects only: it never starts a run.** While a start screen shows, the widget holds a **scan window** open on the server (`POST /scan-window`, refreshed every 45 s, closed when a run starts, while the grown-up unlock prompt is up, or when the game closes; it lapses after 90 s). During a window:
  - a recognised non-admin scan is expected: it is **not** counted as a failed scan toward the emergency-lockdown abuse threshold. An unrecognised finger still counts.
  - a recognised **admin** is a **pick** too, on one touch: the relay (`identityRelay` `onPickWindow`) sends `{ matched, userId, pick: true, authz: { admin: false } }`, with no two-touch confirm, no emergency ceremony and no admin session. Before 2026-12-18 an admin could not pick themselves at all: their confirmed pair was taken as the emergency gesture.
  - the grown-up unlock prompt closes the window *before* it arms the reader, so that touch is a real admin scan (two touches, admin authority).

  Outside a window an admin's scan is ignored here (it is the app's emergency gesture), as is a scan that needs confirmation and any scan while an identity prompt is open. The game never holds an identity lock.
- **School-day gate.** As the Skyline games: capability `fitness.reflex-ball` on the `school.day-complete` gate, fail-closed. A player whose school day is not done sees **Locked** (the reason) on Ready and Run over; punches do nothing. A **guest** has no identity, so is locked the same way. A grown-up's fingerprint (**Admin unlock**) unlocks for that player (or guest) until the player changes. If the gate closes mid-run the run ends as `stopped` (detail `locked`). Off-kiosk dev hosts (`localhost`) skip the gate.
- **Start.** On Ready, the first hit starts a round. Punches on the picker do nothing.
- **Hits are the ball's count.** Every frame the ball sends is a hit (`force_floor` is `0`: the ball's own threshold decides). When its 8-bit counter steps by more than one, the radio lost frames (around a link drop, 2026-12-18: up to 4 at a time); those hits count toward the round. A counter reset (the ball restarted) counts that one hit.
- **Streak.** A streak goes on while each hit lands within `streak_window_ms` of the last, judged per hit: gap ÷ (lost + 1). A longer gap breaks it (`fumble`); that hit starts the next streak, the streak number flashes red "Missed!" for 0.9 s, and nothing else changes. There is no countdown on screen. Hits lost across a break count toward the round but not toward either streak.
- **Link drops end nothing.** The ball drops its Bluetooth link every 7-38 s even mid-combo. Once it drops, the round clock waits `link_wait_ms` longer until the next hit (the first frame after a reconnect comes about 0.5 s later).
- **Link-down time does not break a streak.** A hit made while the link is down reaches the bridge only once the link is back (the frame came 1.2-2.1 s after the drop, 2026-12-18), so the first frame after a reconnect is late. For that frame the allowed gap is `streak_window_ms` × (lost + 1) plus the outage: drop to reconnect, counting only a drop after the streak's last hit and within `streak_window_ms` of it (a streak the silence before the drop already broke stays broken), and at most `LINK_GRACE_MAX_MS` (3 s, in `shared/reflexBall.mjs`). The outage is the only time the player could not be heard, so a pause around it still breaks (a drop just after a hit, 1 s down, the next punch 3.5 s on: allowed 3 s, broken). With two outages before the next hit, the later one counts (the link was up in between). The counter still decides how many hits there were; only the timing changes. The two times come on the frame itself (`punch.disconnectedAt` and `punch.reconnectedAt`, from bridges since 2026-12-18) or, from an older bridge, on the `disconnected` and `connected` link events (`data.at`); all are the bridge's clock, as the frame's `receivedAt` is. With no reconnect time known, no grace is given. Before this, a 22-hit rally (counter 88-109, 18:38; down 1.1 s, frame 2.25 s after the previous hit) scored 19 and 3.
- **End of round.** After `round_idle_ms` with no hit (plus `link_wait_ms` if the link dropped since the last hit, plus `tick_grace_ms`), or when the player presses End run, leaves, or the Fitness session ends (`stopped`).
- **What is saved.** One record per round: its **best streak** as the run (the punches, stats and anti-cheat verdict of that streak, the heart rate in its span), plus `round: { hits, streaks, started_at, ended_at, duration_ms }`. Boards rank best streak; the index row carries `hits`.
- **Threshold evidence (2026-12-18, one adult, 108 hits in 111 s).** Rhythm gaps 0.3-1.7 s (median 0.72 s); **none in 1.75-2.0 s**; breaks 2.0-3.8 s; stops past 4.8 s. A 2 s window splits that round into streaks of 3-17 (best 17); 6 s idle keeps it one round. Before this, a 1 s window and runs that ended on every break or link drop scored the same play as a best of 3.
- **Round over.** The card shows best streak, hits, best this week and best ever, a line ("108 hits in 111 s, 14 streaks"), and the save state, for `summary_ms` ("Punch to go again."); then Ready. A punch in the first second after a round ends is ignored (it is the end of the last swing); after that a punch starts the next round straight away.
- **Guest.** Guest runs show on screen and keep a guest best for as long as the game is open. They are never saved, never on the board, never in history.

## Screen

A carnival midway at night (its own look since 2026-12-18; it no longer borrows the Skyline games' 8-bit kit): tent stripes, a marquee of gold bulbs around the stage, numbers painted like sideshow signs, Roboto Condensed only. Styles in `ReflexBall.scss`, one size unit `--u` (1% of a 16:9 height; the garage kiosk is 1376x774).

- **Who's playing?** The household's faces, large, in bulb rings: the workout's people first, then the `primary` and `admin` user groups (`householdPeople` in `reflexBallPanel.js`). **Play as a guest** and **Someone else** (everyone, smaller faces) are quiet text links under them, with the fingerprint line.
- **Ready.** "Keep the ball going.", then the goal in large type ("Beat 12 in a row", or "How many in a row?" with nothing to beat), whose streak that is, "Punch the ball to start" and the ball's link line.
- **Play.** Two signs: the streak, **in a row** (red, ringed in bulbs; black with a red "Missed!" for 0.9 s when it breaks), and the round's **hits** (teal). Under them, the goal and the round's best streak. Right, the board. Along the bottom, the punch timeline.
- **Goal.** One streak to beat at a time (`streakGoals.js`), lowest first: the player's best this week, their best ever, the week's leader. Equal streaks are one goal, and equalling a goal does not beat it. Beating one shows "You beat 12, your best this week!" for 2.5 s, then the next goal. A guest chases the guest best.
- **Punch timeline** (`PunchTimeline.jsx`, geometry in `punchTimelineModel.js`). One dot per punch at its time; a bigger dot is a harder punch (raw force 200-1000); four colors taken in turn, one per streak; a red × in the gap that broke a streak; the longest streak bracketed with its count. A hit the ball counted but the radio lost is an outlined dot, spread evenly over its gap (its time and force are unknown). The line starts at 30 s and steps up (60, 90, 120 s and on) as the round outgrows it; dots shrink on longer lines. It is drawn from the round's `marks` in the engine and is not saved.
- **Board.** The player's best ever and this week, and **this week's best streaks**: each player's best, the leader first (of equal streaks, the earlier). The week starts Monday 4 am local, the household's school week.
- **Round over** keeps the grid: "New best!", "Best of the week!" (ahead of everyone this week) or "Round over", a line ("108 hits in 111 s, 14 streaks."), best streak, hits, best this week and best ever, the save state beside the player's name, a bar back to Ready, and the whole round's timeline. The hardest punch is not shown: it is not a goal.
- **Keys** are pills in the top bar: Change player and Exit (red); Admin unlock (gold) when locked; Retry save after a failed save; **End round** and Exit during a round. There is no Again key: a punch starts the next round. Keyboard and gamepad navigate the menus only.

## Configuration

Under the `reflex_ball` key of the Fitness config. Every key is optional; a missing or invalid value falls back to its default.

| Key | Default | Meaning |
|-----|---------|---------|
| `equipment_id` | `null` | The equipment id of the ball. When null, the first `punching_ball` equipment entry is used. |
| `streak_window_ms` | `2000` | The longest gap per hit that keeps a streak (was `1000` before 2026-12-18; see the threshold evidence). |
| `force_floor` | `0` | Raw force under which a frame is not a hit. `0`: every hit the ball counts counts (was `280`). |
| `round_idle_ms` | `6000` | No hit for this long and the round is over. |
| `link_wait_ms` | `6000` | Extra wait once the ball's link dropped since the last hit. |
| `tick_grace_ms` | `250` | Slack for relay delay before the screen's clock ends a round. |
| `summary_ms` | `6000` | How long the round-over card stays before Ready. |
| `board_size` | `5` | Players in this week's best streaks. |
| `anti_cheat.mode` | `record-only` | `record-only`: compute and save the verdict, mark nothing. `mark`: a suspect run is saved as `unverified`. |
| `anti_cheat.min_streak` | `15` | Runs shorter than this are not judged. |
| `anti_cheat.interval_cv_min` | `0.1` | Rhythm signal: flagged when the gaps' coefficient of variation is under this. |
| `anti_cheat.force_residual_cv_min` | `0.05` | Force signal: flagged when the force, after a log-linear trend is taken out, varies less than this. |
| `anti_cheat.hr_rise_min_bpm` | `5` | Heart-rate signal: flagged when the player's heart rate rose less than this. |
| `anti_cheat.hr_min_run_s` | `20` | The heart-rate signal is used only on runs at least this long. |
| `anti_cheat.signals_required` | `2` | How many signals must flag (of those available) for a run to be suspect. |

The game is a `games` entry in the widget registry, so the household's Sunday game gate applies (see `sunday-game-access.md`). It appears in a Fitness menu when the menu lists `id: reflex_ball`.

## Anti-cheat

For a run of `min_streak` or more, three signals:

- **rhythm**: the coefficient of variation of the gaps between punches (gaps that carry missed punches are left out). A ball swung by a machine or a pendulum keeps time far more evenly than a person.
- **force**: the variation of the forces around a log-linear fit. A swinging ball decays smoothly; a person's punches do not.
- **hr**: the player's heart-rate rise across the run (the highest reading in its second half minus the first), only when they wear a strap and the run is at least `hr_min_run_s` long.

A run is **suspect** when at least `min(signals_required, available signals)` flag. The browser computes the verdict for its own logs; **the server recomputes it on save** and that verdict is the one stored. The status is set at save time: `counted`, or `unverified` only when the run is suspect and `mode` is `mark`. Visibility is decided **at read time**: while the mode is `mark`, a suspect run that is not `verified` is hidden too, even one saved under `record-only`.

An unverified run is hidden from every board, history and session view. It is kept with its flags and reasons. A parent verifies it in Admin → Fitness → **Reflex Ball review**; it then has status `verified` (with `verified_by`, `verified_at` and `previous_status`) and counts. A parent can also **void** a held-back run or any player's standing best there: status `void` (with `voided_by`, `voided_at`, `previous_status`); it never counts again. `validateRunRecord` refuses a run whose gaps exceed window × (missed + 1) + `link_grace_ms`, and a `link_grace_ms` that is not a whole number from 0 to `LINK_GRACE_MAX_MS`. Any grace needs a `link_down_ms` from 1 to the window, with `link_down_ms` + `link_grace_ms` no longer than the gap.

## Storage

One YAML file per run, under the household: `fitness/log/reflex-ball/<YYYY-MM-DD>/<run-id>.yml`, schema `reflex-ball-run/v1`:

- `run`: id, start and end times, streak, end reason and detail, Fitness session id, equipment id, the config the run was played under, stats (received, inferred, peak and average force, average gap, duration, interval CV, force trend and residual CV), the punch table (`at, gap_ms, force, counter, missed, seq, link_grace_ms, link_down_ms`; `link_grace_ms` is the link outage the engine forgave that hit, 0 for most, and `link_down_ms` is how long after the previous hit the link dropped, null when no grace; records saved before 2026-12-18 lack these columns and read them as 0 and null) and the heart-rate table (`at, bpm`, or null).
- `rider`: `user_id`, `selected_by` (`picker` or `fingerprint`).
- `verification`: the verdict as above.

A per-household index, `fitness/log/reflex-ball/index.yml` (`reflex-ball-index/v1`), keeps each player's top 20 runs by streak with status and suspect; it is updated on save, verify and void, and rebuilt once from the run files if missing. The board reads the index for best-ever and only the week's date folders (at most 9 UTC dates) for the week; it never walks every run file. The server stores its own stats (`run.stats` from the punch table), not the browser's.

Saves are idempotent on the run id (a repeat with different rider or start time is a `409`).

## The week's streak as a gem contest

Fitness reports each learner's longest streak of the school week to the economy as the contest activity `reflex-streak` (`fitnessAchievementProvider.mjs`, from `ReflexBallRunService.periodRuns`). It pays nothing until the household's earn rules carry an `activity-contest` rule for it; see [the economy reference](../economy/economy.md). Only visible runs count, so a voided run gives the lead back. One learner leads: whoever reached the top streak first keeps it until someone beats it. A save, verify or void tells the Rewards Board to re-read.

## API

Under `/api/v1/fitness/reflex-ball`:

| Method | Path | Who | Does |
|--------|------|-----|------|
| GET | `/board?userId=&since=` | the participant | `{ best, weekBest, week[] }` over visible runs, `week` one row per player; `since` is the start of the week |
| POST | `/runs` | the participant named in `record.rider.user_id` | save a run (`201` created, `200` repeat) |
| GET | `/runs/:runId` | the run's participant | one run (`404` when hidden, unless the caller is a grown-up) |
| POST | `/scan-window` | the household (`fitness.write`) | `{ clientId, open }`: open or close a scan window (`{ open, expiresAt }`) |
| GET | `/review` | admin | `{ runs, bests }`: held-back runs with flags and reasons; each player's visible best |
| POST | `/review/:runId/verify` | admin | verify a run |
| POST | `/review/:runId/void` | admin | void a run |

## Logs

Browser events go through the app logger (component `reflex-ball`); server events through the backend logger. All are `fitness.reflex_ball.*`:

| Event | Where | Fields |
|-------|-------|--------|
| `mounted`, `unmounted` | browser | ballId, sessionId, config / phase, runId |
| `no_ball` | browser | no punching-ball equipment configured |
| `player.selected` | browser | playerId (null for a guest), by (`picker`, `fingerprint`, `guest`), previous |
| `fingerprint.ignored` | browser | reason (`admin`, `unrecognized`, `confirm-required`, `prompt-open`, `already-selected`) |
| `run.started` | browser (sampled) | runId, playerId, guest, force |
| `best.beaten` | browser | runId, playerId, streak, previous |
| `goal.beaten` | browser | runId, playerId, guest, goal, streak |
| `run.ended` | browser | runId, playerId, streak, reason, detail, peak/avg force, avg gap, newBest, previousBest, verdict, interval CV, force trend/residual CV |
| `run.save_acked`, `run.save_error` | browser | runId, playerId, streak, status / error |
| `runs.window` | browser (every 60 s with runs) | windowMs, runs, guestRuns, bestStreak, punches, reasons |
| `punch.light`, `punch.ignored` | browser (sampled) | force under the floor; punch with no player, or `reason: locked` |
| `seq.reset` | browser (sampled) | bootId, from, to: the ball's sequence went backwards under the same boot (taken as the new key) |
| `scan_window.error` | browser (sampled) | open, error |
| `access.verdict` | browser | the school-day gate's decision (from the shared access hook, scope `reflex_ball`) |
| `access.override_requested`, `_denied`, `_granted`, `access.revoked` | browser | playerId, guest, adminUserId / reason / runId, state |
| `run.saved` | server | runId, userId, streak, endReason, status, suspect, flags, mode, intervalCv, forceResidualCv, hrRise |
| `run.verdict_differs` | server | runId, claimed, status: the browser's verdict disagreed with the server's |
| `run.verified` | server | runId, userId, streak, verifiedBy, flags |
| `run.voided` | server | runId, userId, streak, voidedBy, previousStatus |
| `index.rebuilt` | server | runs, players |
| `scan.expected` | server | userId: a recognised scan during a scan window, not counted toward the lockdown |
| `scan_windows.no_relay` | server | no identity relay: windows are not wired |
| `link.fault`, `link.ok` | browser | the Ready screen's cause changed (see "When the ball doesn't show up") |
| `rehearsal.result` | browser | id, frames, lightFrames, guardedFrames, assumedDrops, rounds, hits, bestStreak, phase, build: a rehearsal check's count |

## When the ball doesn't show up

The chain from the ball to the screen has four links: the ball's radio, the garage bridge's monitor for it, the bridge's websocket to the server, and the server's relay to the kiosk. The Ready screen names the link that broke. Code: `shared/reflexBallLink.mjs` (`ballLinkView`), shown under the headline in `ReflexBallScreens.jsx`.

### What the Ready screen says

| Cause | Line under the headline | Means |
|-------|-------------------------|-------|
| `connected` | The ball is ready. | The bridge holds a link to the ball, or a punch arrived in the last 10 s. |
| `scanning` | The ball is asleep: a punch wakes it. | The bridge's monitor is running and looking for the ball. The ball sleeps when left alone and advertises again when punched. |
| `not-watched` | The garage bridge isn't watching the ball. | The bridge reports, but has no running monitor for the ball, or does not list it at all. Usually the bridge started without the app's device list (it keeps asking; see `BLE-TROUBLESHOOTING.md`), or a monitor restart failed. |
| `stuck` | The ball's link is stuck. It restarts by itself. | The ball's monitor has printed nothing for 35 s. The bridge kills it at 45 s and starts a fresh one. |
| `restarting` | The ball's link is restarting. | The monitor was killed or exited, and a fresh one starts 2 s later. |
| `bridge-silent` | No word from the garage bridge. | No device status has reached this screen for 20 s: the bridge is down, its websocket is down, or the server is not relaying. |
| `no-ball` | No ball is set up for this screen. | No `punching_ball` equipment in the Fitness config (or `equipment_id` names none). |

For the four faults the headline reads **Waiting for the ball** in place of "Punch the ball to start". A punch in the last 10 s always reads as ready, since it proves the whole chain works. Until the first status frame arrives (a bridge too old to send one), the line falls back to the ball's own link events: ready once connected, asleep otherwise.

### The status frame

Every 5 s the bridge sends one `ble_device_status` message on the `fitness` topic (`source: 'fitness'`, with the bridge's `bootId`): `at`, `configSource` (where its device list came from: `app-config`, `local-file` or `none`), `configPending` (still asking the app for the list), and `devices[]`, one per configured device with `equipmentId`, `type`, `state` (`connected`, `scanning`, `stuck`, `restarting`, `not-watched`), `restarts` and `silentMs`. The screen and the server judge it by when it arrives, never by its `at`, since the bridge's clock may differ from theirs. The states are defined in `BLE-TROUBLESHOOTING.md`.

### Server warnings

`BleDeviceWatch` (wired in `server/composition/ble-watch-runtime.mjs`) reads these frames against the Fitness config's equipment entries that have a `ble:` address and a type the bridge has a decoder for (`BLE_WATCHED_TYPES`: `punching_ball`, `jumprope`, `heart_rate`, kept in step with the bridge's `DECODER_MAP` by a test), and checks every 15 s. It warns once per episode and closes each episode with one `info`:

| Event | Level | When | Fields |
|-------|-------|------|--------|
| `fitness.ble.device_unwatched` | warn | a configured device has been missing from the reports, `not-watched`, `stuck` or `restarting` for 60 s | equipmentId, state, forMs, configSource, configPending |
| `fitness.ble.device_watched_again` | info | that device reads `connected` or `scanning` again, or was removed from the config (`reason: removed-from-config`) | equipmentId, afterMs, reason |
| `fitness.ble.device_restarting` | warn | the device's `restarts` count rose by 3 or more within 5 minutes, even if each restart recovered (a monitor that keeps dying alternates `scanning` and `restarting` and never stays bad for 60 s). A count that goes down (the bridge rebooted) starts a fresh baseline | equipmentId, restarts, addedRestarts, windowMs |
| `fitness.ble.device_steady` | info | 5 minutes with no new restarts after a `device_restarting`, or the device was removed from the config (`reason: removed-from-config`) | equipmentId, restarts, steadyMs, reason |
| `fitness.ble.bridge_silent` | warn | no status frame for 90 s; it stands for every device, so no device warnings are raised meanwhile | silentMs |
| `fitness.ble.bridge_back` | info | the first frame after a `bridge_silent` | silentMs |

Before the first frame since the server started it says nothing either way. A sleeping ball reads `scanning` and never warns.

### Kiosk log events

The screen logs a change of cause, judged from the bridge's reports only (a punch never flips it):

| Event | Level | Fields |
|-------|-------|--------|
| `fitness.reflex_ball.link.fault` | warn | cause (one of the four faults or `no-ball`), from, ballId, configSource, configPending, sentAt (the frame's own `at`) |
| `fitness.reflex_ball.link.ok` | info | cause (`connected` or `scanning`), from (the fault it left), ballId |

A fault that reaches the server shows up twice: `link.fault` from the kiosk at once, and `fitness.ble.device_unwatched` from the server a minute later. `bridge-silent` on the kiosk with no `bridge_silent` on the server points at the relay between server and kiosk only when it lasts more than about 90 s: a shorter bridge outage (a bridge restart, say) also gives that pair, because the server waits 90 s before it calls the bridge silent.

### Checking the counting end to end

`tests/live/flow/fitness/reflex-ball-rehearsal.runtime.test.mjs` replays one recorded round (2026-12-18: 104 ball frames, 108 hits, best streak 17, one round; `shared/fixtures/reflexBallRound20261218.mjs`) through the running server to a headless Reflex Ball page.

- It reads the deployed `reflex_ball` config from `/api/v1/fitness` and counts the frames locally with `createRehearsal` (`shared/reflexBall.mjs`) under it.
- It opens the page, connects a plain websocket client, and sends each frame wrapped as `type: 'reflex_ball_rehearsal'` (`rehearsal: { id }`, the frame under `frame`), then one `final: true`.
- The page counts them with the same `createRehearsal`, in a state of its own: they never reach the round, the screen, the saves or the board. On `final` it logs `fitness.reflex_ball.rehearsal.result` (with `phase` and `build`) and sets `window.__reflexBallRehearsal`. It keeps at most 4 rehearsals open at once.
- The check passes when the page's `frames`, `lightFrames`, `guardedFrames`, `assumedDrops`, `rounds`, `hits` and `bestStreak` match the local count, and the local count matches the recorded round. A failure names which part went wrong: the relay never delivered the messages, the build counted differently, or the household config changed so the round no longer counts as recorded.
- With `LOG_STORE_URL` set it also lists every screen that reported the same rehearsal id, so a garage kiosk open on Reflex Ball shows up with its build.

Time comes from the frames, so a burst counts the same as a replay at the ball's pace. Wherever the recording leaves room to guess (a reconnect with no recorded link frames, a punch just after a round ends), the rehearsal takes the stricter reading, so it never counts more kindly than the live screen.

```bash
TEST_FRONTEND_URL=<app url> LOG_STORE_URL=<log store url> npx playwright test \
  --config tests/_infrastructure/config/playwright.prod.config.mjs \
  tests/live/flow/fitness/reflex-ball-rehearsal.runtime.test.mjs
```

A pass proves that the deployed page build, the server's relay of `fitness` messages and the shared counting functions agree on a real round. It does not test the ball's radio, the garage bridge, or relay timing: the frames are sent in one burst from the test, not from the bridge. A build without the rehearsal handler ignores the messages, and the check fails on its count.

## State Gates policy

The installed policy (revision 14) carries `fitness.reflex-ball`. A household that authors its own State Gates policy (`state-gates` household config, which overrides the installed one) needs the entry added: `tools/scripts/migrate-fitness-reflex-ball-policy.mjs INPUT.yml NEW_OUTPUT.yml CURRENT_STATE.json` writes a validated candidate with only that entry added and the revision bumped; the source is left unchanged and the candidate needs activating.
