# Dayside Station Android

One Android codebase builds a separate app for each household device from a device
file, `<id>.yml`. Device files describe one household, so they are kept with its data,
in `$DAYSIDE_BASE_PATH/data/household/android/` (or `$DAYSIDE_ANDROID_DEVICES`), not in
the repo; the repo holds the template, `__platforms/android/devices/_example.yml`.
The build, `tools/verify-build.mjs` and the device CLI read that folder
(`tools/devices-dir.mjs`). In these pages `devices/<id>.yml` means that file. This page describes how a
built app behaves and how to operate it. The kiosk capabilities have their own page, `__docs/reference/android/kiosk.md`. The native
screens' tokens and components (window classes, navigation rail, grids, shelves, sheets)
are in [the design system](design-system.md), and the bar a screen must clear before it ships (style rules, exit criteria, common mistakes) is the [UX standard](ux-standard.md). Building,
adding a device and adding a capability are covered in
`__platforms/android/README.md`.

## Status

Since 2026-12-08 every Android kiosk in the household runs this app: the piano
tablet, the Portal and the living-room Shield. Fully Kiosk Browser and the old
helper apps (the piano bridge and portal-keys) are retired, and the backend has
no adapter for them. The
[build README](../../../__platforms/android/README.md#build-and-commissioning-status)
identifies the build. The phone build is covered by
[phone acceptance](../../runbooks/android/phone-acceptance.md) and
[the phone reference](phone.md).

The kiosk builds:

| Device | Capabilities |
|---|---|
| `piano` | `webview-host`, `debug-tools`, `accessibility`, `device-owner`, `lockdown`, `screen-power`, `volume`, `app-launcher`, `synth`, `midi-bridge`, `bluetooth-controls` (roles), `audio-guard`, `audio-recorder` |
| `portal` | `webview-host`, `debug-tools`, `accessibility`, `device-owner`, `lockdown`, `screen-power`, `volume`, `app-launcher`, `volume-keys`, `hid-input`, `presence` |
| `shield` | `webview-host`, `debug-tools`, `accessibility`, `device-owner`, `lockdown`, `screen-power`, `volume`, `app-launcher`, `bluetooth-controls` (gamepad), `mic-bridge`, `lease-gate` |

Each kiosk is the home app with lockdown on and required (`lockdown.enabled` and
`lockdown.required` in its device file), and its coexistence switches are on,
except the Shield's `lease.enabled`, which stays off until the lease is
provisioned. Both are described in `kiosk.md`.

Trusted kiosk pages use the scoped native methods on `window.dayside` for piano
tools and Portal input. The control port requires a token.

## Package names

Every package, application id and component of the app is under `dev.daysidestation.dayside`
(each kiosk adds its device key, for example `dev.daysidestation.dayside.portal`). The earlier
`net.kckern.daylight` and `dev.daylightstation.daylight` ids no longer appear in source,
device files or backend references.

`net.kckern.*` is left in three places, none of them this app:

| Where | Why it stays |
|---|---|
| `__platforms/android/audio-bridge` (`net.kckern.audiobridge`) | A separate helper APK with its own id. Changing an installed APK's id is a reinstall on the device, so it keeps its id until it is retired or replaced. |
| `__platforms/android/supervision-guard` (`net.kckern.supervisionguard`) | Source preparation only. It is not installed, and its README requires explicit commissioning first. |
| Tests and history | The owner-transfer tests use the retired helper ids (`net.kckern.portalkeys`, `net.kckern.pianobridge`) as the "previous owner", and the piano docs describe that old bridge. |

New code and new devices use `dev.daysidestation.dayside` only.

## Shell and payload

Each app has two parts.

| Part | What it is | How it changes |
|------|------------|----------------|
| Shell | The installed APK: a foreground service, a boot receiver, the payload loader and the lifeline server | Installing a new APK |
| Payload | A jar of dexed classes: the core (settings, auth, router, control server) plus the device's capabilities | Sent over the network through the lifeline; no reinstall |

A copy of the payload is baked into the APK, so a fresh install has one to run.

The shell starts on boot, when its package is replaced, and when the app is opened.
A repeating alarm starts the service again if it is found not running. A force-stop
clears that alarm; nothing in this phase recovers from a force-stop.

The loader protects against a bad payload:

- A fetched payload is activated only when its sha256 matches the one supplied.
- A payload's start runs on the loader's own thread, never the main thread, with a
  20 second deadline. A payload that throws or does not finish in time is marked
  failed (`lastFailed` in the payload status) and the loader goes back to the
  previous one. If that cannot start either, or there is none, it starts the
  payload baked into the APK.
- If the process starts 3 times within 10 minutes on the same payload, the next
  start rolls back before loading it. With nothing left to roll back to, it loads
  nothing, waits out the ten minutes and tries again by itself.
- With no stored payload, the loader uses the one baked into the APK.
- A payload whose control port cannot be bound fails its start, so the loader rolls
  back instead of leaving a device with no control API.

Swap, rollback, restart and the start at boot run one at a time on that thread.
A request only queues the work, so the lifeline keeps answering while a payload is
stuck in its start.

**A shell reinstall replaces the running payload.** The shell stores its
`versionCode` beside the payload pointers. On the first start after that number
changes, the new APK's baked payload is extracted as `p0-baked-v<versionCode>.jar`
and made current. The payload that was current, pushed or baked, becomes previous,
so `POST /payload/rollback` brings it back. A reinstall that keeps the same
`versionCode` is not detected and keeps the stored payload.

**Stored names.** A pushed payload is stored as
`p-<first 12 hex characters of its sha256>.jar`, whatever its URL was. Two different
payloads never share a file, pushing the running payload again does not rewrite its
file, and a push can never replace a baked payload.

A device's default settings are checked against the declared settings when the
payload starts. A key in the device file's `defaults:` that no capability declares
makes the payload refuse to start, and the shell falls back.

## Two ports

Both ports are set per device under `control:` in the device file.

| Port | Served by | Purpose |
|------|-----------|---------|
| `control.port` | The payload | The control API: status, settings, capability routes |
| `control.lifelinePort` | The shell | The lifeline: payload status, swap, rollback, restart, shell log |

The lifeline exists because a payload can start and then fail to serve. The process
stays alive, so no crash rollback happens, and the control API is unreachable. The
lifeline is served by the shell and stays up whatever the payload does, so the
payload can still be rolled back or restarted remotely.

Both are plain HTTP on the local network.

`control.bind` in the device file says where both listen: `lan` (the default, every
interface, what the kiosks do), `loopback` (the device's own loopback address
only), or `none`. With `none` neither a control server nor a lifeline is started,
and no control token is compiled into the APK. The routes are still registered, so
a capability has one code path, and nothing listens. The phone uses `none`: every
app installed on a phone can reach its loopback address and read another app's
APK, and the phone's installed components talk to the payload in-process. A value
the app does not know is treated as `none`. See `__docs/reference/android/phone.md`.

## Authentication

Install the migrated shell and matching payload once. Older payloads receive an
unpublished random value through the legacy API and cannot accept operator
tokens. The lifeline remains usable if you roll back to one of them.

Use `X-Dayside-Token` on every HTTP request and WebSocket upgrade. Query
tokens are refused. Use the **recovery** token on the lifeline and for control
port debug routes (`/debug/*`), and control port POSTs to `/device-owner/release`, `/lockdown/owner/*`, `/payload`, `/payload/rollback` and `/update`. Use the **control**
token for all other control port requests. The two tokens must differ. A missing
or incorrect token on an ordinary route returns 401.

**Transport.** Both listeners use HTTP. Configure `control.bind: loopback`
and use an authenticated encrypted tunnel terminating on the device. An
operator with authorized USB debugging can use `adb forward tcp:18781 tcp:8781`
for a lifeline on port 8781. A LAN listener exposes bearer credentials to anyone
who can observe traffic. First pairing and revoking require a loopback peer even on LAN
builds. A renewal may come from the network: it needs the recovery token in force. Its commit
carries the new pair, so anyone who can read that traffic can read the pair, as with any other request. Keep tokens out of URLs, command arguments, logs and browser scripts.

**Pairing and recovery**

1. Generate two new random 32-byte secrets on the controller. Encode each
   with unpadded base64url. Compute lowercase SHA-256 hex over each encoded
   token without a newline. Only the hashes go into the following command.
2. For first pairing, expiration or lost trust, use an authorized local ADB
   connection. Replace PACKAGE with the installed application ID. Result 1
   acknowledges staging. This explicit receiver requires Android's DUMP permission.

   ```sh
   adb shell am broadcast -n PACKAGE/dev.daysidestation.dayside.shell.PairControl \
     -a dayside.control.STAGE --es control CONTROL_HASH --es recovery RECOVERY_HASH
   ```

3. For routine rotation, replace step 2 with a lifeline (through a tunnel where there is one)
   `POST /trust/stage` using the current recovery token and headers
   `X-Dayside-Control-Hash` and `X-Dayside-Recovery-Hash`.
4. Within five minutes (and before the current recovery token expires for a remote rotation), send a tunneled lifeline `POST /trust/commit` using
   the **new recovery** token in `X-Dayside-Token` and the **new control**
   token in `X-Dayside-Control`. Send empty bodies. Both proofs must match
   the pending pair. Staging lives in memory and leaves active access unchanged.
   A successful commit replaces both verifiers in shell-private storage,
   closes control WebSockets and starts a 30-day lifetime. Treat rotation as
   pending until HTTP 200. After a lost response, check lifeline status with
   the replacement and keep the old pair until confirmation.

To revoke both tokens and discard staging, use tunneled lifeline
`POST /trust/revoke` with the current recovery token, or the local broadcast
above with action `dayside.control.REVOKE` and no extras. Pair locally again
to restore access. Offline devices retain existing authority until local
expiry or acknowledgment of a change.

**Pair and renew with one command**

Use this for every kiosk and tablet. It needs `adb` authorized on the device, your own
`infisical login`, `INFISICAL_PROJECT_ID`, and `DAYSIDE_INFISICAL_DOMAIN` when
the CLI login does not already name a self-hosted server.

```sh
mkdir -p -m 700 ~/.config/dayside/pending
node __platforms/android/cli/enroll.mjs "$DEVICE" first ~/.config/dayside/pending
```

It stages the pair over ADB, proves it, saves it to `DAYSIDE_ANDROID_PRIVATE` (for
every entry with the same host, so aliases stay right) and reads it back. If it stops
in between, run the same command again: it finishes with the same pair. The server
picks the new pair up within about 30 seconds.

`renew` in place of `first` uses the current recovery token. It goes through the ADB tunnel when
the device answers ADB and over the home network when it does not. `first` always needs ADB.
Credentials stop working
30 days after each pairing, so renew every week with
`bash __platforms/android/tools/renew-credentials.sh <device>...` from a scheduled job on a
trusted computer. After an expiry, pair again with `first`. Installing an app that
does not have the pairing yet cuts the server off until `first` has run, so run it
straight after the install.

Check the device's clock first (`adb shell date`). The 30 days count from its own clock, and
a tablet that starts with an old date and then corrects itself would expire the pair at once.

**Controller commands, one step at a time**

Run these from the repository root. Set `PAIR` to a new file path in an
owner-only directory outside the repository. Use a trusted workstation and
verify that the loopback forward terminates on the intended device before
sending any secrets. Port 18781 assumes the ADB forward above.

```sh
CLI=__platforms/android/cli/trust.mjs
node "$CLI" generate "$DEVICE" "$PAIR"
# First enrollment uses the printed hashes with the local broadcast above.
# For rotation only, stage with the existing recovery authority instead.
node "$CLI" stage "$DEVICE" "$PAIR" 18781
node "$CLI" commit "$DEVICE" "$PAIR" 18781
node "$CLI" verify "$DEVICE" "$PAIR" 18781
```

Generate creates a private file (0600) and prints only verifier hashes.
Stage and revoke read the current pair from `DAYSIDE_ANDROID_TOKENS` or
the secrets provider. After confirmation, use the secret manager to replace
the device's legacy `token` with both `controlToken` and `recoveryToken`
from the file, preserving the host and updating aliases. Remove the temporary
file once the new pair is safely stored. To revoke the active pair run
`node "$CLI" revoke "$DEVICE" - 18781`, then remove its credentials after
acknowledgement. Keep pending material secure if a response is lost.
Legacy entries work only while neither new field exists.

Running clients consult the rate-limited secrets provider on requests and
WebSocket reconnects. A synchronous connection may use the previous snapshot
until refresh completes. Retry after propagation. The device rejects retired
authority immediately. Configure each ordinary client address and port to
use a protected tunnel as well.

**Where the private file comes from.** Infisical is the source: the secret
`DAYSIDE_ANDROID_PRIVATE` in env `prod`, folder `/home/dayside-android`, holds
the whole file (per-device `{host, controlToken, recoveryToken}` entries, the `placeholders:` map, and
`livingroom-tv`, the backend's id for the Shield, as a copy of `shield`). Beside it,
`ANDROID_DEBUG_KEYSTORE_B64` holds the debug keystore that signs every installed
build; an update installs only when it is signed with that same key.

- The backend reads `DAYSIDE_ANDROID_PRIVATE` at boot and serves it as
  `getHouseholdAuth('dayside-android')`; see "Secrets from Infisical" in
  `__docs/reference/core/configuration.md`.
- A build or CLI run on a laptop goes through
  `__platforms/android/tools/private-from-infisical.sh <command>`, which
  uses the developer's `infisical login`, writes the file to a 0600 temp file for
  that one command, exports `$DAYSIDE_ANDROID_TOKENS`, restores
  `~/.android/debug.keystore` when it is missing or different (backing up the old
  one under `~/.android/_backups/`), and deletes the temp file afterwards.
- `data/household/auth/dayside-android.yml` in the data tree is the legacy copy.
  The backend falls back to it when Infisical is not configured or fails, and the
  CLI uses it when `$DAYSIDE_ANDROID_TOKENS` is unset. It stays until it is
  removed; edit Infisical, not it.

## Control API

Served by the payload on `control.port`. Responses are JSON, except
`GET /debug/screenshot` (`image/png`) and `GET /debug/logcat` (`text/plain`).

| Method | Path | Result |
|--------|------|--------|
| GET | `/status` | `device`, `payloadVersion`, `shellVersionCode`, `uptimeMs`, `nowMs` (the device's wall clock, for measuring skew), `capabilities`, and the shell's payload status |
| GET | `/capabilities` | Capability names and every registered route |
| GET | `/settings` | Every declared setting: `key`, `type`, `value`, `default`, `overridden` |
| POST | `/settings` | JSON body `{"key": ..., "value": ...}`; stores a runtime override |
| DELETE | `/settings?key=<key>` | Removes the override; the value returns to its default |
| GET | `/debug/info` | From the `debug-tools` capability: `device`, `model`, `sdkInt`, `elapsedRealtimeMs`. Its other routes are in `kiosk.md` |
| GET | `/payload` | The shell's payload status, as on the lifeline |
| POST | `/payload` | JSON body `{"url": ..., "sha256": ...}` (or the same two as query parameters); answers `{result}`. The swap runs afterwards |
| POST | `/payload/rollback` | Answers `{result}` |
| POST | `/update` | JSON body `{"url": ..., "sha256": ...}` (`sha256` optional); downloads the APK, checks it, and hands it to the system installer; answers `{state, bytes, sha256Verified, confirming}` |
| GET | `/update` | `state` (`idle`, `downloading`, `awaiting_confirmation`, `failed`), `lastError`, `sha256Verified` (the last update handed to the installer had its hash checked) and `confirming` (its confirmation is being tapped for the user right now) |
| GET, POST | `/beat` | The heartbeat's state; `POST` sends one now and returns its body. The body's `logEventsDropped` counts one-off log events the device gave up on because the log store was not taking them (at most 200 wait at a time; the oldest goes first) |
| GET | `/wifi` | The Wi-Fi link: current sample, recent samples, thresholds. `?fresh=1` samples first |
| GET | `/log` | Recent in-memory events |
| GET | `/crashlog` | The on-disk lifecycle and crash record |
| GET | `/diagnostics` | Time, CPU, device, thermal zones, crash record, and one section per capability |
| POST | `/accessibility/enable` | Enables the app's accessibility service through secure settings |

`/status` also carries `model`, `android`, `package`, `batteryOptExempt`,
`orientation` (`landscape` or `portrait`), `resolution` (`WxH`), `density`,
`ipAddress`, `storageFreeMb`, `storageTotalMb`,
`wsClients`, `a11yBound`, `settingsProblem` (null, or what was wrong with the
stored settings when they were read; never a value), `switches` (each coexistence
switch as `{setting, active}`; see `kiosk.md`) and whatever each capability
contributes.

A swap or rollback the shell refuses answers `409` with `ok: false` and the reason
in both `error` and `result`. `POST /payload` without `url` or `sha256` answers
`400`. A pushed payload larger than 64 MiB is abandoned.

A failure of `POST /update` answers with a status the backend can map and the same
body as before: `400` for a missing `url`, `409` when there is no installer in
this state (`not_ready`), when another update is in flight, or when the APK was
refused (hash mismatch, another package, a lower version), `502` when the
download failed, `504` when it timed out, `500` for anything else. The complete
list of statuses that changed is in `kiosk.md` under "Response statuses that
changed".

A capability whose `start()` throws has `stop()` called on it before the payload
fails, so what it took before it threw is given back.

`POST /update` waits for the download. One update runs at a time: a second call
while one is in flight answers `409` with `error: update_in_progress`. An APK
larger than 256 MiB is abandoned.

The APK comes over plain HTTP from an address the caller names, so it is checked
before anything is installed. In this order, and a failed check answers
`ok: false` with the reason in `error`, leaves `state: failed`, and deletes the
download:

1. `sha256`, when the request carries one (body field or query parameter, 64 hex
   characters; anything else is `400` before the download starts). The download
   must hash to it: `sha256_mismatch`.
2. The file must be an APK of this app's own package (`not_an_apk`,
   `wrong_package`), with a `versionCode` at or above the installed one
   (`older_version`).

The install itself needs a tap on the device's confirmation dialog unless the app
is device owner. As device owner the system installs it with no dialog: the answer is
`state: installing` (never `awaiting_confirmation`), and the app restarts on the new
version. `GET /update` turns an `installing` that never completed into `failed`
(`not_installed`) after the confirmation window. With `update.autoConfirm` on, the app taps its own dialog through
its accessibility service, **and only for a request that carried a `sha256` which
matched**. It turns the screen on first, because a dialog behind a dark screen cannot be tapped.
On a Portal that is not device owner this is not enough: with `package_verifier_enable` at 1, the default after a
factory reset, Meta's checker (`com.facebook.appverifier`) refuses an app Meta did not sign
(`INSTALL_FAILED_VERIFICATION_FAILURE`). The Portal updated itself on 2026-12-08, before its factory reset of
2026-12-24. An install over ADB is not checked, but wireless debugging goes off at every restart. A request without one still reaches the dialog, and a person has to
tap it; the answer's `confirming` says which happened. The outcome is written to
the shell log (lifeline `GET /log`).

A confirmed install replaces the running app, so `GET /update` starts again at
`idle` afterwards. An install nobody confirmed (the dialog was dismissed, or the
system refused the APK) does not stay `awaiting_confirmation`: 90 seconds after
the commit `GET /update` reads `state: failed` with `lastError` starting
`not_confirmed`. The downloaded file is deleted as soon as it has been handed to
the installer or refused.

The automatic tap happens only when all of these hold: the request carried a
matching `sha256`; an update this app started
is waiting for confirmation; the window on screen belongs to the system's package
installer (one of its known package names, and a system app); the install session
this app committed still exists, was created by this package and installs this
package; and the dialog names the app's exact label as a whole word. The dialog
does not expose which install session it belongs to, so that link is inferred
from the other conditions. A dialog left alone is recorded in `GET /log` as
`self-update confirmation-withheld <reason>`.

The process has one uncaught-exception handler, installed by the first payload
start and kept across payload swaps. It writes the crash through the running
payload's crash log and then lets the system handle the exception.

A connection that sends nothing for 5 seconds is closed. A WebSocket client stays
connected by answering the server's ping, which is sent every 3 seconds.

Request bodies are read by their `Content-Length` and decoded as UTF-8, for every
method. The limit is 1 MiB (1048576 bytes). A longer body gets `413` and is not
read, and the connection is closed. A chunked body, which has no
`Content-Length`, gets `411`.

`POST /settings` and `DELETE /settings` answer with the setting's value. For a
secret setting they answer as `GET /settings` does: `"(set)"` or an empty string,
never the value.

Errors have the shape `{"ok":false,"error":"<code>", ...}` with a `message` field
(or `reason` for 501):

| Status | `error` | When |
|--------|---------|------|
| 400 | `bad_request` | Unreadable or malformed body, or a missing `key` / `value` |
| 400 | `invalid_setting` | The value does not fit the setting's type |
| 401 | `unauthorized` | Missing or wrong token |
| 404 | `unknown_route` | No route at that path |
| 404 | `unknown_setting` | No capability on this device declares that key |
| 405 | `method_not_allowed` | The path exists, but not with that method |
| 408 | `timeout` | `/debug/eval`, `/debug/html`, `/debug/fps`: the page did not answer in time |
| 409 | `update_in_progress`, `stale_revision`, a refused swap | The request conflicts with what is already under way |
| 411 | `length_required` | A chunked body, sent without a `Content-Length` |
| 413 | `payload_too_large` | The body is over 1 MiB |
| 413 | `result_too_large` | `/debug/eval`, `/debug/html`: the result is over its size limit; `size` and `max` say by how much |
| 500 | `internal` | A handler threw something unexpected |
| 501 | `unsupported` | The capability cannot do this on this device |

501 is how a route says this device cannot do something, with the reason:
`POST /device/reboot` without device owner (`device owner required`),
`POST /screen {"on":false}` on a device with no way to turn its display off,
`POST /lockdown/lock` and `POST /lockdown/unlock` while `lockdown.enabled` is false,
`POST /screen/brightness` without the `WRITE_SETTINGS` grant, `/volume` on a device
with no audio service, `POST /debug/exec` while `debug.execEnabled` is false, and
the page tools of `debug-tools` in a build with no `webview-host`.

A route answers `ok: true` only for something that happened. A route that could
not do what was asked, on a device that can, answers HTTP 200 with `ok: false`
and an `error` code (`no_kiosk_activity`, `screen_state_unchanged`,
`volume_unchanged`, `not_in_foreground`, `js_error`, and the others named under
each capability).

### WebSocket on the control port

A WebSocket upgrade on any path of `control.port` joins the device's one socket
hub. The upgrade needs the token in the `X-Dayside-Token` header and is refused with 401 before the connection is upgraded.
Messages are JSON text frames keyed by `type`; one capability owns each inbound
type, and a type registered twice stops the payload from starting.

Each client has its own queue of outgoing frames and its own sending thread, so
the thread that produces a frame (the MIDI thread for a note, the one-second
timer for `status`) never waits on a socket. A client gets its frames in the order
they were produced, each one sent as soon as the one before it is written. A
client that stops reading while frames keep coming fills its queue (512 frames)
and is disconnected; the others are not affected.

| Message | Direction | Owner |
|---|---|---|
| `ready` `{device}` on connect | out | core |
| the text `ping`, answered with `{"type":"pong"}` | in, out | core |
| a WebSocket ping every 3 seconds; a client that does not answer is dropped | out | core |
| `status` every second, with each capability's fields | out | core; `synth` adds `engine`, `preset`, `cpu`, `xruns`; `audio-guard` adds `speakerOk`, `speakerReason` |
| `error` `{code, msg}` | out | core, for the handler that failed |
| `note.on`, `note.off` (live notes, with `t`) | out | `midi-bridge` |
| `midi.raw` | in | `midi-bridge` |
| `engine.start`, `engine.stop`, `preset.load`, `param.set`, `panic`, `note.on`, `note.off` | in | `synth` |
| `key` | out | `volume-keys` |

### Routes by owner

| Owner | Routes |
|---|---|
| core | `GET /status`, `GET /capabilities`, `GET /settings`, `POST /settings`, `DELETE /settings`, `GET /payload`, `POST /payload`, `POST /payload/rollback`, `POST /update`, `GET /update`, `GET /beat`, `POST /beat`, `GET /wifi`, `GET /log`, `GET /crashlog`, `GET /diagnostics`, `POST /accessibility/enable` |
| `debug-tools` | `GET /debug/info`, `GET /debug/screenshot`, `POST /debug/eval`, `GET /debug/html`, `GET /debug/fps`, `POST /debug/exec`, `GET /debug/logcat`, `POST /speak`, `POST /sound` |
| `webview-host` | `GET /kiosk/status`, `POST /kiosk/load`, `POST /kiosk/load-start`, `POST /kiosk/reload`, `POST /kiosk/foreground`, `POST /kiosk/renderer/reset`, `POST /kiosk/restart`, `POST /kiosk/overlay`, `POST /kiosk/drill/loss` |
| `device-owner` | `GET /device-owner`, `POST /device-owner/release`, `POST /device-owner/resume`, `GET /device-owner/wifi`, `POST /device-owner/wifi` |
| `native-home` | `GET /home`, `POST /home/confirm`, `POST /home/lock`, `GET /session`, `POST /session`, `POST /session/end` |
| `usb-key` | `GET /usb-key`, `POST /usb-key/revoke` |
| `lockdown` | `GET /lockdown`, `POST /lockdown/lock`, `POST /lockdown/unlock`, `POST /lockdown/input` |
| `screen-power` | `POST /screen`, `POST /screen/brightness`, `POST /device/reboot` |
| `volume` | `GET /volume`, `POST /volume` |
| `app-launcher` | `POST /launch` |
| `synth` | `POST /panic` |
| `midi-bridge` | `POST /connect`, `POST /forget`, `POST /scan`, `GET /midi/tap`, `GET /midi/send`, `POST /midi/send`, `POST /midi/gatt`, `GET /doctor`, `POST /doctor/check`, `POST /doctor/fix`, `POST /doctor/lease`, `POST /doctor/lease/release`, `GET /loopback`, `POST /loopback`, `POST /tone` |
| `audio-guard` | `GET /speaker`, `POST /speaker`, `POST /speaker/reconnect`, `POST /speaker/bt-cycle`, `POST /audio-guard/bootstrap`, `POST /audio-guard/override`, `POST /audio-guard/volume-check` |
| `bluetooth-controls` | `GET /bluetooth`, `POST /bluetooth/{scan, scan/stop, pair, unpair, connect, disconnect, pairing, power}` |
| `volume-keys` | `POST /accessibility/silence-beep` |
| `hid-input` | `GET /input`, `GET /usb-hid`, `POST /usb-hid/retry`, `POST /usb-hid/config`, `GET /hid/bluetooth`, `GET /hid/bluetooth/diag`, `POST /hid/bluetooth/{scan, bond, scan-direct, gatt-direct, gatt, gatt-disconnect, connect-hid}`, `GET /hid/bluetooth/radio`, `GET /hid/bluetooth/radio/scan` |
| `presence` | `GET /presence` |
| `mic-bridge` | `GET /mic/status`, `POST /mic/restart` |
| `lease-gate` | `GET /lease` |

A route exists only on a device whose build lists its owner; `GET /capabilities`
lists what a device has. Routes ported from the old helpers keep their old bodies:
most answer HTTP 200 with `{"ok":false,"error":"..."}` for a failure.

### Interfaces between capabilities

A capability never calls another capability. Where two must cooperate, one
provides an interface from `core/spi` and the other asks the core for it; a
missing provider is a normal state.

| Interface | Provided by | Used by |
|---|---|---|
| `NoteListener` (on the note bus) | `synth` subscribes | `midi-bridge` publishes each live note |
| `OutputGate` | `synth` | `audio-guard` closes it when sound would leave by the wrong speaker |
| `BluetoothRole` | `midi-bridge` (`midi`), `audio-guard` (`audio`) | `bluetooth-controls`, role mode |
| `LinkHandler` | `bookmarks` (`open`, `bookmark`), `one-tap-actions` (`action`), `media-service` (`media`), `quick-input` (`input`, and `memo` as its earlier name) | `notifications` hands a checked link to the handler of its kind |
| `LocalNotices` | `notifications` | `quick-input` reports the state of its upload queue |
| `PairingDialogExemption` | `bluetooth-controls` | `lockdown`: while it is granted, Android's own pairing dialog (Settings in front) is not recalled over |
| `ScreenPower` | `screen-power` | `volume-keys`: wake on a key, sleep on a double volume-down. Without it the attempt is logged `screen-toggle-unavailable` |
| `InputLock` | `lockdown` | `volume-keys`: while the lock is active a volume key does nothing |
| `PageOpener` | `webview-host` | `bookmarks`: show a URL in the app's page, now or in the window that attaches next |
| `LinkHandler` (one per link kind) | `bookmarks` (`open`, `bookmark`), `one-tap-actions` (`action`) | `notifications`: hands a checked link to the handler of its kind |
| `LinkKeySource` | `notifications` | `one-tap-actions`: the link key for the links its surfaces launch (carried in the fragment, kept for the life of the install) |
| `ActionList` | `one-tap-actions` | `widgets`: the actions and their keyed links, in process only |
| `PackageGate` | `lockdown` | `lease-gate`: a closed package is kept from the front, and hidden as well where this app is device owner |
| `FrontSurface` | `webview-host` (inside `KioskSurface`), `native-home` | what is the device's front: in the foreground, bring it to the front, lock task on or off |
| `KioskSurface` | `webview-host` | `lockdown`, `screen-power`, `app-launcher` and `debug-tools`: the kiosk window, its page, evaluate and capture. It extends `FrontSurface` |
| `LockdownControl` | `lockdown` | `webview-host` (what is in front, recall), `app-launcher` (a launched app may stay in front) |
| `DeviceAdminAccess` | `device-owner` | `lockdown` (the admin and owner facts its owner mode reads), `webview-host` (reboot support), `screen-power` (screen off, reboot) |
| `ScreenControl` | `screen-power` | `webview-host` for `dayside.screen()`; without it the bridge call answers `false` |
| `VolumeControl` | `volume` | `webview-host` for `dayside.volume()`; without it the answer is `{}` |
| `AppLaunch` | `app-launcher` | `webview-host` for `dayside.launch()`; without it the answer is `false` |

Notifications that are not instrument notes go over the core event bus
(`core.events()`), by topic: `screen` `{on}` (from `screen-power`, read from the
display's own state), `network` `{connected}`, `key` `{code, action}` (from
`webview-host` for the keys it intercepts, and from `volume-keys` for the volume
keys), `kiosk-focus` `{focused}`, `foreground` (what `lockdown` saw take the
front, and each recall) and `lockdown` (`lockdown.pin.lockout`). `webview-host`
forwards `screen`, `network` and `key` to the page as `dayside:` events, and
nothing else.

`screen-power` also listens on the note bus: a note played on the instrument wakes
a dark display, within `power.wakeCooldownMs` and outside the no-wake window.

The accessibility service is the `accessibility` capability's shell half; the core
holds the bound service and shares it (`lockdown`, `screen-power`, `volume-keys`,
`hid-input`, `bluetooth-controls` in role mode, and the update confirmation use it).

## Settings

Settings are typed (`STRING`, `BOOLEAN`, `INTEGER`) and declared by capabilities. A
key that no capability on the device declares does not exist there: reading or
writing it returns `404 unknown_setting`. There is no free-form settings store.

A setting's value comes from three layers. The highest one present wins:

1. **Runtime override.** Set with `POST /settings`, kept on the device, and still
   in effect after a restart or a payload swap. Removed with `DELETE /settings`.
2. **Device default.** From `defaults:` in the device file, fixed at build time.
3. **Capability fallback.** The value the capability declares in code.

`GET /settings` shows the effective `value`, the `default` (layer 2 or 3) and
whether an override is in effect.

### The `keys:` block

A kiosk's device file may say what each remote or keyboard button does in one
`keys:` block, one line per button, instead of the four key settings. The build
reads it (`buildSrc/.../KeyMapSource.java`) and turns it into the device defaults
for `webview.backButton`, `webview.homeButton`, `webview.interceptKeys` and
`webview.keyActions`. A file with the block may not also set any of the four in
`defaults:`, and the block needs `webview-host`.

```yaml
keys:
  Back: history-stay      # page | reload | ignore | history | history-stay | close
  Home: reload            # reload | page | ignore
  MediaRewind: start      # any other button: pass | page | start
  MediaPlayPause: pass
```

For any button other than Back and Home, `pass` lets the page have it as an
ordinary key press (an unlisted button does the same), `page` keeps it from the
system and sends it to the page as `dayside:key`, and `start` loads the start
page. A button is one `KeyRouter` names (`VolumeUp`, `Menu`, `MediaRewind`...) or
`Key` and an Android key code. D-pad and Select always go to the page. A runtime
override of one of the four settings still wins until it is removed.

Some settings also carry a rule: a fixed set of values (`allowed` in
`GET /settings`) or a number range (`min` and `max`). A value outside the rule is
refused with `400 invalid_setting` when it is set, and a device file whose default
breaks a rule fails the build's tests. Settings with a rule today:

| Key | Rule |
|-----|------|
| `bluetooth.mode` | `roles` or `gamepad` |
| `webview.backButton` | `page`, `reload`, `ignore`, `history`, `history-stay` or `close` (closes the kiosk window, for a window opened over the native home) |
| `webview.closeIdleSec` | 0 to 86400 |
| `webview.homeButton` | `reload`, `page` or `ignore` |
| `webview.keyActions` | comma-separated `Name=action`; a key name from `dayside:key` or `Key<code>` (a code with a name is that key: `Key89` is `MediaRewind`), not `Back`; the action `start`. One action per key per 2 s |
| `webview.loadTimeoutSec` | 1 to 600 |
| `recovery.reloadOnPageFailureSec`, `recovery.rendererUnresponsiveSec` | 0 to 3600 |
| `recovery.maxRetrySec` | 0 to 86400 |
| `heartbeat.intervalMs` | 10000 to 86400000 |
| `wifi.sampleIntervalMs` | 2000 to 3600000 |
| `keys.doublePressMs` | 150 to 2000 |
| `presence.heartbeatMs` | 5000 to 600000 |
| `midi.scanTimeoutMs` | 1000 to 120000 |
| `midi.reconnectDelayMs` | 250 to 600000 |
| `mic.port` | 1024 to 65535, and never this device's control or lifeline port |
| `lockdown.mode` | `auto`, `app` or `owner` |
| `lockdown.maxUnlockMin` | 1 to 60 |
| `lockdown.recallGraceMs` | 0 to 60000 |
| `power.screenVerifyMs` | 0 to 60000 |
| `power.wakeCooldownMs` | 0 to 3600000 |
| `launcher.confirmMs` | 0 to 30000 |
| `debug.execTimeoutMs`, `debug.evalTimeoutMs` | 100 to 60000 |

A stored override that no longer fits the setting's type or rule (left by an older
payload, for example) is ignored: the default applies, `overridden` reads false,
and the device log notes the key once. It is never an error at start.

A capability does not fail the payload over a setting value. If it cannot run with
what it reads, it logs that, reports itself unavailable in `GET /status`
(`bluetooth.available` and `bluetooth.error` for `bluetooth-controls`) and the rest
of the payload, the control port included, stays up so the setting can be
corrected.

If a stored setting does stop the payload from starting, the control port is down
and every payload in the store reads the same overrides. Use the lifeline's
`POST /settings/reset` (below): it deletes all stored overrides, and their backup,
and starts the payload on its compiled defaults.

**How overrides are stored.** One JSON file beside the payload's state. A write
goes to a temporary file, is forced to disk, and then replaces the file; the state
being replaced is kept as `settings-overrides.json.bak`. When the file cannot be
read (or is missing while a backup exists, which is what an interrupted write
leaves) the backup is used. Either way it is said: once in the device log and the
shell log, and in `GET /status` as `settingsProblem`. No value is ever part of
that message.

**Settings only the device file decides.** A setting declared as compiled
(`lockdown.required` is the one today) takes its value from the device file
alone. `POST /settings` and `DELETE /settings` answer `400 invalid_setting` for
it, and a stored override for it is ignored. A capability can also guard a
setting, refusing some values with a reason: `lockdown.enabled` cannot be set
false while `lockdown.required` is true, and `mic.port` cannot be set to the
control or lifeline port.

Settings the core declares on every device:

| Key | Type | Fallback | Meaning |
|-----|------|----------|---------|
| `heartbeat.enabled` | boolean | true | Send the outbound heartbeat. Applies at once when changed |
| `heartbeat.intervalMs` | integer | 60000 | Its period; 10 seconds is the minimum. Applies at once when changed |
| `heartbeat.deviceId` | string | empty | The device name in shipped lines; empty means the device id |
| `heartbeat.logStoreUrl` | string | empty | The log store's insert URL; empty ships nothing |
| `heartbeat.backendUrl` | string | empty | A second place the heartbeat is posted; empty for none |
| `logstore.app` | string | empty | `context.app` of every shipped line; empty means `dayside-<device id>` |
| `wifi.telemetryEnabled` | boolean | true | Sample the Wi-Fi link |
| `wifi.sampleIntervalMs` | integer | 10000 | Its period; 2 seconds is the minimum |
| `wifi.degradedRssiDbm`, `wifi.degradedLinkMbps` | integer | -75, 20 | When a sample counts as degraded. Wi-Fi that is off on a device with a network cable never does |
| `accessibility.selfEnable` | boolean | false | Enable the app's accessibility service at each start |
| `update.autoConfirm` | boolean | false | Tap the app's own update dialog |
| `station.screenId` | string | empty | The household's name for this screen, when it differs from the device file's `id`. A screen accepts only a pairing made for this name. Read when the app is built |
| `station.find` | boolean | false | Reach the station at its home address, with no DNS or internet ([finding the station](../core/finding-the-station.md)). Only a station with an https name can be looked for |
| `station.roams` | boolean | false | With `station.find`, for a device that leaves home: a network is never searched address by address, and mobile data is asked nothing but DNS |

Each capability's settings are explained in its section, below or in `kiosk.md`.

**Every setting.** Key, type, the fallback the capability declares in code, and
its rule. A device file's `defaults:` may replace the fallback (each capability's
section says where one does). `volume`, `synth`, `hid-input` and `accessibility`
declare none.

| Declared by | Key | Type | Fallback | Rule |
|---|---|---|---|---|
| core | `heartbeat.enabled` | BOOLEAN | true |  |
| core | `heartbeat.intervalMs` | INTEGER | 60000 | 10000 to 86400000 |
| core | `heartbeat.deviceId` | STRING | empty |  |
| core | `heartbeat.logStoreUrl` | STRING | empty |  |
| core | `heartbeat.backendUrl` | STRING | empty |  |
| core | `logstore.app` | STRING | empty |  |
| core | `wifi.telemetryEnabled` | BOOLEAN | true |  |
| core | `wifi.sampleIntervalMs` | INTEGER | 10000 | 2000 to 3600000 |
| core | `wifi.degradedRssiDbm` | INTEGER | -75 |  |
| core | `wifi.degradedLinkMbps` | INTEGER | 20 |  |
| core | `station.find` | BOOLEAN | false |  |
| core | `station.roams` | BOOLEAN | false |  |
| core | `station.screenId` | STRING | empty |  |
| core | `accessibility.selfEnable` | BOOLEAN | false |  |
| core | `update.autoConfirm` | BOOLEAN | false |  |
| `webview-host` | `webview.startUrl` | STRING | empty | a device file's value must be https |
| `webview-host` | `webview.previousUrl` | STRING | empty | the start page before the screen moved to another address |
| `webview-host` | `webview.bridgeOrigins` | STRING | empty |  |
| `webview-host` | `webview.allowedOrigins` | STRING | empty | origins the main frame may navigate to beyond the start URL's |
| `webview-host` | `webview.backButton` | STRING | `reload` | `page`, `reload`, `ignore`, `history` (the phone), `history-stay`, `close` (the tablet) |
| `webview-host` | `webview.closeIdleSec` | INTEGER | 0 | 0 to 86400. Seconds with no touch, key, page load, sound, page activity (`dayside.activity`: a screen command, a move in progress) or page media playing, loading or seeking (asked of the page before it closes; never closed while media is starting) before the kiosk window closes itself; 0 never. The tablet's window opens over the native home only for a cast |
| `webview-host` | `webview.homeButton` | STRING | `ignore` | `reload`, `page`, `ignore`; `reload` on the Shield. Acts only once the kiosk is the home app (kiosk.md, "The home app") |
| `webview-host` | `webview.interceptKeys` | STRING | empty |  |
| `webview-host` | `webview.keyActions` | STRING | empty | `Name=action` pairs; the one action is `start` (load the start URL). `MediaRewind=start` on the Shield |
| `webview-host` | `webview.loadTimeoutSec` | INTEGER | 20 | 1 to 600 |
| `webview-host` | `webview.allowMic` | BOOLEAN | false | true in the kiosk device files |
| `webview-host` | `webview.allowCamera` | BOOLEAN | false | true in the kiosk device files |
| `webview-host` | `webview.showWhenLocked` | BOOLEAN | false | true in the kiosk device files |
| `webview-host` | `webview.allowMixedContent` | BOOLEAN | false |  |
| `webview-host` | `webview.debugging` | BOOLEAN | false |  |
| `webview-host` | `webview.launchOnBoot` | BOOLEAN | false | A coexistence switch on the Shield: true since its cutover |
| `webview-host` | `recovery.reloadOnPageFailureSec` | INTEGER | 30 | 0 to 3600 |
| `webview-host` | `recovery.maxRetrySec` | INTEGER | 300 | 0 to 86400 |
| `webview-host` | `recovery.reloadOnNetworkReturn` | BOOLEAN | true |  |
| `webview-host` | `recovery.rendererUnresponsiveSec` | INTEGER | 30 | 0 to 3600 |
| `lockdown` | `lockdown.enabled` | BOOLEAN | true |  |
| `lockdown` | `lockdown.mode` | STRING | `auto` | `auto`, `app`, `owner` |
| `lockdown` | `lockdown.allowedApps` | STRING | empty |  |
| `lockdown` | `lockdown.recallGraceMs` | INTEGER | 0 | 0 to 60000 |
| `lockdown` | `lockdown.maxUnlockMin` | INTEGER | 60 | 1 to 60 |
| `lockdown` | `lockdown.immersive` | BOOLEAN | true |  |
| `lockdown` | `lockdown.statusBarShield` | BOOLEAN | true |  |
| `lockdown` | `lockdown.selfEnableAccessibility` | BOOLEAN | true |  |
| `lockdown` | `lockdown.ownerRestrictions` | BOOLEAN | false |  |
| `lockdown` | `lockdown.ownerHidePackages` | STRING | empty |  |
| `lockdown` | `lockdown.dismissControlCenter` | BOOLEAN | false |  |
| `lockdown` | `lockdown.replaceScreensaver` | BOOLEAN | false | true on the Portal |
| `lockdown` | `lockdown.required` | BOOLEAN | false | compiled only: cannot be set or reset on the device |
| `lockdown` | `lockdown.ownerTransferTarget` | STRING | empty | `<package>/<receiver>`; empty refuses every ownership transfer |
| `screen-power` | `power.keepScreenOn` | BOOLEAN | true |  |
| `screen-power` | `power.wifiLock` | BOOLEAN | true |  |
| `screen-power` | `power.preventSleepWhileScreenOff` | BOOLEAN | true |  |
| `screen-power` | `power.screenVerifyMs` | INTEGER | 3000 | 0 to 60000 |
| `screen-power` | `power.wakeCooldownMs` | INTEGER | 8000 | 0 to 3600000 |
| `screen-power` | `power.noWakeStart` | STRING | empty | `HH:mm` |
| `screen-power` | `power.noWakeEnd` | STRING | empty | `HH:mm` |
| `screen-power` | `power.wakeSuppressUntilSec` | INTEGER | 0 | 0 to 2147483647 |
| `app-launcher` | `launcher.allowed` | STRING | empty |  |
| `app-launcher` | `launcher.confirmMs` | INTEGER | 3000 | 0 to 30000 |
| `debug-tools` | `debug.execEnabled` | BOOLEAN | false |  |
| `debug-tools` | `debug.execTimeoutMs` | INTEGER | 10000 | 100 to 60000 |
| `debug-tools` | `debug.evalTimeoutMs` | INTEGER | 5000 | 100 to 60000 |
| `debug-tools` | `debug.soundOrigins` | STRING | empty |  |
| `midi-bridge` | `midi.enabled` | BOOLEAN | true |  |
| `midi-bridge` | `midi.serviceUuid` | STRING | the BLE-MIDI service UUID |  |
| `midi-bridge` | `midi.targetMac` | STRING | empty |  |
| `midi-bridge` | `midi.targetName` | STRING | empty |  |
| `midi-bridge` | `midi.blocklistMacs` | STRING | empty |  |
| `midi-bridge` | `midi.scanTimeoutMs` | INTEGER | 15000 | 1000 to 120000 |
| `midi-bridge` | `midi.reconnectDelayMs` | INTEGER | 3000 | 250 to 600000 |
| `audio-guard` | `speaker.mac` | STRING | empty |  |
| `audio-guard` | `speaker.name` | STRING | `Speaker` |  |
| `audio-guard` | `speaker.enabled` | BOOLEAN | true | coexistence switch: the connector and the guard together |
| `audio-guard` | `speaker.connect` | BOOLEAN | true | false after the Bluetooth panel disconnected the speaker on purpose |
| `bluetooth-controls` | `bluetooth.mode` | STRING | `roles` | `roles`, `gamepad` |
| `bluetooth-controls` | `bluetooth.systemPairingDialog` | BOOLEAN | false |  |
| `volume-keys` | `keys.consumeVolume` | BOOLEAN | true |  |
| `volume-keys` | `keys.screenToggleEnabled` | BOOLEAN | false |  |
| `volume-keys` | `keys.doublePressMs` | INTEGER | 450 | 150 to 2000 |
| `presence` | `presence.endpoint` | STRING | empty |  |
| `presence` | `presence.token` | STRING, secret | empty | no compiled default |
| `presence` | `presence.heartbeatMs` | INTEGER | 60000 | 5000 to 600000 |
| `mic-bridge` | `mic.port` | INTEGER | 8765 | 1024 to 65535 |
| `mic-bridge` | `mic.allowNoOrigin` | BOOLEAN | true |  |
| `mic-bridge` | `mic.enabled` | BOOLEAN | true | coexistence switch |
| `hid-input` | `hid.enabled` | BOOLEAN | true | coexistence switch |
| `volume-keys` | `volumeKeys.enabled` | BOOLEAN | true | coexistence switch |
| `presence` | `presence.enabled` | BOOLEAN | true | coexistence switch |
| `lease-gate` | `lease.enabled` | BOOLEAN | true | coexistence switch |
| `lease-gate` | `lease.endpoint` | STRING | empty |  |
| `lease-gate` | `lease.packageName` | STRING | empty |  |
| `lease-gate` | `lease.credential` | STRING, secret | empty | no compiled default |

**Secret settings.** `presence.token` and `lease.credential` are secrets. A secret
is a string setting with an empty fallback that differs from the others in three
ways: its value is never returned (`GET /settings`, and the answers to `POST` and
`DELETE`, show `"(set)"` or an empty string); it cannot have a default in a device
file (the payload refuses to start, because device files are public); and so it
exists only as a runtime override, set on the device with `settings set`.

A string default in a device file may hold a `{placeholder}`. It is replaced at
build time from the `placeholders:` map of `{private-tokens-file}`, so addresses
and device identities stay out of the repo. A placeholder with no value fails the
build of that device and names the placeholder, never a value.

## Capabilities

| Capability | Devices | What it does | Settings |
|---|---|---|---|
| `debug-tools` | all | Remote diagnostics: screenshot, run a script in the page, the page's HTML, frame rate, a shell command (off by default), the device log, speech, a sound | `debug.*` |
| `webview-host` | all | The kiosk: a fullscreen WebView, the `window.dayside` page bridge, page-load recovery, the overlay layers | `webview.*`, `recovery.*` |
| `accessibility` | all | The app's one accessibility service, shared through the core | `accessibility.selfEnable` (core) |
| `device-owner` | piano, portal, shield, tablet | Device ownership with no kiosk: the device-admin receiver, the owner service, an adb-only release, `DeviceAdminAccess`, the owner hold with the release and resume of every capability's owner policy, the fallback Wi-Fi network. Changes nothing until the app is made owner | none |
| `native-home` | tablet | The native home: a plain Activity (no WebView) that is HOME, showing the time, the date and one status line. As device owner it makes itself the persistent preferred HOME, applies the lock and runs the sessions home starts. Requires `device-owner` | `home.claim`, `home.statusLine`, `home.lock`, `home.confirmWindowSec`, `home.panels`, `home.keyEdge`, `home.parentTotp`, `home.parentSleepGraceSec`, `home.screenOffSec`, `home.kidMinutes`, `home.kidStepMinutes`, `home.kidMusic`, `home.kidStories` |
| `usb-key` | tablet | A USB key: Android's USB dispatch starts the shell's `UsbKeyActivity` for a Yubico security key or a USB flash drive, which hands the device's facts to the payload (port `usb-key`). A flash drive with a valid household certificate opens the parent chooser; attaches, removals and refusals are logged | none |
| `lockdown` | all (off) | Keeps the kiosk in front: watcher and recall, HOME candidate, owner mode (lock task, HOME, policies) where this app is device owner. Requires `device-owner` | `lockdown.*` |
| `screen-power` | all | Screen on and off, brightness, keep-awake locks, reboot under device owner | `power.*` |
| `volume` | all | A stream's volume as a percentage | none |
| `app-launcher` | all | Starts an allowed app from the kiosk | `launcher.allowed`, `launcher.confirmMs` |
| `synth` | piano | Native sampler | none |
| `midi-bridge` | piano | BLE-MIDI link to the instrument | `midi.*` |
| `audio-guard` | piano | Keeps sound on the configured Bluetooth speaker | `speaker.mac`, `speaker.name`, `speaker.enabled` |
| `audio-recorder` | piano | Long recordings of the room, in the background, sent to the station as they are made ([Room recordings](../piano/room-recordings.md)) | none |
| `bluetooth-controls` | piano, shield | Bluetooth panel for the page | `bluetooth.mode`, `bluetooth.systemPairingDialog` |
| `volume-keys` | portal | Volume keys as page input | `keys.*` |
| `hid-input` | portal | USB keyboards as page input, Bluetooth keyboard diagnostics | none (the USB allowlist is stored on the device) |
| `presence` | portal | Reports connected Bluetooth devices to the backend | `presence.endpoint`, `presence.token` (secret), `presence.heartbeatMs` |
| `mic-bridge` | shield | Microphone PCM over a loopback WebSocket | `mic.port`, `mic.allowNoOrigin` |
| `lease-gate` | shield | Polls for a lease that decides whether one app may run | `lease.endpoint`, `lease.packageName`, `lease.credential` (secret) |
| `notifications` | phone | Deep links through one link activity; the app's own local notifications (`LocalNotices`); the permission doctor, which asks for every special permission the build's capabilities declare (`specialPermissions:` in `capability.yml`, `phone.md`, "Special permissions") | `links.origins` |
| `bookmarks` | phone | Named pages of the site; the `open` and `bookmark` link kinds | `bookmarks.1` to `bookmarks.8` |
| `one-tap-actions` | phone | Actions as launcher shortcuts, pinned shortcuts and quick-settings tiles | `actions.*` |
| `widgets` | phone | A home-screen widget of up to four actions, and one-tap playlist widgets that play on this phone or, chosen per widget, on a hub speaker without opening the app (`phone.md`, widgets) | `widgets.actions` |
| `media-service` | phone | Native audio playback of household media: browse tree, stream resolution, progress reports; a Media3 library session in the shell half | `media.roots`, `media.recentLimit`, `media.pageSize`, `media.controllerPins` |
| `android-auto` | phone | Declares the media library service to Android Auto. Declarations only, no payload | none |
| `car-actions` | phone | A templated list of household actions in Android Auto (Car App Library 1.3.0-rc01, phone flavor only), with a voice memo recorded through the car's microphone into the quick-input queue; the car host is held to a pinned certificate | `car.actions`, `car.hostPins` |
| `quick-input` | phone | Captures a recording, typed text or a photo and uploads it to a configured destination (the Journalist, Nutribot) from a queue kept on disk | `input.dest.1` to `input.dest.8` (`identity.user` must be set and `identity.device` must be `fleet:<key>`) |
| `push-receiver` | phone, tablet | Household pushes over one WebSocket to the backend's bus (no Firebase): hello with the inbox token, show and ack, cancel and dismiss, a foreground service that keeps the link with the app closed (`phone.md`, "The push link") | `push.enabled`, `push.background`, `push.attentionMax`, `push.helloSec`, `push.helloBackgroundSec` |

The phone's capabilities are described in `__docs/reference/android/phone.md`.

A capability that needs a grant given in Settings (notifications, full-screen alerts,
the battery exemption, location all the time, NFC on) declares it under
`specialPermissions:` in its `capability.yml` (keys in
`__platforms/android/README.md`). There is one checker, shell-kit
`SpecialPermissionChecks`; the notifications capability turns each missing grant into
one notice whose tap opens its Settings screen.

What each ported capability adds to a device that lists it. HTTP routes need the
token like every other route; WebSocket messages are JSON text frames on the
control port, keyed by `type`.

### `device-owner`

Device ownership on its own, so a device can be made owner without becoming a kiosk
(the tablet). `lockdown` requires it and keeps only the kiosk's behaviour.

The shell half declares three components:

| Component | Guard | What it is |
|---|---|---|
| `dev.daysidestation.dayside.cap.lockdown.shell.DaysideAdminReceiver` | `BIND_DEVICE_ADMIN` (the system only) | The device-admin receiver, with `res/xml/dayside_device_admin.xml` (`force-lock`, `support-transfer-ownership`). The device-owner component. Its class name is the one it had under `lockdown`, kept byte for byte: Android stores the owner as package/class, and the Portal has been owner with this name since 2026-12-08 |
| `dev.daysidestation.dayside.cap.deviceowner.shell.DaysideOwnerService` | `BIND_DEVICE_ADMIN` | The `DEVICE_ADMIN_SERVICE` Android keeps bound for an owner app; it starts the shell service |
| `dev.daysidestation.dayside.cap.deviceowner.shell.ReleaseOwnerReceiver` | `android.permission.DUMP` (adb's shell user and the system only) | Gives ownership up with `clearDeviceOwnerApp`, from adb, with the payload broken or no control API at all |

The payload provides `DeviceAdminAccess` (admin active, device owner, the
`device_admin` feature, `lockNow`, `reboot`), `OwnerPolicyControl` (the owner hold and
releasing every holder at once), and these routes:

| Method | Path | Answer |
|---|---|---|
| GET | `/device-owner` | `{adminFeature, adminActive, deviceOwner, ownerHold, holders, adminComponent, setCommand, releaseCommand}`. Reads the device-policy service on each call. `holders` names the capabilities that apply owner policy (`lockdown`, `native-home`) |
| POST | `/device-owner/release` | Set the owner hold, then undo every holder's owner policy, each tried even when one before it failed. `{released:true, ownerHold, holders}`; `409 not_device_owner`; `500 release_incomplete` with what failed (the hold stays set). Ownership itself stays |
| POST | `/device-owner/resume` | Clear the hold and let every holder apply its policy again where its own rules say so. `{resumed:true, ownerHold:null, deviceOwner, holders}`; `500 resume_incomplete` with what failed |
| POST | `/device-owner/wifi` | `{ssid, psk}`: save one more WPA2 network (a fallback, such as a parent's hotspot) that the device joins by itself when its usual network is gone; the current network is not left. Saving the same SSID again updates its password. `400` for an SSID over 32 bytes or with a double quote, or a password that is not 8 to 63 characters or 64 hex digits; `501` when this app is not device owner; `{ok:false, error:"wifi_not_saved"}` when the system refused it. The password is never stored by the app, logged or returned |
| GET | `/device-owner/wifi` | `{saved}`: the saved SSIDs, or null when the system does not list them to this app (Android 10 and later without location permission). A save is in the shell log either way |

What applies owner policy provides `OwnerPolicyHolder` (`lockdown`: lock task, the
status bar, restrictions, hidden packages; `native-home`: the persistent HOME and its
alias, and its lock). Both apply it through one class, `core.owner.OwnerPolicy` (with
`DevicePolicy`, its port over `DevicePolicyManager`), which lockdown's owner mode and the
native home's lock share. The owner hold (`OwnerHold`, a file beside the payload state) is the one switch:
while it is set no holder applies anything, across payload swaps and restarts. It is set
by `POST /device-owner/release`, by the lifeline's `POST /owner/release`, by the shell's
crash-loop guard, and when ownership is transferred to this app. Only
`POST /device-owner/resume` clears it. There is no network route that clears device
ownership: that is the adb release below.

A build with no control API (`control.bind: none`, the phone) has no route;
read the state over adb instead.

```bash
# Make the app device owner. Needs no account on the device and one user.
adb shell dpm set-device-owner <package>/dev.daysidestation.dayside.cap.lockdown.shell.DaysideAdminReceiver
# Is it owner? "Device Owner:" names the package and the component.
adb shell dumpsys device_policy | grep -A3 "Device Owner"
# Give ownership up. result=-1 released, 1 not device owner, 2 failed; data says why.
adb shell am broadcast -a dev.daysidestation.dayside.action.RELEASE_DEVICE_OWNER \
  -n <package>/dev.daysidestation.dayside.cap.deviceowner.shell.ReleaseOwnerReceiver
```

The release is logged under the logcat tag `Dayside-Owner`. Clearing ownership also
removes the app as an active admin, and Android drops what the owner set through
its own policies (user restrictions, lock-task packages, the persistent preferred
home). Packages a kiosk owner hid stay hidden: on a kiosk, `POST
/device-owner/release` first, which undoes every owner policy, then the adb release. `dpm remove-active-admin` cannot remove a device owner of an app that
is not `testOnly`; the release receiver is the way out.

Listing `device-owner` applies nothing. Being owner applies nothing either: the only
code that sets owner policy is `lockdown`'s owner mode and `native-home`'s HOME and lock.

### `native-home`

The tablet's HOME is a native Activity, with no WebView. The shell half declares
`dev.daysidestation.dayside.cap.nativehome.shell.HomeActivity` (not exported,
`singleTask`, not resizable, no picture-in-picture, not in Recents, `lockTaskMode
if_whitelisted`, immersive, keeps the screen on, shows over the keyguard should one be up,
Back dismisses a parent sheet, and the hardware volume keys do nothing while it is in front: no change
and no volume panel). It shows the time and
one line until the payload attaches its screen, and again whenever the payload's screen
throws (it retries with the kiosk window's back-off). It publishes itself as the shell
component `home-activity` (`HomeHost`); the payload attaches a `HomeController`.

The device manifest declares the disabled HOME alias
(`dev.daysidestation.dayside.cap.lockdown.shell.KioskHome`, the name lockdown has
always switched) targeting `HomeActivity` in a build that lists `native-home`, with or
without `webview-host`. Installing therefore adds no home candidate. The kiosk window
stays the app's launcher entry and opens over the home for a cast.

The payload shows the locked home: the time, the date, and `home.statusLine` when it is
set, in the design system's tokens (`DaysideTheme`, `Space`). Nothing on it can be
tapped. As device owner, with no owner hold and `home.claim` on (the default), it
enables the alias and makes it the persistent preferred HOME
(`addPersistentPreferredActivity`), so Home and boot land here whatever other launcher is
installed. It never hides or disables another launcher or Settings. Releasing owner
policy clears the preference and disables the alias, which hands HOME back to the
device's own launcher.

**The lock screen.** The home replaces Android's lock screen. Whenever it claims HOME it
disables the keyguard (`setKeyguardDisabled`), whether or not the lock is on, and nothing
enables it again: not `POST /device-owner/release`, not the lifeline's `POST /owner/release`
or the crash-loop guard, not commit-confirm. A wake (the
power button, or home's `POST /screen {on:true}`) lands on the home with no swipe or PIN
screen. A small **Screen off** icon in the top corner (`home.screen_off` in UiTelemetry)
turns the display off (`lockNow`, as device owner). Screen on is the power button or home's
screen-power call; the home does not turn the screen on by itself, so a home brought to the
front at night (a session's end) leaves a dark screen dark. The volume keys work as usual
in a cast's window and in a session's game or player, and remote volume (`POST /volume`)
never passes through a key.

**Photo panels** (`home.panels`, empty by default). Rounded panels in the screen's four
corners, each a third of what the shorter edge leaves after the margins, one per saved query;
the clock, the date and Screen off keep the middle. An entry may name whose panel it is,
`<user id>=<query>` (`a=a-photos`): a tap on that panel opens that person's page, the site's
`/tablet/kid/<user id>`, in the page window over the home (`PageOpener`, logged as
`home.person.page_opened`). The page shows their school work for today (the dry-run agenda,
`GET /api/v1/school/lifecycle/learners/<id>/agenda/preview?format=json`). A child never plays
chess alone from the locked home (the solo board was removed 2026-12-10): when a player at the
piano offers a live game ("Chess with a friend"), the page shows the offer and a Join button
(once the child's `piano.games` entitlement is granted), and the game then has the page. See
`__docs/reference/gaming/live-chess.md`. While a live game is on, the page tells the page window
it is in use (`dayside.activity('command')` with each presence beat), so the idle close waits.
Back or `webview.closeIdleSec` closes it. A
panel without a person is view only. `GET /home` shows each panel's `person`. The setting names the household's saved queries in order (`a-photos,b-photos,...`,
at most 4, letters, digits and `-`); the app holds no name of its own. Each panel shows the
photos of `GET /api/v1/queue/query:<name>?limit=40`, whose `items[].thumbnail` (an Immich
proxy path) is made absolute against the backend's origin; a thumbnail on any other origin
is skipped. For each, the app downloads Immich's preview (`<thumbnail>?size=preview`, a JPEG
about 1440 px on the short side, about 740 KB), one at a time and on Wi-Fi or Ethernet only,
decodes it with an `inSampleSize` near the panel's size, centre-crops it and keeps a JPEG of
exactly the panel's square (quality 85, about 30 KB); the download is deleted at once. When
the preview cannot be had or does not decode, the plain thumbnail (250 px high) is used the
same way. Up to 40 per query are cached (`state/home-panels/<name>/`, with the panel size in
`fetched.json`), refreshed every 24 hours or when the panel size changes, and the slideshow
runs from the cache, so it goes on offline. An empty cache is fetched 5 s after the payload starts. A
failed refresh keeps the last batch and is tried again after 1 minute, then 2, 4, 8 and
every 10 minutes after that, without end; every failure is logged with its count and the
next try, and sent as the telemetry event `home.panel.failed` (a success after failures as
`home.panel.refreshed`). Each request asks for `Cache-Control: no-cache`, and a retry adds
`&retry=<n>`, so a proxy that kept an error answer (a 502 from a backend restart) cannot hand
it back. One panel changes every 15 s, in turn, so with four panels each changes once a
minute; the change is a 1.5 s crossfade, with no pan or zoom. Photos are decoded at panel
size as RGB_565, off the main thread, and nothing runs while the home is paused. `GET /home`
lists each panel's `{query, photos, fetchedAtMs, error, failures}`.

**After an update or a boot.** A new process that finds `home.lock` on applies the lock and,
within 2 minutes of the process starting, starts the home Activity itself unless it is
already in front or a game session's RetroArch may be: lock task begins only when the home
resumes, and without this the launcher stayed in front with the bars showing until someone
pressed Home. A payload swap inside a running process does not do it, so a cast in front is
left alone. Logged as `home.front_after_start`.

**Exit to Android.** Long-press the locked Home padlock and select **Exit to Android**.
Enter a fresh parent OTP or choose **Ask phone** and a ready parent. Phone approval
remains available during code lockout. Back, Cancel, switching methods, screen off,
leaving Home and a timeout of at most 120 seconds discard the request. Network
failure leaves Home locked. The normal offline code, USB chooser and game pads
keep their existing Dayside scope.

A grant opens the system launcher for five minutes. Tap the return notification
and **Return to Dayside** to end early. The device keeps its owner and restores
the kiosk locally on expiry or restart. Administrative holds still take priority.

**Provisioning.** Deploy the [tablet workload and server grants](../iam/devices.md#tablet-escape)
first. Install a matching native-home kiosk shell and payload with a literal HTTPS
URL in the build defaults for `backend.baseUrl` (fallback `webview.startUrl`).
Unresolved placeholders leave `TABLET_ORIGIN` empty and disable exit.
The device header must match the build's fleet ID. An emulator needs its own
`-emulator` fleet entry and credential. From an authorized ADB host, run

```sh
adb -s "$serial" shell am start -n "$package/dev.daysidestation.dayside.shell.ProvisionActivity" --ez tabletEscape true
```

Check **Tablet escape credential** and the displayed origin. Type the workload
credential directly into the protected field and tap **Pair**. Keep it out of
commands, intents, the clipboard and recordings. Pair saves it locally in private,
backup-excluded preferences for this origin and fleet identity. Server validation
happens when requesting access. **Forget** clears only this workload. Phone,
station and control credentials remain separate. Older shells, missing credentials
and changed origins leave the option unavailable.

**Acceptance on an authorized test build.** Record `GET /device-owner`, `GET /home`
and the resumed activity and lock-task state before testing. On the SM-T590 use
`adb -s 83919b19 shell dumpsys activity activities | grep -E 'ResumedActivity|mLockTaskModeState'`.
If Samsung Home or NONE is already active, preserve that baseline and switch to
a provisioned test profile. Start with confirmed Dayside HOME and LOCKED.

1. Use the ordinary code and try Settings. Verify confinement. Lock and wait for fresh digits.
2. Exit with a parent OTP. Verify Samsung Home and NONE, open Settings and disconnect. After five minutes verify Dayside HOME and LOCKED.
3. Deny a phone request, cancel before late approval, then disconnect while polling on a fresh attempt. Each must stay locked.
4. Verify the phone names the tablet and five minutes. Approve biometrically, reopen Dayside and tap **Return to Dayside**. Verify immediate locked HOME.
5. Restart the payload mid-visit and repeat with a reboot. Verify locked HOME after each startup and unchanged administrative state. Record only redacted observations.

**The parent code** (`home.parentTotp`, update 42). A long press on the padlock opens a
six-digit pad for a TOTP code (RFC 6238: SHA-1, 30 s, 6 digits) from the parent's
authenticator. A code one step either side of now counts; a code already used never does
again. Three wrong codes in a row are free, then the pad refuses every code for 30 s, 1, 2, 4
minutes and so on, at most an hour; the count, the lockout and the last used step are kept in
`state/parent-gate.json`, so a restart changes nothing. It works offline. There is no fixed
PIN. The secret is a private setting: the device file may only name a placeholder
(`home.parentTotp: "{tablet_totp_secret}"`, resolved from the private tokens file at build
time; the build refuses a literal value), and `GET /settings` shows only `(set)`. `GET /home`
answers `parentUnlock: {configured, lockedOutUntil, failures}`, never the secret.

A right code goes straight to **"Who's there?"** (update 44): the whole household, adults
too, with each face, in the look and balance of the piano's ProfilePicker, from
`GET /api/v1/household/roster` and `/api/v1/static/img/users/<id>?w=192`, cached in
`state/parent-roster/` (refreshed daily, and at once when the stored form is older; a failure
is retried after 1, 2, 4, 8, then every 10 minutes), so it works with Wi-Fi down. The sheet
closes itself after 60 s with no touch. The code is always asked: no face is reached without
it.

- **A child** (anyone not an adult): straight into their space (`KidSpace`, update 46), no
  question in between. It is a session like `POST /session` (`experience.kind: space`, `ref`
  the child, `for` the child, `reason` "parent on device", a `rev` from the wall clock, so
  home's next start still wins), and its timer starts at once: `home.kidMinutes` (15). The
  time left is always at the top. The space opens with the parent present ("A parent is
  here"): minus and plus `home.kidStepMinutes` (5), then **Hand over**. After the hand-over
  the time is not the child's to change: a tap on it asks for the parent code, and a right
  code brings the parent's row back. **End and lock** is there throughout. A child can end
  their time, never add to it.
  - **Shelves**: Music and Stories browse the content ids `home.kidMusic` and
    `home.kidStories` (a library container, e.g. `plex:library/sections/<n>/all`; empty: the
    shelf says it is not set up) through `GET /api/v1/list/...`. The first level (an artist, a
    series) opens; under it a tap plays in the native player. Games lists the games
    downloaded on the tablet.
  - **What may play is State Gates' answer** for the child, never the tablet's own rule:
    `GET /api/v1/entitlements?capabilityId=&subjectKind=learner&subjectId=`, the item whose
    period holds now (`Allowance`). `tablet.music` and `tablet.stories` gate their shelves;
    an undeclared capability or no answer is not allowed ("Not set up for <name> yet").
    `tablet.games.play` gates a game, read on the approvals period (`interval`,
    `approvals-current`). A game plays when it is granted or the parent is present;
    otherwise **Ask Mom or Dad** raises `POST /api/v1/approvals/requests` (type
    `tablet.games`, the child, this device) and polls it every 4 s, starting the game when
    it is granted and State Gates agrees, or **Parent code** opens the pad for that one game.
    A game in the space puts RetroArch on the lock-task list until the space ends.
- **An adult**: no session and no timer. The tablet opens for them with the phone app's own
  screens (`PhoneHomeActivity`, so the tablet build lists `widgets`); the home shows "Open for
  <name>" with **Open Dayside** and **Switch user**, and the padlock stands open with
  "Lock" by it: a tap on the padlock locks.
  Every other screen of the app has **Lock** in its own structure (shell-kit `LockControl`),
  never floated over the page: on screens with the adaptive navigation it is the last
  destination, pinned to the bottom of the rail (or the end of the bottom bar); the player
  (`NowPlayingActivity`) carries it as a top-bar action after search; any other screen gets a
  reserved slot, a rail at the start of a wide window or an 80 dp bar at the bottom of a narrow
  one, and its content is inset by that much. Back only navigates. The screen may sleep on the system's timeout while open
  (the home holds the screen on only while locked; the device owner sets the system timeout
  from `home.screenOffSec`, default 120 s), and asleep longer than
  `home.parentSleepGraceSec` (default 90, 0 to 3600) it locks again. The time is the elapsed
  clock, which counts deep sleep, checked on wake and every 5 s. There is no idle timer. Lock
  task stays on all the while: only this app's screens, never Settings or the launcher.
- **Switch user** (open for an adult only): "Who's there?" with no code again, then a child's
  space; it starts and the adult's open state ends with it
  (`home.parent.switched`). A child can never switch: the padlock asks for the code.
- **During a child's session** the home shows "<name>'s time" with **End and lock**, the
  space has it in its top row by the timer, and every other screen of the app carries it in
  the same `LockControl` place as Lock (the player's top bar, the rail, or the reserved slot).
  On the home and in the space it asks in the page itself (a card with **Not yet** and
  **End now**); on the phone app's screens it asks in a system dialog. Then it ends the session
  (`home.session.ended by=kid`) and locks. A child cannot add time. RetroArch is another app,
  so nothing of ours shows over a game while it is in front. While the tablet is not open for an adult,
  any of the phone app's screens that comes to the front (Play, Devices, This device,
  Browse, Downloads, Freematics) sends the tablet home (`home.parent.guarded`).

An adult is someone 18 or older this calendar year by the profile's `birthyear`, the rule
school uses (`isAdult` in `people.mjs`); a profile with no birthyear is a child here.

**This device, on the tablet.** The phone app's This device page (Devices, then the device
icon) gains two things where the build has native-home, read through the payload port
`home-device` and shown only while the tablet is open for an adult:
- **Session**: who has the tablet, with what and how long left, with **More time (+15 min)**
  and **End**. Or "No session is running".
- **Wi-Fi**, in Connections: the networks in range (as device owner the app grants itself
  location; with location off none are listed) or a typed name, and the password, saved
  through device-owner (`OwnerWifi`). The password is never logged or kept.

The port refuses everything but reading while the tablet is locked.

Telemetry: `home.parent.unlock_ok`, `home.parent.unlock_failed` (`failures`, never the
digits), `home.parent.lockout`, `home.parent.who_picked` (`for`, `adult`),
`home.space.opened` (`for`, `minutes`), `home.space.time_changed`, `home.space.handed_over`,
`home.space.parent_back`, `home.space.code_asked`, `home.space.played` (`shelf`, `ref`),
`home.space.game_gated`, `home.space.asked` (`request`), `home.space.ask_refused` (`code`),
`home.space.game_started` (`by`: `parent`, `policy`, `approved` or `code`),
`home.space.game_closed`, `home.screen_timeout.set` (`sec`), `home.parent.session_ended`,
`home.parent.more_time`, `home.parent.unlocked` (`for`), `home.parent.relocked` (`reason`:
`button` or `sleep`), `home.parent.switched` (`from`, `to`), `home.session.ended` (`by`:
`home`, `time`, `parent`, `kid` or `launch`), `home.parent.guarded`, `home.parent.wifi_scan`, `home.parent.wifi`,
`home.parent.roster_failed`. The pad is secret to telemetry (`UiTelemetry.secret`): no touch
that starts on it is recorded, so no key, digit or Delete reaches the log; the Wi-Fi password
form is marked the same way. The sheets report themselves as screens in
`ui.screen.shown`/`hidden` (`screen`: `parent.pad`, `parent.who`), as do the child's space
(`space`), the
home (`home`), the phone screens (`phonehome`, `privacy`) and a child's page (`kid.page`,
with `for`). `home.person.page_opened` carries `window`: `already-open` when the page window
was up and loaded the page in place, `started` when it was not and the page waits for the
window the tap starts.

**After an owner-policy resume.** `POST /device-owner/resume` with another app in front
starts the home too (logged as `home.front_after_resume`), with the same exceptions as after
an update.

**Burn-in.** Everything on the home but the padlock moves together round a circle of 14 dp,
one step a minute (8 steps), so no panel edge or digit stays on the same pixels.

**The padlock** (`home.keyEdge`: `bottom` by default, or `top`, `left`, `right`). A small
padlock centred on the edge that holds the USB-C port, named as the device's edge in its
natural (portrait) orientation; it follows the port when the device turns, and the panels
keep clear of it. It is shut while the lock is applied and opens (the shackle lifts and
swings) when the lock is released. A USB device plugged in (the `usb-key` event) makes it
glow; under the lock it then shakes and stays shut, because no key opens the tablet yet.
Telemetry: `home.key.seen` with the device kind. The lock and sessions send
`home.lock.applied`, `.released`, `.confirmed`, `.unconfirmed`, `home.session.started`,
`.ended` and `home.screen_off`.

**The lock** (`home.lock`, off by default, on for the tablet), applied as device owner
with no owner hold: lock task rooted in the home (`HomeHost.setLockTask`), with this app the
only lock-task package; the status bar and the keyguard disabled; the user restrictions
`no_safe_boot` and `no_add_user`; RetroArch (`com.retroarch.ra32`, `com.retroarch.aarch64`)
hidden while no game session runs. Nothing else: it never sets `no_debugging_features` (or `no_adjust_volume`, which would mute the device and remote volume),
never restricts installs from unknown sources, and never hides the device's launcher or
Settings. A release (`POST /device-owner/release`, the crash-loop guard, commit-confirm)
undoes all of it and shows RetroArch again; `POST /device-owner/resume` applies it again.
The home is also the device's `FrontSurface`.

**Commit-confirm.** The first time the lock is applied it waits for home's confirmation:
unless `POST /home/confirm` arrives within `home.confirmWindowSec` (600 s by default, 60 to
3600), the lock releases itself through the same release as `POST
/device-owner/release` and sets the owner hold (`commit-confirm: the lock was not
confirmed within ... s`). A lock that leaves home unable to reach the tablet therefore
undoes itself. The confirmation is stored (`state/home-lock.json`) under the lock's
version, so a restart or a later resume needs no new one; a build whose lock applies
something new asks again. A release before the window ends clears the wait.

**Sessions.** Home starts one experience at a time on the tablet, for someone, for so
long. `experience.kind` is `game` (its `ref` is the game id from `GET
/api/v1/emulator/library`, such as `pokemon-red`, and the game must be downloaded on the
tablet) or `video` (`ref` is `<source>:<id>`, played in the native player). `title` is
optional and defaults to `ref`. A game starts through the Games tab's own start
(RetroArch with the tablet's config); for the session's life RetroArch is shown and on the
lock-task list, so the game runs inside the lock and quitting it returns to the home. At
the end, by `POST /session/end` or when the time is used up, the home comes to the front,
a video is paused, and RetroArch leaves the list and is hidden again.

**The hard stop and its autosave.** A session ends at its time, with no grace period and no
"finish this level". A session's game is started through `ActionList.runSessionGame`, which
tells the shell's `GameLaunchActivity` (extra `dev.daysidestation.dayside.QUIT_WHEN_LEFT`) to
start RetroArch with `QUITFOCUS` on every Android version (an ordinary start does so only
from Android 14). At the end the lock screen comes to the front first, which takes the screen
from RetroArch; leaving the screen makes RetroArch quit, and quitting writes its auto-save
state (`savestate_auto_save`, set by the kiosk config; the next start loads it with
`savestate_auto_load`). RetroArch stays visible and on the lock-task list for
`GAME_STOP_MS` (8 s, over within one 5 s tick after that), because hiding it ends its process
and would cut the save short; then it is hidden as between sessions (`home.session.autosave_wait`
telemetry, and a `note` when the window closes). A game that never launched, a video and a
space without a game have no window. A newer session that starts inside the window cancels
it. The battery save (`.srm`) is also written every `autosave_interval` (10 s), so a build
whose RetroArch ignores `QUITFOCUS` loses at most that. This needs a shell build with the
new extra (a new `shell.versionCode`); on an older shell the extra is ignored and the end
falls back to hiding RetroArch after the window.

**The way out, with no touch on the tablet.** Only home's API or USB. The lock is off unless
the device file sets `home.lock: true` (the shipped default is false, so merging changes no
device), and a first lock releases itself unless home confirms it within
`home.confirmWindowSec`. From home: `POST /device-owner/release` (admin console action
`owner-release`) undoes HOME, lock task, the status bar and both user restrictions and
holds until `POST /device-owner/resume`; with the payload down, the lifeline's
`POST /owner/release` does the same, and so does the shell's crash-loop guard. Ownership
itself is cleared over USB only (see the tablet runbook).

Revisions are newer-wins. A start is taken only when its `rev` is newer than the last
end's and the running session's; the same `rev` as the running session is a retry and
answers that session. So a start that arrives after the end that cancelled it is
ignored. Time is used time, counted on the elapsed clock and saved at least once a
minute (`state/sessions.json`): a reboot neither extends a session nor loses it.

| Method | Path | Answer |
|---|---|---|
| GET | `/home` | `{attached, claimed, alias, deviceOwner, ownerHold, error, panels, lock:{wanted, applied, lockTaskActive, error, confirmed, releasesAtMs}}`: whether the Activity has the payload's screen, whether HOME is claimed, the alias state, what claiming last met, and the lock (`releasesAtMs` is when an unconfirmed lock releases itself) |
| POST | `/home/confirm` | `{confirmed}`: home confirms the lock; it no longer releases itself |
| GET | `/session` | `{active, session?:{rev, for, experience:{kind, ref, title}, durationMs, remainingMs, startedAt, reason}}` |
| POST | `/session` | `{rev, for, experience:{kind, ref, title?}, durationMs, reason?}` → `{session}`. `400 bad_request` (a kind other than `game` or `video`, a ref of the wrong form, a duration of 0 or over 12 h); `409 stale_revision`; `409 game_not_on_device`; `501 unsupported` when the build has no games or no player; `502 launch_failed` (the session is ended again) |
| POST | `/session/end` | `{rev}` → `{ended}`: ends the running session when `rev` is at least its own. A build without sessions answers `404 unknown_route` |

### `usb-key`

The shell half is the USB dispatch: `UsbKeyActivity` (exported, translucent, touches pass
through, out of Recents, `lockTaskMode if_whitelisted`) is started by Android when a device
matching `res/xml/dayside_usb_key.xml` is plugged in: a Yubico key (vendor 0x1050) or a
device with a mass-storage interface (class 8). A game controller matches neither. It reads
the device's ids, classes and names and whether the app may talk to it, and hands
`{op:"attached", device}` to the payload on port `usb-key`. For a flash drive, when the
payload asks, it then reads the serial and `DAYSIDE.KEY` and hands them over as
`{op:"certificate"}`. Being started
this way gives the app access to that device until it is removed. Android asks once which
app handles a new device. That dialog belongs to System UI, which lock task is expected to
keep out (not yet checked on the tablet), so pair a new key with owner policy released
(`POST /device-owner/release`), ticking "Always".

The payload half hears removals itself (`USB_DEVICE_DETACHED`), keeps the last 20 events,
notes them in the shell log (`USBKEY`), publishes the event `usb-key`, and answers
`GET /usb-key` with `{connected, recent}`: the matching devices plugged in now, and the
events. For a certificate it checks the signature against `usbKey.publicKey`, the drive's
identity, `usbKey.revoked` and the expiry, then publishes `verified` or `refused`. On
`verified` a locked native home opens the parent chooser. `POST /usb-key/revoke {keyIds}`
adds to `usbKey.revoked`. Issuing, pairing and revoking are in
`__docs/runbooks/android/tablet.md`, "Household USB keys".

### The shell's crash-loop guard

The shell counts its own process starts (`files/shell-starts.json`, outside the payload
store). A process that stays up 120 s clears the count, and so does the first start of a
newly installed APK (`lastUpdateTime` changed), so updates sent one after another never trip
it. At 5 starts in a row without such
a run, a device-owner build runs the same release as the lifeline's `POST /owner/release`
(the persistent HOME, the HOME alias where the build has the native home, lock-task
packages, the status bar), sets the owner hold so no payload applies the
policy again, logs `CRASHLOOP` in the shell log, and starts counting from zero. The
payload's own rollback (3 starts in 10 minutes on one payload) runs first; the guard is for
a death the rollback did not end, such as a broken shell. The lifeline's `/status` shows
`crashGuard`: `starts`, `limit`, `healthyAfterMs` and the last trip
(`trippedAtMs`, `trippedAfter`, `tripOutcome`). `POST /device-owner/resume` applies the
policy again once the cause is fixed.

### The kiosk capabilities

`webview-host`, `lockdown`, `screen-power`, `volume`, `app-launcher` and
`debug-tools` are described in `__docs/reference/android/kiosk.md`: their routes
with every error code, their settings, the `window.dayside` page bridge, the
lockdown modes per device, what reloads a page, and the one-time ADB grants per
device.

### `synth`

The native sampler (sfizz through Oboe). Its library and the JNI class are in the
installed APK; the engine is created when the app process starts and lives until
the process ends, across payload swaps. List `synth` before `midi-bridge` in a
device file so a key press reaches the sampler before anything else.

| Kind | Name | What it does |
|---|---|---|
| HTTP | `POST /panic` | All notes off; answers `{action: "panic"}` |
| WS in | `engine.start`, `engine.stop` | Open or close the audio stream, and record that the page wants sound |
| WS in | `preset.load` `{spec}` | Load a voice. `spec`: `id`, `engine`, `asset` (a path under the app's `piano-instruments` directory), `patch`, `gain_db`, `transpose`, `tune`, `velocity_curve`, `reverb.mix` |
| WS in | `param.set` `{path, value}` | Set one engine parameter |
| WS in | `panic` | All notes off |
| WS in | `note.on` `{note, velocity}`, `note.off` `{note}` | Play a note the page read itself |
| WS out | `status` every second | `engine` (`running` or `stopped`), `preset`, `cpu`, `xruns` |
| WS out | `error` `{code, msg}` | `no_spec`, `no_engine`, `bad_asset`, `preset_failed`, `no_path` |

`/status` and `/diagnostics` carry `engine` and `preset`. There `engine` has a
third value, `load_failed`, with `engineError` beside it: the native engine could
not be set up in this process (the class of what was thrown, for example
`java.lang.UnsatisfiedLinkError`, or `init_failed`, or `no_engine_component`).
`stopped` means an engine that could play and is idle. The WebSocket `status`
frame keeps its two values. The synth provides the
output gate `audio-guard` closes when sound would leave by the wrong speaker; when
the gate opens again, the stream is reopened only if the page had asked for sound.

### `midi-bridge`

The BLE-MIDI link to an instrument. It connects to `midi.targetMac` (or, with no
address, to the device advertising as `midi.targetName`), reconnects when the link
drops, and checks delivery by sending a probe note the instrument echoes back.

| Kind | Name | What it does |
|---|---|---|
| HTTP | `POST /connect[?lease=&force=1]` | Scan and connect now. Guarded by the repair lease (below) |
| HTTP | `POST /forget[?lease=&force=1]` | Close the link and stop reconnecting. Guarded by the repair lease |
| HTTP | `POST /scan?ms=` | Nearby BLE devices: `name`, `mac`, `rssi`, `isTarget`, `isBlocklisted` |
| HTTP | `GET /midi/tap` | The last 64 raw chunks the read port delivered, with counters |
| HTTP | `POST /midi/gatt[?refresh=1&mtu=&write=]` | Opens a GATT client of the app's own to the router and lists the services Android has cached for it (`services`, `hasMidiService`). `refresh=1` first drops that cache (the hidden `BluetoothGatt.refresh()`) so discovery reads the router again. `mtu` asks for that MTU; `write` sends those hex bytes, a BLE-MIDI packet, to the MIDI characteristic as a Write Command. A refresh or a write is guarded by the repair lease (`lease=`, `force=1`); a plain read is not. Follow a refresh with `/forget` and `/connect`. See `__docs/runbooks/piano-kiosk-midi.md` §4b |
| HTTP | `GET`, `POST /midi/send?hex=&repeat=&inMs=` | Write raw MIDI, SysEx included. `hex` may be the POST body. `inMs` sends that many ms from now on the device's clock |
| HTTP | `GET /doctor` | The piano doctor's latest check, the open incident, the rung being applied (`fixing`), the last fix's answer with `steps`, the repair `lease` (or null) and a `jamcorder` block `{up, clients, subscribed, mtu}` (below) |
| HTTP | `POST /doctor/check` | Check every layer now; answers as `GET /doctor` |
| HTTP | `POST /doctor/fix[?from=L1\|L1b\|L2\|L3\|L4&confirm=1&owner=]` | A person's fix: check, then apply the fix for the failed layer and wait for it (up to a few minutes). It takes the repair lease as `doctor-person` (or as `owner`), holds it for the run and releases it at the end. With no `from` the verdict picks the first rung and the run ends at `L3`. `from` runs the Bluetooth ladder from that rung even on a passing check; it is refused while the piano is off USB or the router is away. `from=L4` runs that rung alone and needs `confirm=1`, else `400 {"ok":false,"code":"confirm_required"}`. `409 {"ok":false,"code":"busy","lease":{…}}` when `owner` names another owner and someone holds the lease |
| HTTP | `POST /doctor/lease?owner=&ttlMs=&rung=` | Take or extend the repair lease. `owner` is `doctor-auto`, `doctor-person`, `backend-link` or `backend-speaker`. `ttlMs` is held to 1000..600000 (default 120000); `rung` is free text for the panel. A free, expired or own lease is taken or extended: `{"ok":true,"lease":{owner,rung,startedAt,expiresAt}}`. A `doctor-person` request pre-empts any other owner and adds `"preempted":"<old owner>"`. Anyone else is refused: `409 {"ok":false,"code":"busy","lease":{…held…}}` |
| HTTP | `POST /doctor/lease/release?owner=` | Release the lease if that owner holds it: `{"ok":true,"released":true\|false}` |
| HTTP | `GET /loopback`, `POST /loopback` | The echo check's rolling state; `POST` probes now and waits for the echo. With no open write port it answers at once: `sent: false`, `echoed: false`, `reason: write_port_closed` |
| HTTP | `POST /tone?note=&velocity=&ms=` | One audible note, then an echo probe. With no open write port: `ok: false`, `error: write_port_closed`, and no note |
| WS out | `note.on` `{note, velocity, t}`, `note.off` `{note, t}` | Live notes; `t` is the key event's epoch ms |
| WS in | `midi.raw` `{hex}` or `{bytes}`, optional `repeat` | Write raw MIDI to the instrument |
| WS out | `error` `{code, msg}` | `bad_hex`, `no_bytes`, `write_failed` |

The note frames are built by the same code as the old piano bridge's, and a test
compares them byte for byte with that bridge's output. `/status` carries `ble`,
`outVerified` and `midiWrite`; `/diagnostics` carries `midiIn` and `ble`. The
heartbeat carries `ble`, `bleUptimeS`, `bleReconnects`, `midiWriteOpen`,
`midiInOpen`, `outVerified`, `loopRttMs`, `loopMisses`, `linkVerdict` (`DOWN`,
`VERIFIED`, or `ZOMBIE` for a connected link the instrument does not answer) and
`doctorVerdict`. The echo probe runs with each doctor check. Each live note goes to
the capabilities that subscribed (the synth first) and then to the WebSocket.

Settings: `midi.targetMac`, `midi.targetName`, `midi.blocklistMacs`
(comma-separated), `midi.scanTimeoutMs` (15000), `midi.reconnectDelayMs` (3000),
`midi.enabled` (true), `midi.serviceUuid`. Changing any of them except the name
rebuilds the link. It offers the `midi` role to `bluetooth-controls`.
`doctor.jamcorderUrl` (empty) is the piano's MIDI router, for the doctor's first two
layers; empty skips them. `doctor.autoFix` (true): off, the doctor still checks and
logs, and fixes only when asked.

#### The piano doctor

The doctor runs in the background (every minute, from 20 s after a start) and on
request. It checks the layers between the piano and the page in order, each with its
own witness, and the first that fails is the verdict:

| # | Layer | Witness | Verdict when it fails |
|---|---|---|---|
| 1 | Router reachable | `GET <doctor.jamcorderUrl>/api/device-state/get` answers | `jamcorder-unreachable` |
| 2 | Piano on the router's USB | the router's `midiConverters.activeInputs` contains `usb` | `piano-off-usb` |
| 3 | Tablet linked | Android says CONNECTED, and the router has a client subscribed to its BLE MIDI characteristic | `ble-down`, or `ble-stale-cache` when the router lists at least one Bluetooth client and none is subscribed, or `ble-zombie` for any other missing client |
| 4 | Delivery | the piano echoes the probe note | `ble-unbonded` when the router sees a subscribed client and the tablet's bond with the router is gone, else `ble-zombie` |
| 5 | Page listening | the piano page, when it is in front, is subscribed and polled the bridge in the last 10 s | `page-deaf` |

All passing is `ok`. `GET /doctor` reports the router's counts as `jamcorder`: `up`, `clients` (all Bluetooth clients), `subscribed` (clients with a MIDI subscription) and `mtu` (the largest client MTU, -1 when there is none); a stale cache shows as `clients: 1`, `subscribed: 0`, `mtu: 23`. The router's client list cannot name the tablet: BLE privacy
gives the tablet a changing address, so layer 3 counts subscribed clients. The
router's uptime is read as seconds since it set its clock, which it does at boot.

Fixes, by verdict:

- `piano-off-usb`, `jamcorder-unreachable`: nothing automatic. The page shows "Turn
  the piano off and on again." or "The MIDI box is off or restarting. Wait a minute."
  The router is asked every 5 s for the first 30 minutes, so the time to return is
  measured; after that, every minute. The app never restarts the router: its restart
  is what knocks the piano off USB.
- `ble-down`, `ble-zombie`, `ble-stale-cache`, `ble-unbonded`: the Bluetooth ladder,
  `L1`, `L1b`, `L2`, `L3`, `L4`. L1 drops the MIDI device and connects again. L1b
  refreshes the tablet's cached GATT table (`/midi/gatt?refresh=1`), then forgets and
  connects as L1 does. L2 bounces the tablet's Bluetooth radio. L3 forgets the router
  in Android Bluetooth, scans, pairs again through `bluetooth-controls` (which presses
  the pairing dialog's Pair button through accessibility when
  `bluetooth.systemPairingDialog` is on) and connects. L4 clears the Bluetooth stack's
  own data with `DevicePolicyManager.clearApplicationUserData` on
  `com.android.bluetooth` (device owner, Android 9 or later), waits for the adapter to
  come back (turning it on if it does not), pairs the piano again and connects. L4
  removes every pairing, so the speaker's goes too; L4 does not pair the speaker, and
  the fix result carries `speakerNeedsPairing: true` when its bond is gone. An app that
  is not device owner fails L4 with `not device owner`. Each rung is judged by a full
  check; the ladder stops at the first that passes. The verdict picks the first rung:
  `ble-stale-cache` starts at L1b, `ble-unbonded` at L3, the rest at L1.
  - An automatic run (the doctor's own timer) holds `doctor-auto` and stops at L2.
    For `ble-unbonded` it does nothing and reports `needs-a-person` with "Tap Fix to
    pair the tablet with the piano again."
  - A person's run (`POST /doctor/fix`, or the page's `fixDoctor`) holds
    `doctor-person` and stops at L3. L4 runs only when a person names it with
    `confirm`.
- `page-deaf`: drop the page's subscription (its next poll subscribes again), then
  reload the page.

`fixing` is the rung being applied (`check`, `L1`, `L1b`, …, `page-resubscribe`, `page-reload`), or null. `lastFix` carries `steps`, one `{rung, fixed, ms, error}` for every rung of the run, and `speakerNeedsPairing` when L4 ran.

An automatic fix runs after two checks in a row with the same fixable verdict, then
again after 10 min, 30 min, 1 h, 2 h and every 4 h while the incident stays open. A
`ble-zombie` is fixed automatically only when the router says the piano is on USB:
with no router address, a missing echo may be a piano that is switched off.

#### The repair lease

One lease per tablet, held in memory, keeps the callers that repair the link from
fighting over the radio: the doctor's own automatic fixes, a person's fix, and the
backend's two ladders. It is `{owner, rung, startedAt, expiresAt}` or null; it expires
at `expiresAt` and is lost when the app restarts. `GET /doctor` shows it as `lease`.

While another owner holds it, the guarded routes refuse with
`409 {"ok":false,"code":"busy","lease":{…}}`: `POST /connect`, `POST /forget`,
`POST /midi/gatt` with `refresh=1` or `write=`, and, in `bluetooth-controls`,
`POST /bluetooth/power`, `/pair`, `/unpair`, `/connect` and `/disconnect`.
`bluetooth-controls` asks `midi-bridge` through the `RepairLeaseGate` service, so it
refuses only on a device that has `midi-bridge`. A caller passes `lease=<owner>` to
act under its own lease, or `force=1` to override another's (logged as `forced`). The
doctor's own Bluetooth rungs and the page's `bluetoothCommand` do not go through these
routes and are not guarded. With no lease held every route works as before, so a
caller that knows nothing of leases is not affected.

The doctor's automatic fix takes `doctor-auto` first and skips the cycle, without
counting an attempt, when another owner holds the lease. A person's fix pre-empts any
owner, and an automatic run that loses its lease stops before its next rung.

Log lines (log store, the device's `context.app`):

| Event | When | Fields |
|---|---|---|
| `piano.link.lease` | the lease changes hands or a guarded route is refused | `action` (`taken`, `extended`, `refused`, `preempted`, `released`, `expired`, `forced`), `owner` (the holder; for `preempted`, the owner that lost it), `rung`, `by` (who asked), and `route` for `refused` and `forced` on a guarded route |
| `piano.doctor.check` | a verdict change at once; the same verdict at most every 10 min; every check a person or a fix asked for | `verdict`, `source`, `jamcorderUp`, `pianoOnUsb`, `bleConnected`, `jamcorderSeesTablet`, `jamcorderClients`, `jamcorderSubscribed`, `jamcorderMtu`, `tabletBonded`, `echo` (`ok`, `timeout`, `not-sent`), `bytesInSinceLast` (MIDI since the last check, less the echoes of the tablet's own sends: the probe, and the control and program changes it wrote, such as the page's setup on load), `pageSubscribed`, `pageLastFrameAgoMs`, `jamcorderUptimeS`, `bleReconnects`, `bleUptimeS`, `wifiRssi`, `thermal`, `incidentId` |
| `piano.doctor.incident.opened` | a verdict leaves `ok` | `incidentId`, `verdict`, `previousVerdict`, `jamcorderUptimeS`, `bleUptimeS`, `bleReconnects`, `tabletUptimeMs`, `pianoOnUsbBefore` |
| `piano.doctor.fix.attempt`, `.result` | each rung | `incidentId`, `rung`, `before`, `after`, `fixed`, `ms`, `error`, `source` |
| `piano.doctor.manual` | something the doctor saw and did not cause | `incidentId`, `observed`: `piano on usb again` (`awayMs`), `jamcorder restart`, `pairing changed`, `tablet reboot` |
| `piano.doctor.incident.closed` | the verdict is `ok` again | `incidentId`, `verdict`, `lastVerdict`, `resolvedBy` (a rung, `manual: piano power`, or `self`), `durationMs`, `fixAttempts`, `presses` |
| `piano.maintenance.opened`, `.closed`, `.action` | the page's maintenance panel | `incidentId`, `verdict`, `action`, `state`, `tool`; `presses` counts the actions |

The piano page reaches the doctor through `window.dayside.piano` (see `kiosk.md`).

### `bluetooth-controls`

Bluetooth settings for a kiosk page: adapter state, discovery, pairing, connect
and disconnect. `bluetooth.mode` picks what it manages.

| Method | Path | Body | What it does |
|---|---|---|---|
| GET | `/bluetooth` | | Adapter, known devices, the pairing in progress, `lastError`, `capabilities` |
| POST | `/bluetooth/scan` | `{durationMs}` (1000 to 30000, default 12000) | Start discovery for that long |
| POST | `/bluetooth/scan/stop` | `{}` | Stop discovery |
| POST | `/bluetooth/pair`, `/bluetooth/unpair` | `{address}` | Bond with, or forget, a device |
| POST | `/bluetooth/connect`, `/bluetooth/disconnect` | `{address, profile}` | Use, or stop using, a device for a profile |
| POST | `/bluetooth/pairing` | `{address, accept, pin?}` | Answer the pairing request this app started |
| POST | `/bluetooth/power` | `{enabled}` | Turn the adapter on or off (role mode only) |

`power`, `pair`, `unpair`, `connect` and `disconnect` take `?lease=<owner>` and
`?force=1` and answer `409 {"ok":false,"code":"busy","lease":{…}}` while another owner
holds the repair lease (see the piano doctor, above).

Every action needs a JSON object body of 1 to 8192 bytes. An answer is
`{ok: true, accepted: true}` or `{ok: false, code, error}` with `code` one of
`invalid_request`, `action_rejected`, `action_failed`, `pairing_expired`,
`unsupported_device`, `unavailable`.

`bluetooth.mode: roles` (the piano) manages the links other capabilities own: the
profiles are `audio` (the speaker, from `audio-guard`) and `midi` (the instrument,
from `midi-bridge`). Connecting a device to a profile re-points that capability's
link; connecting the device already configured only nudges it. Every answer is
HTTP 200 with the result in the body. While a pairing the page started waits on
Android's own pairing dialog, the capability tells the lockdown (phase 3) not to
recall the kiosk over that dialog; `bluetooth.systemPairingDialog` (default false)
allows that route.

`bluetooth.mode: gamepad` (the Shield) manages HID game controllers: the one
profile is `input`, there is no `power` action, and `pair`, `unpair`, `connect`
and `disconnect` are refused with `unsupported_device` for any address that is not
a discovered gamepad or joystick. The HTTP status carries the result, as the old
audio-bridge API did: `200` for state, `202` for an accepted action, `400` for an
invalid request, `409` for a refused one. The backend's arcade Bluetooth adapter
reads both the status (`409`) and the body's `ok` and `code`. Unlike audio-bridge,
the request's `Content-Type` is not checked.

### `volume-keys`

Needs `accessibility`. The hardware volume keys become page input: each press and
release is sent on the WebSocket as

```json
{"type":"key","key":"KEYCODE_VOLUME_DOWN","action":"down","interactive":true,"ts":1800000000123}
```

(`interactive` is whether the panel is lit, `ts` epoch ms) and, with
`keys.consumeVolume` on, is kept from Android so the system volume does not move
under the page. Other keys pass through untouched. They are counted
(`otherKeysSeen` in `/status`). The event log omits key values.
With `keys.screenToggleEnabled` on, any volume key wakes a dark panel and two
volume-down presses within `keys.doublePressMs` sleep it, through `screen-power`;
on a build without it the attempt is logged as `screen-toggle-unavailable`.

The focused Portal page subscribes with `window.dayside.portal.subscribeVolume`
to receive `VolumeUp` and `VolumeDown` when the panel is lit (a held key repeats on the WebSocket only). Leave the volume keys out
of `webview.interceptKeys` on a device with this capability, or the page would hear
a key twice when `keys.consumeVolume` is off. While `lockdown`'s input lock is
active a volume key is consumed and goes nowhere.

| Setting | Type | Default | Meaning |
|---|---|---|---|
| `keys.consumeVolume` | boolean | true | Keep volume keys from Android. Set false to give hardware volume back |
| `keys.screenToggleEnabled` | boolean | false | Wake on any volume key, sleep on a double volume-down |
| `keys.doublePressMs` | integer | 450 | The double-press window; 150 to 2000, anything else is refused when set |

`POST /accessibility/silence-beep` removes, now, any other enabled accessibility
service whose component name contains `KeyEvent` (the vendor service that beeps on
volume keys). The same pass runs at each start and whenever the list of enabled
services changes. This app's own service is never removed.

Android can keep such a service connected after its entry has left the list, and it
then still beeps. So the guard also reads which services are bound, 5, 30 and 120
seconds after each start or removal, and on each request. When it finds a stale one it puts the entry
back for half a second and removes it again, which makes Android disconnect it. The
answer to the request then lists it under `disconnecting`. `/status` carries
`keysSeen`, `otherKeysSeen` and `displayOn`.

### `audio-guard`

Keeps the tablet's sound on the configured Bluetooth speaker: it connects the
speaker's A2DP link, watches the audio route and the media volume, and closes the
synth's output gate when sound would come out of the tablet's own speaker.

| Method | Path | What it does |
|---|---|---|
| GET, POST | `/speaker` | The speaker link's and the guard's state; `POST` connects now |
| POST | `/speaker/reconnect` | Drop and reconnect the speaker link |
| POST | `/speaker/bt-cycle?settleMs=` | Turn the Bluetooth adapter off and on (default settle 5000 ms). Answers at once; the cycle runs afterwards. `busy` while one is running |
| POST | `/audio-guard/bootstrap` | Disconnect the speaker, let the guard set the tablet speaker's volume to zero, reconnect |
| POST | `/audio-guard/override?ms=` | Hold the guard off for that long (default 60 seconds, at most 10 minutes) |
| POST | `/audio-guard/volume-check` | Check the speaker's volume now and raise it if it is too low (called by the page) |

A device that lists both `synth` and `audio-guard` must list `synth` first: the
guard asserts the synth's output gate when it starts. `audio-guard` declares
`startsAfter: [synth]` and the build refuses a device file with the other order.

It offers the `audio` role to `bluetooth-controls`. `/status` carries `speaker`;
the WebSocket `status` frame carries `speakerOk` and `speakerReason`.

`speaker.enabled` is this capability's coexistence switch (see `kiosk.md`,
"Coexistence switches"): false, neither the connector nor the guard exists and the
routes answer `no_a2dp`. The Bluetooth panel's disconnect and assign write
`speaker.connect` and leave the switch alone; with `speaker.connect` false the
guard still runs and the tablet's own speaker stays clamped.

### `hid-input`

Needs `accessibility`. A USB keyboard on the allowlist is read directly at its USB
endpoint. The focused, trusted Portal page subscribes with
`window.dayside.portal.subscribeKeyboard`. A decoded report has this shape

```json
{"type":"keyboard","action":"down","key":"a","code":"KeyA","location":0,"ctrlKey":false,"shiftKey":false,"altKey":false,"metaKey":false,"repeat":false,"ts":1800000000123}
```

Focus loss, navigation and an ordered input stop invalidate pending reports and
held-key repeats. A held key repeats after 450 ms, then every 50 ms, with
`repeat: true`. The USB permission dialog is confirmed through the accessibility
service, which is looked up each time a dialog is expected, so a service that
binds after the payload started is used. The dialog is confirmed only when its
window belongs to `com.android.systemui`, names this app's label (read from the
installed app) as a whole word, and mentions a USB device.

| Method | Path | What it does |
|---|---|---|
| GET | `/input` | Android's input devices and the attached USB devices |
| GET | `/usb-hid` | USB devices with `allowed` and `permission`, and the reader's state |
| POST | `/usb-hid/retry` | Close the keyboard and scan again |
| POST | `/usb-hid/config?vid=&pid=` | Add a vendor and product id to the allowlist |
| GET | `/hid/bluetooth`, `/hid/bluetooth/diag` | Bluetooth keyboard state and diagnostics |
| POST | `/hid/bluetooth/{scan, bond, scan-direct, gatt-direct, gatt, gatt-disconnect, connect-hid}` | The bonding and GATT experiments portal-keys carried, with `ms`, `address`, `transport` as query parameters |
| GET | `/hid/bluetooth/radio`, `/hid/bluetooth/radio/scan?ms=` | What the radio supports, and an LE scan (1 to 60 seconds) |

`/status` carries `usbHid` and `hidEvents`.

### `presence`

Reports every bonded Bluetooth device and whether it is connected, with how long
that state has held, to `presence.endpoint`: on each connection change and every
`presence.heartbeatMs` (used within 5 seconds to 10 minutes). It applies no rules
and no grace period; the backend does. The request carries `presence.token` in
the `X-Presence-Token` header when one is set. With `presence.endpoint` empty it
sends nothing, and `GET /log` shows `presence-not-configured` once per start.
`GET /presence` answers `lastResult`, `endpoint` and the last report.

### `mic-bridge`

For a page whose WebView cannot open the device's microphone. A WebSocket server
on `mic.port`, **bound to loopback only and with no token**, serves one
client at a time: a text frame `{"sampleRate":48000,"channels":1,"format":"pcm_s16le"}`,
then binary frames of 10 ms of PCM. Capture runs only while a client is connected.

Because there is no token, the WebSocket handshake is checked against the page
that is asking. A client is admitted when either holds:

- its `Origin` header has the same origin (scheme, host and port) as the device's
  `webview.startUrl`, which must be set; or
- it sends no `Origin` header, connects from loopback, and `mic.allowNoOrigin` is
  true.

Any other client is refused before it gets a socket. `mic.allowNoOrigin` defaults
to true while an app other than this one's kiosk hosts the page, for a host that
sends no `Origin`. Set it to false once the page runs in this app's kiosk. A page
that does send an `Origin` is admitted only by the first rule, so on a device
whose `webview.startUrl` is empty no web page can open the stream. The Shield's
start URL is compiled in, so its own page is admitted.

| Method | Path | Answer |
|---|---|---|
| GET | `/mic/status` | `running` (listening), `streaming` (frames are being sent), `clients`, `heldByOther`, `lastError`, `lastErrorDetail`, `port` |
| POST | `/mic/restart` | Rebuilds the stream server and the overlay window; `ok` and `running` are true once it is listening again |

`lastError` is null or one of three codes, with the text in `lastErrorDetail`:

| `lastError` | Meaning | Does `POST /mic/restart` help |
|---|---|---|
| `bind_failed` | The socket is not listening (the port is taken) | Only once the port is free |
| `capture_denied` | The permission is granted and capture would still not start; `heldByOther` is true | No. It stays through a restart and clears only when a capture starts |
| `permission_missing` | `RECORD_AUDIO` is not granted | No |

`capture_denied` is the nearest thing the app can observe to another process
holding the microphone, or to Android withholding it from a process it considers
in the background; whether a held microphone shows up that way on the Shield has
not been checked on hardware. A restart closes the connected client; `streaming`
turns true again when the page reconnects. Overlapping restarts run one after the
other.

Android 11 gives the microphone only to a service started while the app is
visible. The capability's shell half adds a 1x1 untouchable overlay window when
the process starts, which needs `SYSTEM_ALERT_WINDOW`, granted once with
`appops set <package> SYSTEM_ALERT_WINDOW allow`. The device file must list
`microphone` under `foregroundServiceTypes`.

### `lease-gate`

Polls `lease.endpoint` once a second (HTTPS only, bearer `lease.credential`) for
a lease on `lease.packageName` and expires it locally every 100 ms, so a lost
network closes the gate. The three settings are read when the payload starts.
Enforcement goes through the `PackageGate` that `lockdown` provides. `GET /lease`
answers `configured`, `ready`, `blocked`, `leaseBlocked`, `epoch`, `revision`,
`enforcement`, `packageHiding` (`supported` or `unsupported`) and
`packageHidingReason`. `enforcement` is `package-gate` where a closed package is
hidden (this app is device owner), `block-and-recall` where it is kept from the
front instead, and `unavailable` in a build without `lockdown`. A device without
the `android.software.device_admin` feature (the Shield) can never have a device
owner, so there `packageHiding` reads `unsupported` with that reason and the gate
blocks and recalls. The gate is ready only while the kiosk is locked: with
`lockdown.enabled` false the loop reports `ready:false` and treats the package as
blocked, and nothing keeps the package from the front.

## Differences from the old helpers

Behavior that changed in the port, for whoever switches a device over.

| Area | Old | New |
|---|---|---|
| Every route | No token (piano, audio-bridge) or `X-Portal-Token` (portal ops port); `Access-Control-Allow-Origin: *` | `X-Dayside-Token` on every request; no CORS headers |
| Ports | One port per helper | One control port per device, plus the lifeline |
| Methods | Most routes answered any method | Each route has its methods; another method is `405` |
| `GET /update` | Started an install (piano-bridge) | Reports the install's state; `POST /update` starts one |
| `/config` | One file of keys | `GET`, `POST`, `DELETE /settings`, typed, with new key names |
| A setting change | Rebuilt MIDI and the speaker together | Rebuilds only the link the setting belongs to |
| `POST /loopback`, `/tone` with the MIDI write port closed | `echoed: true`, and so "delivery verified" | `echoed: false` with `reason: write_port_closed`; `/tone` answers `ok: false` and plays nothing |
| `POST /reset` (L1 reconnect, L2 radio bounce, judged by the echo alone) | Reset Bluetooth when the piano was off the router's USB | Removed. `POST /doctor/fix` fixes the layer that failed and never touches Bluetooth for a piano off USB |
| Synth library in a debug APK | CMake's unoptimized `Debug` build | Optimized (`RelWithDebInfo`) in every variant |
| Portal Bluetooth diagnostics | `/bluetooth*` on the ops port, `/btdiag`, `/btscan` on the control port | `/hid/bluetooth*`, `/hid/bluetooth/radio`, `/hid/bluetooth/radio/scan` |
| Portal key events | WebSocket on the old control port | `key` messages on the control port's WebSocket |
| Portal keyboard events | Loopback WebSocket on its own port, no token | Document-bound `subscribeKeyboard` in the focused Portal kiosk |
| `GET /input` field `external` | Always a boolean | `null` on a system where the call is missing |
| Presence report field `version` | portal-keys' version name | This app's version name |
| Presence with no endpoint | Not logged | Logged once per start |
| Shield `/bluetooth` | No token; `Content-Type` checked | Token needed; `Content-Type` not checked |
| Shield microphone socket | Every interface, port 8765 | Loopback only on port 8765 at handover. The new listener stays disabled during coexistence. |
| Shield microphone health | Read from the system log over ADB | `GET /mic/status` |
| Shield lease loop | Its own app, device-protected storage, started before unlock | Inside this app, started with the payload; ordering kept under the payload directory |
| Shield lease acknowledgement with no package gate | Acknowledged the state the app enforced | While nothing provides a package gate the loop acknowledges `capabilityReady: false, blocked: true`, whatever the lease says |
| Shield `/bluetooth/<unknown action>` | `400` with `code: invalid_request` | `404 unknown_route`: only the named actions are routes |
| Shield `/bluetooth` response headers | `Cache-Control: no-store` | No cache header |
| Shield `/bluetooth` before the controller exists | No such answer | `200` with `ok: false, code: unavailable` (not `409`) until the capability has started |
| Shield `GET /mic/status` fields | The control API contract's `running`, `streaming`, `clients`, `heldByOther`, `lastError` | Adds `port` and `lastErrorDetail`; `lastError` is a code (`bind_failed`, `capture_denied`, `permission_missing`) and `capture_denied` survives a restart |
| Shield microphone socket clients | Any client that could reach the port | The handshake's `Origin` must match `webview.startUrl`; a client with no `Origin` is admitted from loopback while `mic.allowNoOrigin` is true |
| Portal keyboard subscription | A socket with an initial ready frame | A page subscription with an unsubscribe callback |
| Portal keyboard events' audience | The clients of the keyboard socket | Only the subscribed, focused kiosk page |
| Portal non-volume keys | Each one written to the event log (`hid-pass`) | Counted (`otherKeysSeen`), never logged |
| Portal `keys.doublePressMs`, `presence.heartbeatMs` out of range | Refused by the old config route | Refused when set, with `400 invalid_setting` (150 to 2000 ms; 5 s to 10 min) |
| Portal accessibility service config | Events `typeWindowsChanged` and `typeWindowStateChanged`; flags `flagRequestFilterKeyEvents`, `flagRetrieveInteractiveWindows` | Declares `typeWindowStateChanged` only; flags `flagDefault`, `flagReportViewIds`, `flagRetrieveInteractiveWindows`; adds `canRequestTouchExplorationMode` (the piano's set). Key filtering and further event types are switched on at run time for a capability that registers for them. See the note below |
| Portal Control Center dismissal | portal-keys closed the swipe-up panel when a `typeWindowsChanged` event showed it, whenever `blockControlCenter` was on | `lockdown` does the same while `lockdown.dismissControlCenter` is on, except during an unlock window. Not run on the Portal in this app |
| Portal input lock (`PUT /lockdown`, `X-Lockdown-Token`) | Its own token and route on the old control port | `POST /lockdown/input` behind the device token; the same ordered commands |
| Shield lease enforcement | Hiding the package (never possible on the Shield) | The package is kept from the front by the lockdown watcher, and `POST /launch` refuses it |
| Portal USB permission dialog | Confirmed when the dialog named "Portal Keys", in a system UI or package installer window | Confirmed when it names this app's own label as a whole word, in a system UI window only |
| `midi.targetName` default | One instrument's Bluetooth name, compiled in | Empty; the device file supplies it |
| MIDI and speaker connector settings | The values the connector was built with | Read from the settings at each use |
| `GET /midi/send` | Hex from the query only | The same handler as `POST`: a hex body is read too |
| Synth engine lifetime | Created and released by the piano-bridge service | Created by a ContentProvider when the process starts and never released; it ends with the process |
| Synth engine failed to load | Not reported | `/status` and `/diagnostics` read `engine: load_failed` with `engineError` |
| Role `assign` (bluetooth-controls giving a device the MIDI or the audio role) | One config write | One settings write of three keys (address, name, enabled): all three are stored or none is |
| `POST /update` | Installed what the URL returned; the dialog was tapped whenever auto-confirm was on | Refuses another package or a lower `versionCode`; optional `sha256`; the dialog is tapped only for a verified `sha256`; `GET /update` leaves `awaiting_confirmation` after 90 s |
| A setting with a fixed set of values or a range | Checked where it was used, or not at all | Checked when set; see Settings |
| WebSocket sends | On the thread that produced the frame | Queued per client; a client that stops reading is disconnected after 512 queued frames |

On the accessibility config: `typeWindowsChanged` is absent from the declared
config on purpose. The service is shared by every device, and the hub adds event
types at run time (`addEventListener`) for a capability that needs them. `lockdown`
asks for `typeWindowsChanged` only while `lockdown.dismissControlCenter` is on,
which is the Portal's device default.
`flagReportViewIds` and `canRequestTouchExplorationMode` come from the piano's
service and are not used on the Portal; touch exploration is requested by nothing.

The backend's arcade Bluetooth service reaches a device whose
`content_control.provider` is `dayside-android` on its control port, through the
same REST client as the other kiosk calls, and sends the device token as
`X-Dayside-Token` (`DaysideAndroidBluetoothAdapter`, chosen in
`__app_modules/games/arcade/server/composition/arcadeBluetooth.mjs`). The device
still opts in with a `bluetooth_bridge` block; a `url` in it is ignored. A device on another provider that names a
`bluetooth_bridge.url` is reached at that URL (audio-bridge's own port, no token).
See
[RetroArch integration](../integrations/retroarch.md) for the error mapping.

## Lifeline

Served by the shell on `control.lifelinePort`.

| Method | Path | Result |
|--------|------|--------|
| GET | `/` or `/status` | Shell `port`, `versionCode`, `device`, and the payload status |
| GET | `/payload` | Payload status: `current`, `previous`, `active`, `activeVersion`, `starting`, `available`, `baked`, `shellStamp`, `bootsThisPayload`, `lastFailed`, `lastError` |
| POST | `/payload?url=<jar-url>&sha256=<64 hex>` | Fetch the jar, verify it, activate it; falls back if it fails to start |
| POST | `/payload/rollback` | Go back to the previous payload |
| POST | `/restart` | Stop and start the current payload in place |
| POST | `/settings/reset` | Stop the payload, delete every stored settings override and its backup, start the payload again (the baked one when none is current) |
| POST | `/update?url=<apk-url>&sha256=<64 hex>` | Install a new shell APK with no payload: the same checks as the control API's `POST /update` (the `sha256` is required here; this app's package; a `versionCode` at or above the installed one). `200 {state: installing \| awaiting_confirmation, bytes, sha256Verified}`: installing as device owner, which needs no tap. `400` for a missing or malformed `sha256`, `409` for a refused APK or an update already running, `502` when the download failed, `504` when it timed out. As device owner the app is replaced at once and the answer can be lost with the old process: read `versionCode` from `/status` afterwards |
| POST | `/owner/release` | Where this app is device owner: set the owner hold, clear the persistent home preference and the lock-task packages, enable the status bar, and ask the kiosk Activity to leave lock task. Needs no payload. `409 not_device_owner` elsewhere; `500 release_incomplete` with what failed |
| GET | `/log` | The tail of the shell's log, as plain text |

Swap, rollback, restart and settings reset are accepted and then run in the background. An
accepted request answers `200` with `{"ok":true,"result":"accepted: ..."}`; check
`/payload` afterwards for the outcome. When the loader cannot do what was asked,
the answer is `409` with `{"ok":false,"error":"<reason>"}` and nothing is queued:
a rollback with no previous payload, a restart with no current payload, or a swap
whose `sha256` is not 64 hex characters.

`available` lists payload jars only. The lifeline reads sockets with a 5 second
timeout. The shell log is kept in the app's private storage and is read through
`GET /log`.

Lifeline errors are `{"ok":false,"error":"<text>"}`:

| Status | When |
|--------|------|
| 400 | A swap without both `url` and `sha256` |
| 401 | Missing or wrong token |
| 404 | Unknown path |
| 405 | Rollback, restart, settings reset or owner release with a method other than POST |
| 409 | The loader refused the action; `error` holds the reason |
| 500 | The route threw |
| 503 | The payload loader is not ready yet |

The lifeline has no route that runs commands. It is kept small on purpose.

`POST /settings/reset` is the way out when a stored setting keeps the payload from
starting. It removes all overrides, secrets included (`presence.token`,
`lease.credential`), so those have to be set again afterwards,
and every coexistence switch goes back to the device file's value. It does not
switch lockdown off on a device built with `lockdown.required: true`, and it does
not remove an owner hold.

A device with `control.bind: none` (the phone) has no lifeline.

A shell component that Android binds or creates while a payload is still inside
`start()` (the kiosk Activity with launch-on-boot, the accessibility service on a
first install) is forwarded to that payload as well as to the active one, so it is
not lost until the next restart. The shell does not
read settings; it deletes one file, whose path it shares with the payload through
`PayloadState` in `shell-api`. A payload built from this revision therefore needs
a shell built from this revision or later.

### When a kiosk is dark or unreachable

Try these in order. `dd` is the fleet CLI for the device (next section).

1. **Does the lifeline answer?** `dd lifeline status`.
   - Read the payload's `active`, `current`, `previous`, `baked`, `lastError` and
     `recoveryReason` fields. A cleanup timeout or failed cleanup with no active
     payload fences this process: same-process rollback and restart return
     `refused: process recovery required`. Stop the application process and start
     its service again (the keep-alive broadcast in step 3); the shell extracts the
     installed APK's baked payload and clears the old rollback pointer. Check
     `active == current == baked` and `previous: null` afterwards.
   - For an ordinary payload failure with a known previous payload:
     `dd lifeline rollback`, then `dd lifeline restart`.
   - The payload cannot start with the stored settings: `dd lifeline reset-settings`.
     This deletes every stored override and its backup; secrets
     (`presence.token`, `lease.credential`) must be set again
     afterwards. Lockdown stays enforced on a device built with
     `lockdown.required: true`.
   - `dd lifeline log | tail -40` says what the shell did last.
2. **The lifeline answers and the screen is held by lockdown.**
   - `dd lockdown unlock 30` (control port). It relocks by itself.
   - This app is device owner and the payload is broken: `dd lifeline owner-release`.
     The shell clears the home preference, the lock-task list and the status-bar
     policy, and leaves lock task, with no payload involved.
3. **Nothing answers on either port.**
   - Is the device on the network at all? Check the router's client list. The
     Portal drops off the network with its display off unless this app holds its
     locks; a dark Portal that does not answer may only need its screen touched.
   - ADB, where it is still up (`adb connect {device-address}:5555`):
     `adb -s <serial> shell am broadcast -n <package>/dev.daysidestation.dayside.shell.BootReceiver -a dev.daysidestation.dayside.KEEPALIVE`
     starts the shell service without starting an Activity. Then go to 1.
   - ADB over WiFi does **not** survive a reboot on the Portal. After a reboot
     there the lifeline and the app's own `POST /update` are the only remote ways
     in.
4. **Someone at the device, nothing else works.** Power-cycle it.

## The fleet CLI

`tools/cli/dayside-device.cli.mjs` talks to any device by name. It reads the device's
address and token from `{private-tokens-file}` (`$DAYSIDE_ANDROID_TOKENS`, or
the legacy `$DAYSIDE_BASE_PATH/data/household/auth/dayside-android.yml`) and the
ports from the device file. To read it from Infisical, run it through the wrapper:
`__platforms/android/tools/private-from-infisical.sh node tools/cli/dayside-device.cli.mjs <device> ...`
(with `DAYSIDE_SKIP_KEYSTORE=1` when no build follows).

`node tools/cli/dayside-device.cli.mjs help` prints every command. `dd` below stands
for `node tools/cli/dayside-device.cli.mjs <device>`.

| Command | Route |
|---|---|
| `dd status`, `dd capabilities`, `dd info` | `GET /status`, `/capabilities`, `/debug/info` |
| `dd settings`, `dd settings get <key>`, `dd settings set <key> <value>`, `dd settings reset <key>` | `GET`, `POST`, `DELETE /settings` |
| `dd payload`, `dd payload push <url> <sha256>`, `dd payload rollback` | `GET /payload`, `POST /payload`, `POST /payload/rollback` |
| `dd update`, `dd update <apk-url> [sha256]` | `GET /update`, `POST /update` |
| `dd lifeline [status\|rollback\|restart\|reset-settings\|owner-release\|log]` | The lifeline port |
| `dd lifeline update <apk-url> <sha256>` | The lifeline's `POST /update` |
| `dd kiosk` | `GET /kiosk/status` |
| `dd load <url> [--no-wait]` (alias `url`), `dd load-start`, `dd reload` | `POST /kiosk/load`, `/kiosk/load-start`, `/kiosk/reload` |
| `dd foreground`, `dd renderer-reset`, `dd restart` | `POST /kiosk/foreground`, `/kiosk/renderer/reset`, `/kiosk/restart` |
| `dd overlay text [message]`, `dd overlay url [<url>] [--gravity top\|bottom]`, `dd overlay clear` | `POST /kiosk/overlay` |
| `dd screen on\|off`, `dd brightness <0-255>`, `dd reboot` | `POST /screen`, `/screen/brightness`, `/device/reboot` |
| `dd volume [get] [--stream n]`, `dd volume set <0-100> [--stream n]` | `GET /volume`, `POST /volume` |
| `dd speak [--locale tag] <text>` (alias `tts`), `dd sound <url> [--loop] [--stream n]`, `dd sound stop` | `POST /speak`, `POST /sound` |
| `dd launch <package> [activity]`, `dd launch --intent <uri>` | `POST /launch` |
| `dd lockdown`, `dd lockdown lock`, `dd lockdown unlock [minutes]` (aliases `lock`, `unlock`) | `GET /lockdown`, `POST /lockdown/lock`, `/lockdown/unlock` |
| `dd lockdown input lock [--revision n] [--for minutes]`, `dd lockdown input release [--revision n]` | `POST /lockdown/input` |
| `dd lockdown home on\|off` | `POST /lockdown/home` |
| `dd owner`, `dd owner release`, `dd owner resume` | `GET /device-owner`, `POST /device-owner/release`, `/device-owner/resume` |
| `dd owner wifi`, `dd owner wifi <ssid> --psk-file <path>` | `GET /device-owner/wifi`, `POST /device-owner/wifi` (the password is read from the file, never from the command line) |
| `dd lockdown owner transfer <package/receiver>` | `POST /lockdown/owner/transfer` |
| `dd shot [file]` | `GET /debug/screenshot`; writes the PNG and prints its path |
| `dd eval [--timeout ms] <js>`, `dd eval-file <path>` | `POST /debug/eval`; prints the result |
| `dd html [file]` | `GET /debug/html` |
| `dd fps [ms] [--min n]`, `dd jank [minFps]` | `GET /debug/fps` |
| `dd exec [--timeout ms] <command>` | `POST /debug/exec`; prints the output |
| `dd logcat [lines] [filter]` | `GET /debug/logcat` |
| `dd get <path> [key=value ...]`, `dd post <path> [key=value ...] ['{json}']` | Any route on the control port |

`get` and `post` reach every route on the control port, for the routes that have
no named command. Each `key=value` becomes a query parameter, and an argument
that starts with `{` is sent as the JSON body. For example
`post /speaker/bt-cycle settleMs=5000`, `post /bluetooth/scan '{"durationMs":5000}'`
and `get /mic/status`.

`settings set` sends the value as the text that was typed. The device coerces it
to the setting's declared type, so `true` sets a boolean setting to true and sets a
string setting to the text `true`.

Exit codes: 0 for success; 1 for a non-2xx status (a lifeline `409` included), for
an answer with `ok: false`, and for `fps --min` below its minimum. `jank` wakes the
screen, samples the live page for a second and exits 0 at or above its threshold
(20 by default), 1 below it, and 2 when there is no reading (display off, no
page, device unreachable). `exec` exits with the remote command's own code, and
124 when the command timed out. `shot` refuses anything that is not a PNG and
writes nothing then. `logcat` adds a line on stderr when the text holds this app's
lines only.

The token is sent as a header. It is never in a URL, and every line the CLI
prints, errors included, has it removed.

What the CLI cannot do: OS-level globals that only ADB's shell user may change
(`settings put global ...`), since `exec` runs as the app.

### The acceptance runner

`node tools/cli/dayside-acceptance.cli.mjs <device> [options]` runs the roadmap's
per-device acceptance list over the control API and prints one line per check:
`PASS` or `FAIL` with what it saw, `MANUAL` with what a person has to do and what
to look for, `SKIP` with the option the check needs. It exits 1 when any line is
`FAIL`, and when an `--only` entry selects no check of the device. `--list`
prints the checks (each gated one with its flag) and contacts nothing.

**A plain run only reads.** With no flags every request is a GET, plus one
read-only LogsQL query with `--log-store`. The wrong-token probe in `core.auth`
is a GET too; the control port and the lifeline answer 401 before any route and
neither logs nor rate-limits a refusal. Everything that changes the device needs
a flag, and its SKIP line says what the flag would do:

| Flag | Checks it runs, and what they do to the device |
|---|---|
| `--active` | `kiosk.reload`, `kiosk.load-async` (loads the start URL), `kiosk.origin-guard` (asks for a foreign URL; refused when the guard works, the start URL is loaded back if not), `kiosk.foreground`, `kiosk.renderer-reset`, `kiosk.overlay` (a message for a moment), `screen.sleep-wake` (off about two seconds, then back as it was found), `screen.brightness` (with `--brightness`), `volume.read-write` (writes the level it read), `launch.absent` (refused), `debug.eval` (`6*7` in the page), `debug.exec` (`id`, refused while exec is off), `midi.loopback` (a probe note to the instrument) |
| `--restart` | `crash.restart`: restarts the payload; MIDI, synth, page and mic drop for a few seconds |
| `--launch <package>` | `launch.app`: opens that app, then brings the kiosk back |
| `--kill` | `crash.kill`: turns `debug.execEnabled` on, kills the app's process, waits for it to come back, and puts the setting back to the value it had |
| `--bad-payload-url` with `--bad-payload-sha256`, or `--serve-bad-payload <addr:port>` | `payload.bad`: pushes a file that is not a payload; expects the previous payload active and the lifeline answering throughout. `--serve-bad-payload` listens on that one address only |
| `--reboot` | `reboot.survives`: `POST /device/reboot`, or asks for a power-cycle where the device has no reboot |

The read-only checks: `core.*` (including `core.clock`, which fails above 60 s
of skew between the device's `nowMs` and this machine), `routes.inventory`,
`settings.resolved` (keys only, never values), `lifeline.status`,
`payload.status`, `kiosk.status`, `lockdown.status`, `debug.screenshot`,
`debug.html`, `debug.fps` (`--fps-baseline`), `debug.logcat`, `debug.log`, each
helper's status (a coexistence switch counts as handed over only when `GET
/status` reports it `active`; the check fails when `/status` cannot be read), and
`logstore.events` (`--log-store <url>`, `--log-window`).

A check that changes something puts it back in a `finally`, and an interrupt
(Ctrl-C) puts back whatever is pending before exiting with 130.

The host comes from `--host`, else the device's entry in the private tokens file;
there is no default, and an `--host` that differs from the file says so on the
first line. The token comes from that file only, travels as the header, and is
filtered out of every printed line. A tokens file that is not valid YAML is
reported by line number only: the parser's own message quotes the file.

Tests run it against a fake control server
(`cli/acceptance.test.mjs`), including tests that keep its route tables in step
with the routes the core and capability sources register.

## Build requirements

JDK 17, the Android SDK with platform 35 and build-tools 34.0.0, and, for a device that
lists `synth`, NDK 26.1.10909125, CMake 3.22.1 and the vendored sfizz tree. The build is
the Android Gradle Plugin 8.7.3 on Gradle 8.9, compileSdk 35, Java 11 bytecode. Each device's
`minSdk` and `targetSdk` stay in its device file. Kotlin and Jetpack Compose are only in
the modules that have a Compose screen, so the kiosk APKs carry neither. Commands and
versions are in the [build README](../../../__platforms/android/README.md#build).

## Checking a build

`node __platforms/android/tools/verify-build.mjs <device>` compares a built
APK with its device file: package, SDK levels, version code, the exact permission
set (a permission declared as `uses-permission-sdk-23` or with a `maxSdkVersion`
must be stated that way in the capability's file), the declared activities,
aliases, services, receivers and providers (exactly those of the base shell, of
the listed capabilities' shell halves, and the HOME alias the generated manifest
adds to a build that lists `lockdown`), each component's `exported` flag and the
permission that guards it against a table in `tools/verify-lib.mjs`, that the
HOME filter exists only on the disabled alias, that a lockdown build's kiosk
Activity is not resizable, and that the baked payload holds the entry
classes of the listed capabilities and no others. It also compares the sha256 of
the payload baked into the APK with the `.sha256` file the payload build wrote,
and fails when the APK holds a different payload than the one just built, or when
that file is missing. Its last line says what kind of build it checked. It also checks that the shell
service's foreground service types are exactly the device file's, and that a
capability with native code ships a library for every ABI of the device. For a
device that lists `synth` it reads the synth library out of the APK for each ABI
and fails unless it holds the JNI exports of the APK's engine class, was built
with sfizz, has the size of an optimized, stripped build, and names no path on
the build machine. It exits 1 on any difference.

Two base permissions are expected only of a kiosk (a device that lists `lockdown`,
or `webview-host` with a control bind other than `none`):
`REQUEST_INSTALL_PACKAGES` and `WRITE_SECURE_SETTINGS`. They come from the
generated device manifest of such a build and are absent from the phone's APK;
the verifier fails a phone APK that has either.

`./gradlew build` also reads each device's merged manifest back
(`:shell:check<Device>MergedManifest`) and fails when a HOME filter sits anywhere
but on a disabled alias declared after its target.

With `--legacy` it also compares the APK's permissions with what the old helper
app for that device declared, using
`__platforms/android/tools/legacy-permissions.yml`: every addition and
removal must be recorded there with its reason. That file is the permission
ledger: per device, the old app's list, `added` (permission and reason) and
`dropped`. The check is new = old + added - dropped, and it passes for all three
devices; each addition (the kiosk's page microphone and camera, the overlay
grant, `QUERY_ALL_PACKAGES`, `WRITE_SETTINGS` and the shared core features) is
listed there with its reason.

### The device around the app: `setup:`

A factory reset loses things the app cannot set for itself. A device file may list them
under `setup:`, and `cli/device-setup.mjs` checks them or puts them back over ADB:

| Key | What it states |
|---|---|
| `home`, `accessibility`, `batteryExempt` | `true`: our app is the home app, its accessibility service is on, it is exempt from battery saving |
| `permissions` | Permissions the app must hold |
| `settings` | Android settings by space: `global`, `secure`, `system` |
| `appops` | Per package, an operation and its mode, for example a system app that may not play sounds |
| `disabledPackages`, `keepPackages` | The maker's apps that are off, and those that must stay on |
| `bluetooth` | Devices that must be paired, by `name` |
| `byHand` | Steps only a person can do; printed with every check |

```sh
node __platforms/android/cli/device-setup.mjs <device> check   # changes nothing; exits 1 on a difference
node __platforms/android/cli/device-setup.mjs <device> apply   # puts back what differs, then checks again
```

It runs by itself in two places. `verify-build.mjs` refuses a malformed block, and checks the
device when it is connected; a device that differs is reported and does not fail the build.
`enroll.mjs <device> first`, which follows every fresh install, applies it. Restart the device
once after an `apply` that changed something: some settings are read only when an app starts.

A package is switched off with `disable-user`, never removed. One that owns the device's
accounts is refused, because Android can delete the accounts with it.

## Not covered by JVM tests

The build's tests run on the JVM against `android.jar`, whose classes do nothing
there: a `Handler` never runs what is posted to it, a `HandlerThread` has no
looper, and there is no Bluetooth adapter, MIDI service, audio service or window
manager. Each capability has a test that starts it for real over a fake context
(`FakeContext` in `core-testing`, which records receiver registrations and answers
`getSystemService`) and checks that `stop()` gives back what `start()` took. How
much that shows differs by capability:

| Capability | What the JVM test starts and sees released | What it cannot see |
|---|---|---|
| `mic-bridge` | The stream socket bound and freed; overlapping restarts; a microphone opened late or held at stop (with a fake `AudioRecord`) | The overlay window, and capture from a real microphone |
| `volume-keys` | The key filter added to and removed from the accessibility hub; the filter's decisions; the beep guard's decisions over a fake accessibility manager | The beep guard's content observer, Android dropping a stale binding, real key events |
| `hid-input` | Both broadcast receivers registered and unregistered | USB reads, the permission dialog on screen, Bluetooth |
| `lease-gate` | The loop over a fake platform: blocked at start, wake lock held and released, nothing running after stop | The real wake lock, the HTTPS request, a real package gate |
| `webview-host` | The event subscription and the offer of the session to the Activity | Everything past the Activity completing the attach: the WebView, its detach on stop, the network callback |
| `audio-guard` | The connector and guard built and dropped, the guard's volume receiver registered and unregistered, the bt-cycle thread ended | The connector's own receivers and profile proxy, which it sets up on a Handler thread |
| `presence` | The reporter built and dropped; the HTTP report with its token header | Its receiver and profile proxies, which need a Bluetooth adapter |
| `media-service` | The worker thread and the `media` port taken and given back; browse, resolve and progress decisions over a fake backend | The Media3 player and session, audio focus, the media notification, every car and headset |
| `quick-input` | The upload thread and the `inputs` port taken and given back; an upload of a file dropped in an inbox over a fake backend; every answer of the intake for each kind | The recorder and the microphone, the text screen, the camera app and the decoding and scaling of a photo, the file provider, the network callback (the fake context has no connectivity service) |
| `notifications` | The `links` port; a post and a cancel over a context with no notification service, which do nothing and do not throw | A notification on a screen, its channels, the permission dialog, a tap |
| `midi-bridge` | The link built and dropped; the force-reset thread ended | The connector, which needs the MIDI service |
| `lockdown` | The watcher's timer, the focus subscription, the accessibility event listener and the touch observer taken and given back; a tick with no watcher recalling through a fake kiosk window; unlock, relock and the stored state; the PIN flow; the package gate; the input lock | Every Android call: window samples, the accessibility start, HOME resolution, device-policy calls, the status-bar shield, the Control Center swipe |
| `screen-power` | The screen receiver registered and unregistered, the note-bus wake and its worker thread; which screen-off path is chosen | The wake locks, `lockNow`, the accessibility lock action, what the display does |
| `volume` | The routes over fake streams | `AudioManager` |
| `app-launcher` | The whole decision over a fake resolver: what is refused is never started, lockdown is told before a start | `PackageManager` resolution, `Intent.parseUri`, the start itself |
| `debug-tools` | Every route over a scripted page and fake engines: gating, validation, timeouts, caps, what is logged; a real shell for exec; the generated page scripts run in Node against a stand-in window; the context taken at start and the engines released at stop | `evaluateJavascript` in a real WebView, the bitmap capture, `TextToSpeech`, `MediaPlayer`, `logcat` on a device and the `READ_LOGS` check |

These classes have no behavioral test on the JVM and were not restructured to get
one. They are the on-device acceptance list:

- `MidiLink` and `BleMidiConnector`: scan, connect, reconnect after a drop, the
  retry timer, the force-reset ladder against a real radio.
- `A2dpConnector`: connect, reconnect, the sweep, its receivers on its own thread.
- `AudioGuardHost`: the audio device callback, the guard's reconcile on its thread.
- `SynthHost` and the native engine: presets, the output gate, the stream reopening.
- `RoleBluetoothPort` and `GamepadBluetoothPort`: pairing, the pairing dialog, scans.
- `KioskSession` past the attach: the WebView, page load recovery, overlays.
- `OwnUpdateConfirmation` and `UsbPermissionAutomator` against the real dialogs
  (their rules are tested; the tap is not).
- `lockdown`: that a recall takes on each device, the HOME role, immersive mode,
  the status-bar strip, lock task and the owner policy, the PIN prompt, the
  Control Center dismissal.
- `screen-power`: screen off by `lockNow` and by the accessibility lock action,
  screen on by wake lock on each device, the `screen` event on the Portal.
- `app-launcher`: resolving and starting a real app, an `intent:` URI as Android
  parses it, and the launch being seen in front.
- `debug-tools`: `Speaker` and `SoundPlayer` (no JVM test at all), the screenshot
  of each device's page, eval and the frame counter in each device's WebView,
  the log scope with and without `READ_LOGS`, and exec as the app's uid.
- The fleet CLI against a device: its request building and answer handling are
  tested with a fake `fetch`; no command has been sent to hardware.

What the JVM tests of the review fixes do not show, and a device has to:

- `PackageManager.setComponentEnabledSetting` on the HOME alias, and that a
  disabled alias is not offered as a home app on each device's Android version.
  The build and the verifier check the manifest; the device's own answer is the
  runbook's check.
- Every `DevicePolicyManager` call. The owner policy, its release and the
  transfer are tested against a recording stand-in. `transferOwnership` has not
  run on the Portal's firmware in either direction.
- The lifeline's owner release: its order and reporting are tested; the calls it
  makes are not.
- Which devices' WebViews report document-start injection, and so which get the
  page bridge at all.
- The order in which a WebView reports a navigation's start and a new document's
  first bridge call. The token rule tolerates either order by design; that the
  page's own token keeps working through a navigation is a device check.
- That `shouldOverrideUrlLoading` and `onPageStarted` are called for every
  main-frame navigation a page can cause (a form post, a server redirect, a
  script). The policy is tested; the callbacks are Android's.
- The kiosk Activity's retry of a controller that threw. Its delays are tested;
  the Activity is not.
- The fixed-delay watcher timer, the keyguard read, and what the accessibility
  window list holds in split screen. The decision is tested with window lists
  written by hand.
- The coexistence switches against the real hardware and the real old helpers:
  that a part released here can be taken there, and the reverse.

## Known limits

- Installing a build that lists `lockdown` adds a second home-app candidate to the
  device. Whether Android then asks which home app to use has not been checked on
  any device; it must be, before such a build is installed on a kiosk in use.
- With `lockdown.enabled` false (every device file today) the Shield's lease is
  not enforced: the gate is not ready, as it was not with the old lease app.
- A package the gate has closed is only kept from the front. It is still running.
- The exit gesture's wrong-PIN count is kept in memory and starts again when the
  payload restarts.
- `POST /debug/exec` kills a command's own process at its timeout. A child that
  process started and that outlives it is not followed.
- `GET /debug/screenshot` may show a video surface, WebGL content or another app's
  window as black or not at all.
- `POST /sound` checks the URL it is given. A redirect that URL answers with is
  followed by the player and is not checked again.
- `POST /debug/eval` runs with the page's own authority: it can read anything the
  page can. It is behind the device token like every route; treat the token
  accordingly.
- **Only a debug build exists.** Every APK is debuggable and signed with the
  Android debug key; no release signing is configured. Accepted, with this
  consequence: where ADB is enabled, `run-as <package>` reads the app's private
  storage, which holds the controller verifiers and the stored settings, secret ones
  included. ADB is enabled on these devices by design, so ADB access to a device
  can replace its trust state. `verify-build.mjs` prints the build type it checked.
- Unchecked on hardware: whether the overlay window is up early enough for the
  Shield to grant the microphone at boot, what a held microphone looks like to the
  app, and which page code consumed the Portal's old keyboard socket.
- Legacy shells require a one-time upgrade before local enrollment.
- Device defaults are validated when the payload starts, and by a JVM test per
  device in the build (`:payload:test<Device>DebugUnitTest`).
- A force-stopped app stays stopped until it is opened or the device reboots.
- Loading the payload with `DexClassLoader` can only be proven on a device, and
  that check is not part of the automated build.
- A shell reinstall is detected by `versionCode` only.
- A start that misses its deadline leaves its thread behind until that start
  returns; the payload is stopped when it does.
- When a request is refused with its body unread (a `413`, or a `401` with a body
  over 64 KiB), the connection is closed, and a client still sending may see a
  reset instead of the status.

## Local provisioning

Install the migrated shell once. Use an authorized local ADB connection to open
the system-permission-protected entry screen. Replace PACKAGE with the app id.

```sh
adb shell am start -n PACKAGE/dev.daysidestation.dayside.shell.ProvisionActivity
```

Enter credentials directly on the device. Keep them out of intents, device YAML,
scripts and logs. Pair replaces the current credential. Forget removes local
access. Revoke at the server as well, especially for lost or offline devices.

* Before migrating a phone, put the literal public HTTPS origin in the shell build
  defaults under `backend.baseUrl` (fallback `webview.startUrl`). Ensure live settings
  resolve to the same origin. Install the migrated shell and payload together.
  HTTP, a changed host or port, and redirects cannot carry the credential. Push
  uses WSS on that host and port. Verify the origin displayed during pairing.
  A move to another host requires a new shell pin and fresh provisioning. Legacy
  payloads receive no credential. Rotation on the same host needs no rebuild.
* For a phone (`control.bind: none`), bind the verified owner on the server and
  enter the issued phone credential. The shell stores it in app-private preferences
  excluded from backups. Use a release build and a dedicated emulator identity for tests.
* For a station, set a literal public HTTPS `webview.startUrl` in the device defaults
  before building. Use a household hostname with no untrusted services
  on other ports because cookies span ports. Check the displayed origin and enter
  a fresh single-use claim for this device id. The shell enrolls a new P-256 key
  in Android Keystore and refreshes its session every two minutes. Reload the kiosk
  after pairing. If redemption consumed the claim but local enrollment failed,
  rotate the claim and pair again. Neither pairing nor renewal requires a restart.
* A station reached over ADB needs no claim and nobody at the screen:
  [`pair-screens`](../iam/shared-screens.md#pair-screens-you-reach-over-adb-or-ssh) uses the
  DUMP-protected `PairControl` receiver, and only the public key leaves the device.

Map that host to the enrolled household. The trusted proxy must preserve Host and set the HTTPS protocol.
The server verifies the Secure, HttpOnly, SameSite=Strict `__Host-dayside_station`
cookie on each scoped API request. A session lasts at most five minutes and
server revocation takes precedence over the cookie's lifetime.

Issue separate `room.view` resource grants for the station. A resource of type
`app` with id `piano` permits the Piano display settings. On the installation household it also
permits reading and switching the station's own display and releasing its
screen override. Set the Piano screensaver device id to the station id.
The WebView must send same-origin Fetch Metadata on GET power requests. Registered app ids
permit the corresponding `/api/v1/screens/<station>/apps/<app>` identity
projection before the browser mounts an app. Party Games also provides a
shared catalog without member profiles or host controls. A resource of type `screen` with the station id publishes that
installation screen's layout, resolution and theme. Review the entire layout
for private widget parameters before granting it. Private actions, camera
feeds, data sources and embedded app APIs require separate authority. Use a
person session on the browser host for private controls.
