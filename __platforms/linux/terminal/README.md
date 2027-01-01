# Dayside terminal

One page, full screen, on a Linux display, or [one on each of two](#two-screens). It is our own window on a pinned Electron, so no browser needs to be installed. The kiosk feature in `__capabilities/screen-host/linux/kiosk` packages and starts it.

## What it does

- **Kiosk:** one full-screen window on every workspace. It refuses to close, minimise or leave full screen unless told to by a command below.
- **No way out:** the page can only go to its own site, at or below the start page's path. New windows, downloads, right-click, back-swipe, pinch zoom, developer tools and browser shortcuts are blocked. Desktop shortcuts such as Alt+F4 and Super never reach the desktop, because the [keyboard guard](../../../__docs/runbooks/fitness-keypad-remap.md) drops them first.
- **Page access:** the start page's own site may use the camera, microphone, full screen and sound without asking. Every other site and permission is refused.
- **Recovery:** if the page crashes, or `KIOSK_READY` has not matched for `KIOSK_TIMEOUT`, the window is made again. If the app itself stops, systemd starts it again.
- **Sign-in:** a paired display signs itself in before the page opens. Its private key stays in `station.json` in the folder below.
- **Finding the station:** with an HTTPS start page it needs no DNS and no internet, and follows the station to a new address or port. See [Finding the station](../../../__docs/reference/core/finding-the-station.md).
- **Reports:** a paired display tells the station which package it runs, how its page, sound and services are, and how
  the computer is doing. It takes `reload`, `restart`, `show`, `sound`, `screenshot`, `logs`, `open`, `home`, `touch`, `key` and `eval` from there, through
  [`dscli device`](../../../__docs/reference/devices/commands.md). It makes the call itself, so nothing listens here.
- **Remote control:** the station's operator can open a page, touch it and run code in it ([Remote control](../../../__docs/reference/cli/remote-control.md)). It needs the operator key at the station; nothing at the screen or in a page reaches it. A page that is only being looked at is muted, cannot save, and gives way to whoever touches the screen.
- **Background programs** find it the same way when their unit starts Node with `--import @RELEASE@/station/lookup.mjs`. It covers HTTPS on port 443 and needs `DAYSIDE_HOST`, `DAYSIDE_PORT` and a `StateDirectory`.
- **Settings from another browser:** put its `localStorage` entries, as `[[name, value], …]`, in `import.json` in the folder below before the first start. They are added once and replace nothing.
- **Storage** is kept between starts in `~/.config/dayside-terminal`.

It calls itself `DaysideTerminal/1` in its browser name. A Station that limits which browsers may save workouts needs that name in `session_write_whitelist`.

## Leaving the app

Only a command puts the app away: `desktop` or `close` below, which chosen keys of a pad can send. Whatever else comes in front of it goes behind it again.

- **X11:** the terminal comes back about a fifth of a second after it loses the front, and checks every second and a half. The build also turns off Touchegg, which Linux Mint starts by itself. With several fingers on the screen it shows the desktop, closes the window or opens the start menu.
- **Sway:** a full-screen window stays in front, so nothing more is needed. The same goes for two screens, where the terminal places its windows.

## Settings

In `/etc/dayside/kiosk.env`:

| Name | Meaning | Default |
| --- | --- | --- |
| `KIOSK_URL` | Start page | required |
| `KIOSK_ADDRESS` | The station's address on the home network, for a first start with no DNS | none |
| `KIOSK_PREVIOUS_URL` | The start page this display used before. What its pages saved there is copied to the new address once | none |
| `KIOSK_SCALE` | Page scale, `1.4` for 140%. Usually set by the build file | `1`, or the desktop's own on Wayland |
| `KIOSK_READY` | CSS selector that is on the page once it works. Set one: an empty page passes the default | anything on the page |
| `KIOSK_TIMEOUT` | Milliseconds without that selector before starting again | `30000` |

A build with the `second-screen` part also reads `/etc/dayside/second-screen.env`:

| Name | Meaning | Default |
| --- | --- | --- |
| `KIOSK_SECOND_URL`, `KIOSK_SECOND_OUTPUT` | Page and output of the second window. Without both, and `KIOSK_OUTPUT`, there is one window | none |
| `KIOSK_SECOND_READY` | Its own ready selector | `KIOSK_READY` |
| `TV_DISPLAY`, `TV_OUTPUT` | The television's id at the station, and its output. The report then says whether it is connected | none |

Quote a selector: `KIOSK_READY='[data-fitness-ready="true"]'`.

## Two screens

The first window is the television's screen, on `KIOSK_OUTPUT`. The second is the monitor's. Each has its own storage, pairing, reports and recovery, so one that fails does not touch the other. The second keeps its files in `second/` in the storage folder.

- **One is in charge.** It has the sound and the keys, and the other is muted. The station says which with each report. Until it first answers, the monitor is. While the station is away nothing changes hands.
- **Beside a television in charge,** the monitor's page may set `data-companion` on its root element. `dark` puts the monitor to sleep. `mirror` shows a copy of the television there. Anything else shows the page.
- **The monitor wakes** when it is put in charge, when the mark goes, when its page stops working, when the station is away or cannot tell whether the television is on, and when the terminal starts or stops.

## Commands

Over the socket `/run/dayside-kiosk/control.sock`, which only root and the device account can open. There is no network port. With two screens, send `{"screen":"second"}` for the second; without it a command is for the first.

| Command | Effect |
| --- | --- |
| `GET /status` | Whether the page is healthy and shown, its address, and graphics support |
| `POST /show` | Come to the front, or open again. The desktop and taskbar icon does this |
| `POST /sound` | Plays a moment of nothing and answers `ok`, `stalled`, or `skipped` while the page is not ready or is muted |
| `POST /reload` | Load the page again from Station |
| `POST /desktop` | Step aside to show the desktop; again to come back |
| `POST /station/check`, `/station/offer`, `/station/accept` | Pair this display with Station. An installer [does this over SSH](../../../__docs/reference/iam/shared-screens.md). HTTPS start pages only |
| `POST /close` | Unload the page and stay closed until `show`, `reload`, `desktop` or a restart |

```sh
curl --unix-socket /run/dayside-kiosk/control.sock -X POST http://terminal/reload
```
