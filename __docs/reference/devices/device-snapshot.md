# DeviceSnapshot v1

A DeviceSnapshot answers “What can this reader see happening on this device now?” Station combines independent observations in memory and filters them for each request. Use the [selected SessionSnapshot](README.md) for playback commands, moves and queue ownership. An activity can take focus without acquiring the player.

[Access](#access) · [Publish](#publish) · [Read](#read) · [Wire fields](#wire-fields) · [Surround Shuffle](#surround-shuffle) · [Activity catalog](#activity-catalog) · [Contexts](#contexts) · [Progress and links](#progress-and-links) · [Worked cases](#worked-cases)

## Access

At startup Station reads `household/hardware/device-activity.yml` for the default household. The [loader](../../../__backend/src/5_composition/modules/deviceActivityRollout.mjs) expects exactly these three keys. A missing or malformed file disables both roles. A wrong ID is left out alone and logged as `device-activity.rollout.entry-ignored`.

```yaml
version: 1
publishers: []
readers: []
```

Add canonical reporting device IDs to `publishers` and verified **caller** device principal IDs to `readers`. Restart to reload. Leases, reports and revision history disappear on restart.

The [dispatcher](../../../__backend/src/5_composition/access/deviceDispatch.mjs) checks enrolled device workloads and grants independently of those lists. Use the canonical target throughout. A paired station can use its existing cookie on the [dedicated HTTPS origin](../../../__backend/src/4_api/middleware/screenIdentityResolver.mjs) with same-origin writes. Neither a selected screen, a fleet declaration, an account session nor room display access establishes these permissions.

| Operation | Required access |
| --- | --- |
| Publish | Enabled publisher writing to itself with `device.write`. No alias writes. |
| Read one | Enabled reader with `device.read` on the enabled publisher. |
| Discover | Also require `device.read` on the fleet. Each target still needs its own grant. |

**Before access rules are enforced** ([access mode](../iam/access-mode.md) `off` or `warn`) [nobody at home is refused](../iam/warning-mode.md#who-may-refuse). Any page at home reads every listed publisher, one at a time or all together. A page that is a listed publisher, by its pairing or by the name it gives, writes to itself. The readers list does not apply. A device that is not a listed publisher is a 404 at home, to read or to write. Outside, a signed-in administrator reads; other accounts do not, and a person never writes. A read from outside by nobody at all (no sign-in, no pairing) is a 401, anything else refused is a 403: a phone somebody owns signs its owner in again after a 401 and repeats the read. See [pairAhead](../../../__backend/src/5_composition/access/pairAhead.mjs).

**Current HTTP visibility** covers household schemas and their queue items. The dispatcher supplies no personal activity, person or measurement permissions. It names what may be done to an activity only to a reader whose command that device would accept. The [projection](../../../__backend/src/3_applications/devices/services/DeviceActivityProjection.mjs) supports narrower item policies and additional grants for other callers. Never infer omitted values from older reports, counts or related activities.

## Publish

A root `StationApp` opts into the browser slot with `publishState: true` and a canonical device ID. Browser-only presentations can opt into their existing browser identity with `browserActivity: true`. Neither setting grants access. Nested presentations inherit the root transport and register activities with `useDeviceActivity`. The final root unmount closes the lease. Playback commands still use the selected SessionSnapshot.

Mount `useStationSnapshot()` from `screen-host/browser/station.mjs` only where a view needs the server-filtered summary. It returns `{status, summary}` and exposes a summary only while ready. A device or sign-in change starts a fresh read. A refused read clears the summary without stopping local controls.

For input diagnostics, group `station.input` logs by the ephemeral press `id` and follow `elapsedMs` from `received` through `mapped` to `delivered`. Mapping identifies a candidate action. Check the delivery `disposition` for capture, dispatch, suppression, failure or an unhandled action. Dispatch alone cannot establish that a device completed a command. These logs stay out of activity reports.

Use the existing [browser host](../../../__capabilities/screen-host/browser/publishers/activityStore.js) or native owner where possible. Direct clients POST JSON to `/api/v1/device/:deviceId/activities?version=1`. Every body includes `protocol` set to `device-activities.v1` and an `action`.

1. Send `open` with a nonblank runtime `instanceId` up to 128 characters and `slot` of `browser`, `native` (player) or `native-ui` (window). Keep the returned string `lease` private. Use returned `serverTime` plus elapsed monotonic milliseconds for observations, and set the clock again from the `serverTime` of every later answer, a 409 included: two computers drift apart. Opening replaces the prior owner and clears its slot.
2. Send `replace` with that lease, a strictly increasing nonnegative integer `revision` per lease and the **entire slot**. The reply's `revision` belongs to the device. The synthetic example below assumes an open lease on `demo` and a clock aligned with Station.
3. Omit ended activities on the next replacement. An empty array clears this slot. Send `close` with the lease to release it (204).

```json
{
  "protocol": "device-activities.v1",
  "action": "replace",
  "lease": "example",
  "revision": 1,
  "report": {
    "mode": "full",
    "observedAt": 1800000000000,
    "activities": [{
      "id": "run", "schema": "game.session", "version": 1,
      "label": "Chess", "primary": false, "focused": true,
      "payload": {"gameId": "chess", "title": "Chess", "phase": "playing"},
      "progress": [{"key": "round", "kind": "rounds", "unit": "rounds",
        "direction": "up", "current": 2, "rate": 0, "advancing": false}]
    }]
  }
}
```

`mode`, `observedAt` and `activities` are required here. Optional `status` uses the fields below. If supplied, report `version` must be 1, `revision` must match the replacement and `deviceId` must resolve to the authenticated device. Keep identity out of the request's top level. Observations must be nondecreasing since opening and less than 15 seconds old. One up to 5 seconds ahead of Station's clock is moved back to it, with every `sampledAt` in it; a later one is refused. The browser sends initially, debounces changes for 500 ms and heartbeats every 5 seconds. The [service](../../../__backend/src/3_applications/devices/services/DeviceActivityService.mjs) expires ordinary reports 15 seconds after observation. Server speaker probes can have their own cadence.

A 400 indicates malformed protocol or request parameters. Check revisions, report validation and stale ownership on 409. Reopening would clear the last good set. On 403 with `ACTIVITY_LEASE_LOST` reopen and sample afresh. On 401, plain 403, 404 or 405 discard the lease and stop replacements. Browser and Android both open again after a minute; the browser also does so at once when its connection comes back.

## Read

All [routes](../../../__backend/src/4_api/v1/routers/deviceActivities.mjs) below use GET under `/api/v1/device`. Treat responses as private and uncached.

A browser screen sends a change half a second after it happens, together with any others made meanwhile, and its full report every five seconds. A report in which only a running clock with its `sampledAt` moved is left to the five-second one: viewers carry the clock on by themselves. A clock that was moved by more than two seconds, a seek, is sent as a change.

| Path | Result and UTF-8 JSON budget |
| --- | --- |
| `/activities?version=1` | Object with a `devices` array of the summaries this caller may see, one per device, and `withheld`: how many were left out. No polling cursor or configured-roster guarantee. |
| `/:deviceId/activities?version=1` | Summary, 8 KiB per device. Append `&since=N` to wait up to five seconds if unchanged. Even a timeout can return the same revision. |
| Same path plus `&view=detail&revision=N` | Visible activities, primary first, 32 KiB per page. |
| Same path plus `&view=extended&revision=N` | Visible queue `items` in place of `activities`, 128 KiB per page. Each item includes its `activityId`. |

Start from summary on connect or reconnect. Pin detail and extended to that device revision. Follow each optional decimal string `cursor` by appending `&cursor=VALUE` with the same view and revision. Stop when absent. Assemble all pages before selecting primary. Reject repeated cursors or mismatched devices or revisions. `since` is exclusive to single-device summary without `revision`. Use unsigned decimal integers without leading zeros. On 409 discard partial pages and restart. Station may drop previews and current thumbnails to fit. A row too large for its page can yield 413. Clear cached activity on failure or lost access.

The Media fleet opens at most three single-device reads at once, including the initial reads. A 403 on a summary or any detail page clears that screen’s activity and stops its poll for the current viewer. Reconnecting or changing the list of screens leaves that decision in place. Somebody who comes back to the page a minute or more later asks again; a household screen does not. A 409 means the access rules changed during the read, and a 503 that the server could not tell: both read as failed and are asked again. A session change or a different viewing screen starts fresh. Playback controls keep their own access checks.

The sampled `fleet.activity-stopped` event records the page category, status 403 and the number of paused targets for this viewer. It omits screen IDs, links and activity contents.

## Wire fields

All examples use synthetic IDs. Text means a nonblank string, count a nonnegative safe integer, ordinal a positive count, time a UTC Unix millisecond count. Keep zero and false. Omit unknown optional fields unless a nullable media field allows null.

| Device field | Type and meaning |
| --- | --- |
| `version`, `deviceId` | Required integer 1 and canonical text ID. |
| `revision` | Required count local to this device and Station process. Contact, launches and expiry can advance it without a new activity. |
| `activities` | Required array on summary and detail. Summary contains zero or one primary row. |
| `observedAt` | Time required for nonempty activities. Latest observation can outlive a report. |
| `lastContactAt` | Optional time of Station receipt. A cached poll can prove contact without refreshing activity. |
| `lastContactAgoMs` | Optional count beside `lastContactAt`: how long ago that was when Station answered. A reader dates it on its own clock at receipt, so that no two clocks are compared. |
| `contactOnly` | Optional literal true before any report, including an unseen device at revision zero. |
| `launch` | Optional object with text `updatedAt` and `phase` of starting, delivered, started, queued or failed. Launch state alone cannot establish playback. |
| `status` | Object emitted even when empty. Every member below is optional. |

`status.reachable` is Station's boolean contact decision. `ready` is a separate boolean. `hub` and `speaker` each carry a boolean `reachable`. Speaker probes alone cannot renew screen contact. `browserId` is text and `capabilities` combines configured and reported text arrays. `display` can contain boolean `power`, text `mode` and percent `brightness`. `audio` can contain text `route`, boolean `muted`, percent `volume` and a [channel ID](../../../shared/contracts/audio-mix/channels.mjs) array `channels`. Percent ranges from 0 to 100. `screens` is there for a [device with two screens](screen-pairs.md): each has `id`, `name`, `power` (`on`, `off`, `no-picture`, `unknown`) and `role` (`main`, `sidecar` or null). The station adds it; a device cannot report it. `switches` lists the screens [a remote can switch](registry.md#switching-a-screen-on-and-off): each has `id`, `name` and `state` (`on`, `off`, `unknown`). The station adds it for every device that has one. Missing status means unknown.

A browser starts Chess above. Station validates and [merges](../../../shared/contracts/device-activity/merge.mjs) it, filters for a household reader and returns this first detail page assuming immediate receipt and no configured capabilities. In this case summary has the same shape.

```json
{
  "version": 1, "deviceId": "demo", "revision": 1,
  "observedAt": 1800000000000, "lastContactAt": 1800000000000, "lastContactAgoMs": 0,
  "status": {"reachable": true},
  "activities": [{
    "id": "run", "schema": "game.session", "version": 1,
    "label": "Chess", "primary": true, "activatedAt": 1800000000000,
    "payload": {"gameId": "chess", "title": "Chess", "phase": "playing"},
    "progress": [{"key": "round", "kind": "rounds", "unit": "rounds",
      "direction": "up", "current": 2, "rate": 0, "advancing": false}]
  }]
}
```

Each input row requires text `id`, `schema` and safe `label`, positive integer `version`, boolean `primary` and object `payload`. Optional `parentId` points to another activity by ID. IDs must be unique across slots. Cycles fail and orphans disappear recursively. Optional `contexts`, `progress` and `links` are arrays. Optional `audience` is an object.

Station preserves `activatedAt` across heartbeats for the same ID, schema and playback session. It caps the initial optional time at observation. Optional booleans `focused` and `foreground` guide selection and disappear on output. After filtering, focused non-app activities and foreground playback rank first, focused or foreground `app.running` second, all others third. Newest activation wins ties, then a focused row, then ascending ID. After a station restart every row of a screen has the same activation, so a document stands before the player that holds it. The input primary flag cannot force a win.

[LibraryApp](../../../__app_modules/media/media-library/browser/fleet/FleetProvider.jsx) can discover devices when configuration is empty, then long-polls summaries and assembles detail. Its [activity view](../../../__app_modules/media/media-library/browser/fleet/ActivityView.jsx) can show Chess and round progress alongside other rows. [Android](../../../__capabilities/media-service/android/media-service/payload/src/main/java/dev/daysidestation/dayside/cap/mediaservice/ScreenRemote.java) uses fleet labels alongside its separate playing read and fetches detail on demand with one retry on conflict. It reads both as the phone's signed-in owner. Its remote draws only the controls that the screen takes and the activity's own `controlTarget` names: the document's when one is open, and play, pause, skip and Move of what plays. Controls with no word in that list, such as seek and volume, stay, and an activity that lists nothing keeps every button. An empty list takes the transport away, and Station sends one for an activity that named only actions it does not know. The page, zoom and fit come from that same activity and from nowhere else. After a lost read they stand for 15 seconds. A document with a `view` and no `controlTarget` is shown without keys: its reader may not control the screen. While the remote is open it waits on `since` for the next change. Its [renderer](../../../__capabilities/media-service/android/media-service/payload/src/main/java/dev/daysidestation/dayside/cap/mediaservice/DeviceActivities.java) says a row as the web does (see [What a remote offers](#what-a-remote-offers)). A workout's detail says its one progress, then the vitals of each rider the reader may see, which come in the payload (`participants`) and are no progress. From an older station that sends several, it says each.

A remote keeps the open document for 15 seconds after the first lost read (no answer, or a 5xx) and drops it at once on 401, 403 or 404. The session says only that a document is open, and its queue row the page a move goes on from. The phone draws the document's `cover` as the picture of the item that holds it, or on its own where no player holds it.

Use a safe label for unknown activity versions and omit unsupported optional contexts. The shared `readSnapshot` normalizer drops invalid known rows. Of a kind or version it does not know it keeps the label, the progress, the `controlTarget` and the `controls`, and strips the payload. It leaves out a kind of progress it does not know and keeps the row. Retain page metadata such as `lastContactAt` separately. With no activity response, revision zero or `contactOnly: true`, LibraryApp can use separately authorized legacy playback. Respect any other empty set, including filtered, expired or cleared results.

## Surround Shuffle

Use the [effective session helpers](../../../shared/contracts/media/effectiveSession.mjs) for explicit item windows. Preserve the full content ID and match the queue occurrence. A chapter or suffix alone establishes no bounds.

| Surface | Segment [2665, 2915) at recording second 2767 |
| --- | --- |
| Owner capture, legacy live and replay, HTTP session | `position` 2767 in the original recording. |
| Activity summary and detail | `position` 102, `currentItem.duration` 250, `remainingSeconds` 148. At rate 1 while playing, `etaSeconds` 148. |
| Activity detail | `currentItem.source.positionSeconds` 2767 and `currentItem.segment` with `start` 2665 and `end` 2915. Separate contexts use `startSeconds` and `endSeconds` when published. |
| Seek bar and commands | Display 1:42 of 4:10 with 2:28 left. Restart at 2665. Selecting 0:30 sends `seekAbs` 2695. The player maps to renderer time once. |

Elapsed time is clamped to the window. Remaining time requires a known positive duration and non-live item. ETA divides remaining by positive playback rate while playing. Preserve recording seconds for moves and recovery.

### Playback payload

Playback input follows [SessionSnapshot](../../../shared/contracts/media/shapes.mjs). The activity validator adds mix and audience checks.

| Required field | Publisher shape |
| --- | --- |
| `sessionId`, `state` | Text ID and one of idle, ready, loading, playing, paused, buffering, stalled, ended or error |
| `currentItem`, `position` | Null or item object with text `contentId` and `format`, plus a separate nonnegative position in seconds. Optional `positionKnown: false` says that it was not read and 0 stands in for it. |
| `currentItem.library` | Optional text: the title of the library the item is from, such as `Music`. In summary and detail. Absent when its source has no library. Queue rows leave it out. |
| `queue` | Object with `items` array of objects requiring text `contentId` and `queueItemId`, integer `currentIndex` and count `upNextCount` |
| `config` | Object with boolean `shuffle`, `repeat` of off, one or all, nullable text `shader` and numeric `volume` from 0 through 100. Optional `playbackRate` is a number or null. Optional `volumeKnown: false` says that the level was not read and `volume` only stands in for it: readers show it as not known and nothing sets a level from it. |
| `meta` | Object with text `ownerId` and timestamp string `updatedAt` |

| Optional playback field | Publisher shape | Reader projection |
| --- | --- | --- |
| `audience` | Non-null object with `activity` of workout, story, lesson, game, video or music and a `people` array. Each person requires text `id` and `role`. Omit guest names. | Only permitted people can appear in detail under the activity row's `audience`. Current HTTP readers of a snapshot receive none. Instruct's list of places names the household members to an instructor, after its own access check. |
| `controls` | Non-null [session controls](../../../shared/contracts/media/sessionControls.mjs) object. Start with `createDefaultSessionControls()` to include required nullable fields and the notes array. | Never returned: a reader takes them from the player's session. |
| `filter` | Null or object requiring text `contentId`, boolean `on` and `level` of none, machine or parent. Optional `profile` and `part` are strings or null. | Omitted from all activity views. |

A compact heartbeat carries at most the current queue occurrence and two previews limited to 2048 bytes each. Avoid duplicate authoritative playback session IDs. A matching authoritative session takes precedence over legacy activity.

Both reader views serialize `queue` as `{"items":[],"currentIndex":-1,"upNextCount":0}` even with a full queue. Item fields are limited to content and occurrence IDs, format, title, artist, album, duration, thumbnail and priority. Detail can add capture time, source, segment, mix and permitted `upNext` and `nextFeatured` previews. The latter skips breaks. Extended pages can recover a compact report's queue only from a unique matching legacy selection with matching owner, session, queue revision and occurrence. Never rebuild control state from a preview.

[Playing counts](../../../__backend/src/3_applications/devices/services/DeviceSessionApiService.mjs) deduplicate online legacy sessions in playing or buffering by canonical device. Activity rows add no votes. Keep independent replay and command transport IDs even for the same device. Primary, links and visible session IDs confer no command authority.

## Activity catalog

The [registry](../../../shared/contracts/device-activity/registry.mjs) defines these v1 **publisher payloads**. Fields are text unless indicated. Seconds and rates are nonnegative finite numbers. Percentages are numbers from 0 through 100 inclusive. Counts are nonnegative safe integers and ordinals start at 1. Optional metadata is selective. Most reader rows expose only registered scalars.

| Schema | Required keys | Optional data and lifetime |
| --- | --- | --- |
| `call.session` | phase | audio, video booleans during a call attempt. Phase is ringing, negotiating, connected, degraded, reconnecting or ended. |
| `camera.live` | feedId | deadline (time), returnCondition while mounted |
| `navigation.browse` | collectionId | depth (ordinal) while visible |
| `scene.display` | sceneId | rotation, paused (boolean), deadline (time), returnCondition while visible |
| `learning.session` | courseId, phase | contentId, checkpoint (ordinal), waitingReason, accuracyPercent (percentage), wordsPerMinute and cardsPerMinute (rates) during a lesson. The `label` names it: the lesson's own title, else the School's public name for the activity, such as Quiz |
| `reading.session` | workId | chapter, verse, page (ordinals), narrator, title, cover (a picture address), nearby (up to 8 of `page` and `picture`: small pictures of the pages around the open ones, in the detailed view) while visible. Station fills `cover` from the player that holds the document |
| `supervision.session` | state | remainingSeconds while enabled. State is allowed, blocked, approval-pending or checking. |
| `media.slideshow` | queryId | runId, title, phase, ordinal and photoOrdinal (ordinals), count and photoCount (counts), cover during a show |
| `art.display` | None, use an object | artworkId, title, artist, viewMode while visible |
| `app.running` | appId | mode while mounted |
| `media.playback` | sessionId, state, currentItem (object or null), position (seconds), queue, config and meta (objects) | hiddenControls, muted, ducked (booleans), volumePercent (percentage), audience and controls (objects), filter (object or null) during playback including pause |
| `piano.practice` | instrument, performing (boolean) | voice, exercise while open, cover (the piece's picture) |
| `piano.studio` | recording (boolean) | None. A recording's length is its progress |
| `game.session` | gameId, title, phase | runId, platform, runtime, systemId, playSeconds, participants (text array), turn, scores (finite number array) per run. A console game's progress is how long it has been played |
| `agenda.session` | agendaId | step while active |
| `fitness.workout` | sessionId | exercise, riderCount, ringsTotal (counts), participants (object array) while active |

An open score reports the bars on the screen as its [progress](#progress-and-links): `noun` measure, counted from 1 in the order
of the document. The number printed on a bar can differ, and belongs in `label`.
A [companion screen](../core/screen-framework.md#two-screens-in-one-room) marks that part on the whole document.

Camera and scene return conditions are `none`, `dismissed`, `timeout-or-dismiss` or `end-or-dismiss`. A game detail can include scores and generic turns such as White or Team 2. Participant arrays from games stay off reader rows.

## Contexts

Context payload fields are text unless marked otherwise. Fields ending in `Seconds` are nonnegative numbers. Each [context](../../../shared/contracts/device-activity/contexts.mjs) has text `schema`, integer `version` 1 and object `payload`. Use once per activity unless marked repeatable. Summary can carry lifecycle. Detail uses the following allowlist for household rows.

| Schema | Required payload | Host and projection |
| --- | --- | --- |
| `lifecycle` | state, phase, transitionedAt (time) | Any. States include starting, active, paused, waiting, interrupted, ending, ended, failed and unknown. |
| `interruption` | activityId, returnTarget, condition | Input only |
| `sharedSession` | activityId, sessionId, role | Visible activity reference |
| `producer` | instanceId, authority (nonempty text array), method | Input only |
| `outputs` | deviceId, kind | Repeatable local audio or display, optional available boolean |
| `controlTarget` | activityId, actions (text array) | Repeatable. What may be done to a visible activity on this device now, by the names of the commands: play, pause, skipNext, skipPrev, music-behind, move, and what an open document takes. Station passes on the names it knows. Only for a `media.playback` whose page sent no such list does it work them out, from its state and queue. An empty list says nothing may be done, and is also what is left of a list with only unknown names. A reader without control permission gets no list at all. Requires control permission. An activity that lists its own actions and leaves out `move` would be lost on another screen, and [keeps the one it is on](screen-pairs.md). |
| `controls` | activityId, items (1 to 8 of `id`, `label`, optional `confirm` and `available`) | What the app itself lets people do to this activity now, in its own words, such as End workout or Next picture. In detail only, for a reader who may control the screen. |
| `view` | zoom (1 is the page at its fit), fit (page or width), layout (single or double) | How a document is shown. In the summary too. |
| `origin` | kind | local, remote, scheduled or inherited |
| `observation` | method | direct, inferred or unknown, optional sampledAt time |
| `attention` | activityId, reason | Repeatable self-reference on learning or supervision for checkpoint, blocked or approval-pending |
| `completion` | kind | natural, loop, live, indefinite, dismissal, goal or budget |
| `source` | contentId | Playback recording, optional durationSeconds, positionSeconds, title, artist, art |
| `segment` | startSeconds, endSeconds | Playback with start strictly before end, optional title |
| `episode` | showId | Playback, optional seasonId and episode ordinal |
| `audience` | people (person object array) | Personal. Eligible people appear under row audience only. |
| `piano.game` | gameId | Game, optional mode |
| `emulation` | runtime | Game using RetroArch or EmulatorJS, optional systemId and systemLabel |
| `party` | sessionId | Game input only, optional role |

## Progress and links

An activity has one progress: seconds for a film, pages for a document, items for a list. Station works out the one of a `media.playback` itself, from its position, length and speed, so no player sends it and every reader shows the same. Readers get only one, the `preferred` entry or else the first, because older pages can send several. This holds for a workout too: its detail has one measure the reader may see, and the riders' vitals stand in the payload. The field stays an array, so older readers and pages keep working.

Each progress object needs a unique text `key`, `kind`, `unit`, `direction`, nonnegative numeric `rate` in units per second and boolean `advancing`. Advancing requires a positive rate. Optional fields include `sampledAt` (time), `label` and boolean `preferred` (at most one true). Measured kinds require `current` and allow `total` at least as large.

| Optional field | Says |
| --- | --- |
| `to` | The last one showing, when more than one does: two open pages run from `current` to `to` |
| `noun` | What the items of a `sequence` are: photo, measure or verse. With one, it is how far through the content; without one on playback, the place in the queue |
| `contentId` | The document it is measured in |
| `label`, `next` | The part showing and the one after it, such as an article |

`contentId`, `label` and `next` reach only a reader who may see that document.

Every viewer says it in the same words: `1:42 of 4:10`, `Pages 4–5 of 52`, `Photo 3 of 40`, `Measures 4–7 of 52`, `2 of 5 tasks`, `Round 2 of 5`, and `0:32 left` for time counting down. The `progressWords` in [the shared cases](../../../shared/contracts/device-activity/reader-cases.json) hold them.

### What a remote offers

The web and the phone say and offer the same for one activity. The `says` and `actions` in the shared cases hold both to it:

- **Title:** the name of the thing itself, or its label when it has none. An activity of an unknown kind has only its label.
- **Line below it:** the state of what plays, then the progress in words, then the `label` of the progress. What comes after it reads `Up next · …`.
- **Picture:** the cover, or the item's thumbnail.
- **A player's buttons:** the actions of the `media.playback` whose session is on, also under a slideshow or behind a score. With no such row, those of the primary activity, which may be of an unknown kind.
- **A document's buttons:** its own actions, beside the player's.
- **An app's own buttons:** the `controls` of the primary activity, with the labels as they come. A viewer knows none of them by name. It draws one with `available: false` as disabled, and asks before it sends one with `confirm`. When that activity lists no player's command (an empty `controlTarget`) and no player's session is on, the web draws its controls in place of the player's, Stop and "Stop and turn the screen off" included (`endsItself` in `frontend/src/lib/deviceActivity/activityActions.js`): the screen would refuse them. Devices and the device's own page go by the same function and draw the same `ActivityControls`. The bar at the foot of the Library has no buttons then and opens the device's page. The volume stays.

### When an offer is checked again

A button may be a moment old, so Station looks at the item again before it sends `play`, `pause`, `skipNext`, `skipPrev` or a document command. It reads the page's own `controlTarget`, for the `media.playback` of the session that is on, or for the open document.

| The page | Station |
| --- | --- |
| lists the command | sends it |
| lists others, only unknown ones, or none | answers 409 `CONTROL_UNAVAILABLE` and sends nothing |
| says nothing, or no longer reports | sends it if the [screen takes it](../media/media-app-technical.md) |

`play` and `pause` count as one: either name lets both through. A pause that begins a Move passes where `move` is listed. Stop, seek and speed are never held back by an offer. This comes after the check of who may control the screen and of what the screen takes (422 `UNSUPPORTED`), and a repeated `commandId` still gets its first answer.

### Giving an activity controls

Pass `controls` with the activity: `useDeviceActivity({ schema, payload, controls: [{ id, label, confirm, available, saves, warning, run }] })`. The report carries everything but `run`, which stays on the page. No screen, station or viewer code changes. `run` may answer `{ ok: false, code, error }`, or `{ ok: true, note }`: words that the web and the phone show to whoever asked, also when the activity has ended. `warning` (at most 120 characters) says what is lost; a viewer shows it with the question that `confirm` asks. Offer only what the app can already do, and leave out a control that has no meaning now.

A viewer sends `POST /api/v1/device/:deviceId/activity-control` with `commandId`, `activityId`, `action` (the control's `id`) and, for one that asks first, `confirmed: true`. It passes the same access check as every other command to a screen. The station answers 409 `CONTROL_UNAVAILABLE` for what the activity does not offer now, and `CONFIRMATION_REQUIRED` where the person was not asked. The screen checks again before it runs it. The station waits 5 seconds for the answer, or 12 for a control with `saves: true`, which saves before it answers. From a terminal: `dscli device controls ID` and `dscli device do ID CONTROL`.

| Activity | Controls |
| --- | --- |
| Art | Next picture, and Close for a picture somebody opened. The one a screen rests on stays. |
| Workout | End workout (asks) |
| Piano game | Leave game (asks until it is over) |
| Emulator game sent to or opened on a screen | Save and stop (asks). Answers after the save, with a `note` when the save is still on that screen; when it is refused the game stays and the answer is `SAVE_FAILED`. A game whose progress is not kept has Stop instead, with a `warning` |
| Video call | Hang up (asks) |
| Camera | Close |

A slideshow and a school video play in the shared player and take its actions. A party game has no pause or end of its own; Back and Home on the remote leave it.

| Kinds | Unit | Direction | Measure |
| --- | --- | --- | --- |
| `elapsed` | seconds | up | number |
| `sequence` | items | up | ordinal |
| `pages` | pages | up | ordinal |
| `tasks` | tasks | up | count |
| `rounds` | rounds | up | ordinal |
| `goals` | rings | up | count |
| `allowance`, `countdown` | seconds | down | number |
| `indeterminate`, `continuous` | none | none | omit current and total |

Links point outward from the row. Supply `kind`, text `deviceId` and exactly one target. `interrupts`, `resumes`, `supersedes` and `transferredFrom` require `activityId`. `accompanies`, `controls` and `mirrors` also allow `sessionId`. Optional `expiresAt` is an input time. Detail retains only unexpired links to another visible local activity or its declared shared session. Controls require separate permission. A missing or cyclic interruption path cannot restore a target. Observations never issue commands.

## Worked cases

- **Studio, music and a game.** Keep a mounted `piano.studio` reporting recording time alongside an independent `media.playback`. A focused Chess run can become primary while music continues. Attach `piano.game` for a piano game. For native or browser emulation use the same game schema and an `emulation` context with runtime RetroArch or EmulatorJS respectively. End the run independently.
- **Birthday.** A `media.slideshow` titled Birthday might have item 4 of 12 and photo 3 of 10. Keep ordinals within counts and photo count within item count. Its progress counts the photos (`noun` photo) and turns at one photo per slide; a card or a clip keeps the place of the photo before it. The soundtrack owns elapsed seconds. The following optional fields belong on its playback row. Slideshow counts, cover and playback sequence progress require full queue visibility.

```json
{
  "contexts": [{"schema":"completion","version":1,"payload":{"kind":"loop"}}],
  "links": [{"kind":"accompanies","deviceId":"demo","activityId":"birthday"}]
}
```

- **Fitness.** Supply row `audience.people` with text `id` and `role` (rider, learner, player or viewer). Optional `guest: true` excludes a name. Workout participants require `personId` and may include `sampledAt` (time), `heartRateBpm` and `cadenceRpm` (rates) and `rings` (count). A sample expires after 10 seconds even during heartbeats. Undated samples drop and future samples fail. Current HTTP readers receive no workout row. With a separate personal policy, summary counts only visible people. Detail needs individual measurement access for non-guests. Guests remain anonymous. Ring totals require complete visible contributions matching the total.
- **Passive art.** A visible painting can publish `art.display` with title and artist, optionally continuous progress without a duration. Clear it on unmount. Neither this nor game activity establishes playback.

## Extending the contract

Reuse the lifecycle owner. Register a schema and major version, owner, validator, units, lifetime, privacy and safe fallback. Add positive and negative [fixtures](../../../shared/contracts/device-activity/fixtures.json) and update [coverage](../../../shared/contracts/device-activity/coverage.json) with emitter, transport and lifecycle test or receive-only rationale. Review projection allowlists, both clients and unknown-version handling. Schema support alone promises no custom UI.

Run `npm run test:file -- tests/unit/deviceActivity` for contract changes. Exercise the real owner from mount through changes, reconnect, expiry and cleanup. Test filtered primary, guest anonymity, missing grants, revision conflicts, pagination, [queue size budgets](../../../shared/contracts/device-activity/measurements.json), clocks and legacy controls. Verify both clients before release.
