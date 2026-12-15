# ADB (Android Debug Bridge) Integration

ADB provides low-level command-line control of Android devices over the network. The household kiosks run the DaysideStation Android app, which the backend controls through the app's own control API (the `dayside-android` provider below). ADB is the side channel: the host-side camera probe, the reboot fallback when the app cannot reboot the device, the excursion guard on a device without the app, the independent presence signal for play-session observation, and the default-HOME watchdog.

**Android docs:** [ADB overview](https://developer.android.com/tools/adb) | [Developer options](https://developer.android.com/studio/debug/dev-options#enable)

For day-to-day operation of a kiosk use the fleet CLI,
`node tools/cli/dayside-device.cli.mjs <device> <command>` (see
`__docs/reference/android/README.md`, "The fleet CLI"). Its `exec` and `logcat`
commands run as the app; ADB is needed only for what the app's uid cannot do.

---

## Configuration

### devices.yml

An ADB target is a `fallback` block under a device's `content_control`:

```yaml
devices:
  {device-id}:
    content_control:
      provider: dayside-android
      # host, port, auth_ref: see below
      fallback:
        provider: adb
        host: {device-address}
        port: 5555              # ADB port (default 5555)
```

| Field | Required | Description |
|-------|----------|-------------|
| `provider` | Yes | Must be `adb` |
| `host` | Yes | Device address on the LAN |
| `port` | No | ADB TCP port (default: `5555`) |

Without a `fallback` block the device has no ADB channel.

### The `dayside-android` provider

A kiosk device runs the DaysideStation Android kiosk app, and
`content_control.provider: dayside-android` says so (with `volume.provider` for
its volume).

```yaml
devices:
  {device-id}:
    type: tablet
    content_control:
      provider: dayside-android
      host: {device-address}
      port: {control-port}           # the app's control API port
      auth_ref: dayside-android     # household auth file, see below
      fallback:                      # optional
        provider: adb
        host: {device-address}
        port: {adb-port}
    volume:
      provider: dayside-android
```

| Field | Required | Description |
|-------|----------|-------------|
| `provider` | Yes | `dayside-android` |
| `host` | Yes | Device address on the LAN |
| `port` | No | Control API port; the client falls back to the app's default |
| `auth_ref` | Yes | Name of the household auth file holding the token |
| `maintenance_ms` | No | How long the Admin console's "maintenance on" leaves the kiosk unlocked before it relocks itself (default 15 minutes) |
| `fallback` | No | An `adb` block. Used for the camera probe and as the reboot fallback only |

**Token.** The household auth file named by `auth_ref` holds one entry per
device id, and the token is read from the entry that matches the device:

```yaml
# household auth file "dayside-android"
{device-id}:
  host: {device-address}
  token: {control-api-token}
```

That file is the only source of the token. A `token:` written into
devices.yml is ignored, and each consumer that meets one logs a warning naming
the device (`deviceFactory.inlineTokenIgnored`,
`arcade.kiosk.inline_token_ignored`, `device.excursion.inline_token_ignored`).

The token is sent as the `X-Dayside-Token` request header. It is never put in
a URL and never logged; request logs carry the route and the names of body and
query fields, not their values. A device with no entry in the file is built
with an empty token and logs `deviceFactory.noAuthToken`; every request to it
then fails as `AUTH_REJECTED`.

**What the factory builds.** `ConfigDeviceBlueprintFactory` creates a
`DaysideAndroidContentAdapter`, and a `DaysideAndroidVolumeAdapter` when the
`volume:` block names the provider. The volume adapter reuses the content
control address and token, so `volume.provider: dayside-android` is refused on
a device whose content control is another provider. An `adb` fallback is handed
to the content adapter directly; the Android kiosk app restarts itself through
its own control API, so ADB is not a recovery path for content.

**What the adapter does.** Public methods: `load`, `loadStartUrl`,
`getStatus`, `prepareForContent`, `screenOn`, `screenOff`, `reboot`,
`healAudioBridge`, `getMetrics`; `getStatus().provider` is `dayside-android`.

| Operation | Behaviour |
|-----------|-----------|
| `load` | `POST /kiosk/load` answers after the page's main frame has finished, so a plain load is `verified: true`. With `verifyAsync` the load is sent with `wait:false`, returns on the acknowledgement as `verified: 'async'`, and the outcome is read in the background from `lastLoad` in `GET /kiosk/status`, bounded to 30 s, stopped as soon as a newer load replaces it (`daysideandroid.load.async-superseded`, debug), matched on the `loadId` the acknowledgement returned (on the URL, with a `daysideandroid.load.async-verify-url-fallback` warning, when it returned none), and logged (`daysideandroid.load.async-verified` / `async-unverified` / `async-verify-failed`). Only an unreachable device is retried |
| `prepareForContent` | `POST /screen {on:true}`, `POST /kiosk/foreground`, then for the `full` profile on a device with the `mic-bridge` capability a mic check and bridge restart, then the ADB camera probe |
| `healAudioBridge` | restart the in-app mic bridge when another process holds the mic, or when forced; `companions` is always empty |
| `reboot` | `POST /device/reboot`; a drop or timeout after the request went out counts as the reboot. ADB when the app cannot reboot the device (it needs device owner) or the request never reached it |
| Volume read | `GET /volume`, which also reports the hardware index and its maximum |

**Result codes.** `DaysideAndroidRestClient` returns `{ ok: true, data }` or
`{ ok: false, code, error }`:

| Condition | `code` |
|-----------|--------|
| HTTP 401 | `AUTH_REJECTED` |
| HTTP 409 | `CONFLICT`: the device is in a state where the command cannot run (no kiosk window, not in front, an update running) |
| HTTP 501 | `UNSUPPORTED` |
| HTTP 502 | `DEVICE_DEPENDENCY_FAILED`: the device answered, and a page or download it depends on failed |
| HTTP 504 | `DEVICE_TIMEOUT`: the device answered, and gave up waiting on a page or download |
| Other HTTP 4xx, or a body with `ok: false` | `COMMAND_REJECTED` |
| Other HTTP 5xx | `HTTP_ERROR` |
| Timeout | `TIMEOUT` |
| Connection refused, no route | `UNREACHABLE` |
| Not JSON where JSON was expected | `INVALID_RESPONSE` |

`getStatus().appVersion` is the shell's version name (`appVersion` on the
app's `/status` route), or the payload version when the shell reports none.

**Other consumers of a kiosk device.** These places talk to a kiosk directly,
through the same `content_control` block:

| Consumer | Client |
|----------|--------|
| Arcade metering, enforcement and supervision ([Arcade game sessions](../gaming/arcade-game-sessions.md)) | `DaysideAndroidArcadeKioskClient`: `readForeground()` from `GET /lockdown`, `returnToKiosk()` with `POST /kiosk/foreground`, announcements with `speak(text)` (`POST /speak`), and the countdown film through `showWebOverlay(url, gravity)` / `clearOverlay()` (`POST /kiosk/overlay`, driven by `DaysideAndroidArcadeGameOverlay`) |
| Excursion guard ([Android app launch](../content/android-app-launch.md#excursion-guard)) | `DaysideAndroidForegroundProbe`: package and activity from `GET /lockdown`, `POST /kiosk/foreground`; no ADB needed |
| Admin console ([Device console](./device-console.md)) | `DaysideAndroidRemoteAdministrationAdapter` |
| Parental stop input lock (`input-lock`, [Parental stop](../supervision/parental-stop.md)) | `DaysideAndroidInputLockAdapter`: `POST /lockdown/input` |
| Piano screen authority (`piano.screen_power_sync`) | through `deviceService` → the content adapter |
| Piano bridge supervisor and MIDI wake (`piano.bridge_supervisor`, `piano.midi_wake`) | the tablet's control port and lifeline (see below) |

**The piano bridge.** The piano tablet's MIDI bridge is the app's `midi-bridge`
capability. The bridge supervisor's health probe (`GET /status`), its speaker
actions (`POST /speaker/reconnect`, `/speaker/bt-cycle`) and the MIDI wake's note
socket go to the tablet's control port, with the token header from the auth
file; the supervisor's relaunch is `POST /restart` on the app's lifeline port
(`content_control.lifeline_port`, default the control port plus one), which
restarts the payload even while the control port is down. The address, port and
token come from the tablet's `content_control` block
(`__app_modules/learning/piano/server/composition/bridge-endpoint.mjs`); a block
that names another provider or has no host is refused with an error naming
`provider-mismatch`, and a missing token with `no-token`. A manual screen-off
hold reaches the app's note wake as `POST /settings {key:
"power.wakeSuppressUntilSec", value}`, the deadline in epoch seconds rounded up
(0 clears it when the panel is woken on purpose). Each relay logs
`piano-midi-wake.suppress-relayed`, or `piano-midi-wake.suppress-relay-failed`
with the status; the screen authority's reconcile still holds the screen off
either way. The relay times out after 10 s. A hold lasts at most 24 hours
(`DeviceScreenControlService`), and only a hold on the piano tablet itself
touches its note wake.

The backend's override is held in memory, so after a backend restart, or a
relay that failed, the tablet could keep a deadline nothing clears. The bridge
supervisor re-syncs it on its first reachable check after boot and on the first
one after a failed relay (`PianoWakeHoldSyncAdapter`): it reads the setting and
writes the backend's `off` deadline, or 0 when the backend holds nothing and the
tablet still holds a future deadline. The value of the backend's hold is read
after the tablet's, so a hold relayed meanwhile wins. A re-sync that fails is
tried again on the next reachable check until one succeeds
(`piano-wake-hold.resynced`, or `piano-wake-hold.resync-failed` each time). A 401 from the
tablet is reported as `unauthorized`, apart from an unreachable bridge: the
supervisor logs `piano-bridge.supervisor.unauthorized` once (no credential in it),
skips the relaunch and the down alert, keeps probing, and logs
`piano-bridge.supervisor.authorized` when a probe succeeds again.

A failure also carries `deviceCode`, the device's fixed word for it
(`no_kiosk_activity`, `not_in_foreground`, `not_ready`, `not_installed`, ...).
Some routes still answer HTTP 200 with `ok: false` (a waited load whose page
failed, `/launch`, `/screen`, `/volume`, `/kiosk/overlay`); those come back as
`COMMAND_REJECTED` with the word in `deviceCode`.

**When the kiosk window is not up.** A 409 `no_kiosk_activity` or
`not_in_foreground` means there is no kiosk window to act on, which is a state
and not a refusal:

- `prepareForContent` goes on and reports `kioskWindowUp: false`
  (`daysideandroid.prepareForContent.kioskWindowNotUp`).
- `load` sends the URL again with `wait:false`. The device queues it and shows
  it when the window attaches. The load returns `verified: 'async', queued:
  true` (`daysideandroid.load.queued`) and is verified by `loadId` in the
  background like any other asynchronous load.

**Allowed origins.** The device loads pages only from the start URL's origin
and its `webview.allowedOrigins` setting. A load outside them is refused with
HTTP 400 `origin_not_allowed`. That is configuration, so it is not retried:
`load` returns `code: 'ORIGIN_NOT_ALLOWED'` with a message naming the origin
(never the path or query), and logs one warning,
`daysideandroid.load.originNotAllowed`. The fix is on the device.

**Page bridge availability.** `getStatus()` carries `bridge` (`available` or
`unavailable`), `bridgeReason` and `rendererLosses` from the device. The app
offers `window.dayside` only where the WebView can inject it at document
start; on a device where it cannot, `bridge` is `unavailable` and the page runs
as it would in an ordinary browser. The page reaches the bridge through
`frontend/src/lib/kioskBridge.js`; the bridge itself is described in
[the kiosk reference](../android/kiosk.md).

**Mic bridge restart.** `POST /mic/restart` answering 409 `not_ready` is
retried once after a short pause; any other failure stands.

Log events from these adapters are prefixed `daysideandroid.` (for example
`daysideandroid.rest.response`, `daysideandroid.load.failed`,
`daysideandroid.prepareForContent.micRestarted`).

The Admin console for these devices is described in
[Device console](./device-console.md).

---

### The `phone-inbox` provider (the household phone app)

Not a kiosk: the phone app has no control API and no socket, so a Play-on send waits
in an inbox the app long-polls (`GET /api/v1/device/<id>/commands`) and is answered
with `POST /api/v1/device/<id>/ack`. Contract: `__docs/reference/media/media-app-technical.md`
§4.12.

```yaml
phone:
  type: phone
  name: Phone
  owner: {username}    # the household user this device belongs to (push link hello)
  content_control:
    provider: phone-inbox
```

`owner:` names the user the device belongs to. The app's push link (`push.hello`) must
name that user and carry the same token as the inbox, or the hello is refused and the
device gets no pushes (they go to Home Assistant). A device with no `owner:` is refused.

No host or port: the app reaches the backend, never the other way round. Its polls,
acks and keep reports carry the device's own token (`Authorization: Bearer`), checked
against the household auth file `dayside-android` (`<deviceId>.token`, the same file the
build reads; re-read on a miss, so a rotation needs no restart), or the file
`content_control.auth_ref` names. A wrong token is always refused; a request with no
token is let in while `content_control.allow_unauthenticated` is not `false` (default:
let in, for phone builds that do not send one yet; set `false` once they all do). Each
install names itself (`installId`, `model`) and receives only its own commands. Other
keys of the phone's entry (`quick_input`, …) are unaffected.

## Backend Files

| File | Purpose |
|------|---------|
| `__backend/src/1_adapters/devices/AdbAdapter.mjs` | Low-level ADB CLI wrapper (`connect`, `shell`, `launchActivity`, `isProcessRunning`) |
| `__backend/src/1_adapters/devices/AndroidForegroundProbe.mjs` | Foreground package and activity over ADB (excursion guard) |
| `__backend/src/1_adapters/devices/AndroidHomeActivityProbe.mjs` | Default HOME read and repair over ADB (home watchdog) |
| `__backend/src/3_applications/devices/services/DeviceFactory.mjs` | Builds devices from their blueprints |
| `__backend/src/1_adapters/devices/DaysideAndroidRestClient.mjs` | Control API client for the Android kiosk app (token header, result codes) |
| `__backend/src/1_adapters/devices/DaysideAndroidContentAdapter.mjs` | Content control via the Android kiosk app |
| `__backend/src/1_adapters/devices/DaysideAndroidVolumeAdapter.mjs` | Stream volume via the Android kiosk app |
| `__backend/src/5_composition/modules/ConfigDeviceBlueprintFactory.mjs` | Selects the adapters for a device from its `provider` fields |

### AdbAdapter API

```javascript
const adb = new AdbAdapter({ host: '<device-ip>', port: 5555 }, { logger });

await adb.connect();                        // adb connect <device-ip>:5555
await adb.shell('input keyevent KEYCODE_WAKEUP');  // Run shell command
await adb.launchActivity('<package>/<activity>');  // am start -n ...
await adb.isProcessRunning('<package>');    // Check if a process is alive
adb.getMetrics();                           // { commands, errors, recoveries }
```

All commands have a 10-second timeout. The adapter tracks metrics (command count, error count, recovery count).
`shell()` automatically reconnects once after a `device not found`, `no devices`
or `offline` response. The initial cold-daemon miss is diagnostic noise, not a
failed operation: it logs at debug, and a successful retry emits
`adb.shell.recovered` at info. A failed reconnect or retry remains an error.

### Play-session observation

The console arcade-game-session observer uses the kiosk app's report of what is in
front (`GET /lockdown`) as its primary presence signal and ADB as an independent confirmer. While the emulator
is foregrounded, `pidof` plus `/proc/<pid>/stat` CPU deltas distinguish actual
emulation from a paused or failed core. If the kiosk app's control API is unavailable, the
observer falls back to `dumpsys window` for the focused package, then applies the
same process/CPU test. An ADB-only observation is labelled `channel: adb`; if
both presence paths fail, the observer publishes `unknown`/`loaded: null` and
accrues nothing.

The AudioBridge companion APK is not a substitute for this channel. Its existing
WebSocket is a single-client microphone stream with no gameplay status or
heartbeat, and connecting a monitor would start capture and displace its real
audio consumer. Any future device-side telemetry must use a separate endpoint
and remain corroborating evidence rather than equating companion liveness with
gameplay.

## Device Setup

### Prerequisites

- The **host running DaysideStation** (Docker container or dev machine) needs `adb` installed
  - Alpine Docker: `apk add android-tools`
  - macOS: `brew install android-platform-tools`
  - Debian/Ubuntu: `apt install adb`
- The Android device must be on the **same LAN** as the host
- ADB TCP debugging must be enabled on the device (see below)

### 1. Enable Developer Options on the Android device

1. Open **Settings**
2. Navigate to **About** (exact path varies by device):
   - Shield TV: Settings > Device Preferences > About
   - Samsung: Settings > About phone > Software information
   - Stock Android: Settings > About phone
3. Tap **Build number** seven times — a toast will confirm "You are now a developer!"
4. Go back to Settings — **Developer options** now appears

### 2. Enable ADB over network

**On Shield TV / Android TV:**

1. Settings > Device Preferences > Developer options
2. Enable **Network debugging** (may also be called "ADB debugging" or "USB debugging")
3. Note the IP address shown (or find it in Settings > Network & Internet)

**On phones/tablets:**

1. Settings > Developer options > **USB debugging** — enable it
2. Connect via USB first, then switch to TCP:
   ```bash
   adb tcpip 5555
   adb connect <device-ip>:5555
   ```
3. Unplug USB — the device now accepts network ADB connections

**On Android 11+ devices:**

Android 11 introduced wireless debugging with pairing codes. Use:
```bash
adb pair <device-ip>:<pairing-port>    # Enter the 6-digit code shown on device
adb connect <device-ip>:<debug-port>
```

### 3. Verify from the DaysideStation host

```bash
# From the machine running the backend (or inside the Docker container)
adb connect <device-ip>:5555
adb devices          # Should show "<device-ip>:5555   device"
adb -s <device-ip>:5555 shell echo ok    # Should print "ok"
```

If `adb devices` shows `unauthorized`, accept the RSA key prompt on the Android device's screen.

### 4. Docker container authentication

The Docker container runs as user `node`. ADB keys live at `/home/node/.android/adbkey[.pub]`. Since the container is rebuilt on deploy, keys must be provisioned from an already-authorized machine.

**One-time setup** (from a machine with authorized ADB access):

```bash
# Copy keys from your local machine to the prod host
scp ~/.android/adbkey ~/.android/adbkey.pub {env.prod_host}:/tmp/

# Copy into the running container and fix ownership
ssh {env.prod_host} '
  docker cp /tmp/adbkey {env.docker_container}:/home/node/.android/adbkey
  docker cp /tmp/adbkey.pub {env.docker_container}:/home/node/.android/adbkey.pub
  docker exec -u root {env.docker_container} chown node:node /home/node/.android/adbkey /home/node/.android/adbkey.pub
'

# Restart ADB server and verify
ssh {env.prod_host} '
  docker exec {env.docker_container} adb kill-server
  docker exec {env.docker_container} adb start-server
  docker exec {env.docker_container} adb connect <device-ip>:5555
  docker exec {env.docker_container} adb -s <device-ip>:5555 shell echo ok
'
```

**Persisting across rebuilds:** Mount the key directory as a Docker volume so keys survive container recreation:

```yaml
# docker-compose.yml
volumes:
  - ./data/adb-keys:/home/node/.android
```

Or copy keys into the image at build time (less flexible but fully self-contained).

**Common issue:** If keys are copied via `docker cp`, they'll be owned by `root`. The `chown node:node` step is required — ADB silently fails to read keys it can't access.

### 5. Persistence

ADB network connections **do not survive device reboots** on most devices. After a reboot, you may need to re-enable network debugging or re-run `adb tcpip 5555`.

Shield TV generally persists network debugging across reboots if the setting stays enabled. Other devices vary.

`AdbAdapter.shell()` reconnects once on a `device not found` / `offline` answer, so a stale connection is re-established automatically.

---

## Use Cases

### Kiosks on the DaysideStation Android app

The Shield, the Portal and the piano tablet run the DaysideStation Android app.
Their `fallback` block gives the backend the host-side camera probe and a reboot
path where the app cannot reboot the device (no device owner). The same ADB
fallback keeps the Shield's default HOME app set when an app update clears it
(`device_control.home`); see "Default home watchdog" in
`__docs/reference/android/kiosk.md`.

### Other Android devices

`AdbAdapter.launchActivity` starts any installed activity. Use
`adb shell dumpsys activity top` on the device to find an activity name.

---

## Troubleshooting

| Symptom | Cause | Fix |
|---------|-------|-----|
| `adb connect` times out | Device not on network, or ADB not enabled | Verify device IP, enable network debugging |
| `adb devices` shows `unauthorized` | RSA key not accepted | Look at the device screen for the authorization dialog, tap "Allow" |
| `adb devices` shows `offline` | Stale connection | `adb disconnect` then `adb connect` again |
| `adb: command not found` | `adb` not installed on host | Install `android-tools` (Alpine) or `android-platform-tools` (macOS) |

---

## Logging

Shell recovery emits:

| Event | Level | Meaning |
|---|---|---|
| `adb.shell.disconnected` | debug | First shell attempt found a cold/offline device |
| `adb.shell.autoReconnect` | info / debug | One reconnect is being attempted (debug while the device is already known to be away) |
| `adb.shell.recovered` | info | Reconnect and command retry both succeeded |
| `adb.exec.error` | error | A command ultimately failed or was not a reconnectable miss |

ADB-level events use the `adb.*` prefix:

| Event | Level | Meaning |
|-------|-------|---------|
| `adb.exec.start` | debug | ADB command starting |
| `adb.exec.success` | debug | Command completed |
| `adb.exec.error` | error | Command failed |
| `adb.launchActivity` | info | Activity launch requested |
