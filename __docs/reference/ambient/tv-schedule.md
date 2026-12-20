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

A dot's short release arms Active (dot 1) or Showtime (dot 2) for the configured interval; Play starts the armed tier or Art while the TV is off. A long press clears the arm. A double press clears it and, while playing media or Active, requests a guarded step back to Art; from Art it goes Home. On an active screen, Play toggles playback, previous/next send one skip, and volume sends one hardware step. Hold-repeat volume actions are not mapped by the example. No screen or sound feedback is required for arming.

## Legacy scheduled windows

The legacy scheduler reads `schedule:` from `data/household/art/artmode.yml`. Windows use `days`, `start`, `end`, `preset`, and an optional `device`; it reloads the configuration each tick. It wakes a preset at the start and can power off at the end if it still owns the session. Its persisted state is `data/system/state/ambient-runtime.yml`. This older window behavior is independent of guarded one-shot ambience and should not be scheduled over the same screen at the same time.

## NFC sticker levels and themes

| Sticker level | Selector tier | Room programming |
| --- | --- | --- |
| Silent | `art` | Still or rotating artwork |
| Ambient | `active` | Artwork with music |
| Active | `showtime` | Reviewed video |

The room preset owns artwork rotation, cadence, music and volume. Automatic resolves the occasion at tap time and can use a quieter available tier for that occasion. A pinned theme requires the selected level. Delivery failure ends the attempt.

To opt in, copy the desired entries from the example selector’s `themes` map into the room selector. For Silent Christmas, point `christmas.art` to `art:christmas-sacred` backed by a fixed Christmas collection so July taps still show Christmas. For Ambient, configure `christmas.active` with the same collection and music. For Active, configure the reviewed Showtime query and its matching `reviewProfile`. For Silent Americana, set `americana.art` to `art:americana` backed by the fixed Americana collection. The example names the required references. [Example room selector](../../configuration/demo/data/household/ambience/living-room.example.yml)
