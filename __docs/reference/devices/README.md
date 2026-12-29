# Devices

A device belongs to a person or to the household, and that decides who its pages are signed in as: see [who a device belongs to](ownership.md).

See [DeviceSnapshot v1](device-snapshot.md) for concurrent activities, access,
reporting, discovery, clip clocks and the complete schema catalog.

See [Device registry](registry.md) for the list of every device: whether it can be
heard, which build it runs and how it is doing.

See [Working a screen from a terminal](commands.md) for its commands, and [Device inventory and audit](audit.md) for `dscli device`: what each device is, what is
attached to it, and whether it is ours and trusted.

See [Names for station equipment](hardware-names.md) for naming what is attached to a
station, such as a receiver or a television.

See [Virtual devices](virtual-devices.md) for how the demo household makes its
devices do something without any hardware.

See [Directing a demo from a real house](directing-a-demo.md) for a proposed way to
play the demo's scenes from another household's Admin. It is not built.

## Device software

A device record in the installation inventory names a platform and the features
it gets. Apps and capabilities own those features in `device-profiles/<platform>/`.
The platform package supplies the shell and the build.

| To | Read |
| --- | --- |
| Learn the design, build a device from start to finish, or look up a file format | [Device platforms](../core/device-platforms.md) |
| Fix a failing device check | [When a check fails](../core/device-platforms.md#when-a-check-fails) |
| Build an Android phone, tablet or TV app | [Android](../../../__platforms/android/README.md) |
| Find or build an ESP32 board | [ESP32 boards](../../../__platforms/esp32/README.md) |
| Inspect a selection before building | [Platform commands](../../../__platforms/README.md#inspect-a-selection) |
| Work on Dayside Dispatch, the one browser extension | [Extension shell](../../../__platforms/chromium/shell/README.md) |
| Build the Mac menu bar app | [Mac app](../../../__platforms/macos/README.md) |
| See how its journal and food commands save | [Quick input request](../core/quick-input.md#request) |

The extension is a personal client. It never reports playback and is not listed
in Devices.

## How Devices knows what's playing

The screen owns its playback session. The Dayside player reports what it is
playing under its transport `deviceId`. LibraryApp and the Android remote read
that report. ADB screenshots can help verify the display, but playback reporting
works without ADB, screen recognition or an Android media session.

[Device trust](../device-trust/README.md) covers signed statements from enrolled
devices. A playback report alone gives no authority to approve an action.

### Shared playback contract

Dayside screens report a `SessionSnapshot`. The canonical
[media shapes](../../../shared/contracts/media/shapes.mjs) define
`validateSessionSnapshot` and `createIdleSessionSnapshot`. Use these when
integrating a player. The WebSocket envelope identifies the reporting device
with `deviceId`. Its `snapshot` contains the same session fields that HTTP
returns directly.

| Field | Meaning |
| --- | --- |
| `sessionId` | Identifies the playback session on the device. |
| `state` | Playback state. A title alone cannot distinguish playing from paused. |
| `currentItem` | A playable item or `null`. Use `contentId` for identity and `title` and `thumbnail` for display when present. |
| `position` | Playhead in seconds. |
| `queue` | Queue items and playback order. |
| `config` | Playback settings such as volume, repeat and shuffle. |
| `meta` | Includes the session owner (`ownerId`) and update time (`updatedAt`). `background: true` marks sound with no queue owner, such as Art Mode's music: show it, but it cannot be moved, put back or restored. |

### From player to remote

1. The [player bridge](../../../__capabilities/playback/browser/sessions/playerSessionBridge.js)
   supplies the current item, playback state, position and queue. The
   [screen publisher](../../../__capabilities/screen-host/browser/publishers/useSessionStatePublisher.js)
   sends a WebSocket report on mount when a snapshot is available, debounces
   changes by 500 ms and sends a heartbeat every 5 seconds, even when idle.
2. The [device-state envelope](../../../shared/contracts/media/envelopes.mjs)
   carries `topic: "device-state"`, `deviceId`, `snapshot`, `reason` and `ts`.
   [DeviceLivenessService](../../../__backend/src/3_applications/devices/services/DeviceLivenessService.mjs)
   keeps the latest report and online status per device in memory. After a
   backend restart, allow time for screens to reconnect and report again.
3. LibraryApp's [FleetProvider](../../../__app_modules/media/media-library/browser/fleet/FleetProvider.jsx)
   subscribes to the `device-state` topic family and updates its store by
   `deviceId`. It handles offline events and uses `ageMs` on replay so an old
   snapshot retains its age. The store marks reports stale after 15 seconds.
4. Android's [ScreenRemote](../../../__capabilities/media-service/android/media-service/payload/src/main/java/dev/daysidestation/dayside/cap/mediaservice/ScreenRemote.java)
   reads the backend cache over HTTP. The Devices badge and individual screen
   details use separate reads, so they can briefly disagree during transitions.

### HTTP reads

All paths below use `GET` under `/api/v1/device`. See the
[router](../../../__backend/src/4_api/v1/routers/device.mjs) and
[playing filter](../../../__backend/src/3_applications/devices/services/DeviceSessionApiService.mjs).

| Path | What it tells the client |
| --- | --- |
| `/config` | Which devices are configured. A roster entry alone says nothing about current playback. |
| `/playing` | `{ "ok": true, "count": 1, "devices": ["demo"] }` for one active screen. Counts online sessions in `playing` or `buffering`. Paused sessions can still have a current item. |
| `/:deviceId/session?view=remote` | The phone's session view. Removes `surround` from the current item and each queue item. Older clients sending `X-Dayside-Device: fleet:phone` get the same view. |
| `/:deviceId/session` | Full session by default, including any per-item TV presentation data. |

Interpret the session response before displaying a title.

| Response | Meaning |
| --- | --- |
| 200 | The body is the snapshot itself. Read `state`, `currentItem`, `position` and `queue`. |
| 204 | Empty idle session, or an offline or unseen screen the server can wake. No body. |
| 404 | No cached report and no wake capability. |
| 503 with `offline: true` | The screen is offline. Treat `lastKnown` and `lastSeenAt` as historical. |
| Other 5xx or failed request | Status unavailable. The request failure alone cannot establish that the screen is off. |

### Playback identity and clocks

Keep the original transport ID for session reads, replay and commands. Multiple
transports can resolve to one canonical device for activity reads and the
playing count. A canonical activity grant alone cannot authorize a command
to an alias. A fleet header identifies a caller and grants no access.

Keep the full `contentId`, including any clip suffix. Legacy live and replayed
`device-state`, HTTP sessions and `seekAbs` use recording seconds. See the
[Surround Shuffle example](device-snapshot.md#surround-shuffle) for the
conversion to elapsed clip time and back.
