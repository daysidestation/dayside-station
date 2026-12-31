# Trigger Pipeline — Observability

> What a trigger event logs, for every source (NFC, barcode, state, voice, phone).

## Dispatch events (the same for every source)

Every trigger, regardless of source, flows through `TriggerDispatchService.handleEvent`
and logs the **`trigger.fired`** event. The `modality` field is the source
discriminator (`nfc` | `state` | `barcode` | …), so all dispatch telemetry is
filterable by source uniformly.

| Event | When | Key fields |
|---|---|---|
| `trigger.fired` | Every dispatch outcome (success, unregistered, error) | `location`, `modality`, `value`, `registered`, `action`, `target`, `ok`, `effect`, `elapsedMs`, `dispatchId`, `error`, `code` |
| `trigger.debounced` | Repeat within the per-key debounce window | `location`, `modality`, `value`, `sinceMs`, `windowMs` |
| `trigger.repeated_tap.observer_failed` | The observer told about a debounced tap threw; the tap is unaffected | `location`, `error` |
| `trigger.denied` | `authorize` stage denied the event | `location`, `modality`, `value`, `reason` |
| `trigger.duplicate` | The same `scan_id` sent again | `location`, `modality`, `value`, `scanId`, `dispatchId` |
| `trigger.registry.refreshed` / `.refresh-failed` | An NFC miss re-read the tag files | `known`, `added`, `updated` |
| `trigger.guard.suppressed` | The Home Assistant wake guard was suppressed for a target | `target`, `guardEntity`, `durationMs` |
| `trigger.observed_recorded` | Unknown NFC tag recorded (debug level) | `location`, `uid` |
| `trigger.note_set` | NFC tag note curated | `location`, `value`, `created` |

**WS broadcast:** topic **`trigger:<location>:<modality>`** with `type:
'trigger.fired'` (or `'trigger.note_set'`). Which outcomes broadcast, and with
which fields, is the branch table in [Trigger events](./events.md#branches). A
broadcast carries a public `code`; the exception message (`error`) is only in the
log line.

## Response-handler events (per response kind)

| Event | Handler |
|---|---|
| `trigger.content.ack` / `.ack_timeout` / `.no_ack_channel` / `.fallback_failed` | `ContentDispatcher` (optimistic content posture) |
| `trigger.content.claimed` / `.interceptor_failed` / `.end_suppressed` | `content` handler: a reading session or media policy took the tap |
| `trigger.learner.dispatched` / `.no_handler` / `.failed` | `learner` handler |
| `trigger.transport.unknown` | `transport` handler (unknown command) |
| `trigger.script.called` / `.unknown_endpoint` / `.failed` / `.no_gateway` | `script` handler + `HttpEndpointGateway` |

## Ingress-transport telemetry (intentionally source-namespaced)

Ingress adapters log their own transport-level telemetry — this is deliberately
NOT folded into `trigger.fired`, the same way an HTTP access log is separate from
application logs. These fire *before* an event enters the dispatch core.

| Namespace | Source | Notes |
|---|---|---|
| `barcode.pipeline.ready` / `barcode.dispatcher.ready` | barcode boot | Boot markers. Deploy checks look for these names, so keep them. |
| `trigger.ingress.barcode.*` | barcode ingress (`display.on`, `display.failed`, `dispatch.failed`) | Operational ingress logs, unified under the `trigger.*` namespace. |
| `barcode_relay.*` | the ESP32 relay adapter (`scan`, `persist.*`, `ready`) | Generic relay-adapter telemetry, shared convention with `food-scale-relay`. |

## History / state

- NFC discovery (when each unknown tag was seen): `household/triggers/nfc.observed.yml`. The server writes it; people edit only `bindings/`.
- Per-scanner barcode day-logs: `household/history/barcode/<device>/<YYYY-MM-DD>.yml` (relay persistence).
