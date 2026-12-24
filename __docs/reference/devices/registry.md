# Device registry

One list of every device in the household: whether Station can hear it, which build it runs and how it is doing.
[DeviceRegistryService](../../../__backend/src/3_applications/devices/services/DeviceRegistryService.mjs) builds it, from
the sources set up in [deviceRegistry.mjs](../../../__backend/src/5_composition/modules/deviceRegistry.mjs).

| Route | Answers |
|---|---|
| `GET /api/v1/fleet/devices` | Every device, one record each |
| `GET /api/v1/fleet/status` | The hardware and services that are not screens or speakers (the phone's Devices tab, Other) |
| `GET /api/v1/fleet/:id` | One source's details and recent log events |

All three need the installation owner's `installation.fleet.read`.

## What goes into a record

| Part | Comes from |
|---|---|
| Name, type, place, icon | The household's `hardware/devices.yml` |
| Connection, vitals, build | The device's sources: board frames, screen heartbeats, an Android app's status, the playback hub, Home Assistant, a panel's telemetry |
| Newest build | The household's `hardware/device-builds.yml`, by target |

A device can have several sources. The garage screen and its sensor bridge are one box, so they share one record. A
source marked `listed: false` stays out of `/status`.

`now` is what a player says is on, from its last heartbeat. `usedAt` lists the quarter hours it was playing in the last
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

## The report format

[`device-report.v1`](../../../shared/contracts/devices/deviceReport.mjs) is the one shape for what a device says about
itself. Only `deviceId` and `build` are required. Readings out of range are dropped, so a missing number is shown as
missing. No route takes these reports yet: today the sources above read what devices already send, through the same
build and vitals rules.
