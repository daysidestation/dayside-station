# Trigger Config Schema

How the YAML files under `data/household/triggers/` are structured, parsed, and merged at resolution time. This is the canonical reference — if `events.md` and this disagree, this wins.

For the runtime contract (HTTP endpoint, status codes, broadcast shape), see [`events.md`](./events.md) and [`../trigger-endpoint.md`](../trigger-endpoint.md).

---

## Directory layout

```
data/household/triggers/
  sources.yml            # every reader, state source, barcode scanner and voice source
  bindings/nfc/          # the tag registry, grouped by file
    books.yml            #   content tags
    cards.yml            #   learner cards
    stickers.yml         #   phone stickers
    unsorted.yml         #   inbox: named but not filed yet
  phone.yml              # telephone readers and dial codes
  responses.yml          # named responses
  endpoints.yml          # named HTTP endpoints for `action: script`
  nfc.observed.yml       # written by the server: when each unknown tag was first and last seen
```

- The tag registry may instead be one `bindings/nfc.yml`. Having both that file and files in `bindings/nfc/` is an
  error (`NFC_BINDINGS_AMBIGUOUS`), and so is one UID in two curated files (`DUPLICATE_TAG_ACROSS_FILES`). Either one
  leaves every tag unregistered. A UID in `unsorted.yml` and a curated file is fine: the curated entry wins and the stub is removed.
- Voice keeps its commands on the source ([Voice sources](#voice-sources)).

---

## NFC readers in `sources.yml`

Each top-level key is a source ID and each entry carries `modality:` (`nfc`, `state`, `barcode` or `voice`). An entry's
location is its `location:`, or its key when it has none. The location matches the URL `/api/v1/trigger/<location>/nfc/<value>`.

```yaml
livingroom:
  modality: nfc
  target: livingroom-tv     # device that receives the resolved load command
  action: play-next         # default action for tags scanned at this reader
  shader: default           # default shader (flows into load query)
  volume: 15                # default volume
  guards: { authenticate: { secret: <token> } }   # optional; omit for no auth
```

**Reserved fields** (consumed as first-class config):
- `target` (REQUIRED, non-empty string) — the device ID this reader controls
- `action` (optional) — the default action for tags here; overridable per tag
- `learner_action` (optional, string or null) — what a **school learner card** means at this reader; see [Learner cards](#learner-cards) below. Null (or absent) means a learner card is not actionable here.
- `notify_unknown` (optional) — the notify service for an unknown tag; see [Unknown tag capture](#unknown-tag-capture-lifecycle)
- `end`, `end_location` (optional) — what happens when the content ends (`tv-off` or `clear`), and where
- `guards.authenticate.secret` (optional) — the token a request must send as `?token=`. Error messages and code call it `auth_token`.
- `guards.debounce.windowMs` (optional) — how long the same tap is ignored at this source, in milliseconds; default 30000, `0` turns it off. Anything but a number of 0 or more is `INVALID_DEBOUNCE`
- `authorize.policy` (optional) — only `auto-approve`, which is also what a source without it does. Any other value is `UNKNOWN_AUTHORIZE_POLICY`

The two error codes are raised when the file is read, and leave out that source only.

**Defaults** (everything else, e.g. `shader`, `volume`, `shuffle`, `continuous`) — flow into the load query as the lowest-precedence layer for any tag scanned at this reader.

`learner_action` is reserved rather than a default on purpose: swept into `defaults` it would inherit into every tag scanned at that reader and be forwarded into the load-query string of every book tap.

---

## Tags in `bindings/nfc/*.yml`

Universal tag registry. Each top-level key is a tag UID. Case and separators do not matter: `8d_6d_2a_07` and `8D6D2A07` are one tag. A tag is recognized at every NFC reader in `sources.yml`.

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
| Object (plain) | per-reader override block | key MUST match the location of an NFC reader in `sources.yml` |

If a tag has an object-valued key whose name does NOT match a registered reader, the parser throws `ValidationError(code: 'UNKNOWN_READER_OVERRIDE')`. This catches typos like `livingrm: { shader: blackout }`.

### Reserved tag fields

Inside the tag body (and inside any per-reader override block), these keys are consumed as first-class intent fields rather than passing through as load-query params: `action`, `target`, `content`, `scene`, `service`, `entity`, `data`, `params`, `end`, `end_location`, `endpoint`, `school_learner` (`RESERVED_KEYS` in `NfcResolver.mjs`).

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

Handlers are registered at composition (`__backend/src/app.mjs`), so the trigger pipeline holds no School import. `print-agenda` lives in `__app_modules/learning/school/server/composition/learnerCardActions.mjs`; it calls School's `ResolvePersonalCard` and broadcasts `agenda-suppressed` on the `omr` topic when the print cooldown suppresses a repeat tap — that broadcast is the only feedback a tap producing no paper gets, and `useScanCeremony.js` renders it.

**Both ingress doors resolve identically.** An HTTP tap (`POST /api/v1/trigger/<location>/nfc/<uid>`) and a tap arriving on the hardware-relay bus (`nfcTapIngress`, the omr-relay's M5 Unit NFC) both go through `TriggerDispatchService`. `nfcTapIngress` is transport-only — canonicalize the uid, map reader id → location, call `handleEvent` — and holds no tag policy. Its one exception is the shutdown tag, whose uid lives in `shutdown.yml` rather than the tag registry and is checked ahead of everything, including the reader map.

---

## Unknown tag capture (lifecycle)

An unknown tag is recorded as a sighting, and the config files stay untouched until someone names or files it. `NfcResolver.resolve` returns `null` for a tag with nothing actionable on it, and the dispatcher then takes the unknown-tag path:

| State | In the registry | Behavior on scan |
|---|---|---|
| Never named | no entry, or an entry with no `note` | Records the sighting in `nfc.observed.yml`, sends the push (if `notify_unknown:` is set), broadcasts `registered: false` |
| Named, not filed | `{ note: "..." }` | Broadcast only: no push, no record |
| Filed | `{ plex: 10002, ... }` (or `scene:`, `service:`, etc.) | Normal dispatch; never enters this flow |

Every tap is subject to the debounce window: 30 s, or the reader's own `guards.debounce.windowMs`.

**Fields:**

- `note` (string, at most 200 characters): set by `PUT /api/v1/trigger/<location>/nfc/<uid>/note`, for example when a person answers the push with "Add note". The last one wins. For a tag no file holds yet, this creates the entry in `unsorted.yml`. It is never actionable.
- `scanned_at` (string): bookkeeping that may be left on an entry in `unsorted.yml`. It is ignored.

**Promotion** is "add an intent field" (`plex`, `scene`, `service`, etc.) by editing the YAML directly. A leftover `scanned_at:` or `note:` is harmless.

**No restart needed to promote.** The registry is read at boot, but an NFC miss re-reads the trigger files once (`YamlTriggerConfigRepository.refreshNfcTags`) and resolves again, so the first tap after a tag is filed into `bindings/nfc/books.yml` plays it. The stub left in `unsorted.yml` is swept on that re-read, the same as at boot. Logged as `trigger.registry.refreshed` (`known`, `added`, `updated`) or `trigger.registry.refresh-failed` (warn).

The re-read is additive: it adds new tags and updates existing ones, but **never removes** one, and a read that throws changes nothing. A file Dropbox is mid-sync on can read as missing without an error, and that must not unregister the house. Two consequences: **removing** a tag still needs a restart, and so does **changing** a tag that already resolves, since a tap that resolves never misses and never triggers the re-read.

**The reader's `notify_unknown` field:**

```yaml
livingroom:
  modality: nfc
  target: livingroom-tv
  action: play-next
  notify_unknown: mobile_app_example_phone   # optional — HA notify service name
```

When set, the backend calls `sendNotification(<value>, { title, message, data: { actions: [{ action: "NFC_REPLY|<location>|<uid>", behavior: "textInput", title: "Add note", ... }] } })` on every scan of a tag with no note. A repeat replaces the card without ringing. The action ID encodes location + UID so the HA reply automation is stateless.

When omitted or null, the sighting is still recorded and the broadcast still fires. Only the push is skipped.

**Home Assistant wiring** (household configuration, outside this repository):
- `rest_command.nfc_set_note` issues the `PUT …/note` to the backend.
- `nfc_unknown_tag_reply` automation listens for `mobile_app_notification_action` events whose `action` starts with `NFC_REPLY|`, parses out location + uid, and calls the rest_command with the user's `reply_text`.

**Caveat:** a write to a bindings file round-trips it through `js-yaml`, which drops its comments. Keep notes in `note:` fields.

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
| `guards.authenticate.secret` | a long random string | **set it.** Only the tap ingress holds it (composition reads it from the live registry); without it `GET /api/v1/trigger/phone/nfc/<uid>` would fire any sticker as the phone |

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
| 200 | `unknown` | "New sticker noted" (the sighting is recorded, `notify_unknown` pushes) |
| 200 | `CONDITION_NOT_MET` | "<label>: not now" |
| 200 | `UNLOCK_REQUIRED` | nothing; the phone asks to unlock and sends again |
| 200 | `NOT_SET_UP` | "Stickers are not set up at home" (no `phone` source, or its secret refused) |
| 428 | `CONFIRMATION_REQUIRED` | the fingerprint prompt |
| 401 | `PROOF_REFUSED` / `UNAUTHORIZED` | "Fingerprint not accepted" / "Home refused this phone" |

A final answer is kept for two minutes per `tapId`: the phone retries once with the same `tapId` when home was not reached, and that retry gets the first answer and fires nothing again. A tap that carries a proof is never answered from memory and never retried.

### Registering a sticker

1. Tap the new sticker with the phone. Its UID is not in any binding, so home records the sighting in `nfc.observed.yml`, the phone shows "New sticker noted", and `notify_unknown` pushes "New tag tapped" with an **Add note** reply.
2. Name it with the reply (it adds the tag to `unsorted.yml` with its `note:`), or read the UID from `nfc.observed.yml` or from the `trigger.fired` log line (`location: phone`, `error: trigger-not-registered`, `value`).
3. Add the UID to `bindings/nfc/stickers.yml` with its fields. The next tap re-reads the files and fires it, and a stub in `unsorted.yml` is swept.
4. Write the sticker's two NDEF records (any NFC writer app): a URI record `dayside://tap` and an Android Application Record for the phone's package. Android then opens the app instead of "New tag collected". The UID stays the binding key; the records only route the tap. A blank sticker is read through the NfcA + MIFARE Ultralight tech filter.

### Admin phone: map a book tag on the spot

A phone whose entry in `devices.yml` has `nfc_admin: true` **administers** a tag when it taps one, instead of playing it. The living-room reader is unchanged: a book still plays there.

```yaml
# devices.yml
phone:
  owner: user_1
  nfc_admin: true
  nfc_admin_require: unlock   # none | unlock (default) | biometric
```

What a tap on an admin phone does depends on where home finds the UID:

| UID is | Answer |
|---|---|
| in `bindings/nfc/stickers.yml` | fires as always (`triggered`, `CONDITION_NOT_MET`, ...) |
| anywhere else (`books.yml`, `cards.yml`) with content | `{status: "admin", admin: {state: "mapped", uid, note, mapping: {contentId, title, thumb?}}}`, nothing plays |
| unknown, in the inbox, or a note with no content | `{status: "admin", admin: {state: "unmapped", uid, note?}}`; an unknown UID is also recorded in the observed store |

The `admin` answer is never kept per `tapId`: a retry sees the current state.

**Changing a mapping:** `POST /api/v1/device/<id>/nfc/admin` (the inbox token as bearer) with `{requestId, op: "map"|"remove", uid, contentId?, lockState?, proof?}`. `map` is Create and Edit in one: `contentId` is `<source>:<id>` as search returns it (`plex:620681`) and is written as the tag's content key (`plex: 620681`), replacing the old one. `requestId` follows the `tapId` rules; a final answer is kept for two minutes per `requestId`.

| Where the tag lives | `map` | `remove` |
|---|---|---|
| `unsorted.yml` or unknown | goes to `books.yml`, leaves the inbox; the note is set from the title when the tag has none | no change |
| `books.yml`, `cards.yml` | stays in its file; the content key is replaced, the note kept | moves to `unsorted.yml` keeping only `note` and a `scanned_at` |
| `stickers.yml` | refused `STICKER_TAG` | refused `STICKER_TAG` |

| HTTP | `status` | Meaning |
|---|---|---|
| 200 | `mapped`, `removed` | done; `admin` carries the new state |
| 200 | `UNLOCK_REQUIRED` | `nfc_admin_require: unlock` and the phone is not unlocked |
| 428 | `CONFIRMATION_REQUIRED` | `biometric`; a single-use `challenge` for context `nfc:admin` |
| 401 | `PROOF_REFUSED` | device trust's code (`NONCE_USED` for a replay) |
| 403 | `NOT_ADMIN` | the device has no `nfc_admin: true` |
| 200 | `UNKNOWN_TAG`, `STICKER_TAG`, `FAILED` | nothing changed |
| 400 | `BAD_REQUEST` | malformed uid, requestId, op, contentId (a key that is not content, such as `action`, is refused) or lockState |

The proof's context is `nfc:admin` and its subject is `<op>:<uid>:<contentId or "-">:<requestId>`, so a proof covers one change and cannot be replayed as a sticker tap. This is the older, content-only protocol. A request that carries the tag's `revision` may also assign a person (`personId`) or an action (`trigger`), and gets `STALE_REVISION` when someone else changed the tag first; its proof subject starts with `v2`. `NfcTagManager` serves both the phone and the web manager ([NFC tags and readers](../nfc/README.md)). Log line: `nfc.phone.admin` (device, uid, requestId, op, status; never the proof).

---

## State sources

```yaml
livingroom-power:
  modality: state
  location: livingroom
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
- `guards.authenticate.secret` (optional) — same as NFC.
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
- The normal per-(location, modality, value) debounce applies: the same command twice within the window (30 s unless the source sets its own) dispatches once.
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
same way an NFC scan does. The end-to-end flow (handset activity, the completed
dial, policy, destinations, controls, indicator cues, playback confirmation and
the listening book) is in [`../media/triggers.md`](../media/triggers.md). This
section specifies the file.

A phone is plugged into an analog telephone adapter (ATA) whose syslog is sent
to the server over UDP. The backend reads each outgoing call's dialed number,
strips the reader's prefix, and dispatches the rest as the value. Nothing
reaches the handset: the content plays on the reader's target.

```yaml
readers:
  playroom-phone:                  # location name
    target: speaker-a              # default destination (a hub speaker or a screen)
    action: play                   # default action (default play)
    volume: 40                     # any other key is a playback default
    shuffle: false
    listen:
      port: 5514                   # UDP port the ATA's syslog is sent to
      prefix: ''                   # digits dialed before the code ('' = none)
      # host: 192.0.2.10           # optional: accept datagrams only from this address
    direct_dial: plex              # unlisted numbers are Plex rating keys
    media_policy:                  # required for direct dials to mean "approved only"
      plex:
        excluded_ancestor_ids: [7000]
        auto_approved_libraries: [10, 11]
        ancestor_gated: { allowed_ids: [6000] }
    overrides:                     # this reader's own codes; win over shared codes
      '000': { content: 'watchlist:bedtime', shuffle: false, note: Bedtime list }
    parameters:                    # one optional *suffix: the destination
      - name: destination
        values:
          '16': speaker-b
          '18': speaker-c
    command_base: '0'              # reserves 0*… for commands
    volume_presets: { low: 25, medium: 45, high: 65 }
    commands:
      '0*001': { action: volume, preset: low }
      '0*002': { action: volume, preset: medium }
      '0*003': { action: volume, preset: high }
      '0*004': { action: next }
      '0*005': { action: previous }
    feedback:                      # optional indicator: Home Assistant scripts
      off_hook: script.phone_indicator
      dial_tone: script.phone_indicator
      digit: script.phone_indicator
      submitted: script.phone_indicator
      on_hook: script.phone_indicator
      loading: script.phone_indicator
      connecting: script.phone_indicator
      success: script.phone_indicator
      failure: script.phone_indicator
      clear: script.phone_indicator
      confirmation_timeout_ms: 120000
      cue_duration_ms: 2000
    catalog:                       # optional printable listening book
      enabled: true
      sheet_id: playroom-listening-book
      title: Playroom Listening Book
      speaker_label: the playroom speaker
      destination_labels: { speaker-b: the blue headphones, speaker-c: the green headphones }
      sections:
        - { id: start-here, title: Start here, style: featured, include_ids: ['10001', '10002'] }
        - { id: stories, title: Stories by artist, style: grouped, group_by: artist,
            expand_album_tracks: true, include_ids: ['10010'], columns: 2 }
        - { id: music, title: Music albums, style: dense, item_types: [album], start_new_page: true }
codes:                             # shared codes, for every reader
  '11': { plex: 10003, note: Title }   # same fields as an NFC tag entry
```

The parser validates each reader and each shared code on its own. An invalid
entry is logged as `trigger.config.entry.skipped` (error level; `code:
INVALID_PHONE_CONFIG`, `id` the reader or code, and a message naming the
field) and dropped, and the rest of the file still loads.
The file is read at boot. Restart the backend after editing it. With no
`phone.yml`, nothing listens.

### Reader fields

| Key | Value | Notes |
|---|---|---|
| `target` | a device ID | **required.** The default destination. |
| `action` | a content action: `play`, `queue`, `play-next` | default `play`. The indicator tracks all three; `play` and `queue` confirm on a reported start, `play-next` on the target acknowledging it ([confirming playback](../media/triggers.md#7-confirming-playback)). A hub speaker refuses `play-next` (`no-queue`). |
| `auth_token` | string | optional. The HTTP route then requires `?token=`. Handset dials carry no token, so do not set it on a reader that listens. |
| `listen` | `{ port, prefix, host }` | `port` 1–65535; `prefix` digits, may be empty; `host` optional. A reader without `listen` opens no socket. |
| `direct_dial` | `plex` or `false` | an unlisted number of up to 9 digits is a Plex rating key. `dial_plex: true` is also accepted, and is read only when `direct_dial` is absent. |
| `media_policy` | a policy | the shared allowlist (below). Applies to direct dials and to the listening book. |
| `overrides` | map of code → binding | this reader's own codes. A binding has the same shape as a shared code. |
| `parameters` | a list with one entry | `{ name: destination, values: { <digits>: <device ID> } }` |
| `command_base` | a digit string | the reserved first field for commands. Defaults to `'0'` when `commands` is present. |
| `volume_presets` | `{ low, medium, high }` | integers 0–100. Any of the three may be set. |
| `commands` | map of sequence → command | below |
| `feedback` | map | [below](#feedback) |
| `catalog` | map | [below](#catalog) |

Every other key (`volume`, `shuffle`, `shader`, ...) is a playback default.
It flows into the load query of every dial at this reader, beneath the
binding's own fields.

### Codes and bindings

`codes` (shared) and `overrides` (per reader) are keyed by digit strings. Quote
them to keep leading zeros (`'000'`). A binding takes the fields of an NFC tag
entry: content (`content:` or a shorthand such as `plex: 123`), `action`,
`target`, `note`, and other fields as playback options. It may also have `when`
and `variants` (as for [stickers](#when-conditions); a phone dial has no
actor, so `users` never holds). A variant must be a map with `when` and must
not contain a nested `variants`.

### Dial grammar

A dialed value is digits, optionally followed by `*`-separated digit fields:
`<number>` or `<number>*<selector>`. The adapter has already stripped the
prefix and a final `#`.

1. If `<number>` equals `command_base`, the whole value must be a key in
   `commands`. Otherwise nothing happens. Commands never fall through to content.
2. At most one `*` field is allowed, and it must be a key of the destination
   `values`. Matching is an exact string match.
3. Content comes from `overrides`, then `codes`, then the direct rating key.
   Otherwise the dial does not resolve (`TRIGGER_NOT_REGISTERED`).

The target is the selector's device, else the binding's `target`, else the
reader's `target`. A command always acts on the reader's `target`.

### Commands

Each key must be a full sequence whose first field is `command_base` (for
example `0*001`). Each command takes exactly these options:

| Command | Options |
|---|---|
| `{ action: volume, preset: low \| medium \| high }` | the preset must exist in `volume_presets` |
| `{ action: next }`, `{ action: previous }` | none |
| `{ action: seek-forward, seconds: N }`, `{ action: seek-back, seconds: N }` | a positive integer |

Any other action, an extra option, or an arbitrary level is invalid, and the
reader is skipped.

### Media policy

`media_policy` is the shared media allowlist (`MediaPolicyGate` in
content-catalog, also used by voice satellites). Exclusions in
`excluded_ancestor_ids` (the item, its parent or its grandparent) come first.
The approval paths are OR-combined and default-deny:

| Key | Allows |
|---|---|
| `auto_approved_libraries` | items in these library IDs |
| `ancestor_gated.allowed_ids` | the item itself, its album/season/book, or its artist/author/show |
| `label_gated` | `{ libraries, required_labels, check_ancestors }`: items in those libraries with any of the labels (on the item or, by default, an ancestor) |
| `playlist_gated.allowed_playlist_ids` | members of these playlists |

A policy can be flat or keyed by source (`plex: {...}`). An item from a source
with no block is denied. A direct dial must exist and pass the policy. When
`media_policy` is absent, it only has to exist. Listed codes skip the policy.

### `feedback`

Optional indicator hooks. Each cue name maps to a Home Assistant script entity
(`script.<name>`, lowercase letters, digits and `_`):

`off_hook`, `dial_tone`, `digit`, `submitted`, `on_hook`, `loading`,
`connecting`, `success`, `failure`, `clear`

Every cue is optional. An omitted cue sends nothing. Two timings:

| Key | Range | Default | Meaning |
|---|---|---|---|
| `confirmation_timeout_ms` | 1000–600000 | 120000 | after submission, how long to wait for confirmed playback before `failure` |
| `cue_duration_ms` | 0–60000 | 2000 | how long `success`/`failure` show before `clear` |

The variables each script receives, and the cue order, are in
[`../media/triggers.md` §6](../media/triggers.md#6-indicator-cues). Hooks run
only when the backend has a Home Assistant gateway.

### `catalog`

| Key | Value | Default |
|---|---|---|
| `enabled` | boolean | off |
| `sheet_id` | letters, digits, `-`, `_`, starting with a letter or digit | required when `enabled: true`; validated whenever present. The book is `GET /api/v1/sheets/<sheet_id>.pdf`. |
| `title` | text | `Listening book` |
| `speaker_label` | text | the reader's `target` |
| `destination_labels` | map of device ID → text | the device ID |
| `sections` | a nonempty list | one `dense` section, `library`, titled `Listening library` |

Only one enabled reader may use a given `sheet_id`, and it must not also be a
key under `sheets:` in the household sheets config. Both are checked when the
book is downloaded, which then fails with a 500.

Section keys:

| Key | Value |
|---|---|
| `id` | **required**, unique, not `guide` |
| `style` | **required**: `featured`, `dense` or `grouped` |
| `title` | text |
| `start_new_page` | boolean |
| `columns`, `rows` | positive integers (defaults: featured 2 × 3, dense 3 × 24, grouped 1 × 24) |
| `group_by` | `artist` or `album` (a `grouped` section defaults to `artist`) |
| `item_types` | item types to print, for example `[album]`. Ignored when `expand_album_tracks` is set. |
| `include_ids` | rating keys (digits) this section prints instead of discovered items |
| `expand_album_tracks` | boolean. Prints the tracks of the albums in `include_ids`, which it requires. |
| `album_gap_pt` | 0–24. Space between albums in a grouped list. |
| `alias_codes` | codes (digits) this section prints instead of rating keys |
| `print_labels` | labels. Prints only items carrying one. Never approves anything. |
| `show` | `{ title, artist, album, artwork }` booleans |

What is eligible, which number is printed, and how to regenerate the book are
in [`../media/triggers.md` §8](../media/triggers.md#8-the-listening-book).

### Input and dry run

- The syslog can carry SIP account details. The adapter keeps only the code. A
  datagram is never logged, stored or forwarded.
- Only an outgoing INVITE completes a dial. SIP resends are dropped (same
  `Call-ID` within 120 s), and each handset session submits at most once.
- Behind Docker's userland proxy, datagrams arrive from the bridge gateway, not
  the ATA. Leave `host` out in that case, and publish the port with
  `-p <port>:<port>/udp`.
- Dry run: `GET /api/v1/trigger/<location>/phone/<value>?dryRun=1`, with the
  value written without `#` (`4567*16`, `0*001`). It returns the resolved
  `action`, `target` and `response` (`phoneContentSource` is `reader`,
  `shared` or `direct`; a command is `kind: phone-control`). It checks
  resolution only: no media policy, target check, delivery or indicator cue.

## Precedence chain

For an NFC scan at reader `R` of tag `T`, the final load query is built by spread-merging in this order (later wins):

```
final = {}
      ← reader[R].defaults              (from sources.yml — shader, volume, etc.)
      ← tag[T].global                   (from bindings/nfc — top-level scalar/array values)
      ← tag[T] first matching variant   (a sticker's `variants:`, judged against the tap)
      ← tag[T].overrides[R]             (from bindings/nfc — reader-keyed object value)
```

A sticker's `when:` is judged before any of this: outside it nothing resolves.

`action` and `target` follow the same chain — reserved keys can be overridden too. Useful for an "audio-only" tag that forces a different target even from a video-capable reader.

`content` is resolved from the tag-global / override layers only. Reader defaults don't supply content (a reader is a binding policy, not content).

---

## Adding a new modality

To add a modality (voice is a worked example):

1. Add the modality's sources to `data/household/triggers/sources.yml` (each with `modality:`) and any binding files under `data/household/triggers/`.
2. Add a parser at `__capabilities/device-dispatch/server/adapters/parsers/<modality>LocationsParser.mjs` (and any registry parsers).
3. Wire the parser into `buildTriggerRegistry` in `__capabilities/device-dispatch/server/adapters/parsers/buildTriggerRegistry.mjs`.
4. Add a resolver class at `__capabilities/device-dispatch/server/domain/services/<Modality>Resolver.mjs` (PascalCase, with `static resolve(...)`).
5. Register the resolver class in `__capabilities/device-dispatch/server/domain/services/ResolverRegistry.mjs` (`resolvers` map).
6. Add the modality to the allowlist in `sourcesParser.mjs` and route it through `perLocation` so one bad source is skipped alone (`trigger.config.entry.skipped`) instead of emptying the registry.

No changes needed to `TriggerDispatchService`, `responseHandlers`, the WebSocket broadcast, or the screen-framework subscription handler. The screen subscription topic (`trigger:<location>:<modality>`) generalizes for free.

---

## Files

All paths below are under `__capabilities/device-dispatch/server/` unless they start with `__`.

- **Adapter (parsers + I/O):** `adapters/{YamlTriggerConfigRepository,parsers/{buildTriggerRegistry,sourcesParser,nfcLocationsParser,nfcTagsParser,stateLocationsParser,voiceLocationsParser,phoneParser}}.mjs`
- **Tag manager:** `application/{NfcTagManager,PhoneNfcTagAdmin,NfcUsage}.mjs`, `adapters/YamlNfcUsageStore.mjs`; sightings in `__backend/src/1_adapters/persistence/yaml/YamlObservedStateStore.mjs`
- **Domain (resolvers):** `domain/services/{NfcResolver,StateResolver,BarcodeResolver,VoiceResolver,PhoneResolver,ResolverRegistry}.mjs`
- **Phone input:** `__backend/src/1_adapters/hardware/phone-dial/PhoneDialAdapter.mjs` (UDP syslog reader), started by `composition/phoneDial.mjs`
- **Phone delivery, controls, indicator, book:** `application/{MediaPolicyInterceptor,PhoneFeedbackService,PhoneListeningBook}.mjs`, `composition/phoneControls.mjs` (see [`../media/triggers.md`](../media/triggers.md#files))
- **Application:** `application/{TriggerDispatchService,mapIntentToResponse,responseHandlers,VoiceCommandMatcher,VoiceTriggerService}.mjs`
- **API router:** `api/trigger.mjs`
- **Composition:** `composition/{triggerApi,voiceTrigger}.mjs`
- **Phone stickers:** `domain/{TagBinding,PhoneResponse,services/BindingConditions}.mjs`, `application/PhoneNfcTapIngress.mjs`, `application/ports/ITargetStateReader.mjs`, `adapters/LivenessTargetStateReader.mjs`, `composition/phoneNfcTaps.mjs`; route `POST /api/v1/device/:deviceId/nfc/taps` in `__backend/src/4_api/v1/routers/device.mjs`
- **Tests:** `tests/isolated/{adapter,domain,application}/trigger/` plus colocated `*.test.mjs` (voice modules, `domain/services/PhoneResolver.test.mjs`, `__backend/src/1_adapters/hardware/phone-dial/PhoneDialAdapter.test.mjs`); stickers in `tests/isolated/composition/phoneNfcTaps.test.mjs`, `tests/isolated/domain/trigger/services/NfcResolver.stickers.test.mjs`, `tests/isolated/application/trigger/TriggerDispatchService.stickers.test.mjs`

## See also

- [`events.md`](./events.md) — runtime event lifecycle and screen integration recipes
- [`../trigger-endpoint.md`](../trigger-endpoint.md) — HTTP contract and ESP32 firmware contract
