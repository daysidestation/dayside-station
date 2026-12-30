# DoNow — Reference

**Design spec:** `ops:docs/superpowers/specs/2026-07-30-household-donow-dispatch-design.md`

DoNow is the household's "start this, there, now" dispatch facade. A single
`DoNowService` sits in front of seven surfaces (`portal`, `thermal`, `laser`,
`playback-hub`, `livingroom-tv`, `garage-fitness` and `piano-kiosk`) that
all answer the same question — *send this learner here right now* — without a
caller ever needing to know how any individual surface actually works. Every
`dispatch()` call resolves to exactly one of four outcomes (`dispatched`,
`pending_approval`, `denied`, `failed`), each carrying a human sentence the
caller's own surface (a printed slip, a UI toast) shows verbatim.

DoNow is household-level, not a School-only port: it mounts unconditionally,
independent of `school.yml`'s `lifecycle.enabled` gate. School is one consumer
of it, wired into the school lifecycle as a dependency, the same way any other
caller (a trigger, a cron job) would be.

## `donow.yml` (household app config)

Read once at startup via `configService.getHouseholdAppConfig(householdId,
'donow')` — a household with no file at all still gets a fully-functioning
DoNow with every surface degraded per-key, never a missing service.

| Key | Default | Meaning |
|---|---|---|
| `notifyService` | none | Dotted Home Assistant notify target (e.g. `notify.mobile_app_parent_phones`). It names the person who approves: `ApprovalNotifier` sends the request to the household member this target belongs to, through `NotificationService`. It is built only when this key is set, the notification service exists and the target belongs to someone. Otherwise `donow.notifier.unavailable` is logged at warn and requests still pend, un-notified. |
| `portalDeviceId` | `'portal'` | The device id the `portal` surface launches on. |
| `portalLaunchReplaySeconds` | `90` | How long a Portal launch can still be picked up by a page that was not listening when it was sent (`GET /portal/pending-launch`, confirmed with `POST /portal/launch-ack`). |
| `pianoKioskDeviceParam` | `null` | The Piano Kiosk tablet's `?device=` localStorage identity string (NOT a `devices.yml` id — see the screensaver shared-deviceId lesson). Required for the `piano-kiosk` surface to actually reach a tablet; absent, dispatch degrades to `{dispatched: false}`. |
| `livingroomDeviceId` | `'livingroom-tv'` | The `devices.yml` id `WakeAndLoadService` targets for the `livingroom-tv` surface. The surface's occupancy is also read for this screen id only (see "Living-room TV occupancy"). |
| `thermalPrinterLocation` | none (registry default) | Which entry of the house `ThermalPrinterRegistry` the `thermal` surface resolves. Absent uses the registry's own default printer. |
| `approvalTtlSeconds` | `120` | How long a `pending_approval` request stays open before it reads as expired on the approvals queue. Also the window `DoNowApprovals#repend`'s fresh expiry reuses (same duration as the original request). |

## Living-room TV occupancy

`livingroom-tv` is "active" only on evidence from that TV:

1. TV power off (the Home Assistant power sensor) → `idle`.
2. Power on, and the screen `livingroomDeviceId` was seen playing within the last two minutes → `active`.
3. Power on with no such activity → `idle` (a paused video or a menu does not block).
4. The power sensor or the screen activity source cannot be read → `unknown`.

"Seen playing" comes from the per-screen activity snapshot the screens report (the screen content tracker, passed to `createDonow` as `screenActivity`), read when occupancy is asked for. The two-minute window runs from the last time occupancy was asked and the screen was playing.

The `playback.log` progress event is shared by every player in the house and carries no screen identity. `PlaybackPresenceTracker` accepts a progress event only when its `deviceId` equals `livingroomDeviceId`; an event without a screen identity, or naming another screen, is ignored. A video lesson on the piano tablet or the fitness player therefore never marks the TV occupied. The event itself is unchanged and still serves observers that count playback across the house.

## `auth/donow.yml` (household secret)

`approvalsToken` is the ONLY authentication on `POST /approvals/:id/approve`
and `.../deny` — anyone holding the string can approve a parental-approval
request. It is a credential, so it lives in `household/auth/donow.yml` with
every other service secret, read via `configService.getHouseholdAuth('donow',
householdId)` (note the argument order is the reverse of
`getHouseholdAppConfig`).

```yaml
approvalsToken: <secret>
```

Falsy (no file, no key) means those routes take **no auth** — the same posture
the trigger router's `authenticate` guard takes elsewhere. Composition logs
`donow.approvals.no-token` at warn when that is the case, so an open approvals
endpoint is at least visible.

**How callers present it**, in precedence order (`readToken` in
`__app_modules/household/donow/server/api/donow.mjs`):

1. `Authorization: Bearer <token>` — preferred.
2. `token` in the JSON body.
3. `?token=<token>` — **deprecated**, still accepted so Home Assistant's
   existing approve/deny callbacks keep working. It lands in access logs and in
   notification URLs, so each use logs `donow.approvals.token.query_deprecated`
   at warn. Remove this branch once the HA automation posts a header and that
   warning no longer appears.

## `school.yml` — `programs:` (surface programs)

A `school.yml` `programs:` entry registers one `SurfaceProgramLauncher` — the
generic `IProgramLauncher` for a config-driven "go do this daily thing on that
surface" program (PE in the garage today; anything else tomorrow), with zero
new code per program:

```yaml
programs:
  - id: pe-daily              # stable id; must not collide with a
                              # code-registered launcher id (language)
    label: 'P.E.'             # human label; defaults to id
    surface: garage-fitness   # a registered DoNow surface id
    action: { episodeId: 'plex:901' }   # surface-specific dispatch payload
    subject: skills           # the subject shelf this program's units live under
    locationHint: 'in the garage'       # what a child reads for "where do I go"
```

`locationHint` is the one field worth calling out: it is what a child's agenda
slip and dispatch receipt read ("Daily P.E. — in the garage", "Starting in the
garage — off you go."). It mirrors a `launch:` curriculum unit's own
`labelHint` — author-supplied, because the console cannot infer it from a
surface id. Left unset, the offer and slip fall back to a generic,
location-agnostic wording ("go do this", "Starting — off you go.") rather than
assuming every program is Portal-hosted. A launcher whose program does always
run on one screen states that itself (`LanguageProgramLauncher` says "on the
Portal"); it is never a caller-side default.

`launch()` calls `DoNowService.dispatch` (`requestedBy: 'school-program'`);
`status()` derives `doneToday` by reading the DoNow dispatch log for a row
carrying this program's own `programId` for the learner, on the current study
day (two UTC shards, filtered by the household's local 4am boundary).

## Wording conventions

Two grammar rules the surfaces and the service jointly own:

- **Adapters return noun phrases with no article** from `label()`, lowercase
  except for proper names —
  `'garage fitness kiosk'`, `'quiz on the Portal'`, `'living room TV'` — never
  `'The garage fitness kiosk'`. `DoNowService`'s own templates (`` `The
  ${label} is busy right now.` ``) own the single leading article; a
  self-capitalized label doubled up into "The The garage fitness kiosk is
  busy right now." on a child's printed slip. The one place a label starts a
  sentence on its own — `ApprovalNotifier`'s push message — capitalizes
  it itself rather than assuming the label already does.
- **A pending slip says whether anyone was actually notified.**
  `DoNowService#actPend`'s message reads "...we asked a grown-up" only when a
  notifier is configured AND its call succeeded that time; with no notifier
  wired, or a notifier call that threw, the slip reads "...ask a grown-up"
  instead (imperative, not a false claim of a push already sent). The request
  still pends either way — approval via the API/approvals queue remains
  possible — the wording is the only thing that changes.
