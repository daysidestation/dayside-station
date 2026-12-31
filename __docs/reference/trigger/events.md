# Trigger Events — Domain & Screen Integration

How a trigger fires, what the server does with it, and how a screen-framework display can react. The HTTP/URL contract lives in [`../trigger-endpoint.md`](../trigger-endpoint.md); this doc focuses on **what happens after** a trigger arrives.

---

## Two Output Paths, One Event

A single `GET /api/v1/trigger/<location>/<type>/<value>` produces **two parallel side effects**:

| Path | Mechanism | Audience |
|------|-----------|----------|
| **Direct dispatch** | `actionHandlers[intent.action]` runs server-side (calls `wakeAndLoadService`, `haGateway`, or `deviceService`) | The configured `target` device (TV, kitchen display, light, etc.) |
| **Event broadcast** | WebSocket message published on topic `trigger:<location>:<modality>` with `type: 'trigger.fired'`, once the dispatch has an outcome | Anyone subscribed — typically a screen-framework display |

The direct dispatch is what the user *intended* (play this video; activate this scene). The broadcast is an open hook for *observers* — a dashboard that wants to flash a toast, a kiosk that wants to surface a PIP, an analytics sink, etc. Observers don't need any new server code; they just declare a `subscriptions:` block in their screen YAML.

---

## Receipt, observation and effect

A trigger has four separate facts. Do not read one as another.

| Fact | Where it shows | What it means |
|---|---|---|
| Accepted dispatch | The HTTP answer, and `receipt: 'accepted'` | The request passed every check and went to its handler |
| Observation | A `trigger.fired` broadcast exists | Someone tapped, scanned or spoke; nothing may have happened |
| Effect confirmed | `effect: 'succeeded'` | The handler answered that it worked |
| Failure | `ok: false` with a `code` | The request was refused (`receipt: 'rejected'`) or the effect failed (`effect: 'failed'`) |

`effect: 'unconfirmed'` means the work was sent and nobody answered: a screen command, or an optimistic content load
whose fallback still runs in the background. `effect: 'none'` means nothing was attempted.

The HTTP answer is the caller's receipt and differs from the broadcast in one case. On a fixed reader, a handler that
answers with a failure still gives HTTP 200 and `ok: true`, with the handler's answer in `dispatch`, so the reader can
show its retry instruction. The broadcast for the same tap says `ok: false, effect: 'failed'`.

## Branches

`TriggerDispatchService.handleEvent` takes one branch per event. Each writes at most one broadcast.

| Branch | HTTP | Broadcast | `ok` | `receipt` | `effect` | `code` | Other fields |
|---|---|---|---|---|---|---|---|
| Same `scan_id` sent again | the first answer, `duplicate: true` | none | | | | | |
| Unknown modality | 400 `UNKNOWN_MODALITY` | none | | | | | |
| Unknown location | 404 `LOCATION_NOT_FOUND` | none | | | | | |
| Wrong token | 401 `AUTH_FAILED` | none | | | | | |
| Repeat within the debounce window (30 s unless the source sets its own) | 200, `debounced: true` | none (`onRepeatedTap` is told, so an open reading session can answer on its own topic) | | | | | |
| Refused by the gatekeeper | 403 `AUTHORIZE_DENIED` | none | | | | | |
| Assignment changed under a pinned phone tap | `STALE_REVISION` | none | | | | | |
| Resolver threw | 400 `INVALID_INTENT` or `UNKNOWN_MODALITY` | yes | false | rejected | none | same as HTTP | |
| Not registered | 404 `TRIGGER_NOT_REGISTERED` | yes | false | rejected | none | same as HTTP | `registered: false` |
| Condition or phone lock not met | `CONDITION_NOT_MET`, `UNLOCK_REQUIRED`, `CONFIRMATION_REQUIRED` | yes | false | rejected | none | same as HTTP | `registered: true` |
| Action nothing can run | 400 `UNKNOWN_ACTION` or `INVALID_INTENT` | yes | false | rejected | none | same as HTTP | `registered: true` |
| Dry run | 200, `dryRun: true` | yes | true | accepted | none | | `dryRun: true`, `action`, `target` |
| Handler answered success | 200 | yes | true | accepted | succeeded | | `action`, `target` |
| Handler gave no verdict | 200 | yes | true | accepted | unconfirmed | | `action`, `target` |
| Handler answered failure | 200 on a fixed reader, `DISPATCH_FAILED` for a phone tap | yes | false | accepted | failed | `DISPATCH_FAILED` | `action`, `target` |
| Handler threw | 502 `DISPATCH_FAILED` or 400 `UNKNOWN_ACTION` | yes | false | accepted | failed | same as HTTP | `action`, `target` |

The branches with no broadcast are deliberate. The refused ones carry input nobody vouched for, and the repeats would
open an overlay twice for one tap. All of them are in the log ([Observability](./observability.md)).

## Broadcast Payload

```js
{
  topic: 'trigger:livingroom:nfc',  // routing key: screens subscribe by this name
  type: 'trigger.fired',            // event kind: screens filter by this
  location: 'livingroom',
  modality: 'nfc',                  // 'nfc' | 'state' | 'barcode' | 'voice' | 'phone'
  value: '04a1b2c3d4',              // canonical tag UID / barcode / keyword
  action: 'play',                   // resolved action (absent when rejected)
  target: 'livingroom-tv',          // resolved target (absent when rejected)
  dispatchId: '…uuid…',             // matches the HTTP response and the logs
  ok: true,                         // always present
  receipt: 'accepted',              // always present: accepted | rejected
  effect: 'succeeded',              // always present: succeeded | failed | unconfirmed | none
  // code: 'DISPATCH_FAILED'        // when ok is false
  // transport: 'phone'             // when the ingress names one (phone, home-assistant)
  // registered, dryRun             // see the table above
  // phoneOutcome: {status, reason} // phone modality only
}
```

- `modality` is the **trigger source**; `type` is the **event kind** on the bus.
- `code` comes from the list in the table. An exception message never reaches the broadcast: it can hold an address or
  a credential, and every subscriber sees it. The message is in the `trigger.fired` log line with the same `dispatchId`.
- The broadcast names the transport and never the person.
- Naming a tag sends a second kind, `type: 'trigger.note_set'`, on the same topic with `value` and `note`. It is not a
  tap and has no outcome fields.

## Subscribers

| Subscriber | Acts on | Reads the outcome? |
|---|---|---|
| Screen Host (`useScreenSubscriptions.js`) | The topics in the screen's `subscriptions:` block | No. It opens the overlay for a failure too, and passes the payload to the widget, which decides |
| Home Assistant bridge (`HomeAssistantBridge.translateTriggerEvent`) | Exposed outbound triggers | Yes. It forwards only `ok: true` with `effect: 'succeeded'`, no dry run, and not its own press (`transport: 'home-assistant'`) |

Two screens on one topic open two overlays for one dispatch. Neither dispatches again.

---

## Screen Integration Recipe

Any screen YAML in `data/household/screens/<id>.yml` can subscribe. The handler lives at `__capabilities/screen-host/browser/subscriptions/useScreenSubscriptions.js`; each entry maps `topic → response → dismiss`.

```yaml
subscriptions:
  trigger:livingroom:nfc:        # WS topic
    on:
      event: trigger.fired       # filter — only react to fire events
    response:
      overlay: <widget>          # widget registry key
      mode: fullscreen|pip|panel|toast
      timeout: 5000              # toast/pip auto-dismiss (ms)
    dismiss:
      inactivity: 30             # seconds of silence on this topic → dismiss
```

When the message arrives, the handler:
1. Matches on `data.topic === 'trigger:livingroom:nfc'`
2. Compares `on.event` with the event name: the first of `data.event`, `data.data.event` and `data.type` that is set. A trigger broadcast has only `type`. With no `on.event`, every message on the topic opens the overlay, `trigger.note_set` included
3. Resolves `response.overlay` from the widget registry
4. Calls `showOverlay(Component, data, { mode, priority, timeout })` — the **full event payload** lands in the component's props, so it can render `data.action`, `data.target`, `data.value`, etc.

---

## Examples

### 1. NFC tag plays a Plex movie on the TV (canonical)

**`data/household/triggers/sources.yml`:**

```yaml
livingroom:
  modality: nfc
  target: livingroom-tv
  action: play
```

**`data/household/triggers/bindings/nfc/books.yml`:**

```yaml
"04a1b2c3d4":
  plex: 642120          # shorthand → content: "plex:642120"
```

**Tap the tag** → ESP32 fires `GET /api/v1/trigger/livingroom/nfc/04a1b2c3d4` → dispatch path runs `wakeAndLoadService.execute('livingroom-tv', { play: 'plex:642120' })`. The TV wakes, the kiosk app navigates to the loader URL, the Player overlay mounts. **No screen subscription needed for this — the action handler does the work.**

### 2. Office dashboard shows a toast when any living-room tag fires

The office screen is *not* the target, but its operator wants to see what's happening in the living room.

**`data/household/screens/office.yml`** (add):

```yaml
subscriptions:
  trigger:livingroom:nfc:
    on:
      event: trigger.fired
    response:
      overlay: trigger-toast    # widget that renders "🎬 Now playing on TV"
      mode: toast
      timeout: 4000
```

The toast widget receives the full event payload. It should say "Now playing" only for `effect: 'succeeded'`; otherwise it can render `${data.value}` with `data.code`, or look up the human-readable title from a content cache.

### 3. PIP camera pops up when a "doorbell" NFC is tapped at the front door

Reuses the existing PIP machinery (same as the doorbell ring example in `living-room.yml`).

**`data/household/triggers/sources.yml`** (add):

```yaml
frontdoor:
  modality: nfc
  target: kitchen-display
  action: scene
  guards: { authenticate: { secret: door-secret } }
```

**`data/household/triggers/bindings/nfc/cards.yml`** (add):

```yaml
"04doorkey1":
  scene: scene.welcome_home
```

**`living-room.yml`** (add):

```yaml
subscriptions:
  trigger:frontdoor:nfc:
    on:
      event: trigger.fired
    response:
      overlay: camera
      mode: pip
      pip:
        timeout: 30
    dismiss:
      inactivity: 30
```

Tap the front-door tag → HA is asked to run the welcome scene **and** the living-room TV PIPs the front-door camera for 30s. One trigger, two effects.

### 4. Voice routes to the Player overlay

Voice is a live modality (`modality: voice` in `triggers/sources.yml`). Two ways in:

- **Exact keyword:** `GET /api/v1/trigger/kitchen/voice/play_jazz` — the keyword must equal a
  configured command id after normalization (lowercase, non-alphanumerics → `_`). No model involved.
- **Transcript:** `POST /api/v1/trigger/kitchen/voice` with `{"transcript": "put some jazz on"}`.
  The exact keyword is tried first; otherwise the decision model (Jev) picks one of the location's
  commands or `none`. See [`schema.md` → Voice sources](./schema.md#voice-sources) for modes.

Either way the dispatch broadcasts on `trigger:kitchen:voice` with `value` = the command id, so a
kitchen-display screen subscribed to that topic shows whatever overlay you wire up. A proposal in
`confirm` mode broadcasts nothing until it is confirmed.

Speech-to-text is not part of the backend: the caller (HA Assist sentence trigger, a phone
shortcut's dictation) sends text.

### 5. Dry-run for tag onboarding

```bash
curl "http://{env.prod_host}:{env.ports.app}/api/v1/trigger/livingroom/nfc/04a1b2c3d4?dryRun=1"
```

Skips the action handler, but **still broadcasts** with `dryRun: true`. Useful for verifying tag UIDs land on the expected screen without actually waking the TV.

---

## What the Handler Actually Does Per Action

These are the side effects of the **direct dispatch** path (independent of any subscription). `mapIntentToResponse.mjs` and `TriggerDispatchService.mjs` in `__capabilities/device-dispatch/server/application/` decide which one runs.

| Action | Handler call | Effect on `target` |
|--------|--------------|-------------------|
| `play` | `wakeAndLoadService.execute(target, { play: content, ...params })` | Wake target, load content, autoplay |
| `queue` | `wakeAndLoadService.execute(target, { queue: content, ...params })` | Wake target, append to queue |
| `play-next` | `wakeAndLoadService.execute(target, { 'play-next': content, op: 'play-next', ...params })` | Wake target, play after the current item |
| `ambience` | `startAmbience({ target, level, theme })` | Start the room's ambience when it is free |
| `open` | `actuationGateway.openDevice(target, path, params)` | Navigate target browser to arbitrary path |
| `clear` | `actuationGateway.clearDevice(target)` | Clear the screen |
| `scene` | `actuationGateway.activateScene(scene)` | Activate HA scene (target ignored) |
| `ha-service` | `actuationGateway.invokeHomeAction(service, entity, data)` | Arbitrary HA call (lights, switches, scripts) |
| `script` | `endpointGateway.call(endpoint, params)` | Call a named endpoint from `endpoints.yml` |

`params` = any non-reserved key on the YAML entry (e.g. `volume: 10`, `shuffle: 1`). They flow as query string into the load URL.

---

## What an observer sees when something goes wrong

| Case | Observer sees |
|---|---|
| Unknown location, wrong token, refused by the gatekeeper, repeat | Nothing |
| Unknown tag | `registered: false, code: 'TRIGGER_NOT_REGISTERED'`: useful when adding tags |
| TV unreachable, service refused | `effect: 'failed', code: 'DISPATCH_FAILED'` |
| Screen command, optimistic load | `effect: 'unconfirmed'`: do not announce a success |

The bus has no replay. A screen that was off when the tag was tapped never hears it.

---

## Reloading the Registry

The trigger config is parsed once at boot from `data/household/triggers/`. A tag filed after boot works on its next tap, because a miss re-reads the tag files ([schema](./schema.md#unknown-tag-capture-lifecycle)). Everything else, a new reader or a changed or removed tag, needs a backend restart. `POST /api/v1/system/reload` re-reads app configuration only and does not cover triggers.

**One bad entry disables only itself.** At boot each source in `sources.yml` and each NFC tag is parsed on its own. A source with an unknown `modality`, a source that fails its modality's validation (for example, no `target`), or a tag that is malformed, duplicates another spelling of the same uid, or names an override reader that did not load, is left out. Each one is logged at `error` as `trigger.config.entry.skipped` with `{ kind: 'source'|'tag', id, code, message }`, and everything else registers normally.

If a whole file is unusable (unreadable YAML, or a root that isn't a map), the registry falls back to an empty shape and logs `trigger.config.parse.failed` (`impact: all-tags-unregistered`). The API stays up but no triggers will resolve.

## Files

- **Adapter (parsers + I/O):** `__capabilities/device-dispatch/server/adapters/{YamlTriggerConfigRepository,parsers/*}.mjs`
- **Domain (resolvers):** `__capabilities/device-dispatch/server/domain/services/{NfcResolver,StateResolver,BarcodeResolver,VoiceResolver,PhoneResolver,ResolverRegistry}.mjs`
- **Application (dispatcher + actions):** `__capabilities/device-dispatch/server/application/{TriggerDispatchService,mapIntentToResponse,responseHandlers}.mjs`
- **API:** `__capabilities/device-dispatch/server/api/trigger.mjs`
- **Bootstrap:** `createTriggerApiRouter` in `__capabilities/device-dispatch/server/composition/triggerApi.mjs`
- **Screen consumer:** `__capabilities/screen-host/browser/subscriptions/useScreenSubscriptions.js`
- **Tests:** `tests/isolated/{adapter,domain,application}/trigger/`
- **Schema reference:** [`schema.md`](./schema.md)

## See also

- [`schema.md`](./schema.md) — canonical YAML schema, precedence chain, and adding-a-new-modality guide
- [`../trigger-endpoint.md`](../trigger-endpoint.md) — HTTP contract, status codes, ESP32 firmware contract
- [`../core/screen-framework.md`](../core/screen-framework.md) — overlay slots, subscription handler, widget registry
- [`../screen-configs.md`](../screen-configs.md) — full screen YAML reference
