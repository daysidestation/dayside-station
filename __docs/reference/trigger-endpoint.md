# Trigger Endpoint

The HTTP contract for a physical input: an NFC reader, a barcode scanner, a voice source, a state change or a telephone. The caller sends one request, and the server resolves the `(location, type, value)` tuple against the registry and runs the configured action.

Configuration is in [`trigger/schema.md`](./trigger/schema.md). What a trigger broadcasts, and what each action does, is in [`trigger/events.md`](./trigger/events.md).

## URL Shape

```
GET /api/v1/trigger/<location>/<type>/<value>
```

| Segment | Meaning | Example |
|---------|---------|---------|
| `<location>` | Where the device is installed | `livingroom`, `office`, `frontdoor` |
| `<type>` | Modality of the reader | `nfc`, `state`, `barcode`, `voice`, `phone` |
| `<value>` | Modality-specific identifier (lowercased by the server; an NFC UID also loses its separators) | NFC tag UID, barcode payload, keyword |

## Query Params

| Param | Required | Effect |
|-------|----------|--------|
| `token` | Only if the source sets `guards.authenticate.secret` | Must match exactly; otherwise 401 |
| `scan_id` | No | One physical tap's id, up to 200 characters. A second request with the same id gets the first answer with `duplicate: true` and fires nothing. An id ending in `-<epoch ms>` also says when the reader saw the tag (used when it is at most 10 minutes old); otherwise the arrival time is used |
| `dryRun=1` (or `true`) | No | Resolves the intent and emits the event but skips the action handler; returns `dryRun: true` |

## Status Codes

| Code | `code` field | Meaning |
|------|--------------|---------|
| 200 | (none, `ok: true`) | Trigger fired, action dispatched (or dry-run resolved) |
| 200 | (`ok: true, debounced: true`) | The same value at the same location within 30 s; nothing dispatched |
| 400 | `INVALID_INTENT` | The entry could not be resolved (for example, ambiguous content keys) |
| 400 | `UNKNOWN_MODALITY` | `<type>` is not a modality |
| 400 | `UNKNOWN_ACTION` | Resolved action name has no registered handler |
| 401 | `AUTH_FAILED` | The source has a secret and `token` did not match |
| 403 | `AUTHORIZE_DENIED` | The source's `authorize` policy, or the caller's own authorization, refused it |
| 404 | `LOCATION_NOT_FOUND` | No source of this modality at `<location>` |
| 404 | `TRIGGER_NOT_REGISTERED` | The location exists and `<value>` resolves to nothing |
| 502 | `DISPATCH_FAILED` | Handler threw at runtime (HA down, target device unreachable, etc.) |
| 200 | (`ok: true, confirm: true`) | Voice transcript matched in `confirm` mode; nothing dispatched yet |
| 400 | `INVALID_TRANSCRIPT` | `POST …/voice` body had no transcript, or over 500 chars |
| 404 | `VOICE_NO_MATCH` | Transcript matched no command (see `reason`) |
| 410 | `PROPOSAL_NOT_FOUND` | `POST …/voice/confirm` with an unknown, used, or expired proposal |

Successful response shape:

```json
{
  "ok": true,
  "location": "livingroom",
  "modality": "nfc",
  "value": "04a1b2c3d4",
  "action": "play",
  "target": "tv",
  "dispatchId": "…uuid…",
  "dispatch": { /* handler-specific result */ },
  "elapsedMs": 12
}
```

## Other routes

| Route | What it does |
|---|---|
| `PUT /api/v1/trigger/<location>/nfc/<uid>/note` | Names a tag. Body `{"note": "..."}`, 1 to 200 characters. Refusals: 400 `INVALID_NOTE` or `UNSUPPORTED_MODALITY`, 500 `NOTE_WRITE_FAILED` |
| `POST /api/v1/trigger/side-effect` | Runs an end-of-queue behavior (`tv-off` or `clear`) that the player reports. Body `{behavior, location, deviceId, markerId}`. The same `markerId` within 60 s answers `deduped: true` |

## ESP32 Firmware Contract

Single fire-and-forget GET. The reader knows its own `<location>` and `<type>`; firmware only supplies `<uid>`:

```
http://<host>:<port>/api/v1/trigger/<location>/<type>/<uid>
```

The reader does not need to parse the body: a non-200 status is enough to signal a refusal on an LED or buzzer. A handler that ran and failed still answers 200, with its answer in `dispatch` ([receipt, observation and effect](./trigger/events.md#receipt-observation-and-effect)). Example:

```bash
curl "http://{env.prod_host}:{env.ports.app}/api/v1/trigger/livingroom/nfc/04a1b2c3d4"
curl "http://{env.prod_host}:{env.ports.app}/api/v1/trigger/frontdoor/nfc/04doorkey1?token=door-secret"
curl "http://{env.prod_host}:{env.ports.app}/api/v1/trigger/livingroom/nfc/04a1b2c3d4?dryRun=1"
```

## Voice

Voice is a live modality: `GET /api/v1/trigger/<location>/voice/<keyword>` fires a configured command by its exact id, and `POST /api/v1/trigger/<location>/voice` takes a transcript and lets the decision model pick a command (or none). Config, routing modes (`off` / `confirm` / `route`) and log events are in [`trigger/schema.md` → Voice sources](./trigger/schema.md#voice-sources).

```bash
curl -X POST "http://{env.prod_host}:{env.ports.app}/api/v1/trigger/kitchen/voice?token=…" \
  -H 'Content-Type: application/json' -d '{"transcript":"put some jazz on"}'
curl -X POST "http://{env.prod_host}:{env.ports.app}/api/v1/trigger/kitchen/voice/confirm?token=…" \
  -H 'Content-Type: application/json' -d '{"proposal":"<id from the first call>"}'
```
