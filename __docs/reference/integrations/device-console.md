# Device Console

The Admin app provides a server-proxied control surface for every registered
device whose `content_control.provider` is `dayside-android` (the
DaysideStation Android app):

```text
/admin/household/devices/{deviceId}/console
```

Open a device from **Admin → Household → Devices**, then select **Kiosk
Console**. The link is absent for devices using other content providers.

## Capabilities

The console reads the device's status, displays a current PNG screenshot,
lists the app's settings, and groups operations for:

- screen power, brightness, foregrounding, and page navigation;
- kiosk locking and maintenance mode;
- releasing and resuming device-owner policy;
- app restart and device reboot;
- music-stream volume, text-to-speech, and overlay messages;
- launching a validated Android package;
- on a managed tablet, unlocking one game or video for one household member
  and ending it ([Sessions](#sessions)).

`GET /status` carries `provider` and `capabilities.actions`, the actions that
device has; the console shows only those controls, and leaves out a panel with
none. The adapter reads the build's `GET /capabilities` route list and offers an
action only when its route is there. On a native-home device (one that answers
`GET /home`, the tablet) it also leaves out the web kiosk's page actions
(`foreground`, `load-start-url`, `load-url`, `refresh`, `reset-webview`,
`overlay-message`, `drill-kiosk-loss`): the web kiosk runs behind the home there, so they change
nothing on the screen. A build that does not list its routes gets every action.

### The kiosk-loss drill (`drill-kiosk-loss`)

An API-only action (no button): the device removes its own kiosk window, as the
system does, so its relaunch watchdog can be proven without USB debugging (see the
Android kiosk reference). It is idle-only: before sending it, the service asks the
device's idle rule (`checkDeviceIdle`) and refuses unless nobody could be using it.
The piano tablet's rule is the one `piano-kiosk-idle.sh` applies, read from the log
store (`__app_modules/learning/piano/server/composition/kiosk-idle-check.mjs`): no
`game.mount` without a later `game.unmount` in the last 2 h, and no human-driven
`context.app:piano-kiosk` event in the last 5 min. Every other device has no rule
and is refused. Refusals: `409 DRILL_REFUSED_GAME_ON_SCREEN`,
`409 DRILL_REFUSED_CHILD_ACTIVE`, `409 DRILL_NO_IDLE_RULE`, and
`503 DRILL_IDLE_UNKNOWN` when the rule cannot be read (it fails closed). The device
then applies its own checks (`409 DAYSIDE_ANDROID_CONFLICT` with its word).

### The piano power drill (`drill-piano-power`)

An API-only action (no button) that the server runs itself; nothing is sent to the
device. The piano bridge supervisor cuts the piano's smart plug for 90 s and turns it
back on, so the piano really drops off the MIDI adapter's USB and really boots again.
The tablet's piano doctor then meets a real power-on with nobody at the switch. 90 s is
longer than the doctor's minute between checks, so it sees the piano gone and back.
Nothing else is held or silenced: the doctor and the ladders do what they do for a
real power-on.

It is idle-only, by the same rule as the kiosk-loss drill. It is also refused when the
piano is switched off at its own switch (the plug cannot switch it on:
`409 DRILL_PIANO_OFF`), when its power cannot be read (`503 DRILL_POWER_UNKNOWN`),
while a drill or a ladder repair is running, or the tablet sees the piano in use (keys since the doctor's last check, a take playing), mid-repair, not reading `ok`, or cannot be asked (`409 DRILL_BUSY`); while it runs, the ladders stand aside, and where there is no
supervisor or plug, or for any device but the piano's (`409 DRILL_UNAVAILABLE`). The
answer comes at once with `{ drillId, offMs }`; the cycle runs on. Log lines:
`piano.drill.power.started` and `piano.drill.power.result` (with the `drillId`), or
`piano.drill.power.refused`. A plug that does not come back on logs
`piano.link.instrument-unpowered` and pages, as the ladder's own plug rung does.

### Native-home devices

- **Lock tile.** The tile reads the home's lock (`GET /home`) instead of the web
  kiosk's: Locked, Open for <name>, <name>'s session (with its title, minutes
  left and whether a parent is with them), Not locked, or Lock off. The detail
  says "lock not confirmed" when the lock task has not been confirmed, and
  "lock failed: …" when it could not be applied.
- **Foreground.** "Dayside Station · <screen>" (Home, Kid space, Phone screens), or
  "RetroArch (a game)", or "Not Dayside Station (screen off or another app)".
- **Lock now** (`home-lock`, `POST /home/lock`) closes a parent's open tablet,
  as the padlock does. There is no remote unlock: only the parent code on the
  tablet opens it, and a child's session is ended from the Session panel. The
  old Lock kiosk, Unlock kiosk and Maintenance buttons belong to the lockdown
  capability, which the tablet does not have, so they are not shown.
- **Screenshot.** The capture is of whichever Dayside Station screen is in front (the
  home, the kid space, the phone screens), taken from that window. When a game
  or another app is in front, the console says so instead of showing a stale
  or blank picture.

## Brightness and music volume fields

Both are intents under the settle rule (`shared/contracts/intent/settle.mjs`, hook
`useSettledNumber`). A status read never overwrites an unsaved edit. After Apply the field
holds the applied value until a read that started after the command was accepted is within
2 of it; after 15 s, or a fresh differing read 4 s or more after accept, the field shows the
actual with "<device>'s brightness didn't change" for 4 s. Music volume seeds from
`summary.volume` when a provider reports one (the current adapter does not); otherwise the
field is empty and says "unknown", and Set does nothing until a number is typed.

Both fields send through the device's one newest-wins serializer
(`shared/contracts/intent/serialize.mjs`), each field its own waiting slot: one command in flight
for the tablet; an Apply made meanwhile replaces only that field's Apply still waiting (the other
field's waits its turn, in tap order), and one that waited over 5 s for its turn is dropped with "<device>'s brightness didn't change: Too slow to
send; try again". A refused command's words carry its reason the same way.

## Admin API

All endpoints are beneath:

```text
/api/v1/admin/household/devices/{deviceId}/console
```

| Method | Path | Behavior |
| --- | --- | --- |
| `GET` | `/status` | Normalized summary plus full non-secret device information |
| `GET` | `/screenshot` | Uncached `image/png` with `X-Captured-At` |
| `GET` | `/settings` | Typed settings with `editable` and `sensitive` metadata |
| `POST` | `/actions/{action}` | Validated semantic operation |
| `PUT` | `/settings/{key}` | Apply one setting using `{ "value": ... }` |
| `GET` | `/session` | The session player's state (see [Sessions](#sessions)) |
| `POST` | `/session` | Start a session: one experience for one household member |
| `POST` | `/session/end` | End the session now |

The browser submits only a registered device ID and semantic operation. The
backend resolves the device address, control port and `auth_ref` from current
household configuration for every request, and sends the call to
`DaysideAndroidRemoteAdministrationAdapter`.

## Behavior

- **Actions.** `maintenance-enable` unlocks the kiosk for a fixed window,
  after which the app relocks itself; `maintenance-disable` locks it.
- **Status.** The app reports Android version, orientation, resolution, IP
  address and storage. The Wi-Fi name is not readable without the location
  permission, so the Network tile reads "Connected" when there is an address
  and no name.
- **Settings.** The list shows the app's own setting keys, which are dotted
  (for example `webview.startUrl`). The app declares a type for each one
  (`STRING`, `BOOLEAN` or `INTEGER`) and rejects unknown keys and wrong types
  itself, so a listed setting is editable; the backend checks only that the
  key is listed and the value has the declared type. An integer is edited as
  a number with no range limit. A few are listed and never editable from the
  console, because changing them widens what the device will do or who may
  drive it: every `debug.*`, `control.*` and `lockdown.*` setting
  (`lockdown.required` among them, which the device itself never accepts), and
  `webview.bridgeOrigins` and `webview.startUrl`. A write to one is refused
  before it reaches the device. Credential-like keys stay masked and read-only.
- **Owner policy.** `owner-release` (`POST /device-owner/release`) undoes the
  owner policy of every capability that applies it (lock task, the persistent
  HOME, restrictions) and holds it released; `owner-resume`
  (`POST /device-owner/resume`) clears the hold and applies it again. Neither
  takes parameters, and neither gives up device ownership, which is done over
  USB only. A device that is not owner answers 409 (`not_device_owner`); one
  where a step failed answers 500 with what failed.
- **Restart and reboot.** The app answers and then goes away, and the
  connection can drop first. For `restart-app` and `reboot`, a drop or timeout
  after the request went out is reported as sent; a connection that was never
  made is still an error. When the device cannot reboot itself, the message
  carries the device's reason (for example "device owner required").
- **When the kiosk cannot act.** A device that is in the wrong state for a
  command answers 409, and the console shows why in plain words
  (`DAYSIDE_ANDROID_CONFLICT`: "the kiosk window is not open", "the kiosk is
  not in front", "a game (RetroArch) is in front", "no Dayside Station screen is in
  front", "an update is already running"). A device that answered and
  then failed on a page or download gives `DAYSIDE_ANDROID_DEPENDENCY_FAILED`
  (502) or `DAYSIDE_ANDROID_DEVICE_TIMEOUT` (504), which are different from
  the device itself not answering.
- **Home alias.** Turning the app's HOME alias on or off
  (`POST /lockdown/home`) is not offered here. It changes which app the
  device's home button opens, and is done from the device's command line tool.
- **Errors.** Gateway failures carry `DAYSIDE_ANDROID_*` codes
  (`_TIMEOUT` 504, `_UNREACHABLE` / `_AUTH_REJECTED` / `_COMMAND_REJECTED` /
  `_INVALID_RESPONSE` 502, `_CONFIGURATION_ERROR` 503, `_UNSUPPORTED` 501).

## Sessions

A managed tablet (the `tablet`) is locked by default. A parent starts a
session: one experience (a game or a video) for one household member from this console, and
ends it on demand. There is no login and no user picker on the tablet; the
session carries who it is for. A cast from the Library app is not a session: it
plays on the tablet's web screen like on any kiosk.

### Console panel

The **Session** panel sits above the screenshot. It reads `GET /session` when
the console opens and every 15 s while the page is visible. A device whose app
has no session player answers `DAYSIDE_ANDROID_UNSUPPORTED` (501) and the panel
is left out, so it shows only for builds that have one.

The panel is about sessions only; the tablet's lock is the console's Lock tile.

- **No session.** The badge reads No session. When no session is running and the device
  session snapshot (`GET /api/v1/device/{deviceId}/session`) says the screen is
  playing, it reads "Playing <title> (cast)" instead.
- **Start session.** Pick the member (the household's `family_member` users, with their
  photos), Game or Video, the item, a duration (15 min, 30 min, 1 h, 2 h) and an
  optional reason shown on the tablet, then **Start session**. Games come from the
  emulator library (`GET /api/v1/emulator/library`, the tablet's Games tab
  source), so `ref` is the game id it uses. Videos come from the content search
  (`ContentCombobox`), so `ref` is a content id such as `plex:266151`.
- **Running.** "For <name> · <title> · <time> left" with the member's
  photo and a countdown taken from `remainingMs`; when it reaches zero the panel
  reads again. **End now** asks for confirmation first.

### Admin routes

`POST /session` takes `{ for, experience: { kind, ref, title }, durationMs,
reason }`. The backend (`DeviceRemoteAdministrationService`):

- refuses any other field, `rev` included: the backend assigns it;
- requires `for` to be a user in `household/household.yml` (read on every
  start; an unreadable roster refuses the start);
- requires `kind` `game` (a game id) or `video` (a `<source>:<id>` content id);
  `title` defaults to `ref`;
- bounds `durationMs` to whole milliseconds from 1 to 240 minutes;
- limits `reason` to 200 characters.

A refused start answers 400 `INVALID_REMOTE_DEVICE_INPUT` with the reason.
`POST /session/end` takes no body. Each start and end gets a new `rev`: epoch
milliseconds, always above the last one the backend gave out. The backend logs
`device.session.started` and `device.session.ended` with the device, `for`,
`kind` and `ref` (and `device.session.start.failed` / `.end.failed`).

### Device contract

This is the single source of truth for the session routes on the Dayside Station
Android app's LAN control API (token-checked with `X-Dayside-Token`, like
every other route). `DaysideAndroidRemoteAdministrationAdapter` calls them.

| Method | Route | Body | Answer |
| --- | --- | --- | --- |
| `GET` | `/session` | none | `{ ok, active, session? }` |
| `POST` | `/session` | `{ rev, for, experience: { kind, ref, title }, durationMs, reason }` | `{ ok, session }` |
| `POST` | `/session/end` | `{ rev }` | `{ ok }` |

`session` is `{ rev, for, experience: { kind, ref, title }, durationMs,
remainingMs, startedAt, reason }`.

- `rev` is a number that only grows. The device ignores a start whose `rev` is
  not newer than the last end, so a late start never reopens an ended session.
- `for` is a household user id (the kids are `family_member` users).
- `kind` is `game` or `video`. For `game`, `ref` is the emulator library's game
  id; for `video`, a content id (`plex:266151`).
- The device times the session and ends it itself when the time runs out.
- A build without these routes answers 404 `unknown_route`; the adapter reports
  that as `DAYSIDE_ANDROID_UNSUPPORTED` with the reason "no session player on
  this build". A refusal (4xx, `ok: false`) is `DAYSIDE_ANDROID_COMMAND_REJECTED`.

## Safety boundaries

- The per-device token stays server-side, is sent only as a request header,
  and is never logged.
- URL loads accept only absolute HTTP(S) URLs. App launches accept Android
  package names, not intents. Unknown action parameters, including a client
  supplied host, intent, or debug option, are rejected.
- Screenshots are never cached. Failed refreshes invalidate the displayed image
  so an old screen is not presented as current.
- JavaScript injection, raw commands, shell access, log retrieval, file/APK
  management, and credential editing are outside this surface.
- Live automated verification is read-only. Commands that affect a physical
  device require an operator to use the console.

Device configuration is described in
[ADB integration](./adb.md#the-dayside-android-provider). The in-page
JavaScript bridge (`window.dayside`, wrapped by `frontend/src/lib/kioskBridge.js`)
is separate; the console uses the app's LAN control API and does not depend on
the bridge being present in the loaded page.
