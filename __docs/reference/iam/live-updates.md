# Live updates

Pages, screens and sensor programs hear live updates over one WebSocket connection. The
table in [`liveTopics.mjs`](../../../__backend/src/3_applications/auth/liveTopics.mjs) says
who may hear each topic.

In [Warn](warning-mode.md), this table only records what the policy would refuse.
The server still checks the origin of a browser connection. Some messages have their
own checks. For example, Home Line checks who may join a call and send messages
for it. Enforcement for live connections has its own list of topics.

## A switch of their own

Enforcement can start with HTTP while live connections stay as they were. On the station:

```sh
node tools/cli/iam-rollout.mjs live off     # or: on, status
```

`off` writes `live: false` to `system/auth/iam-rollout.yml`. Then the live connection follows only the
[home network rules](../core/network-exposure.md), as it did before scoped sign-in: anyone on
the home network can listen and send. HTTP stays enforced.

- Without the setting, live connections are enforced together with HTTP. In a scoped house that
  stops every sensor relay and nearly every topic, so choose `off` before you enforce HTTP.
- `off` works only where one household lives. With more, the rules always apply.
- The server reads the setting again within 15 seconds. After `on`, connections without a sign-in
  are closed, at the latest at the next 30-second heartbeat. Sensors on the household's MQTT
  broker follow at the next restart.
- A file that cannot be read keeps the last answer. After a restart with such a file, the rules apply.
- [Warning mode](warning-mode.md) keeps reporting live updates while they are open.
- The release inventory lists open live connections and the old MQTT inputs as `opaque`, so it
  does not report ready while the switch is `off`.

The code is [`liveSwitch.mjs`](../../../__backend/src/5_composition/access/liveSwitch.mjs).

## Who hears what

A connection is a [paired screen](shared-screens.md), a signed-in person, a
[background service](background-services.md) with its key, or nobody. It stays
what it was when it opened. After a verified browser sign-in or a change to the stored token, the page
opens a fresh connection with its current cookie. It subscribes to its ordinary topics again. Commands
queued under the previous session and credentials for individual calls do not follow it.

| In the table | Paired screen | Signed-in adult |
| --- | --- | --- |
| `every` | Every one | Yes |
| An area, such as `fitness` | One that holds the area | Yes |
| `own` | Only for its own device id, such as `device-mix:den` | Yes |
| `parent` | No | Owner, admin or parent |
| `connection` | The bus decides, by the connection or call | The same |
| `server` | No. These are requests to a sensor program | No |

Nobody hears a topic that has no row, and only parents may listen to everything (`*`).

In browser code, use `wsService.subscribeTopic(name, callback)` for an exact topic.
A predicate passed to `subscribe` asks the server for **every topic** and only filters
after delivery. A direct reply such as `identify_ack` has no topic. Listen for it with
`subscribeLocalType` and check the matching client ID and nonce.

Media follows state and starts for the devices on its roster. The server replays cached
state on each exact subscription. Commands listen for the target's acknowledgement
before sending, and dispatch progress stays on the target's `homeline:<id>` until the
outcome is retired. Call signaling still needs its separate authorization. After a
client update, check Warnings for `WS subscribe *` and for refusals on the individual
topics. A narrower subscription still needs an eligible caller.

Rows marked `safety` (the emergency lock, the doorbell and the shutdown state) must arrive
even when a permission cannot be decided. Whoever builds enforcement has to keep that.

## Who sends what

`LIVE_SOURCES` and `LIVE_SENDS` in the same file say who may send each message. A message is
known by the `source` a sensor or relay gives itself, otherwise by its topic or type. The
words mean the same as above, except:

- An area needs the right to act there, for example `fitness:use`.
- `own` is a message about the screen itself. Every device id in it must be that screen's.
- `service` is a sensor program or relay with a credential of its own. A person or a screen
  cannot send in its place. Such a program sends and hears only the names in the `live` list of
  its service. The garage sensors have one. The microcontroller relays do not yet, so they are reported.

Only the name of a message is logged, never what it says.

## Add a topic

Add a row to `LIVE_TOPICS`, and to `LIVE_SENDS` when a client sends it. The name is the part before the first colon. Ask who may see the
message on a wall, because everyone in the room can. Then run
`npm run test:file -- tests/isolated/api/access/liveTopics.test.mjs`. It fails when code
broadcasts or listens to a topic, by name, that has no row. It cannot see a name built at run time.

## Subscribe only while active

Pass the exact topic strings to [useWebSocketSubscription](../../../frontend/src/hooks/useWebSocket.js).
An inactive listener passes a stable empty array. The
[WebSocket service](../../../frontend/src/services/WebSocketService.js) turns a
null filter or predicate into a request for `*`, even when the predicate rejects
every message locally. That request still goes through server authorization.

See the [device receiver](../../../__capabilities/screen-host/browser/commands/DeviceCommandReceiver.jsx)
and [screen overlays](../../../__capabilities/screen-host/browser/subscriptions/useScreenSubscriptions.js).
Test the frames on initial connection, reconnect and reactivation. A callback that
never fires cannot prove which topics the client requested.

```sh
npm run test:file -- __capabilities/screen-host/browser/commands/screenReceiver.wire.test.jsx
```

## Trace a family without a visible listener

A receive rule can outlive a caller or cover a client outside the browser scan.
Before changing a rule, trace both ends and verify delivery with the relevant
identity under the intended enforcement settings.

The full governance scan also looks under app and capability `esp32/` directories
for a `String` subscription frame followed immediately by `ws.sendTXT` with the
same variable. A literal family followed by a device ID counts as a request.
A wholly computed topic stays unresolved. The scan cannot determine which build
runs on a mat, whether the relay is authorized or whether the device acts on the command.

| Family | Where to check | What that establishes |
| --- | --- | --- |
| `approvals` | [Approval notifier](../../../__capabilities/approvals/server/adapters/NotificationServiceApprovalNotifier.mjs) | A decision is broadcast. Confirm how the requester listens or rereads it. |
| `location` | [Location event adapter](../../../__capabilities/location/server/adapters/EventBusLocationEvents.mjs) | Server publication of batch metadata alone gives no evidence of browser delivery. |
| `pressure-mat-control` | [Command adapter](../../../__backend/src/1_adapters/hardware/pressure-mat/PressureMatAdapter.mjs) and [device firmware](../../../__app_modules/wellness/fitness/esp32/pressure-mat/MatEvents.h) | The mat requests a per-device subscription. Verify the relay identity and authorization on the device. |
| `school-playback` | [Screen playback](../../../__backend/src/1_adapters/hardware/playback/ScreenPlaybackAdapter.mjs) and [lesson position](../../../__app_modules/learning/school/server/api/mediaLesson.mjs) | The [default telemetry topic](../../../shared/contracts/media/topics.mjs) can be overridden. A successful lesson launch does not prove someone receives the position updates. |

## Not covered yet

- Credentials for the microcontroller relays and the piano recorder.
- A message the phone app sends over HTTP is judged as an HTTP request only.
