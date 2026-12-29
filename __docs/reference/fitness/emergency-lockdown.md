# Emergency Lockdown

A panic/safety action for the garage gym: an authorized adult presses a finger on the garage
reader **in any normal context** in the Fitness app — no unlock modal open — to lock the
display and power down the equipment. It opens a "hold to shut down" confirmation. A deliberate
3-second hold then fires a Home Assistant script that cuts the TV, speaker, fan, LEDs, and
heater, and holds the screen in a `LOCKED` state for a configured duration. On-screen words are
abstract: "locked", "release", never a role.

The lock is **per-household**, persists across reboot, and is reversible by an authorized scan.

## How a touch triggers it

The garage reader runs an always-on scan loop that resolves every real touch to a user and
broadcasts it. The frontend identity router is the single owner of what a scan means in the
moment: it inspects whether an unlock modal is open and what the lockdown phase is.

In a **normal** context (no modal), only a scan from an admin (`users.admin` in the fitness
config) matters — it opens the ceremony. The same people can release a lockdown. There is no
separate emergency group. A scan from anyone else in a normal context is ignored.

An admin must touch the reader **twice in a row**, within 15 s, before the scan counts as
theirs (`unlock.admin_confirm: false` turns this off). The first touch shows a "touch again"
message.

Two guards in `IdentityProvider.jsx` keep an ordinary unlock scan from opening the ceremony:
one within 4 s after an unlock modal was open is ignored, and the ceremony waits 400 ms so an
unlock that registers in that time cancels it.

**Scanner abuse** also opens the ceremony: a set number of failed scans inside a short window
(`emergency.abuse`) arms a commit on the server. If the browser has not locked by
`server_commit_delay_ms`, the server locks by itself. An admin scan during the ceremony
disarms it; the on-screen Cancel does not.

See [fingerprint-unlock.md](./fingerprint-unlock.md) for the scan/authority model and how the
reader is shared between the always-on loop and foreground unlock requests.

## The phases

Nothing is shown in the normal phase; the other phases take over the whole screen.

| Phase | What's on screen | Equipment |
|-------|------------------|-----------|
| `normal` | nothing | running |
| `triggering` | power glyph, "HOLD TO SHUT DOWN", a hold button, Cancel | running |
| `unconfirmed` | "Couldn't confirm the lock" (see below) | unknown |
| `locked` | inert "LOCKED — Back at H:MM" screen | shut down |

### Triggering (the ceremony)

The ceremony exists only on that screen, and doing nothing cancels it, so an accidental scan
heals itself.

- **Hold the button for 3 s** → the ceremony commits.
- **Release early** → nothing happens and the 10 s idle window starts again.
- **Tap Cancel, or leave it alone for 10 s** → returns to normal; **nothing is shut down**.
- **An admin scan** → returns to normal through `POST /emergency/abort`.

The powerdown sound plays when the screen reaches `locked` after a ceremony, and stops if the
lock is released.

### Commit → shutdown

On commit the screen flips to `LOCKED` **first**, and the Home Assistant shutdown fires after a
short buffer. The order is deliberate: the kiosk shows `LOCKED` while the equipment keeps
running for a beat, so the cutover isn't jarringly instant, and every screen observes the lock
promptly. The lock state is persisted and broadcast before the buffer, so all screens flip
together.

If the Home Assistant call fails, the lock does not strand the user behind a `LOCKED` screen
while the equipment runs on: the failure compensates by clearing the lock and returning every
screen to normal, and the failure is surfaced to the caller.

### Read order and an unconfirmed commit

The kiosk's reads of server state (mount, expiry re-check, commit reconcile) are
ordered against live broadcasts: any `fitness.emergency.locked` / `released` event
(or a confirmed local commit/release) that arrives while a read is in flight wins,
and the late answer is dropped (log `emergency.stale_read_dropped`). So a release
that lands during the mount read keeps the kiosk released.

If `commit` fails on the network and the follow-up read fails too, the commit may
still have landed, so the phase becomes `unconfirmed` (never `normal`): the overlay
reads "Couldn't confirm the lock" and the hook re-reads every 3 s until a read
answers (locked or normal) or a broadcast settles it. Retries stop on unmount.

A lockdown is also a **session end**. The normal end-of-session path never runs while the kiosk
is locked out, so committing a lockdown finalizes every active workout session and fires each
session's recap — done in the background so it never delays the screens flipping to `LOCKED`.

### Locked

The locked screen shows "LOCKED" and, when a window is known, the time it will lift. It is inert
to normal taps and keys. Two things end it:

- **Early release** — an admin scan on the reader returns the screen to normal at once. As a
  fallback, press and hold anywhere for ~3 seconds; the reader then waits for an admin finger.
- **Auto-release** — the lock clears itself once its window elapses; the screen drops back to
  normal on its own.

On app load the frontend reads the current lock state from the server, so a garage/browser
reboot lands straight back in `LOCKED` if a lock is still active. The far-future-window timer is
clamped so a long window can't misfire its expiry re-check.

## Music during the ceremony and lockdown

While the phase is anything other than normal, the menu music fades out and
`EmergencyPlaybackController` pauses the workout video and its music. Everything resumes where it
was when the phase returns to normal. The powerdown cue plays through the audio mix on the shared
cue element, at a fixed safety level; see [audio-duck-cues.md](./audio-duck-cues.md).

## With parental supervision

When the household's parental supervision is wired, a confirmed admin touch stops the garage
screen at once, with no ceremony. That stop has no end time ("Admin release required") and only a
new admin scan releases it.

## State and persistence

The single current lockdown is persisted per household as a small record — when it was locked,
who locked it, and the epoch the window lifts. There is at most one active lockdown at a time;
clearing it removes the record. A corrupt or partial record on disk is treated as unlocked
rather than crashing, and a record whose window has already passed self-clears on the next read.

## API

All under `/api/v1/fitness`. Commit and abort need a **recent pending detection** —
a scan the backend is holding from the always-on loop — and release needs a new admin scan, so an
arbitrary client can't lock or release without a real authorized touch. A commit while already
locked answers with the current lock.

| Method/Path | Purpose |
|---|---|
| `GET /emergency` | Current state: `{locked:false}` or `{locked:true, lockedUntil, lockedBy}` (self-clears when expired) |
| `POST /emergency/commit` | Finalize after the ceremony — `409` if no recent detection, `503` if the lock use case isn't wired |
| `POST /emergency/abort` | Confirm a cancel via an authorized scan → `{confirmed}` |
| `POST /emergency/release` | Release an active lock via an authorized scan → `{released}` |

WebSocket broadcasts keep every screen in sync: a lock and a release are each broadcast so all
fitness screens flip together (including the initiating one).

## Configuration

Household fitness config declares who may trigger and release a lockdown (`users.admin`, who
must have enrolled fingerprints) and, under `emergency`, the lockdown duration, the Home
Assistant script fired on commit, the powerdown cue and the abuse limits. Config is loaded at
startup; changes require a backend restart to take effect. Without a configured Home Assistant
gateway the ceremony opens but a commit answers `503` and nothing locks.

For operational procedures, troubleshooting, and the config keys, see the runbook:
[`__docs/runbooks/fitness-emergency-lockdown.md`](../../runbooks/fitness-emergency-lockdown.md).

## Observability

Structured events fire at every junction (component `emergency` on the frontend, `emergency.*`
on the backend): state queries, ceremony start and dismissal, the hold, the powerdown sound,
commit accepted/rejected/committed, cancel confirmed/denied, release/release-denied,
the Home Assistant fire, lock/expiry, and every return-to-normal carrying a reason so a
transition can always be traced to its cause.

## Testing seam

A URL seam forces the initial phase (`?emergency=triggering` or `?emergency=locked`) so the
overlay can be exercised visually or in e2e without a real authorized scan. Only the initial
phase is forced; live websocket/HTTP transitions proceed normally afterward.

## Source map

- Backend use cases and port: `__app_modules/wellness/fitness/server/application/usecases/` (trigger / release
  / get-state) and `__app_modules/wellness/fitness/server/application/ports/`.
- Domain value object: `__app_modules/wellness/fitness/server/domain/value-objects/`.
- Persistence: `__app_modules/wellness/fitness/server/adapters/persistence/YamlEmergencyLockDatastore.mjs`.
- Workflow: `__app_modules/wellness/fitness/server/application/services/EmergencyLockdownService.mjs`
  and `EmergencyAccessService.mjs`; scans in `server/application/identityRelay.mjs`.
- API routes: `__app_modules/wellness/fitness/server/api/fitness.mjs` (emergency endpoints).
- Frontend hook + overlay: `__app_modules/wellness/fitness/browser/hooks/` and
  `__app_modules/wellness/fitness/browser/player/overlays/`; trigger routing in
  `__app_modules/wellness/fitness/browser/identity/`; menu-music duck in `__app_modules/wellness/fitness/browser/nav/`.
- Operations: [`__docs/runbooks/fitness-emergency-lockdown.md`](../../runbooks/fitness-emergency-lockdown.md).
