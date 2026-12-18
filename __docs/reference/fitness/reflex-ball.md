# Reflex Ball

A high-score Fitness game on the punching ball. The player is picked first; the first hit starts a **round**. The screen counts the round's **hits** (the ball's own hit counter) and the current **streak** (hits each within `streak_window_ms` of the last). A broken streak flashes "Missed!" and play goes on. The round ends when the player stops. Opens at `/fitness/module/reflex_ball`.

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
- **End of round.** After `round_idle_ms` with no hit (plus `link_wait_ms` if the link dropped since the last hit, plus `tick_grace_ms`), or when the player presses End run, leaves, or the Fitness session ends (`stopped`).
- **What is saved.** One record per round: its **best streak** as the run (the punches, stats and anti-cheat verdict of that streak, the heart rate in its span), plus `round: { hits, streaks, started_at, ended_at, duration_ms }`. Boards rank best streak; the index row carries `hits`.
- **Threshold evidence (2026-12-18, one adult, 108 hits in 111 s).** Rhythm gaps 0.3-1.7 s (median 0.72 s); **none in 1.75-2.0 s**; breaks 2.0-3.8 s; stops past 4.8 s. A 2 s window splits that round into streaks of 3-17 (best 17); 6 s idle keeps it one round. Before this, a 1 s window and runs that ended on every break or link drop scored the same play as a best of 3.
- **Round over.** The card shows hits, best streak, best ever and peak force, a line ("108 hits in 111 s, 14 streaks"), and the save state, for `summary_ms` ("Punch to go again."); then Ready. A punch in the first second after a round ends is ignored (it is the end of the last swing); after that a punch starts the next round straight away.
- **Guest.** Guest runs show on screen and keep a guest best for as long as the game is open. They are never saved, never on the board, never in history.

## Screen

A carnival midway at night (its own look since 2026-12-18; it no longer borrows the Skyline games' 8-bit kit): tent stripes, a marquee of gold bulbs around the stage, numbers painted like sideshow signs, Roboto Condensed only. Styles in `ReflexBall.scss`, one size unit `--u` (1% of a 16:9 height; the garage kiosk is 1376x774).

- **Who's playing?** The household's faces, large, in bulb rings: the workout's people first, then the `primary` and `admin` user groups (`householdPeople` in `reflexBallPanel.js`). **Play as a guest** and **Someone else** (everyone, smaller faces) are quiet text links under them, with the fingerprint line.
- **Play.** Left, the **high striker**: each punch sends a puck up a tower towards a bell; at 900 of a fixed 1000 (the ball's raw force) the bell lights and swings. Middle, two signs: **hits** (teal) and the streak, **in a row** (red, ringed in bulbs; black with a red "Missed!" for 0.9 s when it breaks), and the round's best streak. Right, the board: the player's best and today's best, and today's top streaks (the player's rows in gold).
- **Round over** keeps the grid: "Round over" or "New best!", a line ("108 hits in 111 s, 14 streaks."), hits, best streak, best ever and hardest punch, the save state beside the player's name, and a bar back to Ready.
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
| `board_size` | `5` | Rows in today's top runs. |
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

An unverified run is hidden from every board, history and session view. It is kept with its flags and reasons. A parent verifies it in Admin → Fitness → **Reflex Ball review**; it then has status `verified` (with `verified_by`, `verified_at` and `previous_status`) and counts. A parent can also **void** a held-back run or any player's standing best there: status `void` (with `voided_by`, `voided_at`, `previous_status`); it never counts again. `validateRunRecord` refuses a run whose gaps exceed window × (missed + 1).

## Storage

One YAML file per run, under the household: `fitness/log/reflex-ball/<YYYY-MM-DD>/<run-id>.yml`, schema `reflex-ball-run/v1`:

- `run`: id, start and end times, streak, end reason and detail, Fitness session id, equipment id, the config the run was played under, stats (received, inferred, peak and average force, average gap, duration, interval CV, force trend and residual CV), the punch table (`at, gap_ms, force, counter, missed, seq`) and the heart-rate table (`at, bpm`, or null).
- `rider`: `user_id`, `selected_by` (`picker` or `fingerprint`).
- `verification`: the verdict as above.

A per-household index, `fitness/log/reflex-ball/index.yml` (`reflex-ball-index/v1`), keeps each player's top 20 runs by streak with status and suspect; it is updated on save, verify and void, and rebuilt once from the run files if missing. The board reads the index for bests and only today's date folders (at most 3 UTC dates) for today's runs; it never walks every run file. The server stores its own stats (`run.stats` from the punch table), not the browser's.

Saves are idempotent on the run id (a repeat with different rider or start time is a `409`).

## API

Under `/api/v1/fitness/reflex-ball`:

| Method | Path | Who | Does |
|--------|------|-----|------|
| GET | `/board?userId=&since=` | the participant | `{ best, todayBest, today[] }` over visible runs; `since` is the start of the local day |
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

## State Gates policy

The installed policy (revision 14) carries `fitness.reflex-ball`. A household that authors its own State Gates policy (`state-gates` household config, which overrides the installed one) needs the entry added: `tools/scripts/migrate-fitness-reflex-ball-policy.mjs INPUT.yml NEW_OUTPUT.yml CURRENT_STATE.json` writes a validated candidate with only that entry added and the revision bumped; the source is left unchanged and the candidate needs activating.
