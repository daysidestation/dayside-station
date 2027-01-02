# Background services

A background service is a program that calls the station with nobody signed in. Each
one has its own key, and a key opens only the calls listed for that service. The list
is in [`backgroundService.mjs`](../../../__backend/src/3_applications/auth/backgroundService.mjs).

| Service | What its key allows |
|---|---|
| `content-filter-worker` | Claim filter and clip jobs, report progress, deliver clips |
| `playback-hub` | Read a queue, stream audio, send its logs, read and switch its own speakers' plugs, send its one alert |
| `garage-keypad` | File a screenshot of the fitness kiosk |
| `garage-sensors` | Read the fitness configuration and the remote-control decoders. On its [live connection](live-updates.md), send readings and answers, and hear the requests meant for it |
| `home-assistant` | Turn screens on and off and play on them, pass on tag taps, doorbell and speaker events, print a gratitude card or the paper, answer an approval |
| `eink-panels` | Fetch a paper panel's settings and picture, and turn its page |
| `house-upkeep` | Ask whether a workout, game, reading session or filter job is running |
| `watch-remote` | Press a remote-control key on a screen. For the [watch app](../integrations/garmin-watch-remote.md) |
| `device-operator` | See every device, and [work its screen](../devices/commands.md): reload, restart, screenshot, logs, volume, on and off. On its [live connection](live-updates.md), it may also send `source: piano` messages on the `midi` topic and no other topic, for `dscli device notes`. Every screen that listens to the house-wide `midi` topic then hears the notes its holder plays |

The hub's plugs are the `ha_entity_id` values in the household's playback hub
configuration, and its alert is `alerts.channels.ha_notify.service`. A plug or alert
that is not configured there is refused.

A service key is not a person or a screen. It has no role, opens no app, and works only
in its own household.

## Give a service its key

Run this where the server runs, as the user the server runs as. In Docker, put
`docker exec -u node dayside-station` in front. The command refuses to run as root, because
the server could not read the records it made. It works before enforcement is on, so every
service can be ready first.

```sh
node tools/cli/service-key.cli.mjs list
node tools/cli/service-key.cli.mjs issue playback-hub --out /path/to/new-file --header
```

The key goes into a new file that only its owner can read. It is never printed, and the
server keeps only a fingerprint, so a lost key is replaced, not recovered. Move the file
to the service's machine over a private channel and delete the copy.

| Service | Where the key goes | `--header` |
|---|---|---|
| `playback-hub` | `/etc/dayside/playback-hub.key`, or the file named by `PLAYBACK_HUB_KEY_FILE` | Yes |
| `garage-keypad` | `/etc/dayside/garage-keypad.key` | Yes |
| `garage-sensors` | `/etc/dayside/garage-sensors.key`, or the file named by `GARAGE_SENSORS_KEY_FILE` | Yes |
| `content-filter-worker` | The `DAYSIDE_SERVICE_KEY` environment variable, for example from a systemd `EnvironmentFile` only its user can read | No |
| `home-assistant` | `secrets.yaml`, as `Bearer <key>`, used for the `Authorization` header of each `rest_command` that calls the station | No |
| `eink-panels` | Stored on each panel by its [USB install](../../../__platforms/esp32/README.md#build-and-install), from `~/.config/dayside/keys/eink-panels.key` on the computer that installs it | No |
| `house-upkeep` | `/etc/dayside-gate/house-upkeep.key` on the server, readable by the user the checks run as, or the file named by `HOUSE_UPKEEP_KEY_FILE` | Yes |
| `watch-remote` | `SERVICE_KEY` in the watch app's `source/Config.mc`, before it is built | No |
| `device-operator` | `~/.config/dayside/keys/device-operator.key` on the computer of whoever looks after the devices, or the file named by `DSCLI_KEY_FILE` | Either |

A panel reads its key from its own storage and calls over plain HTTP on the home network, so someone on that network
could learn it. It opens only the panels' pictures. After `replace`, install each panel over USB again within the five minutes, or it
shows its last picture until you do.

An approval still needs the token from its own notification. A `rest_command` whose address is
completed from a free-form value gets no key: list the calls it makes instead.

`--header` writes the line `Authorization: Bearer <key>`, which `curl -H @file` reads
without showing the key in the process list. The hub sends its key only to the
station's own HTTPS address. On a connection failure, playback reads can still try a configured LAN address
without the key. An HTTP refusal or an unreadable track (503) ends that attempt. Retrying the same request on
the LAN would appear in Warn as a second, anonymous caller. For logs, a hub with a key holds the batch in its
capped spool until the HTTPS station is available again. An unkeyed hub can still use the LAN fallback for logs.
The garage sensors send their key over HTTPS and when their live connection opens over WSS.

## Replace or revoke

```sh
node tools/cli/service-key.cli.mjs replace playback-hub --out /path/to/new-file --header
node tools/cli/service-key.cli.mjs revoke playback-hub
```

After `replace`, the old key works for five more minutes. After `revoke`, the next
request with that key is refused, and `issue` can make a new one.

## Check it

Before enforcement, every key gets the same answer as no key, so a 200 proves nothing. With
warning mode on, use the key to read something its service is not listed for, such as
`GET /api/v1/home/weather`. A working key leaves the warning `not_on_the_service_list` with the
service's name. A key the station does not know leaves `nobody signed in`.

While [warning mode](warning-mode.md) is on, a call with a working key is judged by the
service's list. `iam.warning.would_refuse` with the reason `not_on_the_service_list`
means the service made a call, sent a live message or asked for a live topic its list lacks. The reason
`needs_enrolled_device_or_service` means the call came without a working key.

With enforcement on, an unknown, expired or revoked key answers 401, and a call outside
the list answers 403.

## Add a service or a call

Add it to the list in code, with a test in
[`backgroundService.test.mjs`](../../../tests/isolated/api/access/backgroundService.test.mjs).
List exact calls. When a call can do more than the service needs, limit it with `when`.
