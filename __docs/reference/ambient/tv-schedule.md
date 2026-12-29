# Ambient TV programming

Dayside Station supports guarded, one-shot ambience requests and a separate legacy window scheduler. Both are dormant until configured. The [example selector](../../configuration/demo/data/household/ambience/living-room.example.yml) is not installed configuration; its references are placeholders.

## Guarded ambience

Install a selector as `data/household/ambience/living-room.yml`. Version 1 names a configured screen, an IANA `timeZone`, and all six program rows. Each row can omit unavailable tiers. Art and Active references use `art:<slug>`; Showtime references use `query:<slug>`. Slugs contain lowercase letters, digits and hyphens. Create the referenced presets, review profiles and saved queries separately; a reference alone does not approve content.

- **Art** rotates artwork silently. A review-profile preset uses the row's `reviewProfile`, `advance: timer` and no music or matching block. A collection-backed preset can use its configured art collection directly.
- **Active** adds a music queue to artwork. A review-profile preset uses `matching.profile` and a queue that intersects approved recordings. A collection-backed preset must use the same `collection` as that row's Art preset and add a music queue; this keeps the image pool identical while adding sound.
- **Showtime** plays reviewed videos with their own sound. Its saved query uses `type: reviewed-rotation` and `params` containing the row's `profile`, a rotation `program` and `timeZone`. Entries require explicit per-performance approval; timed clips also require the reviewed start and end to match their sidecar.

For example, `data/content/lists/queries/ambient-general.yml` can point to a reviewed program:

```yaml
type: reviewed-rotation
params:
  program: concerts
  profile: general
  timeZone: America/Los_Angeles
```

Its program lives at `data/content/lists/rotations/concerts.yml`. A group names `video` for complete recordings or a single `query:<slug>` surround-segments source for clips. Each exact `plex:<id>` or `plex:<id>#<n>` entry needs `status: approved`, the row in `profiles`, `reviewer`, `reviewedAt`, and `evidence`. Clip entries also need their exact `segment: {start, end}` in seconds. Hold candidates until the exact recording or cut has been reviewed; a missing or changed cut is excluded. Artwork and music reviews belong in `data/household/art/ambiance.yml`, and presets in `data/household/art/artmode.yml`.

Selection uses the configured local date: June 28–July 4 first; then Christmas from the day after US Thanksgiving through January 6 (Sunday sacred, Wednesday and Saturday secular, other days mixed); then other Sundays; then general. Showtime falls back to Active and then Art; Active falls back to Art. Fallback stays in the selected row. If no choice is available, the request leaves the screen alone.

`POST /api/v1/device/<device-id>/ambience` accepts `{ "tier": "art" | "active" | "showtime", "source": "api" | "schedule" }`; both fields are optional and default to Art and API. A scheduled request also needs `schedule.vacation_entity` in the selector, an explicit off reading for that entity, and a Christmas or July 4th occasion. A scheduler such as Home Assistant may send this one request; Dayside Station does not create a timer or automatic stop for it. Automatic starts require the individual TV power sensor to report off and yield to occupied playback, including paused media. Delivery errors do not cause another tier to launch.

## Optional MQTT controller

The selector's optional `controller` block sets a literal `mqtt_topic`, positive integer `arm_ms` and `settle_ms`, and `actions`, a map from raw MQTT action payloads to semantic actions. The example lists all supported mappings. Use the actual observed payloads as keys; unmapped actions are ignored. MQTT must also be enabled and configured for the server. An invalid controller block disables the controller without disabling the selector. Observe the physical device's complete press/release sequence and timing before enabling it.

Press the one-dot button for Active or the two-dot button for Showtime. Repeated taps renew the selection. A long press clears it. Play starts the selected mode even when Art is already showing. With no selection, Play starts Art when the TV is off or toggles playback on an active screen. On an active screen, previous/next send one skip, and volume sends one hardware step. Hold-repeat volume actions are not mapped by the example. No screen or sound feedback is required for arming.

## Legacy scheduled windows

The legacy scheduler reads `schedule:` from `data/household/art/artmode.yml`. Windows use `days`, `start`, `end`, `preset`, and an optional `device`; it reloads the configuration each tick (once a minute). This older window behavior is independent of guarded one-shot ambience and should not be scheduled over the same screen at the same time.

**Start.** At the first tick at or after `start`, the scheduler loads `art:<preset>` on the window's screen and records that it owns that screen's session. It does not start a window when:

- the server's first tick after a restart already finds the start passed (no surprise power-on after a restart);
- the first tick to see the window comes at or after its `end` (ticks were missed; nothing is loaded and nothing is powered off);
- the screen reports a video playing.

A load that throws, or that the load service answers with `ok: false`, leaves no ownership, so that window never powers the screen off.

**Ownership is per screen.** State holds one owned session for each screen, so windows on two screens can overlap without affecting each other. On every tick, a screen that reports any scene other than the one the schedule loaded (another preset, the home screen, a video) stops being owned at once. Putting the same preset back by hand later does not restore ownership.

**End.** At the first tick at or after `end`, the scheduler powers the screen off only when all of these hold:

- the schedule still owns that screen for this window;
- the screen has reported within the last 15 seconds, and that report shows the scene the schedule loaded (`art:<preset>`);
- the screen is not playing.

Otherwise it releases the window and leaves the screen on. In particular, a screen whose reports have stopped is treated as unknown, never as idle: the screen stays on. A screen client that reports no scene at all can therefore be started by a window but is never powered off by one.

**Weaker than guarded ambience.** The legacy scheduler checks only the screen's own reports. At the start it yields to a playing video but not to paused media, and it does not read the TV power sensor, the vacation entity, the occasion or an active call. Those checks belong to guarded ambience (above). Use guarded ambience where they matter.

Its persisted state is `data/system/state/ambient-runtime.yml`: `handled` (which window edges were seen today) and `owned`, a map from screen id to `{ key, preset, display, startedAt }`. A file from before per-screen ownership holds a single `owned` record with a `device` field; it is read as ownership of that one screen and rewritten in the new shape on the next tick.

## NFC sticker levels and themes

| Sticker level | Selector tier | Room programming |
| --- | --- | --- |
| Silent | `art` | Still or rotating artwork |
| Ambient | `active` | Artwork with music |
| Active | `showtime` | Reviewed video |

The room preset owns artwork rotation, cadence, music and volume. Automatic resolves the occasion at tap time and can use a quieter available tier for that occasion. A pinned theme requires the selected level. Delivery failure ends the attempt.

To opt in, copy the desired entries from the example selector’s `themes` map into the room selector. For Silent Christmas, point `christmas.art` to `art:christmas-sacred` backed by a fixed Christmas collection so July taps still show Christmas. For Ambient, configure `christmas.active` with the same collection and music. For Active, configure the reviewed Showtime query and its matching `reviewProfile`. For Silent Americana, set `americana.art` to `art:americana` backed by the fixed Americana collection. The example names the required references. [Example room selector](../../configuration/demo/data/household/ambience/living-room.example.yml)
