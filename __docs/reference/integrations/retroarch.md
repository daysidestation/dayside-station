# RetroArch Integration

RetroArch provides emulated game console support on Android devices. DaysideStation treats it as a content source that can be browsed, searched, and launched, either by the kiosk on the device itself or by the server over ADB.

---

## How It Fits

```
TV App Menu → "Games" → Console List → Game Grid → Launch
    ↓
MenuStack dispatches { launch: { contentId } }
    ↓
LaunchCard: is the page in a kiosk that can start apps?
    ├─ yes → GET /api/v1/launch/intent/<contentId>  →  the kiosk starts the intent
    └─ no  → POST /api/v1/launch  →  LaunchService  →  AdbLauncher
                                                          ↓
adb shell am start -n com.retroarch.aarch64/...RetroActivityFuture
    --es ROM /path/to/rom  --es LIBRETRO /path/to/core.so
```

## Architecture

| Layer | Component | Purpose |
|-------|-----------|---------|
| Domain | `LaunchableItem` | Entity extending `Item` with `launchIntent`, `deviceConstraint`, `console` |
| Port | `IDeviceLauncher` | Interface for device-specific launch execution |
| Port | `ISyncSource` | Interface for syncing content catalogs |
| Adapter | `RetroArchAdapter` | `IContentSource` — browse consoles/games, search |
| Port | `IDeviceFileSource` | Read-only `list(path)` / `read(path)` of files on a device |
| Adapter | `RetroArchSyncAdapter` | `ISyncSource` — read playlists, saves and thumbnails through `IDeviceFileSource` |
| Adapter | `XploreFileSource`, `DaysideAndroidFileSource` | `IDeviceFileSource` providers, picked by `file_server.provider` |
| Adapter | `DeviceFileThumbnailSource` | Thumbnail proxy source over `IDeviceFileSource` |
| Adapter | `AdbLauncher` | `IDeviceLauncher` — execute ADB am start |
| Application | `LaunchService` | Orchestrates content resolution + device launch |
| Application | `SyncService` | Orchestrates catalog sync for registered sources |
| API | `POST /api/v1/launch` | Launch over ADB |
| API | `GET /api/v1/launch/intent/<contentId>` | The intent, for a kiosk that starts it itself |
| API | `POST /api/v1/sync/:source` | Trigger sync |
| API | `GET /api/v1/sync/:source/status` | Check sync status |

## Configuration

**File:** `data/household/gaming/games.yml`, read as `configService.getHouseholdAppConfig(null, 'games')` (the path is registered in `shared/contracts/householdConfig.mjs`). The same file holds the play schedule and the arcade session rules.

```yaml
source:                   # paths on the device; who serves them is devices.yml `file_server`
  playlists_path: /storage/emulated/0/RetroArch/playlists
  thumbnails_path: /storage/emulated/0/RetroArch/thumbnails
  saves_path: /storage/emulated/0/RetroArch/saves   # optional; this is the default

launch:
  package: com.retroarch.aarch64
  activity: com.retroarch.browser.retroactivity.RetroActivityFuture
  device_constraint: android   # A note on each title; nothing checks it
  cores_path: /data/data/com.retroarch.aarch64/cores   # for a `core` without a leading slash; this is the default

consoles:
  n64:
    label: Nintendo 64
    core: /data/local/tmp/mupen64plus_next_gles3_libretro_android.so
    menuStyle: arcade
  snes:
    label: Super Nintendo
    core: /data/local/tmp/snes9x_libretro_android.so
    menuStyle: arcade
  # ... additional consoles
```

## File server

The sync and the thumbnail proxy (`GET /api/v1/proxy/retroarch/thumbnail/*`)
read RetroArch's files from the device's own storage. The device that holds
them has a `file_server` block in `household/hardware/devices.yml`, and its
`provider` decides who serves the files. Neither consumer knows which one
answers: both depend on the `IDeviceFileSource` port
(`#apps/devices/ports/IDeviceFileSource.mjs`), built from that block by
`__backend/src/5_composition/modules/deviceFileSource.mjs`. The first device
with a `file_server` block is used.

| `provider` | Served by | Needs |
|---|---|---|
| `dayside-android` | the DaysideStation Android app's control API (`GET /files/list`, `GET /files/read`) | the device's `content_control` on `dayside-android`, or `host` / `port` / `auth_ref` in `file_server` |
| `xplore` | the X-plore file manager's WiFi server (`?cmd=list`, `?cmd=file`) | `host`, `port` |

On the Android app, `file_server` takes the control address, port and
`auth_ref` from `content_control`, so the block is one line:

```yaml
devices:
  {device-id}:
    content_control:
      provider: dayside-android
      host: {device-address}
      port: {control-port}
      auth_ref: dayside-android   # token from the household auth file, entry {device-id}
    file_server:
      provider: dayside-android
```

`host`, `port` and `auth_ref` may also be set in `file_server` itself; each
overrides the `content_control` value. The token is the `{device-id}` entry of
household auth `auth_ref` (`getHouseholdAuth('dayside-android')`, loaded from
Infisical; see `__docs/reference/core/configuration.md`), the same source as
every other dayside-android capability, and it is sent only as the
`X-Dayside-Token` header. A `token:` written in devices.yml is ignored with a
warning. The app answers `403 outside_roots` for a path outside the
directories it shares, `404 not_found` and `413 too_large`; the RetroArch
playlists, saves and thumbnails directories have to be inside its roots.

X-plore:

```yaml
    file_server:
      provider: xplore
      host: {device-address}
      port: {xplore-port}
```

## Content ID Scheme

- **Console:** `retroarch:{consoleId}` (e.g., `retroarch:n64`)
- **Game:** `retroarch:{consoleId}/{gameId}` (e.g., `retroarch:n64/mario-kart-64`)

## What a game says of itself

A game is of format `game` and kind `game`, never a video, and is known by its id alone (`isGameId` in
`shared/contracts/media/itemFormat.mjs`): no player draws it, and a screen asked to play one says
it cannot show it. It is started through the launch flow below. Its metadata is the same from the item, the
console's list and search:

| Field | Value |
|---|---|
| `runtimes` | `[native]`: RetroArch on a device. `[native, library]`: the web library has it too |
| `library` | with a web copy only: `{ system, gameId, saves }`, its system and game id there and whether progress can be saved from the web player |

```json
{ "type": "game", "mediaKind": "game", "console": "gb",
  "runtimes": ["native", "library"], "library": { "system": "gb", "gameId": "sample-game", "saves": true } }
```

The web copy is found by the `catalog_id` of a game in the web library's manifests: see
[arcade consoles](../gaming/arcade-consoles.md#the-same-game-in-the-household-catalog-catalog_id).
`GET /api/v1/info/...` answers carry these fields; list answers leave item metadata out.

## Sync Process

The sync reads RetroArch's files through the device file server (see
[File server](#file-server)):

1. `POST /api/v1/sync/retroarch` triggers `RetroArchSyncAdapter.sync()`
2. Adapter lists `source.playlists_path` and reads each `.lpl` playlist
3. Playlists are parsed — each entry maps to a console via its `core_path`
4. Save files in `source.saves_path` give each game's `lastPlayed` (newest save
   per ROM name; non-fatal if the directory cannot be listed)
5. Each game's box art under `source.thumbnails_path` is read for its aspect
   ratio (`thumbRatio`; non-fatal per game)
6. Results are written to `data/household/gaming/retroarch/catalog.yml`
7. Existing overrides (custom titles, hidden flags) are preserved

## Launch Flow

1. User selects a game in the TV menu
2. `LaunchCard` fires `POST /api/v1/launch` with `contentId` and `targetDeviceId`. In our Android app it asks
   `GET /api/v1/launch/intent/<contentId>?device=<id>` instead and starts the intent itself. Both say where the
   page runs (`X-Dayside-Device`)
3. `LaunchService` resolves the content via `RetroArchAdapter.getItem()`
4. `LaunchService` asks whether the game may start: supervision, play hours, then the launch gate
   ([Before a game starts](../gaming/arcade-game-sessions.md#before-a-game-starts))
5. `LaunchService` checks that the device can be launched on
6. `AdbLauncher` builds an ADB `am start` command with the `launchIntent`
7. ADB sends the intent to the Android device, launching RetroArch with the ROM

A refusal is 409 with `OUTSIDE_SCHEDULE`, `SCHEDULE_UNREADABLE`, `PLAY_TIME_NEEDED` (no paid game time) or
`NOT_ELIGIBLE`. `LaunchCard` treats it as final and does not try the other path. Just before the hand-off the server
prepares the game's [RetroArch override file](../gaming/retroarch-game-overrides.md); a failure there is logged and
does not stop the launch.

## ADB Launch Safety

The `AdbLauncher` uses array-form `execFile` (not string `exec`) to prevent shell injection. Intent parameters that contain a shell metacharacter (``; | & ` $ { } < > \``) are refused, and the values are quoted for the Android shell.

## TV Menu Setup

The Games menu entry in `content/lists/menus/tvapp.yml`:

```yaml
- input: retroarch
  action: List
  label: Games
```

## Troubleshooting

**Games menu shows empty:** Sync hasn't run yet. Trigger with `POST /api/v1/sync/retroarch`. Requires the device's file server to answer (the Dayside Station Android app, or X-plore for `provider: xplore`). A device without a `file_server` block, or one whose provider is unknown or lacks an address, registers no RetroArch sync and no thumbnail proxy; the backend logs `deviceFileSource.*` at startup.

**Launch fails with `DEVICE_NOT_CAPABLE` ("Target device does not support launch"):** `household/hardware/devices.yml` has no `content_control.fallback` with `provider: adb` and a `host` for that device.

**Launch fails with `NO_TARGET_DEVICE`:** The menu named no device. Open it on the device's own screen, or give the item a `targetDeviceId`.

**Launch fails with "ADB launch failed":** Check ADB connectivity to the device ([ADB](./adb.md)).

**A game is listed but cannot be started:** `launch.package`, `launch.activity` or the console's `core` is missing. The backend logs `retroarch.config.invalid` with the field.

## Controllers screen (Bluetooth gamepads in kiosk mode)

One screen manages the TV's Bluetooth gamepads end to end from the remote, without
Android Settings (which the kiosk's lockdown will not let you reach). It opens two ways:

- **Home menu → Controllers** — a menu item with `input: app:controllers`,
  `action: Open` in `content/lists/menus/tvapp.yml` (app id `controllers` in
  `frontend/src/lib/appRegistry.js`).
- **Games → Controllers** — move Up from the top row of games, then Select. Back
  returns to the same game selection.

Code: `__app_modules/games/emulator/browser/controllers/` (`ControllerManager.jsx`
view, `useBluetoothManager.js` poller, `controllerFlows.js` lifecycle,
`controllerModel.js` pure reads). It never overlays RetroArch.

**What it shows.** Every game controller with its OBSERVED state — Connected,
Paired · not connected, Pairing…, Found · not paired, or Paired · link status unknown
(the bridge cannot see the HID link right now; never guessed). Remotes and
keyboards are listed view-only and can never be forgotten from here.

**Live input.** A right-hand panel shows every controller the browser sees
(`navigator.getGamepads()`, the TV remote excluded) as *Player N* with a pad
diagram whose buttons and sticks light while held, plus "I'm here!" and what was
pressed (named by position — "right face button" — since 8BitDo and Xbox pads
print A in different places). A connected row's lamp lights too, but only when
exactly one connected row carries that pad's name: the browser exposes no
Bluetooth address, so two identical pads are told apart by the panel, not the
rows. "Ready to play" ends with "press any button to check". Controllers only
light up here; the remote drives the screen. The screen host's `GamepadAdapter`
turns pad buttons into ActionBus actions *before* any key exists (L1/R2/Select →
`escape`, which dismisses the overlay or reloads the page), so the screen claims
`navigate`/`select`/`escape` on the bus while it is up; its synthetic keys
(`__gamepadSynthetic`) and Android's own A → OK / B → Back fallbacks (a key within
250 ms of a pad button going down) are swallowed. The guard is edge-based, never
"a button is held", so a pad lying on a button cannot lock out the remote. Mice,
keyboards and other HID receivers Chromium lists as gamepads (the Shield shows a
"wireless 2.4G Mouse" at slot 0) are skipped, and a phantom twin (one pad
enumerated at two indices, pressing in lockstep) is hidden after its first
mirrored press — a same-name pad ever pressed on its own stays. Code:
`liveInput.js`, `useGamepadActivity.js`, `PadDiagram.jsx`.

**What it does.** Each action is a checklist that only ticks on observed state,
never on an accepted request:

| Action | Steps |
|---|---|
| **Fix** (paired pad) | Reconnect → if no answer in 12 s: Forget → pairing mode + search → Pair → Connect |
| **Re-pair** | Forget → pairing mode + search → Pair → Connect (from scratch) |
| **Connect** / **Disconnect** | the one link change |
| **Forget** | asks first ("Keep it" is focused) |
| **Find new controllers** → **Pair** | Pair → Connect |

Re-pairing does NOT depend on discovery: after Forget, the bridge still lists the
pad, and Android pairs a known Classic pad by address as soon as it is in pairing
mode, so the flow pages it every few seconds for up to 2 minutes while showing the
pairing-mode steps. Discovery is only the fallback for a pad the bridge no longer
lists (keeping it running across Android's ~12 s inquiry; a pad is matched by
address, or by name when exactly one unpaired pad of that name appears — an 8BitDo
in another mode comes back under a new address). On the Shield, discovery needs the
audio-bridge build whose service has the `location` type
([why](./audio-bridge.md#gamepad-recovery-control-api)). An older build has every scan refused; **Find new controllers** then
says so, and only pads the TV already knows can be (re)paired. Unpaired
non-controllers a search turns up (neighbours' TVs, nameless beacons) are not
listed.
A legacy **PIN** prompt is answered on screen (with a "Use 0000" shortcut). A
**confirm-code** prompt cannot be answered by a sideloaded app (`capabilities.confirm`
is false without `BLUETOOTH_PRIVILEGED`), so the flow declines it and says so
immediately rather than waiting out the 60 s window; a pad that pairs "Just Works"
when the TV starts the pairing (8BitDo in Android mode) never asks.

**Configuration** on the fleet device in `household/hardware/devices.yml`:

```yaml
bluetooth_bridge:
  url: http://<device-host>:8766
  pairing:                 # optional; words shown during the search step
    mode: Android mode
    steps:
      - "..."
    troubleshoot: "..."    # shown when a flow fails
```

The browser uses its `fleet:` identity (set by the screen from
`websocket.guardrails.device`) to call `GET /api/v1/arcade-bluetooth/:deviceId`;
JSON POST actions below that path are `scan`, `scan/stop`, `pair`, `unpair`,
`connect`, `disconnect`, and `pairing`. The status response carries `guide` when
`pairing` is configured. Only the server's registered bridge origin is used; a
device without `bluetooth_bridge` returns an explicit 503. The route must be listed
in the v1 `routeMap` (`__backend/src/4_api/v1/routers/api.mjs`) — registering it in
`v1Routers` alone 404s. Existing garage BlueZ pairing stays separate.

**On a device running the DaysideStation Android kiosk app**
(`content_control.provider: dayside-android`) the same `/bluetooth` routes are
served by the kiosk app itself, on the device's control port and behind the
control API token. There is no second port and no `url`:

```yaml
content_control:
  provider: dayside-android
  host: {device-address}
  port: {control-port}
  auth_ref: dayside-android     # token from the household auth file, per device id
bluetooth_bridge:                # still the opt-in; a `url` here is ignored
  pairing:
    steps:
      - "..."
```

The browser calls the same `/api/v1/arcade-bluetooth/:deviceId` paths, and the
screen behaves the same. The backend picks the adapter per device:
`AudioBridgeBluetoothAdapter` for a device that names a `bluetooth_bridge.url`,
`DaysideAndroidBluetoothAdapter` for a `dayside-android` device. A house can
hold both. What differs on the Android kiosk app:

| From the device | Answer to the browser |
|---|---|
| success, HTTP 409, or a body `code: action_rejected` | as with the audio-bridge: 200/202, or 409 `bridge_rejected` |
| HTTP 401 (token missing or wrong) | 502 `auth_rejected` |
| HTTP 405 or 501 (the app does not have that action in gamepad mode) | 501 `unsupported` |
| timeout / unreachable | 504 `timeout` / 502 `unreachable` |

The token is sent only as the `X-Dayside-Token` header. Nothing the device
says in a refusal is returned or logged, since it can quote a pairing PIN. A
`dayside-android` device with no `bluetooth_bridge` block, no control address
or no token entry answers 503 (`arcade.bluetooth.unconfigured`). `power` is not
an action this screen sends on either kind of device.

The rest of this section is about the audio-bridge app.
Installation needs the original APK signing key and Bluetooth discovery permissions.
Do not uninstall a working audio-bridge to work around a signing mismatch. Do not
replace/restart it during a game or microphone call. The native API and setup are in
[Audio bridge](./audio-bridge.md#gamepad-recovery-control-api).
