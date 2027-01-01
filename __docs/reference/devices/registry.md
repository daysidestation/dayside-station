# Device registry

One list of every device in the household: whether Station can hear it, which build it runs and how it is doing.
[DeviceRegistryService](../../../__backend/src/3_applications/devices/services/DeviceRegistryService.mjs) builds it, from
the sources set up in [deviceRegistry.mjs](../../../__backend/src/5_composition/modules/deviceRegistry.mjs).

| Route | Answers |
|---|---|
| `GET /api/v1/fleet/devices` | Every device, one record each |
| `GET /api/v1/fleet/status` | The hardware and services that are not screens or speakers (the phone's Devices tab, Other) |
| `GET /api/v1/fleet/hardware` | [The hardware each device can see](#the-hardware-manifest) |
| `GET /api/v1/fleet/:id` | One source's details and recent log events |

All four need the installation owner's `installation.fleet.read`. The hardware list holds network addresses, so its route
also asks for a signed-in administrator or the `device-operator` key while the access rules are not enforced. The key opens
`GET` only, not `HEAD`.

## What goes into a record

| Part | Comes from |
|---|---|
| Name, type, place, icon | The household's `hardware/devices.yml` |
| Connection, vitals, build | The device's sources: a Linux terminal's or a paired Mac's report, board frames, screen heartbeats, an Android app's status, the playback hub, Home Assistant, a panel's telemetry |
| Newest build | The household's `hardware/device-builds.yml`, by target |

A device can have several sources. The garage screen and its sensor bridge are one box, so they share one record. A
source marked `listed: false` stays out of `/status`.

`now` is the main activity of the screen's [DeviceSnapshot](device-snapshot.md), with its one progress; personal activities, the screen's
own page and menus are left out. Its `state` is `playing` or `paused` for playback and `showing` for anything else, such as an open document. `usedAt` lists the quarter hours it was playing in the last
day; it counts playback only, so a screen showing an app with nothing playing does not count as used.

`hardware/device-heard.yml` keeps when each source was last heard, the build it last named and those quarter hours, so a
restart forgets nothing. The server writes it: at once for a new build or a new quarter hour of use, otherwise at most
every ten minutes. A task reads every source every five minutes, whether or not anyone is looking.

## Two answers, never mixed

| Software | Means |
|---|---|
| `current` | It runs the newest build listed for its own target |
| `behind` | A newer build is listed for its own target |
| `unlisted` | It named its build, and there is nothing newer listed to compare it with |
| `unknown` | It runs our software and has not said which build |
| `none` | None of our software is installed; at most it shows our page |

| Connection | Means |
|---|---|
| `connected` | Heard within its window, or its link is open now |
| `asleep` | Between wakes, or away as it often is |
| `not-heard` | Past the time it should have been heard |
| `unknown` | Never heard, or nothing here can tell |

Station's own latest commit is never compared with a device. The rules are in
[deviceState.mjs](../../../__backend/src/2_domains/devices/deviceState.mjs).

## Switching a screen on and off

A device's [snapshot](device-snapshot.md) lists under `status.switches` the screens a remote can switch:

| Screen | `id` | `name` |
|---|---|---|
| One of [several screens](screen-pairs.md) with a display | Its id in `screens` | Its name there |
| Another display in `device_control.displays` | Its id there | The display's `name`; for the only display, the device's name; else the id |
| A tablet that runs the Dayside app | `screen` | The device's name |

A display needs an on and an off script, or the `terminal` provider. A screen without a control is not in the list, nor is
a speaker. The states are read again when somebody reads the snapshot and they are more than ten seconds old, and after
each use of a switch. Without an answer for 30 seconds a state is `unknown`.

`GET /api/v1/device/<device>/on`, `/off` and `/toggle` take `screen=<id>` with such an id. The answer has `action` (`on` or
`off`) and the `screen` with its id and name. An id that is not in the list is a 400 `SCREEN_UNKNOWN`. A toggle reads the
state first, and answers 409 `SCREEN_STATE_UNKNOWN` when it is not known. Going off, the screen is saved first, and a call
on the device keeps it on with 409 `DEVICE_BUSY`.

## The report format

[`device-report.v1`](../../../shared/contracts/devices/deviceReport.mjs) is the one shape for what a device says about
itself. Only `deviceId` and `build` are required. Readings out of range are dropped, so a missing number is shown as
missing. Linux terminals send it, and take their [commands](commands.md) the same way. A paired Mac app sends its build and
start times once a minute and takes no commands. The other sources above read what
devices already send, through the same build and vitals rules.

`health` lists what a device checks on itself: its page, its sound, its services, the link to its television. Each entry is
`ok`, `warn` or `failed`, with a reason. `displays` says whether a television the machine feeds is connected; for a
[pair of screens](screen-pairs.md) the device's record then says whether that television is on. `use` says when somebody last touched
it and whether it is making sound.

## The hardware manifest

A report can carry `manifest` ([`hardware-manifest.v1`](../../../shared/contracts/devices/hardwareManifest.mjs)): the USB,
display, Bluetooth, Wi-Fi and Ethernet hardware the device sees now. The server drops one it cannot read and keeps the
rest of the report.
[HardwareManifests](../../../__backend/src/3_applications/devices/services/HardwareManifests.mjs) keeps the last one of
each device in `hardware/hardware-manifests.yml`, with the server's time.

- What a device no longer lists stays for 30 days, with `connected: false` and `lastSeenAt`: at most the 256 newest of each
  interface.
- A device that has sent no list for 30 days is dropped from the answer and the file. The names stay in
  [the names file](hardware-names.md).
- An interface that becomes `not_readable` keeps its last items as they were, with their time.
- An item with an ID of its own is connected only to the device that listed it last. That stays so when that device stops
  listing it or the server restarts: only a new list from another device connects it there.
- `name` is [the household's name](hardware-names.md) and `reportedName` the device's.
- `receivedAt` is when the server received the last list. `current` is false once that is more than 10 minutes ago, and
  after a server restart until the device sends a list. `connected` then says how it was at `receivedAt`. A device that
  sleeps for longer than that is not current while it sleeps.
- The file is written when something changes, and at most once a day for the times alone.
- While the file cannot be read, lists are only kept in memory and the file is left as it is
  (`hardware.manifests.unreadable` in the log). When it can be read again, the two are joined. Only a missing file means
  that nothing was kept.

`hardware.manifest.not-kept` in the log means that a list could not be kept; the rest of the report and the commands go on.
`hardware.manifest.dropped` in the log gives the number of items sent and kept when some were not understood, as from a
newer build. `dscli device hardware [ID]` prints the list.

## The Devices page

`/admin/household/devices` reads `GET /api/v1/fleet/devices` every 15 seconds while it is on screen. If Station stops
answering, the page keeps the last answer, says so and offers Retry. `devicesModel.js` decides what it says; it has no React in it.

A device appears once, in the first section that fits:

| Section | Who is in it |
| --- | --- |
| Playing now | Something is playing or paused. The button uses the normal session transport command |
| Needs a look | A Break in progress; not heard from for over an hour; an older build; overheating; storage 90% full; a kiosk that [isn't fully locked](kiosk-lock-watch.md) or can't say; battery at 15% or less and not charging |
| Used in the last 24 hours | In use during the last day, shown by the quarter hour |
| Not in use | The other screens and speakers |
| Boards, Other gear | Everything else, folded to one line |
| Station equipment | What is attached to each station, with [the household's names](hardware-names.md) for it. Folded; absent when no station reports any |
| Stop controls | Timed Stop and what each device made of it |

Needs a look has one row per cause. A hub that is missing explains its speakers, so they are not listed too.

`?device=<id>` opens one device: beside the list where there is room, in its place on a phone. The panel shows only what
the device has reported, and only the actions that work for it today.

A device with several screens is one row. Its panel lists them by name (`screens`), says which is the main one and whether
each is on, and offers Reload and Screenshot where the screen takes them. These go to that screen's page
(`POST /api/v1/fleet/<page>/commands`). A screen in use is not reloaded until somebody chooses Reload anyway.
