# Linux devices

Builds one package for a Linux machine that shows a screen or has hardware attached, such as a gym box or a Bluetooth speaker hub. A screen is optional. Features run as native services. There is no container on the device.

The target is Ubuntu 24.04 or Linux Mint 22 on a 64-bit Intel or AMD machine, with Python 3.12, and Node 18 when a chosen part runs on it. A different release of either needs a change to `runtime` in `package.mjs`, and a new build.

## What is in the package

| Part | Comes from |
| --- | --- |
| Feature code and services | The owner's `linux/<module>/` folder |
| Node and Python libraries, with their compiled parts | The package. Versions and hashes are pinned |
| The full-screen window, [Dayside terminal](terminal/README.md) | The package, with its own pinned Electron |
| Drivers, Bluetooth service, fingerprint library | The operating system |
| Addresses, keypad serials, saved fingerprints | The device. Never packaged |

Kernel drivers stay with the operating system. A driver built for one kernel stops loading after a kernel update, and Secure Boot refuses one that is not signed. ANT+ sticks and the fingerprint reader are opened directly over USB and need no driver of their own.

## Build

```yaml
# $WORK/devices/gym.yml
schema: 1
id: gym
platform: linux
profiles: [screen-host/kiosk, screen-host/display-x11, hid-input/keypad, fitness/sensor-bridge]
settings:
  screen-host/kiosk: { scale: 1.4 }
```

The build file chooses the parts. A second machine gets its own file, not its own code. This one has a Sway desktop and shows its monitor's picture on a television too, and looks after the link to it:

```yaml
# $WORK/devices/den.yml
schema: 1
id: den
platform: linux
profiles: [screen-host/kiosk, screen-host/display-sway, screen-host/mirror, screen-host/tv-link, audio-guard/playback-check]
```

| Part | What it does |
| --- | --- |
| `screen-host/kiosk` | The full-screen window. Needs exactly one display part |
| `screen-host/display-x11` | An X11 desktop. Restores the screen mode when a television is switched off and on |
| `screen-host/display-sway` | A Sway desktop. Starts the desktop session again when Sway is gone |
| `screen-host/mirror` | Shows one output on another while both are on. Sway only |
| `screen-host/second-screen` | A page of its own on a second output, beside the television. See [two screens](terminal/README.md#two-screens). It fills the same place as `mirror`, so a build has one or the other. Sway only |
| `screen-host/tv-link` | Watches the link to a television and repairs it: the port, the output, then the television's power through Home Assistant. Then it tells you. Sway only |
| `audio-guard/playback-check` | Finds sound that starts but never advances, and restarts the terminal, then the sound server |

`settings` holds what a part allows to be set, such as the kiosk's `scale`. A setting in `/etc/dayside` wins over it. Addresses and output names are never in the build file.

```sh
node tools/cli/device.cli.mjs build gym --devices "$WORK/devices" --out "$WORK/out"
```

The build runs on macOS or Linux. It downloads the pinned libraries, so it needs a network connection, `npm`, `pip`, `curl` and `unzip`.

## Settings on the device

These live in `/etc/dayside`. `check` names any that are missing.

| File | Holds |
| --- | --- |
| `device.env` | `DEVICE_USER`, the account that is signed in to the desktop, or that owns the sound server on a device with no screen |
| `kiosk.env` | `KIOSK_URL`, and optionally `KIOSK_ADDRESS`, `KIOSK_PREVIOUS_URL`, `KIOSK_SCALE`, `KIOSK_READY`, `KIOSK_TIMEOUT`, `KIOSK_OUTPUT`, `KIOSK_MODE`, `KIOSK_RATE`, `KIOSK_DEVICE`, `SCREENSHOT_URL`. See [the terminal](terminal/README.md#settings). For hardware video on Intel add `LIBVA_DRIVER_NAME=iHD` |
| `mirror.env` | `MIRROR_TO`, the output that shows a copy of `KIOSK_OUTPUT`. Both are names such as `HDMI-A-1` |
| `second-screen.env` | `KIOSK_SECOND_URL` and `KIOSK_SECOND_OUTPUT`, the page and output of the second screen. `TV_OUTPUT` and `TV_DISPLAY`, the television's output and its id in the station's device list. Optionally `KIOSK_SECOND_READY`. `KIOSK_OUTPUT` is then the television's output |
| `tv-link.env` | `TV_OUTPUT`, `HOME_URL` (Home Assistant), `TV_WANTED` (the entity that is `on` when the television should be), `TV_POWER_SENSOR` (watts). Optionally `TV_ON_WATTS` (above standby, 100), `TV_ON_SCRIPT`, `TV_INPUT` (passed to it as `input`), `TV_OFF_SCRIPT`, `TV_PLUG`, `TV_NAME`. A repair whose names are missing is skipped |
| `home-assistant.key` | One line, `Authorization: Bearer <token>`, readable only by root |
| `sensor-bridge.env` | `DAYSIDE_HOST`, `DAYSIDE_PORT`, optionally `DAYSIDE_ADDRESS` (the station's home address, for a first start with no DNS), `SERIAL_DEVICE` (use the adapter's `/dev/serial/by-id/` name, which stays the same in any USB port. If the path is gone and one adapter is plugged in, that one is used), `DISPLAY_DEVICE` (the Station id of the screen on that serial port), `FINGERPRINT_STORE`, TV commands, and optionally `BT_RECONNECT_EVERY_MINUTE`, the addresses of gamepads to retry every minute |
| `sensor-bridge/` | Optional local `ble-devices.json` |
| `playback-hub.env` | See [the playback hub](../../__capabilities/playback/services/playback-hub/README.md#deployment) |
| `keypad.yml` | Which pads have bindings, what each key does, and whether the keyboard guard is on. See [the keypad runbook](../../__docs/runbooks/fitness-keypad-remap.md) |

## Install

Copy `device.tar` and `dayside-device.py` to the device, then as root:

```sh
python3 dayside-device.py check device.tar      # changes nothing
python3 dayside-device.py install device.tar
python3 dayside-device.py status
python3 dayside-device.py rollback
```

`install` checks every file, unpacks beside the running release, then switches over. If a service does not stay running, it returns to the release that was running before. Rollback covers the package, not operating system updates or settings.

The first install replaces whatever ran these jobs before. Stop the old container and disable the old services first: two programs cannot share the ANT+ sticks or the fingerprint reader.

### Updates without SSH

After one visit, `dscli device update ID --allow-write` builds the package from pushed code, signs it, sends it through
the station and installs it. `--back` returns to the release before. On that visit, as root:

```sh
python3 dayside-update.py setup update-key.pem   # the public key
```

This starts `dayside-update.service`. It runs as root, answers only on a local socket of the device account, and takes
three actions: check, install and go back. It installs only a package that

- is signed with the key that belongs to `update-key.pem`,
- was built for this machine, and is not older than the one that runs,
- has everything it needs here. It names what is missing and changes nothing. Ubuntu packages are installed by hand.

The new page must come up and reach the station within five minutes, or the machine goes back by itself.

The private key is `DAYSIDE_LINUX_SIGNING_KEY` in an Infisical project that the station's own identity cannot read. Name
that project in `DAYSIDE_SIGNING_PROJECT_ID`. Make a pair with:

```sh
openssl ecparam -name prime256v1 -genkey -noout | openssl pkcs8 -topk8 -nocrypt -out update-private.pem
openssl pkey -in update-private.pem -pubout -out update-key.pem
```

### On a Sway desktop

Sway's own settings hold each output's mode, position and scale. Leave the kiosk's `scale` unset, or both apply. Add this line, so the window opens on its own screen and gets the keys:

```
for_window [app_id="dayside-terminal"] move to output HDMI-A-1, fullscreen enable, focus
```

With `second-screen`, leave that line out: the terminal puts each of its two windows on its own output and decides which gets the keys.

Remove any line that starts another browser or `wl-mirror`. `KIOSK_OUTPUT` is required on Sway.

Reloading Sway's settings sets every output up again, and some display adapters do not come back from that until they are unplugged. Reload only when somebody is there.

## Add a feature

Put `module.yml` in `<owner>/linux/<module>/` beside its code, and a profile in `<owner>/device-profiles/linux/`.

| Field | Meaning |
| --- | --- |
| `provides`, `uses` | A slot this module fills, or slots it needs. A module that provides `display` is packaged as `display/`, and the build stops unless each used slot is filled once |
| `units` | systemd services and timers to run as the system. Names start with `dayside-` |
| `userUnits` | The same, run in the device account's own session. Anything that plays sound goes here. The account needs `loginctl enable-linger` |
| `wireplumber` | Sound server settings to place in `/etc/wireplumber`, as `destination: source`. It restarts when they change |
| `packages` | Operating system packages that must be installed |
| `needs` | Settings files that must exist in `/etc/dayside` |
| `usb` | Hardware to look for, as `vendor:product`. A missing one is a note, not a failure |
| `copy` | Other files of the same owner to include, as `destination: source` |
| `npm` | Folder with a `package-lock.json` to install |
| `wheels` | A `requirements.txt` with hashes |
| `sources` | Files to download, each with a `sha256` |
| `terminal` | `true` to include the Dayside terminal app |
| `prepare` | A script to run on the device before the switch |
| `links` | Folders in the package that point to a folder in `/etc/dayside` |

A module needs at least one entry in `units` or `userUnits`. A timer needs a service with the same name: the timer starts it, so the installer leaves that service alone and only checks the timer.

A display part has a `display.sh` that defines `DISPLAY_FLAGS` for Electron and the functions `display_env`, `display_wait`, `display_prepare` and `display_capture FILE`. The kiosk calls nothing else. For `second-screen` it also has `display_place TITLE OUTPUT`, `display_focus TITLE` and `display_power OUTPUT on|off`, which fail when they could not do it. `display_place` leaves the window as it is while its output is off.

A part that checks something says what it found in `/run/dayside-health/<name>.json`, as `{"checked_at": time, "health": {"id", "state": "ok", "warn" or "failed", "detail"}}`. The kiosk sends it to the station with its own report. Give its service `RuntimeDirectory=dayside-health` and `RuntimeDirectoryPreserve=yes`.

Settings from the build file are in `<module>/build.env`, named after the module: `scale` of `kiosk` is `KIOSK_SCALE`. Allow each one under `overrides` in the profile, and load the file in the service.

Services can use `@RELEASE@`, `@DEVICE_USER@`, `@DEVICE_UID@` and `@DEVICE_HOME@`.

## Hardware in Fitness

The sensor bridge includes an inventory collector. For a commissioned screen add
a private `hardware` section beside `profiles` in the Linux build YAML. See the
[example and evidence model](../../docs/superpowers/specs/2026-12-28-fitness-hardware-manager.md).
Only the private package contains the selectors. Keep it in a restricted directory.
The public registration carries a digest. Without expectations the collector
reports topology only. A release without a collector omits the capability.

Use `required` for the expected count and `minimumUsable` for the threshold
below which that role is unavailable. Label physical hub chains and ports before
commissioning. A device with a `usbId` or `serial` works in any port and needs no
rebuild after it is moved. `hub` and `port` are optional for it. They are needed
only to tell two identical devices apart, or for a slot that names nothing else.
For ANT+ any supported stick fills a row. Give a stick its `usbId` and a `label`,
and the label stays with that stick: a spare shows as “ANT+ receiver”. For automatic ANT+ attachment
declare `actions: [attach]` and `cooldownSeconds` of 300 or longer. Adding
`rescan` also allows a request through the paired station, subject to a separate
backend role grant. Leave public stations with Check again only. It
also tries every receiver that is plugged in but not open once, and says so if
one stays closed. A stick that drops out three times in two minutes on one port
is left alone until that has passed or somebody presses Check again. The packaged
watcher never restarts a peer or switches hub power. Exact recording is isolated.

Check the primary display's Hardware screen and the status of
`dayside-hardware.service`, `dayside-ant-watch.timer` and
`dayside-sensor-bridge.service`. A missing protocol reply, frame or stream
measurement remains unknown. The collector never initiates capture. During an
idle maintenance window use the normal package rollback command or reinstall the
prior artifact. The terminal ignores snapshots from another release.
