# Home Assistant bridge

Dayside Station shows up in Home Assistant as an integration: one device named
"Dayside Station" with entities a household admin chose to share. The Home
Assistant side is the custom component `dayside_station`, distributed
separately from this repo. This page covers the Dayside Station side.

Version 1 carries two things:

- **State gates, read-only.** Each exposed gate and subject is a
  `binary_sensor`. Home Assistant writes nothing to state gates and makes no
  claims.
- **Triggers, both ways.** An inbound trigger is a `button`: pressing it in Home
  Assistant fires the trigger in Dayside Station. An outbound trigger is an
  `event` entity: it fires in Home Assistant each time the trigger's effect is
  confirmed in Dayside Station (`effect: 'succeeded'`, see
  [Trigger events](../trigger/events.md#receipt-observation-and-effect)).

Nothing is exposed until an admin opts it in. A household with no exposure
config shows Home Assistant an empty device.

Code: `__capabilities/home-assistant-bridge/server`. The backend reaches it
through `__backend/src/5_composition/modules/homeAssistantBridge.mjs`.

## Layout

| Layer | Holds |
|---|---|
| `domain/Exposure.mjs` | `normalizeExposure` (validation and value canonicalisation) and `uniqueIdFor` |
| `domain/entities.mjs` | `gateEntityState`: gate evaluations to one binary sensor state |
| `application/HomeAssistantBridge.mjs` | `manifest`, `state`, `fireTrigger`, and the translation of bus events into stream messages |
| `application/StreamHub.mjs` | The Server-Sent Events fan-out, per household, with replay |
| `adapters/HouseholdExposureStore.mjs` | Reads and writes the exposure config |
| `adapters/YamlPairingStore.mjs` | Pairing codes and tokens, hashed, one file per household |
| `adapters/triggerCatalog.mjs` | Flattens the trigger registry into the candidates Admin offers |
| `api/homeAssistantRouter.mjs` | The routes Home Assistant calls (bearer token) |
| `api/adminRouter.mjs` | The `/admin/*` routes the Admin page calls |
| `api/bridgeRouter.mjs` | Mounts both under one router, the Home Assistant router first |
| `composition.mjs` | `createHomeAssistantBridgeModule(deps)`: builds the stores, bridge, hub and router, and subscribes to the event bus |

## Opting in

Admin, System, Integrations, Home Assistant, then the "Dayside Station" link
(route `/admin/system/integrations/homeassistant/bridge`). The page has:

- **State gates.** Each gate in the active policy with its subjects. Checking
  one exposes it as a sensor that is on when the gate is satisfied.
- **Triggers.** Grouped by location. "Press from HA" makes the trigger inbound
  (a `button`); the other switch makes it outbound (an `event`). NFC tags and
  state values are listed from the trigger registry; barcode and voice values
  cannot be listed, so they are added by hand (type, location, value).
- **Connections.** Paired Home Assistant instances, the pairing code button and
  revoke.
- **Preview.** The manifest Home Assistant would read now, with the entity ids
  Home Assistant will derive (`button.dayside_station_<name>`).

Every change saves itself: edits gather for 600 ms, then one `PUT` sends the
whole exposure. A refusal (4xx) puts back what the server last accepted and
shows the reason. A network or 5xx failure keeps the edits and retries with
backoff. Each save tells connected Home Assistant instances `manifest_changed`.

### Where it is stored

The household app config key `home-assistant-bridge`, which resolves to
`home-assistant-bridge/config.yml` under the household's config directory. It is
read fresh on every call, so an edit applies without a restart. Hand edits work
too. On read, a bare number (YAML reads an unquoted `1001` as one) is taken as
its string; an entry that is still not valid is skipped, logged
(`home-assistant-bridge.exposure.invalid_entries`) and listed in `invalid` on
`GET /admin/exposure`, so the other entries keep working and Admin still opens.
Admin shows a notice with the count and a folded list of each entry (kind,
position, field, reason); its next save rewrites the file in
normalized form without them (derived unique ids are never written). A save is
strict: any bad entry is 400 `INVALID_EXPOSURE` and nothing is written.

```yaml
gates:
  - id: school.day-complete       # a gate id in the active State Gates policy
    subject:
      kind: learner
      id: learner-a
    name: Learner A day complete  # the entity name in Home Assistant
triggers:
  - location: den
    type: nfc
    value: "04:A1:B2:C3"          # stored as 04a1b2c3
    name: Story time
    inbound: true                 # a button in Home Assistant
    outbound: true                # an event entity in Home Assistant
  - location: den
    type: voice
    value: Play Jazz              # stored as play_jazz
    name: Jazz
    outbound: true
```

`type` is one of `nfc`, `state`, `barcode` or `voice`. `inbound` and `outbound`
are on only when they are exactly `true`. A trigger
with both off is shown to Home Assistant as nothing.

### Unique ids

Home Assistant keys its entities on these, so they must not change when a name
does. Parts are joined with `__`:

| Entity | Unique id | Example |
|---|---|---|
| Gate | `gate__<gateId>__<subject kind>__<subject id>` | `gate__school.day-complete__learner__learner-a` |
| Trigger | `trigger__<location>__<type>__<value>` | `trigger__den__nfc__04a1b2c3` |

An inbound and an outbound trigger with the same location, type and value share
one unique id (different platforms). Entries that produce the same unique id
are deduplicated; the first wins.

### Value canonicalisation

The value is canonicalised the way device-dispatch keys it, so two spellings of
one trigger are one entity:

| Type | Rule | Example |
|---|---|---|
| `nfc` | Separators (`_`, `:`, `-`, space) dropped, lowercased | `04:A1` and `04a1` are one |
| `voice` | Device-dispatch's `voiceKeyword`: lowercased, every run of non-letters and non-digits becomes `_`, ends trimmed | `Play Jazz` and `play_jazz` are one |
| anything else (`state`, `barcode`) | Lowercased | `ON` is `on` |

### Validation

`PUT /admin/exposure` validates before writing and answers 400
`INVALID_EXPOSURE` with the message naming the field. It refuses:

- `gates` or `triggers` that is not a list, or an entry that is not a mapping
- a missing or blank `id`, `subject.kind`, `subject.id`, `name`, `location`,
  `type` or `value`
- any id part (gate id, subject kind and id, location, type, value) that
  contains `__`
- an `nfc` value with nothing left after canonicalising ("is not an nfc uid")
- a `voice` value with no letters or digits ("is not a voice keyword")

A gate id that is not in the active policy is accepted and saved; the manifest
lists it under `skipped` (see below).

## Pairing

1. In Admin, Connections, "Create pairing code". The server returns
   `{code, expiresAt}`: 8 characters from `ABCDEFGHJKMNPQRSTUVWXYZ23456789`
   (no `I`, `L`, `O`, `0` or `1`), valid 10 minutes, single use. The page shows
   it once and keeps it only in memory.
2. Enter the code in the Home Assistant integration. It calls
   `POST /api/v1/home-assistant/pair` with `{code, label}` and gets
   `{token, pairingId}`. Case, spaces and dashes in the typed code are ignored.
   The label defaults to "Home Assistant" and is cut to 80 characters.
3. Home Assistant sends `Authorization: Bearer <token>` on every other call.

Each redeemed code makes one pairing with its own token. Pairings are per
household: the code is redeemed into the request household's store, and a token
from one household is refused in another.

The store is `home-assistant-bridge/pairings.yml` under the household directory:

```yaml
codes:
  <sha256 of the code>: {expiresAt: <epoch ms>}
pairings:
  <uuid>: {tokenHash: <sha256 of the token>, label: Home Assistant, createdAt: <epoch ms>, lastSeenAt: <epoch ms or null>}
```

Only SHA-256 hashes reach disk. The file is created 0600 and tightened back to
0600 after every write. Expired codes are pruned when a new code is created.
`lastSeenAt` is updated at most once a minute per pairing. The store is safe
within one process only.

**Revoke** in Admin (the pairing's menu, Revoke) deletes the pairing and ends
its open streams at once. The token answers 401 from then on. To reconnect,
pair again with a new code.

## Auth model

| Paths | Control |
|---|---|
| `/pair`, `/manifest`, `/state`, `/stream`, `/triggers/*` | Not mapped in the permission gate on purpose: Home Assistant sends a pairing token and no fleet device header, so no gate rule fits it. The router's bearer check is the only control on these paths (401 `HA_TOKEN_INVALID`). `/pair` has no bearer; it needs a live code an admin created |
| `/admin/*` | Mapped by `withHomeAssistantBridgeAuthenticationConfiguration` (app `home-assistant`, route `home-assistant/admin/*`, role `admin`). The admin router checks again for a `sysadmin`, `admin` or `owner` role (401 without a user, 403 with one, `ADMIN_REQUIRED`) and sets `Cache-Control: private, no-store` |

Every Home Assistant route needs a resolved household; without one it fails
closed with 400 `HOUSEHOLD_REQUIRED`.

The bearer scheme is matched case-insensitively and the token must be one run of
non-space characters: `Bearer` alone, `Basic …` and `Bearer a b` are all 401.

`/pair` allows 5 attempts a minute per client IP (429 `PAIRING_RATE_LIMITED`
with `Retry-After`). This is defense in depth only: with `trust proxy` set, the
IP comes from `X-Forwarded-For` and can be spoofed on the LAN. The control is
the code: short-lived, single use, and created by an admin.

The admin routes follow the same rules as any other admin route. That includes
network trust. On an installation without scoped sign-in, the network-trust
resolver gives `sysadmin` to any caller whose socket peer is a private-network
address (and that includes requests arriving through the reverse proxy). Such a caller can reach `/admin/*`, create pairing
codes and revoke pairings without signing in.

When adding a route to `homeAssistantRouter.mjs`, keep it behind
`requirePairing`. Never add `/admin` to the gate's `device_routes` exemption.

## HTTP API

All under `/api/v1/home-assistant`. JSON. Errors are `{error, code}`.

### Home Assistant routes

| Route | Request | Answer | Errors |
|---|---|---|---|
| `POST /pair` | `{code, label?}`, no bearer | `{token, pairingId}` | 400 `HOUSEHOLD_REQUIRED`; 401 `PAIRING_CODE_INVALID` (unknown, used or expired); 429 `PAIRING_RATE_LIMITED` |
| `GET /manifest` | Bearer | `{device: {name: "Dayside Station", identifiers: [<household id>]}, entities, skipped}` | 400 `HOUSEHOLD_REQUIRED`; 401 `HA_TOKEN_INVALID`; 503 `POLICY_UNAVAILABLE` |
| `GET /state` | Bearer | `{revision, entities: {<uniqueId>: {on, available, attributes}}}` (gates only) | as `/manifest` |
| `GET /stream` | Bearer, optional `Last-Event-ID` | `text/event-stream` (see below) | 400 `HOUSEHOLD_REQUIRED`; 401 `HA_TOKEN_INVALID` |
| `HEAD /stream` | Bearer | 200, no stream attached (a probe) | as `GET /stream` |
| `POST /triggers/:uniqueId` | Bearer, no body | 202 `{accepted: true}` | 400 `HOUSEHOLD_REQUIRED`; 401 `HA_TOKEN_INVALID`; 403 `TRIGGER_NOT_INBOUND`; 404 `TRIGGER_NOT_EXPOSED`; 429 `TRIGGER_RATE_LIMITED` with `Retry-After` |

Manifest entities:

| Platform | Fields |
|---|---|
| `binary_sensor` | `uniqueId, name, gateId, subject: {kind, id}` |
| `button` (inbound triggers) | `uniqueId, name, location, type, value` |
| `event` (outbound triggers) | `uniqueId, name, location, type, value` |

`skipped` lists `{uniqueId, reason: "GATE_NOT_IN_POLICY"}` for each exposed gate
the active policy does not define. Those get no entity.

Gate state: an evaluation counts only while it covers now (its period has
started and not ended, and its `validUntil` has not passed); of those, the latest
started wins. `on` is true only for `satisfied`. An `indeterminate` evaluation,
or none that covers now, is `available: false`, so a missed rollover shows as
unavailable rather than as the last period's answer. Attributes are `gate_id`, `subject` (`<kind>:<id>`), and
when available `state`, `reasons` (reason codes), `expires_at` and `revision`.

A trigger press answers 202 once it is checked; the dispatch runs afterwards
(a wake-and-load can take 25 s). A dispatch failure, thrown or reported in the
dispatcher's result, is logged (`home-assistant-bridge.trigger.failed`) and does not
change the answer. Device dispatch debounces a trigger for 30 s across every way it
is fired, so a press within 30 s of a tap at the reader (or the other way round) is
accepted with 202 but does nothing; it is logged as `home-assistant-bridge.trigger.debounced`.

### Admin routes

| Route | Answer | Errors |
|---|---|---|
| `GET /admin/exposure` | The normalized exposure, with `uniqueId` on each entry, and `invalid: [{index, kind: gate\|trigger, field, reason}]` for entries in the file it skipped | |
| `PUT /admin/exposure` | Saves the body, answers the normalized exposure, sends `manifest_changed` | 400 `INVALID_EXPOSURE` |
| `GET /admin/candidates` | `{gates: [{id, subjectKinds}], subjects: [{kind, id}], triggers: [{location, type, value, label}]}`, plus `errors: [{part, code}]` for any part that failed | Each part loads on its own, so a failed part is `[]` and listed in `errors` |
| `GET /admin/preview` | The manifest Home Assistant would get | 503 `POLICY_UNAVAILABLE` |
| `GET /admin/pairings` | `[{id, label, createdAt, lastSeenAt, connected}]` (no hashes) | |
| `POST /admin/pairings/code` | `{code, expiresAt}` | |
| `DELETE /admin/pairings/:id` | 204; the pairing's streams are closed | 404 `PAIRING_UNKNOWN` |

Every admin route can also answer 401 or 403 `ADMIN_REQUIRED`. In practice the
permission gate answers first for a caller without the role.

## The stream

`GET /stream` answers 200 with:

```
Content-Type: text/event-stream
Cache-Control: no-cache
Connection: keep-alive
X-Accel-Buffering: no
```

Each message has an `id:` of the form `<epoch>.<n>`. The epoch is random and
fixed for one backend boot; `n` counts up per household. Each household keeps a
ring of its last 200 messages.

| Event | Data | When |
|---|---|---|
| `hello` | `{cursor}` | First, on every connect. Its `id:` is the current cursor, or on a replay the id the client resumes from |
| `resync` | `{}` | After `hello`, when the `Last-Event-ID` cannot be replayed. The client re-reads `/state` |
| `state` | `{type: "state", entities: {<uniqueId>: {on, available, attributes}}}` | Only the gate entities that changed since the last `state` sent to this household |
| `trigger` | `{type: "trigger", uniqueId, data: {location, type, value, action, target}}` | An outbound trigger fired in Dayside Station |
| `manifest_changed` | `{type: "manifest_changed"}` | An admin saved the exposure. The client re-reads `/manifest` |
| `: ping` | (a comment) | Every 25 s while any stream is open, so proxies keep idle streams |

Resume: a client that reconnects with `Last-Event-ID` gets every message after
it from the ring. It gets `resync` instead when the id is from another boot,
older than the ring, ahead of the household's count, or unreadable. An id equal
to the current cursor replays nothing.

Refreshes: a `state-gates` bus event that names an exposed gate and subject (or
a policy activation, when any gate is exposed) schedules one refresh for the
household. Events within 250 ms collapse into one refresh; one refresh runs at a
time, and events during it cause exactly one more. A refresh reads `/state`
internally and sends only what changed; nothing changed, nothing is sent. A read
that takes longer than 10 s is logged (`code: REFRESH_TIMEOUT`) and released.

Time-based changes: State Gates re-evaluates at each period end and `validUntil`
and publishes (a new period's first evaluation is a `StateObservation`), which
refreshes the stream. As a backstop, each refresh also arms one timer per
household for the earliest future `validUntil`, period end or period start among
the exposed gates; when it fires, it schedules a refresh. Each refresh replaces
it; it is cancelled on shutdown and dropped once the household has no client.
The first timer is armed by the first refresh, so it needs one gate event after
a client attaches.

A household with no stream attached costs nothing: its events are dropped before
any read, and what was last sent is forgotten, so the first refresh after a
client attaches carries every exposed gate.

A client whose unsent buffer passes 1 MB, or whose write throws, is dropped.

## Loop safety

A press from Home Assistant fires a trigger event with
`meta.transport: home-assistant`. Device-dispatch copies the transport onto its
`trigger.fired` broadcast, and the bridge drops any broadcast with that
transport. An automation that presses the button when the event fires cannot
loop. Only successful, non-dry-run firings are sent.

Each trigger accepts one press every 2 s per household. A second press inside
the window is 429 `TRIGGER_RATE_LIMITED` with `Retry-After` set to the seconds
left (at least 1).

## Known limits

- **Removed entities.** Home Assistant learns that an entity is gone only from
  the manifest: after `manifest_changed`, or when it re-reads on reconnect. The
  stream never sends a removal.
- **Several households.** A trigger broadcast names no household, so each
  household that exposes the same trigger (location, type and value) as
  outbound hears it.
- **Claims.** Home Assistant cannot write to state gates or make claims. That is
  deferred to a later version.
- **Process-local state.** The stream ring, the press limiter and the `/pair`
  limiter live in memory and reset on restart. A restart changes the epoch, so
  every client resyncs.

## Troubleshooting

| Symptom | Cause and fix |
|---|---|
| 401 `HA_TOKEN_INVALID` | The pairing was revoked, or the token is wrong or from another household. Pair again with a new code |
| 401 `PAIRING_CODE_INVALID` | The code was used, expired (10 min) or mistyped. Create a new one |
| A gate is missing in Home Assistant; the manifest lists it under `skipped` with `GATE_NOT_IN_POLICY` | The gate id is not in the active State Gates policy. Fix the policy or the exposure |
| A gate sensor is unavailable | Its latest evaluation is `indeterminate`, there is none yet for that subject, or the one it has has run out (period ended or `validUntil` passed) and State Gates has not re-evaluated |
| Admin says some entries in the file could not be read | A hand edit left entries the server cannot use; they are ignored, and listed with their field in `invalid` on `GET /admin/exposure` and in the `home-assistant-bridge.exposure.invalid_entries` warning. Fix the file, or save in Admin to drop them |
| 429 `TRIGGER_RATE_LIMITED` | The same trigger was pressed again within 2 s. Wait for `Retry-After` |
| 403 `TRIGGER_NOT_INBOUND` / 404 `TRIGGER_NOT_EXPOSED` | The trigger is exposed only as outbound, or not at all. Turn on "Press from HA" in Admin |
| 503 `POLICY_UNAVAILABLE` | State Gates has no usable policy. Fix the policy; the bridge recovers on its own |
| The stream keeps sending `resync` | The backend restarted (new epoch) or the client fell more than 200 messages behind. Normal after a deploy; repeated resyncs without restarts point at a client sending a stale `Last-Event-ID` |
| An outbound event never fires | The trigger's effect must be confirmed, and not a dry run. An effect nobody confirms (a screen command, an optimistic barcode load) is not forwarded; presses from Home Assistant are never echoed back |
| Admin shows no gates or no triggers to choose from | `GET /admin/candidates` returned an `errors` entry for that part (the page shows a notice with its code). The other parts still load; fix the failing source (often State Gates `POLICY_UNAVAILABLE`) |

## Log events

The routers log under `home-assistant.*`; the bridge and composition under
`home-assistant-bridge.*`.

- `home-assistant-bridge.wiring-failed` (error): the module could not be built at
  startup, so `/api/v1/home-assistant` is not mounted
- `home-assistant-bridge.trigger.failed` (error): a press was accepted but its
  dispatch failed (`code` and `error` from the dispatcher when it reported one)
- `home-assistant-bridge.trigger.debounced` (warn): a press was accepted but device
  dispatch dropped it, because the same trigger fired in the last 30 s
- `home-assistant-bridge.refresh.failed`, `home-assistant-bridge.gate-event.failed`,
  `home-assistant-bridge.trigger-event.failed` (error): a stream refresh or
  translation failed (a slow read carries `code: REFRESH_TIMEOUT`)
- `home-assistant-bridge.exposure.invalid_entries` (warn): entries in the
  exposure file could not be read and were skipped (`invalid` lists them).
  Logged when a household's set of invalid entries changes, not on every read
- `home-assistant-bridge.triggers.unavailable` (warn): the event bus has no
  pattern subscription, so no outbound triggers
- `home-assistant.state-gates.unavailable` (warn): a Home Assistant route hit
  `POLICY_UNAVAILABLE`
- `home-assistant.pairing.touch_failed` (warn): `lastSeenAt` could not be written
- `home-assistant.manifest_changed.send_failed` (warn): an exposure save could
  not notify the stream (the save stands)
- `home-assistant.candidates.part_failed` (warn): one candidates part failed
