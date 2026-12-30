# One device with two screens

A TV and a monitor fed by the same machine are one device with two screens. People and apps see and send to the device:
one name, one queue, one volume. The station picks the screen. The main one has the sound, the keys and the piano. The
other goes with it, and never plays or queues anything.

## Setting it up

```yaml
den:
  name: Den
  screens:                              # in order: the first one that is on is the main one
    tv:      { page: den, display: tv, name: TV }     # `display` is one of its own device_control.displays
    monitor: { page: den-monitor, name: Monitor }
```

- Every screen is a browser page with its own id: for its sign-in, its `/screen/<id>` and the topic it listens on.
- The first page has the device's own id. Another page is not a device and must have no record of its own. It takes its
  settings from the device, without the power, the computer's volume, Plex and presence.
- Written wrongly, `screens` is ignored whole and the device works as a single screen. More than two is not supported yet.
- A page's id used from outside means the device, so a saved target or a scheduled job goes on working. In the list of
  screens it is an alias of the device.

## Which id means what

| Id | Means | Who sees it |
|---|---|---|
| `den` | The device: its main screen, whichever that is | Everybody |
| `den~monitor` | One screen of it | Only the station itself. It never goes out on the socket |
| `den-monitor` | The page on that screen | The page, pairing, and `dscli` for a command to that one screen |

[DeviceScreens](../../../__backend/src/3_applications/devices/services/DeviceScreens.mjs) turns one into another. Each screen
keeps its own record, and the device reports the record of its main one. While something moves between them the device's
report stays as it was, so nobody sees a gap or two players. With the TV off, a load plays on the monitor and does not turn
the TV on. That includes a scanned code. Before the station has seen whether the TV is on, the monitor counts as the main one.

- The screens do not change places during a load or in the five seconds after it, so all of a load goes to one screen.
- What is sent while they change places waits, then goes to the new main screen. It is dropped when its time limit runs out.
- A page signs a handoff receipt with its own id. The station passes it on made out to the device.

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
Something paused stays paused. Whatever a player shows moves the same way: music and video, hymns and
read-alongs, a magazine at its open page, a picture. If the TV does not take it, the TV closes the empty player it opened,
and the monitor stays in charge and goes on as it was; the TV takes charge once that item is gone from the monitor, or after it has been
switched off and on. All of it carries one `moveId`, and the log lines start with `screen-pair.`.

## How a screen hears about it

| Who | How |
|---|---|
| The terminal | `lead` and `displays` in the answer to its [report](registry.md#the-report-format). It sends back what it last heard as `seen`, so a change is never missed |
| The page | `GET /api/v1/device/:id/screens`, then `device-screens:<id>` on the socket, both in the same form: the list below, plus `ready`, `epoch`, `revision` and the companion settings |

`lead` is null, and each `role` too, while the station does not know yet, just after it starts. A screen then stays as it was.
What the page not in charge shows is the household's choice: see
[companion views](../content/content-configuration.md#companion-views).
`dscli device status <device>` names both screens with their power, role and version, and the TV's state under `displays`.
The device's [snapshot](device-snapshot.md) has the same list under `status.screens`: `id`, `name`, `power` and `role` of each, the TV first.

## Saved places and play history

Both screens of a device are filed under the device (`fleet:<device>`): one saved place per item and one history. Readers
still treat the older per-page rows as the same device.

## Who may write piano practice

The page of the main screen holds a permission (`POST /api/v1/device/:id/piano/grant`) for 24 seconds and renews it every 2. A renewal that is answered late still counts,
from when it was sent, so a busy station does not take the piano away in the middle of an exercise. A page that reloads
lets go on its way out. After a restart, or when a page vanishes without letting go, the next page waits those 24 seconds.

The station answers 409 when another page still holds the permission or the renewal came too late. That is not an
access refusal, and the [access mode](../iam/access-mode.md) does not change it.

## The score beside a lesson

Beside sheet music the monitor shows the piece's cover, title, step and what comes next, where in the piece the TV's bars are,
and two open pages with those bars lit. When the TV shows the whole piece, the bar being played is lit instead; with no bar
known, nothing is.

## The scores of a game

Beside a game that reports two or more `scores`, the monitor shows them all as Team 1, Team 2 and so on, with the leader's
points in the accent color and the team whose `turn` it is marked. The scores are in the detailed view of the activity, so
the monitor reads that view for a game. A game reports no names, so the board has none.

## The pages of a document

Beside an open document the monitor shows its cover, title and place, and small pictures of up to eight pages around the
open ones, which are lit. They come from the `nearby` pages in the detailed view of its activity.
