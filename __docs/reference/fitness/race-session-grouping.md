# Race-Session Grouping & Activity Registry

The fitness history shows one household visit as one entry. At read time the server joins the sessions of a visit into a "group", adds the games that were played inside it, and the detail view draws seams and race bands on one timeline.

## Why

A cycle-game race, a browser restart or a change of video each leaves its own short session file. One afternoon can leave many. The history is easier to read when the visit is one entry that says how many races it held.

## Grouping (virtual, read-time)

`__app_modules/wellness/fitness/server/domain/services/groupSessions.mjs` is a pure function over session summaries. **Nothing is written to disk, so grouping is reversible.** `SessionService.mergeSessions` joins files on disk and is a separate path.

A **new group starts** when any of these is true:

- the previous session or the next one was ended explicitly (`finalized`)
- the previous session or the next one is an imported workout of a sport other than cycling (`isForeignSport`). A run or a walk stands alone, so races that overlap it in time do not relabel it
- the local calendar date changes
- the next session starts more than 15 minutes (`GROUP_MAX_GAP_MS`) after the latest end in the group

A change of riders or of video does not start a new group.

A group has `id` (`group:<firstSessionId>`, or the real id when it holds one session), `isGroup`, `segments:[{sessionId,start,end,durationMs,gapBeforeMs,media,...}]`, the union of `participants`, summed `totalRings`, `media` (the first video, or null), and `activities:[]` filled by enrichment. `durationMs` is the sum of the segments and `elapsedMs` is the clock span. `gapBeforeMs` is what the UI draws as a **seam**.

Applied by default in `GET /api/v1/fitness/sessions` (both `date` and `since` modes). Escape hatch: **`?group=none`** returns the raw ungrouped sessions.

## Activity registry (backend)

`__app_modules/wellness/fitness/server/application/activities/` — cross-references each game's own data to a group's time window.

- `ActivityRegistry` — `register(provider)` + `async enrich(group, householdId)` → `[{ type, count, items }]` (only non-empty providers included).
- A **provider** implements `{ type, async loadOverlapping(startMs, endMs, dateStr, householdId) }` → `[{ startMs, endMs, participants:[id], meta }]`. `meta` holds the game's own facts, such as `raceId`, `winnerId` and `distances` for a race.
- Four providers are registered: `CycleGameProvider`, `SkylineGliderProvider`, `SkylineInvadersProvider` and `ReflexBallProvider`. Each takes records that start within 90 seconds of the group's window.
- `CycleGameProvider` reads `household/fitness/log/cycle-races/<date>/*.yml` via `CycleRaceService.listByDate`. A race band is as long as the recorded samples, not the time cap, so an abandoned race does not cover the next one.
- An imported workout of another sport gets no activities.

**Adding a new game/activity:** write a provider that finds your records in a time window, then register it on the `ActivityRegistry` in `__app_modules/wellness/fitness/server/composition/runtime.mjs`, and give its `type` a label and poster in the frontend registry below.

### UTC chokepoint (important)

`cycle-races/*.yml` stores `race.date` as a **UTC ISO string**, while folder names, filenames, and sessions are **local** time. After 17:00 local (PDT) the in-file date reads as the *next* day. **`raceEpochMs(record)` in `CycleGameProvider.mjs` is the single place that interprets `race.date`** — it converts straight to epoch ms so the skew never leaks into bucketing. Do not parse `race.date` anywhere else; call this helper.

Ghost competitors (participant ids prefixed `ghost:`) are replay reference lines, **not** riders — the provider excludes them from `participants`, `distances`, and winner selection.

## Orchestration

`SessionGroupingService` (`__app_modules/wellness/fitness/server/application/services/`):
- `group(sessions, householdId, {enrich=true})` — groups, then enriches each group unless every segment is a video session. A failing provider is logged and the group keeps `activities:[]` (never crashes the list).
- `enrichSession(sessionId, householdId)` — activities for one standalone session without a video, so its detail view shows the same bands as a group.
- `getGroupDetail(groupId, householdId)` — for `group:` detail requests: re-derives the day's groups, loads each member's full timeline, and **stitches them with `mergeTimelines(..., gapTicks=0)`** (idle gaps compressed out, no null filler). Produces `segments` (with `offsetMs`), `seams:[{atMs,gapMs}]`, and `activities` whose items are **rebased** onto the compressed axis as `axisStartMs`/`axisEndMs`. Cumulative series (rings, beats, rotations, punch totals) carry their running total across each seam. Returns a normal-looking session object with `date`, `media:null`, merged `timeline`.

`GET /api/v1/fitness/sessions/:sessionId` intercepts ids starting with `group:` and serves `getGroupDetail`; all other ids use the normal `getSession` path plus `enrichSession`.

## Frontend

- `__app_modules/wellness/fitness/browser/lib/activities/fitnessActivityRegistry.js` — maps activity `type` → `{ label:(n)=>"N races", accent, Poster (inline SVG, no asset import), overlayKey }` for the four game types; `primaryActivity()` picks the highest-count activity. Posters are inline `currentColor` SVG (matching `SportIcon.jsx`); the accent is applied via inline `color`.
- **List card** (`FitnessSessionsWidget`): `sessionDisplay.js` resolves the title and the poster. The title is the video's, else the Strava name, else the activity label (`"{N} races"`), else "Workout".
- **Detail** (`FitnessSessionDetailWidget` + `FitnessTimeline`): `timelineOverlay.js` (pure) maps compressed-axis ms → x via the chart's tick formula; race bands render as translucent accent rects under the HR lanes, seams as dashed full-height dividers on top. A gap of a minute or more is named on the time axis (`7m gap`). Clock times (videos, challenges, games) go through `epochToAxisMs`, which uses each segment's `sourceStartMs` and `offsetMs`, so a mark after a gap is not drawn late by the length of the gap. Header title/poster come from the registry; `dateStr` prefers `sessionData.date` so `group:` ids don't break date derivation.

## Limits

The Strava totals of a merged group are not recomputed.
