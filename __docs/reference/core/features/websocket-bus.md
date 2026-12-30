# WebSocket message bus

Screens, phones, sensor programs and small boards share one live connection to the server, at
`/ws` on whichever port the page came from. A client subscribes to topics and hears only those.

This page is how the connection works. Two others own what travels on it:

- [Live updates](../../iam/live-updates.md): every topic, who may hear it and who may send it. Add a
  row there for each new topic.
- [Business events](../business-events.md): facts one part of the server announces to another.

```
Browser pages ──┐
Android apps  ──┤          ┌─────────────────────┐
Sensor bridge ──┼── /ws ──►│ WebSocketEventBus   │◄── publish / subscribe ── server code
ESP32 boards  ──┘          └─────────────────────┘
```

Code: `__backend/src/1_adapters/eventbus/WebSocketEventBus.mjs` on the server and
`frontend/src/services/WebSocketService.js` in the browser.

## Who may connect

The handshake's `Origin` is checked (`verifyClient`): no Origin (Node, Python,
native clients) and non-web origins (relay firmware sends `Origin: file://`)
connect; `Origin: null` is refused; a web page must be the app's own (same host,
or `Sec-Fetch-Site: same-origin`) or listed in `http.allowed_origins`. Refusals
answer `403` and log `security.ws-origin-refused`. Full rules:
[network-exposure.md](../network-exposure.md#cross-site-requests-application-layer).

## Messages

Every message is JSON. One from the server has a `topic`, a `timestamp` and its own fields beside
them. A direct reply to one client, such as `bus_ack` or `identify_ack`, has a `type` and no topic.

A client manages its topics with commands:

```json
{ "type": "bus_command", "action": "subscribe", "topics": ["fitness", "vibration"] }
```

The actions are `subscribe`, `unsubscribe` and `clear_subscriptions`. The server answers with what it
now holds:

```json
{ "type": "bus_ack", "action": "subscribe", "currentSubscriptions": ["fitness", "vibration"] }
```

`*` asks for every topic. Only parents may have it.

### Topics with their own delivery

| Topic | Goes to |
|---|---|
| `client-control:<clientId>`, `client-ack:<clientId>` | Only the connection that identified itself as that client |
| `device-state:<id>` | Subscribers. A new subscriber is sent the last known state at once |
| `device-start:<id>` | Subscribers. A new subscriber is sent the last start status |
| `homeline-call:<callId>` | Only connections authorized for that call |
| Anything else | Subscribers of that topic |

A broadcast that nobody hears logs `bus.topic.unknown`. Topics whose reader is often absent are listed
in `KNOWN_UNCONNECTED_TOPICS` and do not.

### Coin changes

A coin movement starts as the server-only fact `economy.coins-changed` with `{userId, reason}`. Browsers never receive
it. Two relays pass it on under their own names:

| Topic | Message | Reader |
|-------|---------|--------|
| `fitness` | `{event: 'coins-changed', userId}` | The workout coin ceremony reads the wallet again |
| `school` | `{event: 'coins-changed', learnerId}` | The Portal reads that learner's bank again |

Neither carries `reason`, an amount or a delivery ID. A message means "read again", and a burst repeats it. Economy
trims the ID and publishes nothing for a blank one, so readers can compare it with their roster as is.

## End of a device-state replay

Subscribing to `device-state:<deviceId>` replays that screen's last known state.
A screen the server has never heard from has nothing to replay, so the server
then says that it has finished:

```json
{
  "type": "device-state:replay-complete",
  "topics": ["device-state:den-tv", "device-state:study-speaker"],
  "ts": "2026-12-29T17:00:00.000Z"
}
```

- `topics` holds every `device-state` topic named in that one subscribe, whether
  or not it had a state to replay.
- It goes only to the client that subscribed, after the replayed states and
  before the `bus_ack`. A client that subscribes with `*` named no screens and
  does not get it.
- It is a direct reply: a `type` and no `topic`. Listen with
  `subscribeLocalType` (`onReplayComplete` in the Library's `net/ws.js`). A
  client that does not know it needs no change.
- A server that replays nothing (no liveness service, or scoped live updates)
  does not send it, and an older server does not know it. Always pair it with a
  time limit.

## In the browser

Use the shared connection. Never open a second WebSocket to `/ws`.

```javascript
import { wsService } from '@/services/WebSocketService.js';

const stop = wsService.subscribeTopic('fitness', message => { /* … */ });
wsService.send({ topic: 'fitness', action: 'pause' });
stop();
```

| Call | Use |
|---|---|
| `subscribeTopic(topic, callback)` | One exact topic |
| `subscribe([topics], callback)` | Several topics |
| `subscribeLocalType(type, callback)` | A direct reply that has a type and no topic |
| `subscribe(predicate, callback)` | Avoid. It asks the server for every topic and filters afterwards |
| `sendEphemeral(message)` | A message that is worthless if late. It is dropped while disconnected |

In React, `frontend/src/hooks/useWebSocket.js` has `useWebSocketStatus`,
`useWebSocketSubscription(filter, callback, deps)` and `useWebSocketSend`.

### When the connection drops

- `send` keeps messages in order and sends them after reconnecting. Subscriptions are sent again.
- It retries after 1, 2, 4, 8, 15 and 30 seconds, then 1, 5 and 15 minutes, then every hour. It
  never gives up.
- From the one-minute step on, the connection counts as degraded. After 3 minutes of that the page
  reloads, which recovers a kiosk nobody is watching. Code that a reload would harm, such as a call
  or local playback, holds it off with `suppressAutoReload(reason)` and calls the function it returns
  when done.
- The server pings every 30 seconds. A page that hears nothing for 45 seconds closes the connection
  and starts again. The server ends a connection after three missed answers, about 90 seconds, so that a
  board on weak Wi-Fi is not dropped for one lost frame.

## On the server

```javascript
eventBus.broadcast('gratitude', { action: 'new_entry', data });   // clients, and server subscribers
eventBus.publish('economy.coins-changed', { userId, reason });     // server subscribers only
const stop = eventBus.subscribe('economy.coins-changed', handler);
```

### When a handler fails

Each handler's failure stays with that handler. One that throws, or returns a promise that rejects later, is logged
as `eventbus.handler_error` (or the matching connection, message, subscription, disconnection or pattern event) and
the other handlers still run. The publisher is not told.

### Restarting it

`POST /api/v1/admin/ws/restart` closes every connection and starts the socket server again. Clients
reconnect by themselves. `GET /api/v1/admin/ws/status` shows its state, and
`POST /api/v1/admin/ws/broadcast` sends a message.

## The garage sensor bridge

`__app_modules/wellness/fitness/services/fitness-controller/` reads ANT+ and Bluetooth sensors on the
garage computer and sends each reading to `/ws` as a client:

```json
{
  "topic": "fitness", "source": "fitness", "type": "ant", "profile": "HR",
  "deviceId": 10101, "dongleIndex": 0,
  "data": { "ComputedHeartRate": 142, "BeatCount": 1523, "BatteryLevel": 85 }
}
```

| Profile | Sensor | Main fields |
|---|---|---|
| `HR` | Heart rate monitor | `ComputedHeartRate`, `BeatCount`, `BatteryLevel` |
| `CAD` | Cadence sensor | `CalculatedCadence`, `CumulativeCadenceRevolutionCount` |

It reads several ANT+ dongles at once. `simulation.mjs` beside it sends made-up readings with
`source: fitness-simulator`, for work without sensors. How it recovers is in
[Sensor transport recovery](../../fitness/sensor-transport-recovery.md).

| Variable | Default | Meaning |
|---|---|---|
| `PORT` | 3000 | Its own HTTP port, for `/status` and `/health` |
| `DAYSIDE_HOST`, `DAYSIDE_PORT` | `localhost`, 3112 | Where the station is |
| `SERIAL_DEVICE` | `/dev/ttyUSB0` | Serial port that controls the TV |
| `DISPLAY_DEVICE` | none | Station device id of the screen on that port. Unset: power requests are ignored |

### TV control

The controller switches the screen wired to its serial port when Station asks over the bus. Home Assistant and everything else call Station (`GET /api/v1/device/<id>/on` or `/off`), never this box.

| Topic | Direction | Message |
|---|---|---|
| `display.power.request` | Station → terminal | `{requestId, deviceId, power: 'on' \| 'off'}` |
| `display.power.result` | terminal → Station | `{requestId, success, error?}` |

The terminal answers only for its own `DISPLAY_DEVICE`. In `devices.yml` the display uses:

```yaml
device_control:
  displays:
    tv:
      provider: terminal
      state_sensor: binary_sensor.example_tv   # Home Assistant says whether it is really on
      blocked_by: input_boolean.example_stop   # power-on is refused unless this is off
      settle_ms: 7000                          # wait before trusting the sensor
      powerOnRetries: 3
```

`GET /status` and `GET /health` on the controller report its own state.
