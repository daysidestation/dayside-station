# Location

The household's location service. Phones send their positions to Dayside Station; Dayside Station
keeps them in a self-hosted location store (GeoPulse today) and answers everything
else (the Life day view, the lifelog, the gap watch) from there. The phone never
talks to the store and never holds its credentials.

Code: `__capabilities/location/server`. Other owners import only its `public.mjs`.

## Layout

| Layer | Holds |
|---|---|
| `domain/` | `Point`, `Place`, `Stay`, `GeofenceTransition`, `Presence`, `IngestBatch`; the `SourceGap` rule; `StayPlaceMatcher`; `geo` (distance, bounding box); `LifelogSources`. Pure: no clock, no I/O, no vendor names |
| `application/ports/` | `ILocationStore` (ingest), `ILocationTimelineSource` (reads and the place mirror), `IPlaceRepository`, `IWaypointArchive`, `IIngestLedger`, `ILocationEvents`, `IDeviceAuthorizer`, `IPresenceWitness`, `IPresenceReader`, `ISupervisorPresenceSink`, `ISourceHealthSink`, `IScheduler`, `IClock` |
| `application/usecases/` | `IngestPoints`, `AuthorizeLocationDevice`, `ReadTimeline`, `ManagePlaces`, `SyncLocationWaypoints`, `LocationSourceWatch`, `PublishSupervisorPresence` |
| `application/contracts/` | `locationHistory.mjs`: the `ReadLocationHistory` contract Life reads |
| `adapters/` | `geopulse/GeoPulseLocationStore.mjs` (the only file with GeoPulse URLs and JSON), `YamlIngestLedger`, `YamlPlaceRepository`, `LifelogWaypointArchive`, `EventBusLocationEvents`, `DeviceTokenAuthorizer`, `HomeAssistantPresenceWitness`, `HomeAssistantPresenceReader`, `StateGatesSupervisorPresenceSink`, `HarvesterHealthSourceSink`, `BackendScheduler`, `MemoryLocationStore` (tests), `SystemClock` |
| `api/locationRouter.mjs` | `/api/v1/location/*`; receives wired use cases |
| `composition.mjs` | `createLocationModule(deps)`: the only place adapters are built and wired |
| `public.mjs` | The only entry for other owners |

What other owners get from `public.mjs`: `createLocationModule` (for the
backend composition root), the `ReadLocationHistory`, `LocationHistoryResult`,
`Waypoint` and `RoutePoint` typedefs, and `LOCATION_LIFELOG_SOURCES`. The
module returns `router`, `readLocationHistory` (Life's day view),
`harvester` (registered as `location-history`), `managePlaces`, `sourceWatch`,
`start` and `stop`.

`vendorNeutral.test.mjs` fails if `geopulse` or `owntracks` appears in `domain/`,
`application/` or `api/`.

## HTTP API

All under `/api/v1/location`. JSON. Every answer carries
`Cache-Control: private, no-store`. Errors are
`{ok: false, error, message, retryAfterSeconds?}`; a 503 also sets `Retry-After`.
The routes are mapped in `app_routes` as `location: [location/*]` (household roles
admin, parent, member and kiosk), and the router checks each caller itself.

### Phone credentials

A phone request carries three things, checked before the body is used:

1. `X-Dayside-Device: fleet:<device key>`.
2. `Authorization: Bearer <device token>`: the phone's inbox token, checked the same
   way as the phone inbox (household auth `dayside-android`, or the device's
   `content_control.auth_ref`). A rotated token needs no restart.
3. `?user=<username>`, which must be listed in the device's entry in `devices.yml`:

   ```yaml
   phone:
     location:
       users: [<username>]
   ```

| Request | Answer |
|---|---|
| No device header and no token | 401 `device_token_invalid` |
| A device with no `location.users` (an emulator, a kiosk), or a token with no device header | 403 `device_not_allowed` |
| A bound device with a missing or wrong token | 401 `device_token_invalid` |
| A device marked lost | 403 `device_lost` |
| A user the device is not bound to | 403 `device_not_allowed` |

`fleet:phone-emulator` has no binding, so an emulator build can never write production.

**The permission gate.** `location/*` is mapped in `app_routes`, so the household
permission gate runs before the router. A phone has no sign-in and, away from the
house network, no household role, so the gate alone would answer 401 before the
router's device check ran. The phone routes are therefore listed as
device-credential routes (`device_routes` in the auth configuration, added at
startup by `withLocationAuthenticationConfiguration`):

```
POST location/points
GET  location/places
GET  location/*/timeline
```

A request to one of them that names a fleet device (`X-Dayside-Device: fleet:<key>`)
and carries `Authorization: Bearer <token>` is passed to the router, and the router's
check above decides. Without both headers, and on every other location route (place
edits, for example), the gate applies as before. The phone inbox routes
(`device/*`) have no such entry. On an installation without scoped sign-in a phone
reaches them because the reverse proxy presents a private address, which the
network trust step treats as the house.

### `POST /points?user=<u>` (phone)

```json
{
  "batchId": "b-01JF...",
  "deviceId": "dayside-phone",
  "client": { "app": "0.1-phone.310", "profile": "balanced", "activity": "in_vehicle",
              "permissions": { "fine": true, "background": true }, "onHomeWifi": false,
              "queueDepth": 37, "share": null },
  "points": [ { "id": "p-<install>-<seq>", "at": "2026-12-08T17:02:11.000Z",
                "lat": 47.61, "lng": -122.33, "accuracyM": 12, "altitudeM": null,
                "speedMps": 13.4, "bearing": 270, "battery": 0.64, "kind": "fix" } ],
  "events": [ { "id": "e-<install>-<seq>", "kind": "geofence", "placeId": "home",
                "transition": "enter", "at": "...", "lat": 47.6, "lng": -122.3, "accuracyM": 30 } ]
}
```

- `batchId`: 8 to 64 of `A-Z a-z 0-9 _ -`, made by the phone. `deviceId` is the
  source name the store files the points under (fixed per install kind).
- Unknown readings are `null`, never 0. `battery` is 0 to 1. `kind` is `fix` or `heartbeat`.
- At most 500 points and 50 events per batch.

| Status | Body | The phone |
|---|---|---|
| 200 | `{ok: true, batchId, stored: true, duplicate: false, store: {saved, duplicate, filtered}}` | Drops the batch |
| 200 | `{ok: true, batchId, duplicate: true}` | Drops the batch (a resend of a stored batch) |
| 400 | `invalid_batch` | Parks the batch |
| 413 | `too_large` | Splits the batch |
| 422 | `invalid_batch` with `rejected: [{id, reason}]`, `stored: true` | Parks the refused points, drops the rest (they were stored) |
| 401 / 403 | `device_token_invalid` / `device_not_allowed`, `device_lost` | Holds the queue and retries later |
| 503 | `store_unconfigured` (retry 1 h), `store_unavailable` (retry 60 s, or 5 min after the store refused its credential), `ledger_unavailable` | Keeps the queue, retries after `retryAfterSeconds` |

How a batch is handled (`IngestPoints`):

1. A bad point or event is refused on its own (`rejected`); the rest go on.
2. The ingest ledger (`household/location/ingest-ledger.yml`, kept 7 days) says
   whether the batch id was stored already. If so: answer duplicate, do nothing.
3. Once per batch, before the store is called: new geofence events are recorded by
   id, and `location.points.received` is published on the event bus (topic
   `location`; user, batch id and counts, never coordinates). The ledger marks the
   batch `live` before the publish, so a resend never repeats these effects. The
   event is best effort: at most once per batch while the ledger keeps it, and a
   failed publish is logged and not retried. It stays inside the server; no
   WebSocket client receives it. The timeline is the record.
4. The points go to the store in chunks of 500. When all are stored the ledger
   marks the batch `stored`. If the store is not set up or not answering, the
   phone keeps the batch and resends it; the store skips points it already holds.

Batches for one user are handled one at a time. An unreadable or corrupt ledger
answers 503 and nothing is processed twice.

### `GET /:user/timeline?from=<iso>&to=<iso>&routes=1`

The signed-in user reads their own location (`req.user.sub` must equal `:user`;
another user is 403, nobody signed in is 401), or the phone bound to the user
reads it with its device credentials. The window is at most 7 days and
includes `from`, excludes `to`.

```json
{ "user": "<u>", "from": "...", "to": "...",
  "stays": [ { "id": "...", "placeName": "Library", "arrivalAt": "...", "departureAt": "...",
               "lat": 47.6, "lng": -122.3, "placeId": "school" } ],
  "trail": [ [ { "at": "...", "lat": 47.6, "lng": -122.3 } ] ],
  "checkins": [] }
```

`placeId` is the smallest household place the stay falls inside, or `null`.
`trail` is filled only with `routes=1`. 503 `store_unconfigured` or
`store_unavailable` when the store cannot answer.

### Places

The household's named places live in `household/location/places.yml`. That
file is the source of truth; the store holds copies.

| Route | Who | Answer |
|---|---|---|
| `GET /places` | A signed-in user: every place. A phone (`?user=` and device credentials): only the places that apply to that user and have `geofence: true` | `{places, etag}` with an `ETag` header; `If-None-Match` gives 304 |
| `POST /places` | A signed-in admin or parent | 201 `{place}`; 400 `invalid_place` with `field`; 409 when a home already exists |
| `PUT /places/:id` | A signed-in admin or parent | `{place}`; 404 for an unknown id; home stays kind `home` |
| `DELETE /places/:id` | A signed-in admin or parent | 204; 409 `home_protected` for `home`; 404 for an unknown id |

A place is `{id, name, kind, lat, lng, radiusM, geofence, users, updatedAt,
version}`. `kind` is one of home, school, work, gym, shop, other; `radiusM` is
50 to 2000 (default 100); `users: null` means every household user. Ids come
from the name (`lincoln-elementary`, then `lincoln-elementary-2`); a place of
kind home is always `home`.

**Mirror to the store.** Every edit marks the users it touches. A user's
places are copied to the store 60 seconds after the last edit, and at most once
every 10 minutes, because each change makes the store rebuild that user's
timeline. Twenty edits in a minute cost one rebuild. A store outage tries again
later. Only copies Dayside Station made are changed or deleted: their store ids are
kept per user in the places file, and a deleted place (or a user taken off a
place) leaves its copy's id in `retired` until the store has deleted it.

## Location history harvest

The `location-history` harvester (`SyncLocationWaypoints`) saves the store's
stays of the last 30 local days (`days` option) as the lifelog source
`location-waypoints`, so the Life day view keeps them after the store forgets
them. Saved waypoints from the current store account inside the window are
replaced by what the store says now; waypoints from an earlier account
(another `sourceKey`) or outside the window are kept. An unconfigured user is
skipped; an unreachable store is an error and saves nothing. Life reads saved
waypoints through `createSavedWaypointsReader` from the lifelog capability and
live ones through `readLocationHistory`.

After an account change the same stay can be held twice, once per `sourceKey`.
Reading a day counts it once: a stay is left out when stays from a newer account
within 150 m already cover at least half of its time that day
(`countedStays` in the lifelog capability). The live account is the newest;
during an outage it is the account saved last. Stays elsewhere, stays that
overlap for less than half, and two stays from one account are all kept. The
saved file is never changed by a read, and the source key is not published. Each
stay is cut to the local day, so 23:50 to 00:10 gives 600 seconds to each date
and a daylight saving day has 23 or 25 hours.

## The store adapter (GeoPulse)

`adapters/geopulse/GeoPulseLocationStore.mjs`, credentials from the per-user auth
file `data/users/<user>/auth/geopulse.yml`:

```yaml
url: http://<GeoPulse address on the container network>
token: <personal API token with scopes read, write, gps:ingest>
# singleIngest: true   # only for a GeoPulse without the batch ingest endpoint
```

A user without this file answers `unconfigured`: `POST /points` is 503
`store_unconfigured` and the gap watch skips the user.

| Use | GeoPulse call |
|---|---|
| Ingest | `POST {url}/api/v1/gps/ingest/home-assistant/batch`, `Authorization: Bearer`, at most 500 items. Each point becomes `{device_id, timestamp, location: {latitude, longitude, accuracy, altitude, speed}, battery: {level}}` (level in percent), `null` for every unknown. A 413 splits the call in two once. A 404 switches the user to `POST /api/v1/gps/ingest/home-assistant`, one item a call, 10 at a time |
| Newest point, trail | `GET /api/v1/gps/points/path?from&to`, `X-API-Key`. Segments stay apart |
| Stays | `GET /api/v1/timeline?from&to`, `X-API-Key`. The answer must have a `userId` and `staysCount` equal to the stays it lists, or the read is unavailable. `sourceKey` is a hash of the store's address and that `userId` |
| Place copies | `GET /api/v1/favorites`, then one `POST /api/v1/favorites/bulk-apply` with new areas (a bounding box around each place), updates and deletes. That call answers a job id, not the new ids, so the list is read again and new copies are matched by name. Names are cut to 100 characters |

GeoPulse reads `to` as inclusive, so the adapter sends `to` minus 1 ms.

Rules for every call: 7 s timeout, no redirects, the URL must be http(s) with no
user or password in it. 401 or 403: `unavailable` with `reason: 'auth'`, logged as
`location.store.auth_failed`, and the user's store is not called again for 5
minutes. 5xx, timeouts and connection errors: `unavailable`, retry in 60 s. The
token never appears in a log line.

### Setting up and rotating the token

1. In GeoPulse: Profile, API tokens, create a token with scopes `read`, `write`
   and `gps:ingest`.
2. Save it in the user's `auth/geopulse.yml` with the `url` above. Never paste it
   on a command line or into a log.
3. To rotate: create the new token, replace it in the file, then revoke the old
   one in GeoPulse. The file is read on every call, so no restart is needed.

## The phone app

The Android side is the `location` capability of the phone build: capture, the
on-disk queue, batching, the answers above and the adb checks are in
[the phone reference](../android/phone.md#location). It registers the home place
only, for now (the other geofenced places and "On my way" come later).

## Gap watch

`LocationSourceWatch` notices a phone that stopped reporting and pushes through the
harvester health monitor: see
[Harvester health and reconnect](../harvesters/health-and-reconnect.md#phone-location-watch).

## Supervisor presence

`PublishSupervisorPresence` keeps the State Gates claim `household.supervisor-home`
current: true while any supervisor listed in `household/state-gates/supervisor-presence.yml`
(`supervisors: [{id, tracker}]`) reads home. An unknown reading is confirmed with a
second read, then counts as not home and is warned once (`location.supervisor-presence.unknown`,
`.recovered` when it reads again). It runs every 30 seconds in the data-owning copy only (a tick
is skipped while a run is in flight; each read is quiet and gives up after 5 seconds),
re-reads the list each time, and publishes only on change (`.changed`). No list: off, the
fact is published as `true` (no supervisor required), logged once (`.off`). Only `HomeAssistantPresenceReader` knows the tracker states. Policy
use: [State Gates: a supervisor at home](../state-gates/policy-authoring.md#a-supervisor-at-home).

## Log events

- `location.ingest.stored` (info), `location.ingest.store_failed`,
  `location.ingest.publish_failed` (warn), `location.ingest.ledger_unreadable`,
  `location.ingest.ledger_unwritable` (error)
- `location.device.refused` (warn): status, reason, device key and user; never a token
- `location.store.auth_failed`, `location.store.rejected` (warn),
  `location.store.unavailable`, `location.store.single_ingest`,
  `location.store.places_mirrored` (info)
- `location.places.mirrored` (info), `location.places.mirror_failed`,
  `location.places.unreadable`, `location.timeline.read_failed` (warn)
