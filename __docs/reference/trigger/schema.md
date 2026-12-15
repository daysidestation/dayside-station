# Trigger Config Schema

How the per-modality YAML files under `data/household/config/triggers/` are structured, parsed, and merged at resolution time. This is the canonical reference — if `events.md` and this disagree, this wins.

For the runtime contract (HTTP endpoint, status codes, broadcast shape), see [`events.md`](./events.md) and [`../trigger-endpoint.md`](../trigger-endpoint.md).

---

## Directory layout

```
data/household/config/triggers/
  nfc/
    locations.yml      # NFC reader sources + per-reader defaults
    tags.yml           # universal tag UID registry
  state/
    locations.yml      # state-source locations + state-value action maps
  # voice and barcode sources live only in sources.yml (see the note below)
```

> **Path drift:** the live tree consolidates reader sources into `data/household/triggers/sources.yml` (one entry per source, each with a `modality:` key) and tag registries into `data/household/triggers/bindings/nfc/*.yml`. The per-modality *shapes* below are what the parsers still consume; only the file layout moved.

Each modality is self-contained. A modality may have:
- A `locations.yml` (always — defines the trigger sources of that modality and their defaults)
- One or more registry/resolver-data files (`tags.yml`, `intents.yml`, etc.)
- A code-only resolver (voice keeps its commands inline on the source; see [Voice sources](#voice-sources))

---

## `triggers/nfc/locations.yml`

Each top-level key is an NFC reader location ID. The key matches the URL `/api/v1/trigger/<location>/nfc/<value>`.

```yaml
livingroom:
  target: livingroom-tv     # device that receives the resolved load command
  action: play-next         # default action for tags scanned at this reader
  shader: default           # default shader (flows into load query)
  volume: 15                # default volume
  auth_token: null          # optional auth (omit or null = no auth)
```

**Reserved fields** (consumed as first-class config):
- `target` (REQUIRED, non-empty string) — the device ID this reader controls
- `action` (optional) — the default action for tags here; overridable per tag
- `learner_action` (optional, string or null) — what a **school learner card** means at this reader; see [Learner cards](#learner-cards) below. Null (or absent) means a learner card is not actionable here.
- `auth_token` (optional, string or null) — required auth token; null = no auth

**Defaults** (everything else, e.g. `shader`, `volume`, `shuffle`, `continuous`) — flow into the load query as the lowest-precedence layer for any tag scanned at this reader.

`learner_action` is reserved rather than a default on purpose: swept into `defaults` it would inherit into every tag scanned at that reader and be forwarded into the load-query string of every book tap.

---

## `triggers/nfc/tags.yml`

Universal tag registry. Each top-level key is a tag UID (case-insensitive — the parser lowercases). Tags are recognized at any reader in `nfc/locations.yml`.

```yaml
8d_6d_2a_07:
  plex: 10001              # tag-global content (shorthand: plex:10001)
  shader: default           # tag-global override
  livingroom:               # ← key matches a reader ID → per-reader override block
    shader: blackout        #   (only applies when scanned at livingroom)
  bedroom:                  # ← another override block
    shader: night
    volume: 5
```

### Disambiguation rule (scalar vs object)

A tag's top-level keys are classified by the *value's type*:

| Value type | Treated as | Constraint |
|---|---|---|
| Scalar (string, number, bool, null) | tag-global field | none |
| Array | tag-global field | none |
| Object (plain) | per-reader override block | key MUST match a registered reader ID in `nfc/locations.yml` |

If a tag has an object-valued key whose name does NOT match a registered reader, the parser throws `ValidationError(code: 'UNKNOWN_READER_OVERRIDE')`. This catches typos like `livingrm: { shader: blackout }`.

### Reserved tag fields

Inside the tag body (and inside any per-reader override block), these keys are consumed as first-class intent fields rather than passing through as load-query params: `action`, `target`, `content`, `scene`, `service`, `entity`, `data`, `school_learner`. (Same `RESERVED_KEYS` set used by the previous `TriggerIntent.resolveIntent`.)

The **binding keys** `home`, `when`, `variants`, `require` and `phone_response` are the tag's own and never load-query params. Their values are maps and lists, yet they are never read as reader overrides (no `UNKNOWN_READER_OVERRIDE`). See [Phone stickers](#phone-stickers).

---

## Learner cards

A **learner card** is an NFC tag carrying `school_learner:` — it names a *person*, not a piece of content.

```yaml
# tags
04f00000000006:
  note: user_4 personal card (red)
  school_learner: user_4
```

The card names **who**. The reader decides **what happens to them**, via that location's `learner_action`:

```yaml
study:
  target: portal
  action: play-next
  learner_action: print-agenda      # tap here -> print my agenda

livingroom:
  target: livingroom-tv
  action: play-next
  learner_action: reading-session   # SAME card -> start my reading session
```

**Resolution.** `NfcResolver` treats `school_learner` as an actionable field, resolved **before** content (a learner card carries no content, and shorthand expansion over a reader's defaults could otherwise throw `AMBIGUOUS_SHORTHAND` first):

| Situation | Result |
|---|---|
| Card tapped at a reader with `learner_action` | intent `{ action: <learner_action>, learnerId, location, target, params: {} }` |
| Card tapped at a reader with no `learner_action` | `null` → the ordinary unknown-tag capture, so a mis-tapped card is noticed rather than doing something wrong |
| `school_learner` on the reader's *defaults* | ignored — a learner card must be a TAG, never a property of a room |
| `school_learner` is a list, a map, or empty | `ValidationError(code: 'INVALID_SCHOOL_LEARNER')` — a learner id becomes a URL segment downstream. An unquoted number is accepted and stringified. |

`school_learner` is in `RESERVED_KEYS`, so it never leaks into `params` (and thus never into a load-query string), and it honours the normal precedence chain — a per-reader override block can point the same physical card at a different learner at one reader.

**Dispatch.** The intent becomes `Response.learner` (`mapIntentToResponse` discriminates on the presence of `learnerId`, deliberately *not* on an enumerated action list), which `responseHandlers.learner` routes through an injected `learnerActions` registry.

**An unregistered op is a named refusal, never a fallback.** If `reading-session` has no handler, the tap answers `{ status: 'no_handler', op, learnerId }` and logs `trigger.learner.no_handler` — it does not run `print-agenda` because that happens to be the only learner action wired. A preschooler tapping their card in the living room and hearing a printer start up two rooms away is worse than nothing happening.

Handlers are registered at composition (`__backend/src/app.mjs`), so the trigger pipeline holds no School import. `print-agenda` lives in `__backend/src/5_composition/modules/learnerCardActions.mjs`; it calls School's `ResolvePersonalCard` and broadcasts `agenda-suppressed` on the `omr` topic when the print cooldown suppresses a repeat tap — that broadcast is the only feedback a tap producing no paper gets, and `useScanCeremony.js` renders it.

**Both ingress doors resolve identically.** An HTTP tap (`POST /api/v1/trigger/<location>/nfc/<uid>`) and a tap arriving on the hardware-relay bus (`nfcTapIngress`, the omr-relay's M5 Unit NFC) both go through `TriggerDispatchService`. `nfcTapIngress` is transport-only — canonicalize the uid, map reader id → location, call `handleEvent` — and holds no tag policy. Its one exception is the shutdown tag, whose uid lives in `shutdown.yml` rather than the tag registry and is checked ahead of everything, including the reader map.

---

## Unknown tag capture (lifecycle)

A tag's lifecycle is **derived from its YAML fields**, not stored as a flag. `NfcResolver.resolve` returns `null` for any tag with no actionable field (`content`, `scene`, `service`, `entity`), so the dispatcher routes such scans into the unknown-tag handler:

| State | YAML shape | Behavior on scan |
|---|---|---|
| 0 — never seen | (no entry) | Backend creates placeholder with `scanned_at: "..."`, sends iOS/Android push (if `notify_unknown:` set), broadcasts `registered: false` |
| 1 — placeholder, no reply yet | `{ scanned_at: "..." }` | Backend re-sends push (if configured); placeholder write is idempotent. Subject to the 3 s debounce window. |
| 2 — reply received, awaiting promotion | `{ scanned_at: "...", note: "..." }` | Silent — broadcast still fires for observer dashboards; no push, no write |
| 3 — promoted to a real tag | `{ plex: 10002, ... }` (or `scene:`, `service:`, etc.) | Normal dispatch — never enters this flow |

**Fields:**

- `scanned_at` (string, quoted) — set by the backend on the **first** scan that creates the entry, in container-local format `"YYYY-MM-DD HH:MM:SS"` (sv-SE locale). **Never updated** after creation.
- `note` (string) — set by `PUT /api/v1/trigger/<location>/nfc/<uid>/note` when the user submits an Android/iOS Companion REPLY. Overwrites on each PUT (last reply wins). Ignored by `NfcResolver.resolve`.

**Promotion** is "add an intent field" (`plex`, `scene`, `service`, etc.) by editing the YAML directly. The leftover `scanned_at:` and `note:` are harmless and may be hand-cleaned at the user's discretion.

**No restart needed to promote.** The registry is read at boot, but an NFC miss re-reads the trigger files once (`YamlTriggerConfigRepository.refreshNfcTags`) and resolves again, so the first tap after a tag is filed into `bindings/nfc/books.yml` plays it. The stub left in `unsorted.yml` is swept on that re-read, the same as at boot. Logged as `trigger.registry.refreshed` (`known`, `added`, `updated`) or `trigger.registry.refresh-failed` (warn).

The re-read is additive: it adds new tags and updates existing ones, but **never removes** one, and a read that throws changes nothing. A file Dropbox is mid-sync on can read as missing without an error, and that must not unregister the house. Two consequences: **removing** a tag still needs a restart, and so does **changing** a tag that already resolves, since a tap that resolves never misses and never triggers the re-read.

**`notify_unknown` field on `nfc/locations.yml`:**

```yaml
livingroom:
  target: livingroom-tv
  action: play-next
  notify_unknown: mobile_app_kc_phone   # optional — HA notify service name
```

When set, the backend calls `haGateway.callService('notify', <value>, { title, message, data: { actions: [{ action: "NFC_REPLY|<location>|<uid>", behavior: "textInput", title: "Add note", ... }] } })` on every state-0 or state-1 scan. The action ID encodes location + UID so the HA reply automation is stateless.

When omitted/null: the placeholder is still written and the broadcast still fires; only the push notification is skipped.

**HA-side wiring** (lives at `/_includes/rest_commands/nfc.yaml` and `/_includes/automations/nfc_unknown_tag_reply.yaml` on the HA host):
- `rest_command.nfc_set_note` issues the `PUT …/note` to the backend.
- `nfc_unknown_tag_reply` automation listens for `mobile_app_notification_action` events whose `action` starts with `NFC_REPLY|`, parses out location + uid, and calls the rest_command with the user's `reply_text`.

**Caveat**: the YAML round-trip via `js-yaml` strips top-of-file comments. The first placeholder write to `tags.yml` removes any header comment block. The schema documented here is the canonical source.

---

## Phone stickers

A **sticker** is an NFC tag stuck somewhere in the house (a table, a door frame) that does one fixed thing when tapped with the phone. The phone is the reader: one NFC source, `phone`, in `sources.yml`. A sticker is an ordinary tag in `bindings/nfc/` (by convention `bindings/nfc/stickers.yml`), keyed by its UID, so it is also recognized at any other reader.

A tap arrives as `POST /api/v1/device/<deviceId>/nfc/taps` (the phone's inbox token as bearer) and becomes `TriggerEvent {source: nfc, location: phone, value: <uid>, meta: {actor: {userId, deviceId}, transport: phone, tapId, lockState}}`. The actor is the device's `owner:` in `devices.yml`, never a user the phone names. `trigger.fired` log lines carry `actor` and `transport`.

### The `phone` source

| Key | Value | Notes |
|---|---|---|
| `modality` | `nfc` | |
| `target` | a device id | the target of a sticker that names none |
| `action` | an action | the default action of a sticker that names none (e.g. `scene`) |
| `notify_unknown` | an HA notify service | the "New tag tapped" push with its "Add note" reply, for an unknown sticker |
| `guards.authenticate.secret` | a long random string | **required in practice.** Only the tap ingress holds it (composition reads it from the live registry); without it `GET /api/v1/trigger/phone/nfc/<uid>` would fire any sticker as the phone |

### Sticker fields

| Key | Value | Meaning |
|---|---|---|
| `note` | text | what the sticker is; the card's title when there is no `phone_response` |
| `home` | a room id | the room the sticker is in, for labels and logs; never the reader location |
| `action`, `target`, `scene`, `content`, ... | as any tag | what the sticker does |
| `when` | conditions (below) | outside them nothing fires: `CONDITION_NOT_MET` |
| `require` | `none` (default), `unlock`, `biometric` | what the tap must prove, enforced at home |
| `phone_response` | a card (below) | what the phone shows when it fires |
| `variants` | a list | the first whose `when` holds overrides the sticker's own fields, `require` and `phone_response` |

### `when` conditions

Every condition given must hold. A condition the tap cannot answer does not hold. An unknown key fails the parse, so the sticker is skipped (`trigger.config.entry.skipped`) rather than read as "always".

| Key | Value | Holds when |
|---|---|---|
| `users` | a user id or a list | the tap's actor is listed |
| `time` | `"HH:MM-HH:MM"` | the household's wall clock is inside the window (start inclusive, end exclusive; an end before the start runs overnight, `"22:00-06:00"`; `24:00` may end one) |
| `days` | a list of `sun` ... `sat` | today is listed (household timezone) |
| `target_state` | `playing`, `idle`, `off`, or a list | the sticker's own target (before a variant) as last seen: `off` is not reporting, `playing` is playing, loading or buffering, `idle` anything else. Unknown state does not hold |

### `phone_response`

| Key | Value | Default |
|---|---|---|
| `title` | 1 to 80 characters | required |
| `body` | at most 200 characters | none |
| `attention` | `passive`, `heads-up`, `wake`, `full-screen` | `heads-up` |
| `vibration` | `none`, `tick`, `double`, `long`, `car-here`, `alarm` | `none` |
| `timeoutSec` | 0 to 60; the card goes after this long | 0 (stays) |

The phone shows it with the same attention rules as a household push (its `push.attentionMax`, Do Not Disturb). It is shown on a lock screen: name the action, not what was played.

### `require`

| Value | Met by |
|---|---|
| `none` | any tap |
| `unlock` | a tap from an unlocked phone (`lockState: unlocked`, self-reported: a guard against accidents, not an attacker), or a verified biometric |
| `biometric` | a proof signed by the phone's owner-confirmed biometric key (device trust, context `nfc:tap`, subject the `tapId`) |

A tap that does not meet it fires nothing and releases its debounce, so the retry goes through. Home answers `UNLOCK_REQUIRED` (the phone asks for the lock screen to be dismissed and sends the same tap again) or `428 CONFIRMATION_REQUIRED` with a single-use challenge (the phone asks for a fingerprint, signs, and sends once more with `proof`). A replayed proof is `401 NONCE_USED`. An event with no tap meta (a fixed reader, the GET route) meets neither, so a sticker that requires one fires only from the phone.

### Tap answers

| HTTP | `status` | Phone shows |
|---|---|---|
| 200 | `triggered` | the sticker's `phone_response`, else its `note` |
| 200 | `debounced` | "already sent" (a second tap inside the 30 s window) |
| 200 | `unknown` | "New sticker noted" (the placeholder is written to `unsorted.yml`, `notify_unknown` pushes) |
| 200 | `CONDITION_NOT_MET` | "<label>: not now" |
| 200 | `UNLOCK_REQUIRED` | nothing; the phone asks to unlock and sends again |
| 200 | `NOT_SET_UP` | "Stickers are not set up at home" (no `phone` source, or its secret refused) |
| 428 | `CONFIRMATION_REQUIRED` | the fingerprint prompt |
| 401 | `PROOF_REFUSED` / `UNAUTHORIZED` | "Fingerprint not accepted" / "Home refused this phone" |

A final answer is kept for two minutes per `tapId`: the phone retries once with the same `tapId` when home was not reached, and that retry gets the first answer and fires nothing again. A tap that carries a proof is never answered from memory and never retried.

### Registering a sticker

1. Tap the new sticker with the phone. Its UID is not in any binding, so home writes a placeholder to `bindings/nfc/unsorted.yml` (`scanned_at:`), the phone shows "New sticker noted", and `notify_unknown` pushes "New tag tapped" with an **Add note** reply.
2. Name it with the reply (it writes `note:` on the placeholder), or read the UID from `unsorted.yml` or from the `trigger.fired` log line (`location: phone`, `error: trigger-not-registered`, `value`).
3. Move the entry into `bindings/nfc/stickers.yml` with its fields. The next tap re-reads the files and fires it; the stub in `unsorted.yml` is swept.
4. Write the sticker's two NDEF records (any NFC writer app): a URI record `dayside://tap` and an Android Application Record for the phone's package. Android then opens the app instead of "New tag collected". The UID stays the binding key; the records only route the tap. A blank sticker is read through the NfcA + MIFARE Ultralight tech filter.

---

## `triggers/state/locations.yml`

```yaml
livingroom:
  target: livingroom-tv
  states:
    off:
      action: clear
    on:
      action: play
      queue: ambient-loop
```

State events are inherently location-bound (every entity_id belongs to one location), so there's no universal state registry — the action map is per-location.

**Schema:**
- `target` (REQUIRED) — same as NFC.
- `auth_token` (optional) — same as NFC.
- `states` (optional, object) — keyed by the state value (lowercased on parse). Each entry MUST have an `action`. Other fields flow into params; `target` can be overridden per-state if needed.

---

## Voice sources

```yaml
kitchen-voice:
  modality: voice
  location: kitchen
  target: kitchen-display
  guards: { authenticate: { secret: <token> } }   # set it whenever mode is not off
  routing:
    mode: confirm            # off | confirm | route (default confirm)
    confidence_floor: 0.6    # optional, 0..1
  commands:
    play_jazz:
      description: Play jazz music on the kitchen display   # shown to the decision model
      action: play
      content: plex:10002
```

- Command ids are normalized (`Play Jazz` → `play_jazz`); two ids that normalize alike, and an id
  of `none`, are boot errors. Every command needs an `action` (same actions as `state`).
- `description` is what the decision model reads. Write it as the thing a person would ask for.
- **Set `guards.authenticate.secret` whenever `routing.mode` is not `off`.** Without it, anyone who can
  reach the endpoint can make the house act on free text, and every such call spends a decision-model
  request. Boot logs `trigger.voice.unauthenticated` (warn) for each voice source in that state.
- Two sources of the same modality at one `location` load, but the later one in the file replaces the
  earlier; boot logs `trigger.config.location.shadowed` (warn) naming both.
- **Modes** (transcripts only; exact keywords always dispatch):
  - `off` — exact keywords only.
  - `confirm` — a model match returns `{confirm: true, proposal: {id, command, description, confidence, expiresInMs}}`
    and dispatches nothing; `POST /trigger/<loc>/voice/confirm {"proposal": "<id>"}` within 120 s dispatches it once.
    With `?dryRun=1` the response carries `dryRun: true` and `proposal.id: null`: nothing is stored, so it cannot be confirmed.
  - `route` — a model match at or above the floor dispatches directly. Promote from `confirm` only on the evidence in
    the log store (`trigger.voice.proposed` vs `trigger.voice.confirmed`, ≥ 30 proposals, ≥ 90 % confirmed).
- The decision is one `choice` over the commands plus `none`, 1.5 s timeout. Anything short of an accepted match →
  `404 VOICE_NO_MATCH` with a `reason`:
  - `low-confidence` — the model picked a command below the floor (logged as `trigger.voice.near_miss`);
  - `none` — the model answered `none`;
  - `outside-options` — the model's answer was missing or not one of the offered ids;
  - `decision-failed` — the model call threw or timed out;
  - `no-decision-model` — no decision gateway is configured (no Jev key);
  - `model-off` — the source's `routing.mode` is `off` and the transcript was not an exact keyword;
  - `no-commands` — the location has no commands to offer (defensive; the parser rejects an empty `commands`).
- The normal 30 s per-(location, modality, value) debounce applies: the same command twice within 30 s dispatches once.
  Voice values are keyword-normalized before debouncing, so `GET …/voice/play%20jazz` and a transcript `"play jazz"`
  count as the same trigger.
- Transcripts are logged to the log store (first 200 characters, on `trigger.voice.match` and
  `trigger.voice.near_miss`) so the floor can be tuned; treat the store as holding what people said.
- Log events: `trigger.voice.match`, `trigger.voice.near_miss`, `trigger.voice.decision_failed`,
  `trigger.voice.no_match`, `trigger.voice.proposed`, `trigger.voice.confirmed`, `trigger.voice.confirm_missed`,
  then the usual `trigger.fired`.

---

## Phone dials

`data/household/triggers/phone.yml` turns a dialed number into a trigger, the
same way an NFC scan does. A phone is plugged into an analog telephone adapter
(ATA) whose syslog is sent to the server over UDP. The backend reads each
outgoing call's dialed number from the syslog, strips the reader's prefix, and
dispatches the rest as the code. Nothing reaches the handset: the content plays
on the reader's `target`.

```yaml
readers:
  toy-room-phone:              # location name
    target: speaker-grey       # any dispatch target: a screen or a hub speaker
    action: play               # default play
    listen:
      port: 5514               # UDP port the ATA's syslog is sent to
      prefix: '99'             # digits dialed before the code
      host: 192.0.2.10         # optional: accept datagrams only from this address
codes:
  '11': { plex: 123456, note: Title }   # same fields as an NFC tag entry
```

- A listed code plays what it maps to. Codes are the household's own bindings,
  like NFC tags, and can name any source (`plex:`, `abs:`, ...). Without
  `dial_plex`, any other number is ignored.
- With `dial_plex: true`, an unlisted number of up to 9 digits is taken as a
  Plex rating key (dial `4567#` to play `plex:4567`); a listed code still wins.
  A dialed key plays only if the item exists and, when the reader declares
  `media_policy`, only if it is inside the policy. Anything else is refused
  before the target wakes (`trigger.media-policy.refused`). `listen.prefix`
  may be empty, so every dialed number counts.
- `media_policy` is the shared media allowlist (`MediaPolicyGate` in
  content-catalog, also used by voice satellites). Paths are OR-combined and
  default-deny: library, the item or its album/author/show (`ancestor_gated`),
  label, or playlist. It can be keyed by source:

  ```yaml
  media_policy:
    plex:
      auto_approved_libraries: [10, 11]
      ancestor_gated: { allowed_ids: [6000] }
  ```
- A reader without `listen` opens no socket. With no `phone.yml`, nothing listens.
- The syslog carries SIP account details. The adapter keeps only the code: a
  datagram is never logged, stored, or passed on.
- SIP resends the same INVITE; a repeat of a code within 15 seconds is dropped.
- Behind Docker's userland proxy, datagrams arrive from the bridge gateway, not
  the ATA. Leave `host` out in that case, and publish the port with
  `-p <port>:<port>/udp`.
- Read at boot; restart the backend after editing. Dry run:
  `GET /api/v1/trigger/<location>/phone/<code>?dryRun=1`.

## Precedence chain

For an NFC scan at reader `R` of tag `T`, the final load query is built by spread-merging in this order (later wins):

```
final = {}
      ← reader[R].defaults              (from nfc/locations.yml — shader, volume, etc.)
      ← tag[T].global                   (from nfc/tags.yml — top-level scalar/array values)
      ← tag[T] first matching variant   (a sticker's `variants:`, judged against the tap)
      ← tag[T].overrides[R]             (from nfc/tags.yml — reader-id-keyed object value)
```

A sticker's `when:` is judged before any of this: outside it nothing resolves.

`action` and `target` follow the same chain — reserved keys can be overridden too. Useful for an "audio-only" tag that forces a different target even from a video-capable reader.

`content` is resolved from the tag-global / override layers only. Reader defaults don't supply content (a reader is a binding policy, not content).

---

## Adding a new modality

To add a modality (voice, below, is the most recent worked example):

1. Create the data dir + files: `data/household/config/triggers/<modality>/locations.yml` (+ any registry files like `intents.yml`).
2. Add a parser at `__backend/src/1_adapters/trigger/parsers/<modality>LocationsParser.mjs` (and any registry parsers).
3. Wire the parser into `buildTriggerRegistry` in `__backend/src/1_adapters/trigger/parsers/buildTriggerRegistry.mjs`.
4. Add a resolver class at `__backend/src/2_domains/trigger/services/<Modality>Resolver.mjs` (PascalCase, with `static resolve(...)`).
5. Register the resolver class in `__backend/src/2_domains/trigger/services/ResolverRegistry.mjs` (`resolvers` map).
6. Add the modality to the allowlist in `sourcesParser.mjs` and route it through `perLocation` so one bad source is skipped alone (`trigger.config.entry.skipped`) instead of emptying the registry.

No changes needed to `TriggerDispatchService`, `responseHandlers`, the WebSocket broadcast, or the screen-framework subscription handler. The screen subscription topic (`trigger:<location>:<modality>`) generalizes for free.

---

## Files

- **Adapter (parsers + I/O):** `__backend/src/1_adapters/trigger/{YamlTriggerConfigRepository,parsers/{buildTriggerRegistry,sourcesParser,nfcLocationsParser,nfcTagsParser,stateLocationsParser,voiceLocationsParser,phoneParser}}.mjs`
- **Domain (resolvers):** `__backend/src/2_domains/trigger/services/{NfcResolver,StateResolver,BarcodeResolver,VoiceResolver,PhoneResolver,ResolverRegistry}.mjs`
- **Phone input:** `__backend/src/1_adapters/hardware/phone-dial/PhoneDialAdapter.mjs` (UDP syslog reader), started by `__capabilities/device-dispatch/server/composition/phoneDial.mjs`
- **Application:** `__backend/src/3_applications/trigger/{TriggerDispatchService,mapIntentToResponse,responseHandlers,VoiceCommandMatcher,VoiceTriggerService}.mjs`
- **API router:** `__backend/src/4_api/v1/routers/trigger.mjs`
- **Composition:** `__backend/src/5_composition/modules/{triggerApi,voiceTrigger}.mjs`
- **Phone stickers:** `__capabilities/device-dispatch/server/domain/{TagBinding,PhoneResponse,services/BindingConditions}.mjs`, `application/PhoneNfcTapIngress.mjs`, `application/ports/ITargetStateReader.mjs`, `adapters/LivenessTargetStateReader.mjs`, `composition/phoneNfcTaps.mjs`; route `POST /api/v1/device/:deviceId/nfc/taps` in `__backend/src/4_api/v1/routers/device.mjs`
- **Tests:** `tests/isolated/{adapter,domain,application,api}/trigger/` plus colocated `*.test.mjs` for the voice modules; stickers in `tests/isolated/composition/phoneNfcTaps.test.mjs`, `tests/isolated/domain/trigger/services/NfcResolver.stickers.test.mjs`, `tests/isolated/application/trigger/TriggerDispatchService.stickers.test.mjs`

## See also

- [`events.md`](./events.md) — runtime event lifecycle and screen integration recipes
- [`../trigger-endpoint.md`](../trigger-endpoint.md) — HTTP contract and ESP32 firmware contract
