# Fingerprint Identity & Action-Unlock

Gates selected FitnessApp actions behind a fingerprint scan from an **authorized user**,
and arms the emergency lockdown ceremony, off a single continuous reader feed. Headline: a
child cannot open Dance Party from the menu; an authorized adult unlocks it by placing a
finger on the garage reader (DigitalPersona U.are.U 4500). Vocabulary is abstract — "lock /
unlock / authorized user", never role-specific.

## Identity event pipeline

There is **one** consumer of the physical reader, by design. The garage box runs an
always-on scan loop that broadcasts a *dumb* `biometric.scan` event on every touch; the
backend enriches it with identity + authorization facts and rebroadcasts a single
`fitness.identity.detected` event; the frontend routes that event by app context (is an
unlock modal open? what is the emergency phase?). The reader never decides "emergency vs
unlock" — the frontend does, from its own context. This removes reader contention by
construction.

```
garage reader (one owner: continuous scan loop)
        │  identify against full local template store, loop forever
        ▼
biometric.scan  { modality, matched, uuid }        ← dumb: just "this uuid touched"
        │  WebSocket → backend relay
        ▼
identity relay: uuid → user (fingerprint index), user → authz (locks + admin)
        │
        ▼
fitness.identity.detected  { matched, userId, finger, authz:{ admin, locks[] }, at }
        │  WebSocket → frontend
        ▼
frontend identity router (single owner)
   ├─ unlock modal open  → grant iff the match authorizes THIS lock; else "denied" (modal stays)
   └─ no modal open      → only admin matches act on the lockdown phase
```

The relay never sends template uuids to the browser; the frontend sees only the resolved
`userId` plus the authorization flags. A non-matching or unknown-uuid touch broadcasts an
`unrecognized` identity event (matched: false) so the UI can distinguish "wrong finger"
from "no scan." A touch that scores close to two people is also unrecognized
(`identity.ambiguous`).

An admin must touch **twice in a row**, within 15 s. The first touch arrives with
`confirmRequired: true` and grants nothing. `unlock.admin_confirm: false` turns this off.
While a player picker is open an admin's single touch is only a pick, with no admin power.

### Backend consumers of matches

`identityRelay.onMatched(fn)` registers a backend consumer of every recognized
match (`{userId, finger, admin, at, deviceId}`); it returns an unsubscribe. The
household market uses it to confirm fingerprint intents (purchases, gifts,
paid play). A consumer returns `true` when it was waiting for that person: such
a scan is legitimate even when the person holds no locks, so a child confirming
their own purchase never counts toward the scanner-abuse lockdown.

### Authorization facts

For each matched touch the relay computes, from the lock policy (below):

- **`authz.locks`** — every lock name whose authorized-user list includes this user.
- **`authz.admin`** — true when the user is in the fitness config's `users.admin`. Admins are
  the emergency authority; there is no separate emergency group. On an admin match the relay
  also stamps a short-lived
  **pending detection** (TTL ~30 s) that the `/emergency/{commit,abort,release}` endpoints
  consume — the guard that ties a destructive HA action to a real recent admin scan.

### Frontend routing

A single provider owns the emergency hook and an unlock sub-API, and installs one stable
subscription to the identity topic:

- **Modal open** (a consumer has registered an unlock for a named lock): a match grants
  only if `authz.locks` includes that lock (or `authz.admin`, for an admin-only prompt). A
  wrong finger sets state to *denied*, and a known person without the right sets
  *unauthorized*; neither closes the modal — only an explicit cancel or a granting finger ends it. On grant
  the provider resolves the consumer's promise at once. The success chime and a short
  "access granted" confirmation play over whatever was unlocked; neither delays it.
- **No modal open**: only admin matches matter. In the normal phase a match
  opens the lockdown ceremony; during the ceremony a match aborts it; once
  locked, a match releases the lock. See [emergency-lockdown.md](./emergency-lockdown.md).

The success chime is config-driven (`unlock.sound`; unset is silent), its loudness is the
audio mix's `unlock` asset, and it yields to a governance cue that is playing
([audio-duck-cues.md](./audio-duck-cues.md)). The cue element is primed from the unlock tap gesture so it plays even
in the menu where no player is mounted.

## Data model

### Lock policy — `household/fitness/config.yml` → `locks`
Maps each lock name to the usernames authorized to unlock it. A lock is **active** iff its
value is a **non-empty array**; absent/empty ⇒ the control has no gate.

```yaml
locks:
  dance_party:        [user_1, user_9]   # open Dance Party from the menu
  governance_bypass:  [user_1, user_9]   # bypass the HR/effort governance lock
  skip_content:       [user_1, user_9]   # play a sequentially-locked episode

  kids_playback:      [user_1, user_9]   # watch a protected Home session replay (below)
```

### Home session replay authorization — `fitness.yml → playback_unlock`

Biometric content authorization protects session replays watched from Fitness Home.
A recap timelapse shows recorded content in picture-in-picture, so when
`session_recaps: true`, any matching video in the session's `summary.media` requires
an authorized scan to watch that session's recap. The existing `playback_unlock`
config key holds the replay rules.

```yaml
playback_unlock:
  lock: kids_playback      # key of `locks:` above
  labels: [KidsFun]        # matching recorded Plex labels (case-insensitive)
  libraries: [TV Shows]    # matching recorded content libraries
  scope: show             # legacy field; replay grants always cover one session
  prompt_timeout_seconds: 60  # replay scan wait (default: the prompt's 10s)
  session_recaps: true     # enable authorization for Home session replays
```

The gate lives in `useRecapUnlock`, used by the Fitness Home session detail widget.
The recap is locked while classifying its recorded media. Matching labels require
an unlock; when labels do not decide it and library rules exist, classification
looks up `/api/v1/info/plex/:id` for `librarySectionTitle`. Lookup failures require
an unlock (fail closed). The poster shows a padlock; tapping it requests a scan.
An authorized match unlocks that session only. A wrong finger leaves the recap
locked; cancel or timeout dismisses the prompt and leaves the recap locked.
A protected recap also stays locked where no IdentityProvider is mounted. Events:
`recap_unlock.{locked,requested,granted,denied}`.

Live restricted content starts through exercise governance on every entry path,
including queue changes and restored items. The existing unattended startup policy
requires one eligible non-guest, non-exempt child to reach Hot when no configured
superuser is present; base requirements and later Warm/Hot challenges still apply.
A superuser in the live roster restores normal governance, and their departure
re-arms Hot startup. KidsFun labels remain intact for both governance and replay
classification. Explicit governance override, sequential skip, Dance Party, and
emergency fingerprint actions remain available under their existing lock policies.

`locks` must be surfaced to the fitness config the frontend reads (root or nested `fitness`
block); the gated surfaces look it up there.

### Enrolled fingerprints — `data/users/<username>/profile.yml` → `identities.fingerprints`
A **list** (multiple fingers per user). Each `id` is the on-box libfprint template uuid;
identify resolves a scan to that uuid → this user. Templates never leave the box; only uuids
live in the profile.

```yaml
identities:
  admin: true             # may enroll or delete OTHER users' prints (config-only; never written in-app)
  fingerprints:
    - id: 3f9c1a2e-...      # libfprint template uuid (real enrolled finger)
      finger: right-index   # standard finger name (left-thumb … right-little)
      enrolled: 2026-06-17   # enrollment date (metadata; presence of `id` is the signal)
    - id: sim-user-0001     # a `sim-` uuid is a SIMULATED finger for hardware-free testing
      finger: right-index
      enrolled: 2026-06-17
      simulated: true
```

> **Freshness:** an in-app enroll/delete reloads that user's cached profile immediately, so
> a newly enrolled finger is usable without a restart. A hand-edited `profile.yml` is still
> only picked up on the next config reload/restart.

## Play anyway (a phone asks, the garage reader decides)

When the workout has the garage video locked (governance `videoLocked`), the garage refuses the
phone's Play with `GOVERNED`. The phone may then ask again with `override: "governance"` (transport play;
`media/media-app-technical.md`, "Play anyway"). Owner decisions: a fingerprint is required, the override lasts until
that video ends or is replaced, and a cast asks "Replace it?" before interrupting (`SCREEN_BUSY`).

- **A phone cannot present a fingerprint**: the only reader is the garage's, and templates never leave it. So the
  override is a request, not a credential. `useFitnessCastReceiver` hands it to the playing `FitnessPlayer`
  (`requestGovernanceOverride` on the playback target), which runs the same `governance_bypass` scan as its in-player
  Unlock: the identity relay decides, from `fitness.yml locks`, whether the finger belongs to an authorised person.
  Only a matched, authorised scan lifts the lock; denied, cancelled or timed out leaves it locked and the video unplayed.
- It needs the `governance_bypass` lock configured (an active lock, on the kiosk) and a locked video; with no lock it
  answers `no-lock` and lifts nothing, and an unlocked video is just played.
- **Scope**: the grant is the player's runtime `bypassActive`, cleared when the playing item changes, so it covers that
  one video and ends when it ends or is replaced. It is never carried to the next item or the next session.
- **Log**: home logs the request (`session-control.governance-override-requested`: who asked from which device, of
  which screen, when); the garage logs `fitness.cast.override`, `fitness.cast.override_result`
  {granted, reason, userId} and `governance.bypass_granted` / `governance.bypass_denied` {userId, contentId}.
- **Indicators on the garage screen.** While the finger is awaited, the unlock prompt's label reads "Play anyway ·
  <title>" (`UnlockPrompt`, `overrideAsked` in `FitnessPlayer`). Once a finger matches, `GovernanceOverrideBadge`
  (`player/overlays/`) shows "Workout lock lifted · this video only" in the player's top-left corner while `bypassActive`
  holds (the in-player Unlock raises it too), and it goes when the item changes. A solid chip: no translucency, no
  animation, absolutely placed (no layout shift), no taps.
- **Not built: limiting who may *ask* to a parent.** Home has no verified person for a phone's request: the phone sends
  only `X-Dayside-Device: fleet:<id>`, a header any local client can set, and the device owner is `devices.yml`
  configuration, not whoever holds the phone. A child's phone can ask, but cannot lift the lock: the fingerprint is
  the check. It needs a person-level sign-in on the phone (or a per-request credential home can verify) first.
  The person must be at the garage reader: the phone shows "Touch the fingerprint reader at <screen> to play anyway".

## Enrollment & management

Enrollment captures a finger into an on-box libfprint template and registers its uuid
against the user. It runs **entirely in the garage box's `dayside-sensor-bridge` service**, using the
box's own libfprint, its GObject-introspection binding and python3-gi (listed in the
service's `module.yml`). `fprintd` is **masked** so the service is the sole libfprint claimant
(the reader allows one claimant at a time).

### Storage
- **Template:** `<uuid>.tpl` in the on-box template store — the libfprint-serialized print,
  written on the garage box, outside the release folder, so it survives updates. The uuid is baked
  into the template, so an identify match resolves straight back to the uuid (and thus the
  user) with no side lookup.
- **Registry:** `data/users/<username>/profile.yml → identities.fingerprints[]` (see Data
  model). Only the uuid is registered; the template never leaves the box.

### On-box helper
A single JSON-on-stdout CLI (human progress goes to stderr so stdout stays parseable):

| Command | Effect |
|---|---|
| `enroll --uuid <uuid> --finger <name>` | multi-press capture (U.are.U 4500), writes the template, prints `{enrolled, uuid, finger, …}` |
| `identify --uuids a,b,c [--timeout S]` | one press, prints `{matched:true, uuid}` or `{matched:false}`; `--timeout 0` blocks until a touch or a preempt signal |
| `list` | device info (name, enroll stages, scan type) + stored template uuids |

> **Implementation gotcha:** keep the libfprint `Context` referenced for the device's entire
> lifetime. If it is garbage-collected while the device is open, libfprint **segfaults** on
> the next device call. The helper holds both context and device for this reason.

### Fingerprint Manager

A fitness widget for enrolling and removing fingerprints in-app, so a household no longer
edits `profile.yml` by hand to set up the reader.

#### Eligibility — fitness-scoped
Only **admin and primary** fitness users (`users.admin`, `users.primary`) can hold fingerprints —
they are the profiled users with a `data/users/<username>/profile.yml`. Inline `family`/`friends`
users are **not eligible**: they are never listed by the manager, and an enroll/delete
request naming one is refused with `403 not-eligible`.

#### Access model
The widget is open to anyone, but acting on a user's prints requires authority over that
user:

- **Trust on first use** — an eligible user with **zero** enrolled prints may enroll their
  first finger with no scan. This bootstraps the very first authorized user.
- **Self or admin after** — once a user has any print, enrolling or deleting one requires a
  live scan that resolves to that same user *or* to an admin. The identify gallery for that
  decision is the target's own uuids plus every admin's uuids, deduped.

Admin status here is the `identities.admin: true` flag in a user's own profile. It is separate
from `users.admin`, which decides `authz.admin` for scans. It is **config-only**: the manager reads it to decide who may act for others and to show an admin
badge, but never writes it. There is no in-app path to grant or revoke admin.

> **Reader path for management auth.** Unlike the gated actions above, the management
> self/admin scan does *not* ride the continuous broadcaster — it is a targeted identify
> against a specific candidate gallery. It runs as a **preempting `manage` request** through
> the reader arbiter (the request/result correlator), so it momentarily takes the reader
> from the continuous loop, then hands it back. The press-and-hold release of a lockdown uses
> the same request/response unlock topic.

#### Endpoints — `/api/v1/fitness/fingerprints`
- **`GET /fingerprints`** — lists eligible users with `{username, displayName,
  admin, fingerprints:[{finger, enrolled}]}`. Template uuids stay server-side; only finger
  names reach the browser.
- **`POST /fingerprints/enroll`** — `{username, finger, clientToken}`. Rejects an unknown
  user (`400`), a non-eligible user (`403 not-eligible`), a missing finger, and a finger
  already enrolled for that user (`409 finger-taken`). After the access gate and a successful
  capture it appends the new uuid to the profile and reloads it. `clientToken` lets the
  garage's capture-stage progress be rebroadcast to the right browser.
- **`DELETE /fingerprints`** — `{username, finger}`. Delete is **keyed by finger name**: the
  finger is resolved to its uuid server-side, refusing an unknown one. The uuid is removed
  from the profile and the on-box template is deleted.

#### WebSocket contract (management)
Enroll and delete are correlated requests relayed to the garage service over the existing
socket, mirroring the targeted unlock request:

- `fitness.enroll.request` → `fitness.enroll.progress` (rebroadcast per stage, tagged with
  the caller's `clientToken`) → `fitness.enroll.result`
- `fitness.fingerprint.delete.request` → `fitness.fingerprint.delete.result`

Enroll progress mirrors the hardware capture — the multi-press stage sequence the reader
expects — so the modal shows stage-by-stage prompts.

## How unlock is requested

Gated surfaces register an unlock for a named lock via the frontend identity provider and
await a verdict promise. There is **no per-request POST** for these — the verdict arrives
through the continuous identity feed. The provider owns a single unlock instance per
consumer (menu / show / player each own one).

| Surface | Lock | Behavior |
|---------|------|----------|
| Dance Party menu item | `dance_party` | Lock badge; tap → register unlock + prompt → launch the module on a granting finger |
| Governed show + sequential episode | `governance_bypass`, `skip_content` | "Unlock" affordance / locked-episode pill → on a `governance_bypass` match the whole show is marked to bypass governance; on a `skip_content` match the locked episode plays. State resets on show change |
| Fitness Home session replay | `playback_unlock.lock` (for example `kids_playback`) | Protected recap stays locked; tap → scan prompt → a match unlocks that session only |
| Show entry + video start while the supervising adult is away | admin (`registerAdmin('presence_gate')`) | Only when `presence_gate` is enabled; see [presence-gate.md](presence-gate.md) |
| Bluetooth screen → Edit buttons (a remote's button mapping) | admin (`registerAdmin('remote_buttons')`) | Kiosk-only like the other locks; a match opens the editor; see [controller-pairing.md](../gaming/controller-pairing.md#button-mapping) |
| In-player governance and cycling lock/failure overlays | `governance_bypass` | "Skip / Unlock" button → on a match a **per-item** runtime bypass releases the current lock only (cleared when the next item starts, so one unlock can't disable governance for the rest of the session) |

The same “Skip / Unlock” control is available on promoted cycling init, ramp,
health locks and terminal failure screens when `governance_bypass` is configured.
It authorizes a bypass for the **current video**, including its governance lock,
challenge display and lock audio. It does not abandon the challenge or count a
skipped challenge as success. Denial or cancellation retains the lock; advancing
to the next item clears the bypass, and a scan started for an earlier item cannot
unlock the new one.

The bypass is decided in `FitnessPlayer` but applied in one place:
`FitnessContext` (`setGovernanceBypassed` → `applyGovernanceBypass`), whose
`governanceState` is what the player, overlays, sidebar and the
[playback-budget meter](playback-budgets.md) all read. The GovernanceEngine's own
snapshot keeps its lock and is never handed to anything that can pause the video.

During cadence sensor recovery, the frozen cycling lock is not promoted and its
lock audio stops; the recovery dial stays visible. Base heart-rate governance can
still hold playback and show its normal lock panel and configured fingerprint
control. A fresh cadence signal restores the original cycling presentation.

A registered unlock shows the shared prompt with `scanning` / `granted` / `denied` states;
a wrong finger marks *denied* but keeps the prompt open; cancel/close clears the unlock and
resolves the promise as not-matched.

## Continuous scanner & reader health

The garage box runs an always-on scan loop that blocks on a full-store identify and
broadcasts `biometric.scan` on every real touch. It is the **default owner** of the single
reader (arbiter kind `scan`, preempts nothing). Targeted enroll / manage requests
**preempt** it through the reader arbiter — they abort the in-flight identify via an
`AbortSignal` (which the helper catches to cancel the scan and release the device cleanly),
take the reader, then hand it back so the loop re-arms. Always-on arming therefore never
blocks enrollment; a preempt simply frees the reader sooner for the enroller.

The loop's only real risk is libfprint/uru4000 degrading over long uptime (each scan
open/closes the device — thousands of USB claim/release per day). Guardrails:

- **Escalating backoff (circuit breaker).** A faulting reader is **not** re-probed at the
  fast re-arm rate. Fault streaks (identify-error / throw) use a backoff that doubles per
  consecutive fault up to a ~30 s ceiling, so a wedged reader gets one gentle probe per
  cycle instead of a USB claim/release churn storm that leaks handles and hard-wedges it to
  "Resource busy."
- **Always-logged device error.** Every fault is logged with its underlying message and the
  consecutive-streak count (never a blind "identify-error"), and a periodic heartbeat proves
  the loop is alive over long uptime.
- **One-time wedge alert.** Once a streak crosses ~10 consecutive faults the loop emits a
  single prominent "reader likely wedged — restart the service" alert.
- **Reset on progress.** Any real reader progress (match / sensed touch / clean preempt)
  resets the streak and backoff.

The reader loop delivers scans through the garage bridge's backend WebSocket. That
connection has two separate liveness barriers: a 10-second handshake deadline while
`CONNECTING`, and a 20-second reply deadline after it reaches `OPEN`. Failed attempts
retry with exponential backoff capped at 30 seconds. An independent 30-second watchdog
repairs a lost retry timer, and 120 seconds of continuous disconnection exits the
process so systemd (`Restart=always`, 5 s) starts it again.
`GET /health` returns 503 whenever this event channel is unavailable; a running HTTP
server without an event channel is not a healthy fitness bridge.

Recovery from a true wedge is `systemctl restart dayside-sensor-bridge`. Judge reader health
from the loop's logs, not from a manual probe — a raw helper `identify` returns "Resource
busy" on a *healthy* reader because the always-on loop already holds it.

## Hardware-free testing
Set the simulation env on the garage service and drive scans without a physical reader:
`auto-match` / `auto-deny` resolve every request a fixed way; `interactive` holds requests
until a CLI resolves them. The continuous loop, enroll, and delete all short-circuit the
reader in sim mode. See `__docs/runbooks/fingerprint-unlock-simulation.md`.

## Source map
- Backend identity pipeline: `__app_modules/wellness/fitness/server/application/` — the scan→identity relay
  (uuid→user index, user→authz, emergency pending-detection); the targeted unlock and
  enroll/delete request/result correlators and their live WS services; the management
  access policy (trust-on-first-use, self/admin gallery); the profile-write orchestrator.
- Backend API: `__app_modules/wellness/fitness/server/api/fitness.mjs` — `/fingerprints*` and
  `/emergency/*` routes.
- Backend persistence: `__backend/src/1_adapters/persistence/yaml/` — the user-profile
  datastore.
- Frontend identity + unlock: `__app_modules/wellness/fitness/browser/identity/` (the identity
  provider / router and its unlock sub-API), with the unlock prompt overlay and
  governance-bypass helper under `__app_modules/wellness/fitness/browser/player/`.
- Frontend gated surfaces: `__app_modules/wellness/fitness/browser/nav/` (menu) and
  `__app_modules/wellness/fitness/browser/player/` (show + player).
- Frontend manager: `__app_modules/wellness/fitness/browser/widgets/FingerprintManager/`.
- On-box (all in the `dayside-sensor-bridge` service):
  `__app_modules/wellness/fitness/services/fitness-controller/src/` — the WS server (subscribes to the request topics), the
  libfprint enroll/identify helper, the continuous scan loop, the single-reader arbiter, and
  the hardware-free sim. `FINGERPRINT_STORE` in
  `/etc/dayside/sensor-bridge.env` names the template store.
