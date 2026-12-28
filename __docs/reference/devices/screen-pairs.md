# Two screens in one room

A TV and a monitor fed by the same machine can be two screens, each with its own page, size and device id. One of them
is in charge at a time: it has the sound, the keys and the piano. The other goes with it.

## Setting up a pair

The TV's record in the household's `hardware/devices.yml` names the other screen. Both need a record of their own.

```yaml
den-tv:
  pair: { with: den-monitor, display: tv }   # `display` is one of its own device_control.displays
```

A pair that names a device or display that is not there is ignored.

Each screen reads what the other is doing. [Pair both with the station](../iam/shared-screens.md), then list both as
`publishers` and as `readers` in [hardware/device-activity.yml](device-snapshot.md). A screen left out of `readers` cannot
show what goes with the other, and logs `screen.companion.unread` with status 403.

## Who is in charge

| The TV is | Because | In charge |
|---|---|---|
| `on` | The house says it has power, and its machine says it is connected | The TV |
| `off` | The house says so | The monitor |
| `no-picture` | It has power and its machine does not see it | The monitor |
| `unknown` | One of the two has not said lately | Last confirmed display. Piano waits if none has been confirmed |
| `on` with the TV page closed | The display still has picture | The TV. The monitor stays passive until the display state changes |

- A TV that comes on takes charge immediately, and what is playing on the monitor goes with it. Only Office Learn
  waits for four seconds of stable picture. Losing power or picture also takes four seconds to change ownership.
- The TV keeps its own page until it takes charge. Only the monitor shows a companion page.
- Office piano Learn follows the display change even during a take. The new primary
  [restores the last confirmed exercise](../piano/sheet-music-player.md#office-recovery) at a fresh start.
  Its companion can show notes or a score without running a second piano.
- Other exercises, games and recordings that hold the monitor stay there. The TV waits for them to end. They signal this by
  [leaving `move` out of its actions](device-snapshot.md#contexts).
- The power is read every three seconds, only while one of the two machines reports.

The rules are in [screenPair.mjs](../../../__backend/src/2_domains/devices/screenPair.mjs).

## What is playing goes along

The old screen pauses, the charge changes, the new screen takes the session at the same place, and the old one stops, lets go of its queue and closes its player.
Something paused stays paused. Hymns and read-alongs move like music and video. If the TV does not take it, the monitor
stays in charge and goes on playing; the TV takes charge once that item is gone from the monitor, or after it has been
switched off and on. All of it carries one `moveId`, and the log lines start with `screen-pair.`.

## How a screen hears about it

| Who | How |
|---|---|
| The terminal | `lead` and `displays` in the answer to its [report](registry.md#the-report-format). It sends back what it last heard as `seen`, so a change is never missed |
| The page | `GET /api/v1/device/:id/pair`, then `screen-pair:<id>` on the socket |

`lead` is null while the station does not know yet, just after it starts. A screen then stays as it was.
What the page not in charge shows is the household's choice: see
[companion views](../content/content-configuration.md#companion-views).
`dscli device status <tv>` shows the TV's state under `displays`.
