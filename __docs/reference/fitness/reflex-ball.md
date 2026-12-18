# Reflex Ball

A high-score Fitness game on the punching ball. The player is picked first; the first punch starts a run; every punch that lands within the streak window extends it. The run ends when the window passes with no punch. Opens at `/fitness/module/reflex_ball`.

Code: the streak engine, anti-cheat and record codec in `__app_modules/wellness/fitness/shared/reflexBall.mjs` (pure, used by the browser and the server); the widget in `browser/widgets/ReflexBall/`; the admin review in `browser/admin/ReflexBallReview.jsx`; server in `server/` (`YamlReflexBallRunDatastore`, `ReflexBallRunService`, `ReflexBallProvider`, `api/fitness.mjs`). The ball itself is described in the punching-ball sensor layer (`type: punching_ball` equipment, `ble_punching_ball` frames on the `fitness` topic).

## Play contract

- **Who.** The start screen shows the people in the workout, **Guest** and **Someone else** (everyone). A recognised fingerprint on any start screen (who, roster, ready) selects that player. **The fingerprint selects only: it never starts a run.** An admin's scan is ignored here (with no prompt open it is the app's emergency gesture), as is an unrecognised finger, a scan that needs confirmation, and any scan while an identity prompt is open. The game never holds an identity lock.
- **Start.** On Ready, the first punch at or above `force_floor` starts a run. Punches on the picker do nothing.
- **Continue.** A run continues while each punch lands within `streak_window_ms` of the previous one. A punch under `force_floor` is not a punch: it neither extends nor ends the run.
- **Missed frames.** When the ball's hit counter skips 1 to `max_missed_frames` punches and the time fits (gap ≤ window × (missed + 1)), the missed punches count toward the streak and are recorded as inferred. A larger skip ends the run as **interrupted**, not a fumble.
- **End.**
  - `fumble`: the window passed with no punch (the screen's clock allows `tick_grace_ms` of relay jitter). The run's end time is the last punch + window.
  - `interrupted`: the ball disconnected mid-run, reconnected, reset its counter, or skipped too many frames. The card says it is not held against the player; the run is still saved with its streak.
  - `stopped`: the player pressed End run, left the game, or the Fitness session ended.
- **Run over.** The card shows streak, best, peak force and average gap, the reason it ended, and the save state, for `summary_ms`; then Ready. A punch in the first second after a run ends is ignored (it is the end of the last swing); after that a punch starts the next run straight away.
- **Guest.** Guest runs show on screen and keep a guest best for as long as the game is open. They are never saved, never on the board, never in history.

## Screen

The play screen shows the player, a very large live streak count, a **Next punch** meter that drains across the window (red in its last 30%), a **Last punch** force bar, and the board: the player's best and today's best, and today's top runs for everyone (the player's own rows in gold). Keys: Change player, Exit; End run and Exit during a run; Again (or Retry save), Change player and Exit on the run-over card. Keyboard and gamepad navigate the menus only.

## Configuration

Under the `reflex_ball` key of the Fitness config. Every key is optional; a missing or invalid value falls back to its default.

| Key | Default | Meaning |
|-----|---------|---------|
| `equipment_id` | `null` | The equipment id of the ball. When null, the first `punching_ball` equipment entry is used. |
| `streak_window_ms` | `1000` | The most time allowed between two punches. |
| `force_floor` | `280` | The least raw force that counts as a punch. |
| `max_missed_frames` | `2` | The largest counter skip that still counts (when the time fits). |
| `tick_grace_ms` | `250` | Slack for relay delay before the screen's clock calls a fumble. |
| `summary_ms` | `6000` | How long the run-over card stays before Ready. |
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

A run is **suspect** when at least `min(signals_required, available signals)` flag. The browser computes the verdict for its own logs; **the server recomputes it on save** and that verdict is the one stored. The status is set at save time: `counted`, or `unverified` only when the run is suspect and `mode` is `mark`. A record-only run stays counted if the mode later changes.

An unverified run is hidden from every board, history and session view. It is kept with its flags and reasons. A parent verifies it in Admin → Fitness → **Reflex Ball review**; it then has status `verified` (with `verified_by`, `verified_at` and `previous_status`) and counts.

## Storage

One YAML file per run, under the household: `fitness/log/reflex-ball/<YYYY-MM-DD>/<run-id>.yml`, schema `reflex-ball-run/v1`:

- `run`: id, start and end times, streak, end reason and detail, Fitness session id, equipment id, the config the run was played under, stats (received, inferred, peak and average force, average gap, duration, interval CV, force trend and residual CV), the punch table (`at, gap_ms, force, counter, missed, seq`) and the heart-rate table (`at, bpm`, or null).
- `rider`: `user_id`, `selected_by` (`picker` or `fingerprint`).
- `verification`: the verdict as above.

Saves are idempotent on the run id (a repeat with different rider or start time is a `409`).

## API

Under `/api/v1/fitness/reflex-ball`:

| Method | Path | Who | Does |
|--------|------|-----|------|
| GET | `/board?userId=&since=` | the participant | `{ best, todayBest, today[] }` over visible runs; `since` is the start of the local day |
| POST | `/runs` | the participant named in `record.rider.user_id` | save a run (`201` created, `200` repeat) |
| GET | `/runs/:runId` | the run's participant | one run |
| GET | `/review` | admin | unverified runs, newest first, with flags and reasons |
| POST | `/review/:runId/verify` | admin | verify a run |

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
| `run.saved`, `run.save_error` | browser | runId, playerId, streak, status / error |
| `punch.light`, `punch.ignored` | browser (sampled) | force under the floor; punch with no player |
| `run.saved` | server | runId, userId, streak, endReason, status, suspect, flags, mode, intervalCv, forceResidualCv, hrRise |
| `run.verdict_differs` | server | runId, claimed, status: the browser's verdict disagreed with the server's |
| `run.verified` | server | runId, userId, streak, verifiedBy, flags |
