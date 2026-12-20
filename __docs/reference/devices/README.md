# Devices

## How Devices knows what's playing

The screen owns its playback session. The Dayside player reports what it is
playing under its configured `deviceId`. MediaApp and the Android remote read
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
| `meta` | Includes the session owner (`ownerId`) and update time (`updatedAt`). |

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
3. MediaApp's [FleetProvider](../../../__app_modules/media/media/browser/fleet/FleetProvider.jsx)
   subscribes to the `device-state` topic family and updates its store by
   `deviceId`. It handles offline events and uses `ageMs` on replay so an old
   snapshot retains its age. The store marks reports stale after 15 seconds.
4. Android's [ScreenRemote](../../../_extensions/dayside-android/capabilities/media-service/payload/src/main/java/dev/daysidestation/dayside/cap/mediaservice/ScreenRemote.java)
   reads the backend cache over HTTP. The Devices badge and individual screen
   details use separate reads, so they can briefly disagree during transitions.

### HTTP reads

All paths below use `GET` under `/api/v1/device`. See the
[router](../../../__backend/src/4_api/v1/routers/device.mjs) and
[playing filter](../../../__backend/src/3_applications/devices/services/DeviceSessionApiService.mjs).

| Path | What it tells the client |
| --- | --- |
| `/config` | Which devices are configured. A roster entry alone says nothing about current playback. |
| `/playing` | `{ "ok": true, "count": 1, "devices": ["livingroom-tv"] }` for one active screen. Counts online sessions in `playing` or `buffering`. Paused sessions can still have a current item. |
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

### Concert clips

Use `currentItem.title` when present. A clip can have a song title while its
thumbnail and duration belong to the full concert. Preserve the complete
`contentId`, including the clip suffix. For example, the TV displayed
“Believe, from The Polar Express” under *Hope of the Season* (2024). The queue
retained that song title under `plex:671918#12`.

A later report from the same screen contained these fields.

```json
{
  "state": "playing",
  "currentItem": {
    "contentId": "plex:615687#19",
    "title": "Still, Still, Still",
    "duration": 5116,
    "contentTimeline": {
      "clipStartSeconds": 4298,
      "clipEndSeconds": 4525.6
    }
  },
  "position": 4304.720222
}
```

Here the player is 6.72 seconds into a 227.6-second clip. The reported
position is on the concert timeline. For clip-relative progress on this
timeline, subtract the clip start from the position and use the difference
between the clip boundaries as the duration.
