# Linux devices

Builds one package for a Linux machine that shows a screen or has hardware attached, such as a gym box. Features run as native services. There is no container on the device.

The target is Ubuntu 24.04 or Linux Mint 22 on a 64-bit Intel or AMD machine, with Python 3.12 and Node 18. A different release of either needs a change to `runtime` in `package.mjs`, and a new build.

## What is in the package

| Part | Comes from |
| --- | --- |
| Feature code and services | The owner's `linux/<module>/` folder |
| Node and Python libraries, with their compiled parts | The package. Versions and hashes are pinned |
| Drivers, Bluetooth service, fingerprint library, browser | The operating system |
| Addresses, keypad serials, saved fingerprints | The device. Never packaged |

Kernel drivers stay with the operating system. A driver built for one kernel stops loading after a kernel update, and Secure Boot refuses one that is not signed. ANT+ sticks and the fingerprint reader are opened directly over USB and need no driver of their own.

## Build

```yaml
# $WORK/devices/gym.yml
schema: 1
id: gym
platform: linux
profiles: [fitness/sensor-bridge, screen-host/kiosk, hid-input/keypad]
```

```sh
node tools/cli/device.cli.mjs build gym --devices "$WORK/devices" --out "$WORK/out"
```

The build runs on macOS or Linux. It downloads the pinned libraries, so it needs a network connection, `npm`, `pip`, `curl` and `unzip`.

## Settings on the device

These live in `/etc/dayside`. `check` names any that are missing.

| File | Holds |
| --- | --- |
| `device.env` | `DESKTOP_USER`, the account signed in to the desktop |
| `kiosk.env` | `KIOSK_URL`, and optionally `KIOSK_OUTPUT`, `KIOSK_MODE`, `KIOSK_RATE`, `KIOSK_DEVICE`, `SCREENSHOT_URL` |
| `sensor-bridge.env` | `DAYSIDE_HOST`, `DAYSIDE_PORT`, `SERIAL_DEVICE`, `FINGERPRINT_STORE`, TV commands |
| `sensor-bridge/` | Optional local `ble-devices.json` |
| `keypad.yml` | The keypad's serial and what each key does |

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

## Add a feature

Put `module.yml` in `<owner>/linux/<module>/` beside its code, and a profile in `<owner>/device-profiles/linux/`.

| Field | Meaning |
| --- | --- |
| `units` | systemd services to run. Required. Names start with `dayside-` |
| `packages` | Operating system packages that must be installed |
| `needs` | Settings files that must exist in `/etc/dayside` |
| `usb` | Hardware to look for, as `vendor:product`. A missing one is a note, not a failure |
| `copy` | Other files of the same owner to include, as `destination: source` |
| `npm` | Folder with a `package-lock.json` to install |
| `wheels` | A `requirements.txt` with hashes |
| `sources` | Files to download, each with a `sha256` |
| `prepare` | A script to run on the device before the switch |
| `links` | Folders in the package that point to a folder in `/etc/dayside` |

Services can use `@RELEASE@`, `@DESKTOP_USER@`, `@DESKTOP_UID@` and `@DESKTOP_HOME@`.
