# Kiosk friction lockout

A kiosk that is being mashed (random keys, repeated button presses, guessed codes) goes dark on its own for a while. It uses the same blackout and input lock as the parental shutdown tag, but starts automatically and ends on a timer.

## What counts as friction

Two kinds of signal feed one rolling per-device count (`KioskFrictionTracker`).

| Signal | Source |
| --- | --- |
| Rejected access codes | Server, from `ResolveAccessCode` |
| `ime-toggle-burst`: 10 keyboard-language toggles in 30 s | School browser, `frictionSentinel.js` |
| `shelf-door-burst`: 6 book-shelf door taps in 10 s | same |
| `rewards-board-burst`: 6 rewards-board openings in 30 s | same |
| `keypad-stray-burst`: 15 stray keypad presses in 30 s | same |

The browser sentinel sends one `POST /api/v1/device/:deviceId/friction-ping` per burst (its window empties after it fires), so steady mashing is one ping per burst, not one per press. The piano tablet reports through `MashWatch.jsx` on the same endpoint.

The tracker keeps `kiosk.friction-score` current in State Gates. The lockout starts when **6 signals land within 5 minutes** (threshold chosen from a 15-day replay: about ten trips in eight days, every one a real burst, none on an ordinary school day).

## What the lockout does

`KioskCooldownService.trip()` records a lockout for the device and the kiosk goes dark through the shutdown status path:

1. The School page shows "Too much button-mashing. The Portal is taking a break." for about 3 seconds, then blacks out.
2. Input is locked natively (`/lockdown/input`) with the lockout's end time.
3. A parent gets one note per lockout saying what tripped it.
4. The lockout is recorded with source `friction` (the tag records `nfc`), so logs and notes can tell them apart.
5. When a tag lockout and a friction lockout are both active, the later end time wins.
6. The friction count resets when a lockout starts, so the child does not return straight into another one.

## Length and escalation

Counted per device per **household-local** day (`#domains/shutdown/kioskCooldown.mjs`):

| Lockout today | Length |
| --- | --- |
| 1st | 10 minutes |
| 2nd | 30 minutes |
| 3rd and later | Held until local midnight |

A damaged cooldown file reads as "no cooldown" and logs a warning. A trip while a lockout is already running is ignored.

## Ending a lockout early

Admin → Household → Devices → **End break**, or `POST /api/v1/admin/household/shutdown/cooldowns/:deviceId/release`. `GET .../shutdown/cooldowns` lists the active ones. Release is logged as `kiosk.cooldown.released` with the actor.

## Log events

| Event | Meaning |
| --- | --- |
| `kiosk.cooldown.started` | A lockout began (`kind`, `score`, `lockedUntil`, `hold`, `countToday`) |
| `kiosk.cooldown.released` | A parent ended it early |
| `kiosk.cooldown.notify_failed` | The parent note did not go out; the lockout still stands |
| `kiosk.cooldown.on_changed_failed` | The blackout push to the device failed |

## Shutdown lock delivery

The same lock path serves the tag and the friction lockout. A lock that lands is logged at `info` (`shutdown.portal_sync_acknowledged`); a refused lock logs the device's own reason. The "didn't lock" alert waits 30 seconds after a lock request and, if it fails, retries once a minute and stops after five tries.

## Limits

- The friction day boundary in the tracker's claim is UTC; the lockout escalation day is household-local. This is deliberate.
- Scope is the Portal and the piano tablet. Other kiosks are not enrolled.
- There is no AI "purposeful use" check. Rules are counts only.

See also [Reliable parental Stop](./parental-stop.md) and the kiosk friction detection design in the ops docs.
