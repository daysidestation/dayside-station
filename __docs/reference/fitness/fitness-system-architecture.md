# Fitness System Architecture

A comprehensive reference for the DaysideStation fitness system — from physical heart rate sensors through session management, video playback, governance enforcement, and data persistence.

For governance-specific details, see `governance-engine.md` and `governance-system-architecture.md`.
For pose detection and exercise recognition, see `semantic-pose-pipeline.md`.
For BLE heart rate monitor support (Apple Watch, etc.), see `ble-heart-rate.md`.

---

## System Overview

The fitness system enables family workout sessions on a large touchscreen TV. Heart rate monitors broadcast data over ANT+ wireless, which a backend service relays to the browser via WebSocket. The frontend orchestrates sessions, tracks zones and coins, enforces governance rules (requiring exercise to watch certain content), and persists session data for historical review.

### Household workout episodes

Session history derives household workout episodes from the immutable raw session files. Adjacent same-day records join when the gap is at most 15 minutes; roster and media changes remain activity markers inside the episode. An explicitly finalized session is a hard boundary on both sides, and imported non-cycling activities remain standalone. The grouping reads two plain facts from each list row, `sport` and `activityLinkId`. The store fills them (`activityFacts.mjs`) from the `strava` block or the `activity` block of the record, so the provider and the field name do not change a boundary. A provider link on a participant alone does not give the session a sport.

Episode cards report wall-clock elapsed time (`elapsedMs`) and each participant's measured sensor time (`measuredDurationMs`). Raw segment durations are still retained for timeline stitching and audit evidence. After an explicit End, packets from the devices active at that moment are held before ingestion until that device has been absent for the configured removal timeout (30 minutes by default), with the hold persisted across reloads and expired at the next local day boundary.

### High-Level Architecture

```
┌────────────────────────────────────────────────────────────────────────────────────┐
│                            PHYSICAL LAYER                                          │
│                                                                                    │
│  ┌──────────┐  ┌──────────┐  ┌──────────┐  ┌──────────┐  ┌──────────┐            │
│  │ ANT+ HR  │  │ ANT+ HR  │  │ ANT+ HR  │  │BLE Rope  │  │ Vibration│            │
│  │ Monitor 1│  │ Monitor 2│  │ Monitor 3│  │ Sensor   │  │ Sensor   │            │
│  └────┬─────┘  └────┬─────┘  └────┬─────┘  └────┬─────┘  └────┬─────┘            │
│       └──────────────┴──────────────┴──────────────┴──────────────┘                 │
│                                     │                                              │
└─────────────────────────────────────┼──────────────────────────────────────────────┘
                                      │ ANT+ / BLE
┌─────────────────────────────────────┼──────────────────────────────────────────────┐
│                            BACKEND (Node.js)                                       │
│                                     │                                              │
│  ┌─────────────────────────────┐    │                                              │
│  │ FitSyncAdapter              │◀───┘                                              │
│  │ (ANT+ USB → event bus)      │                                                   │
│  └────────────┬────────────────┘                                                   │
│               │ eventBus.broadcast('fitness', {...})                                │
│  ┌────────────▼────────────────┐                                                   │
│  │ WebSocketEventBus           │───────────────────────┐                            │
│  │ (pub/sub + WS server)       │                       │                            │
│  └─────────────────────────────┘                       │                            │
│                                                        │                            │
│  ┌─────────────────────────────┐  ┌────────────────────▼───┐                       │
│  │ FitnessConfigService        │  │ FitnessAPI (REST)       │                       │
│  │ (zones, users, devices)     │  │ GET /api/fitness        │                       │
│  └─────────────────────────────┘  │ POST /api/fitness/save  │                       │
│                                   │ GET /api/fitness/session │                       │
│  ┌─────────────────────────────┐  └────────────────────────┘                       │
│  │ SessionDatastore            │                                                   │
│  │ (YAML session persistence)  │                                                   │
│  └─────────────────────────────┘                                                   │
│                                                                                    │
└─────────────────────────────────┬──────────────────────────────────────────────────┘
                                  │ WebSocket (ws://.../ws)
                                  │ topic: 'fitness'
┌─────────────────────────────────┼──────────────────────────────────────────────────┐
│                            FRONTEND (React)                                        │
│                                  │                                                 │
│  ┌───────────────────────────────▼───────────────────────────────────┐              │
│  │                     WebSocketService                              │              │
│  │              subscribe(['fitness', 'vibration'])                   │              │
│  └───────────────────────────────┬───────────────────────────────────┘              │
│                                  │                                                 │
│  ┌───────────────────────────────▼───────────────────────────────────┐              │
│  │                     FitnessContext (React Provider)                │              │
│  │                                                                   │              │
│  │  ┌─────────────────────────────────────────────────────────┐      │              │
│  │  │                  FitnessSession                          │      │              │
│  │  │  ┌──────────────┐  ┌──────────────┐  ┌──────────────┐  │      │              │
│  │  │  │DeviceManager │  │ UserManager  │  │ZoneProfile   │  │      │              │
│  │  │  │(raw sensors) │─▶│(device→user) │─▶│Store (zones) │  │      │              │
│  │  │  └──────────────┘  └──────────────┘  └──────┬───────┘  │      │              │
│  │  │                                             │           │      │              │
│  │  │  ┌──────────────┐  ┌──────────────┐  ┌──────▼───────┐  │      │              │
│  │  │  │FitnessTime-  │  │ TreasureBox  │  │ Governance   │  │      │              │
│  │  │  │line (series) │  │ (coins/zones)│  │ Engine       │  │      │              │
│  │  │  └──────────────┘  └──────────────┘  └──────────────┘  │      │              │
│  │  │                                                         │      │              │
│  │  │  ┌──────────────┐  ┌──────────────┐  ┌──────────────┐  │      │              │
│  │  │  │Persistence   │  │ Timeline     │  │ Participant  │  │      │              │
│  │  │  │Manager       │  │ Recorder     │  │ Roster       │  │      │              │
│  │  │  └──────────────┘  └──────────────┘  └──────────────┘  │      │              │
│  │  └─────────────────────────────────────────────────────────┘      │              │
│  └───────────────────────────────┬───────────────────────────────────┘              │
│                                  │                                                 │
│  ┌───────────────────────────────▼───────────────────────────────────┐              │
│  │                         FitnessApp                                │              │
│  │  ┌──────────────┐  ┌──────────────────┐  ┌──────────────┐        │              │
│  │  │FitnessPlayer │  │FitnessPlayer     │  │FitnessSidebar│        │              │
│  │  │(video)       │  │Overlay (lock UI) │  │(users/chart) │        │              │
│  │  └──────────────┘  └──────────────────┘  └──────────────┘        │              │
│  └───────────────────────────────────────────────────────────────────┘              │
│                                                                                    │
└────────────────────────────────────────────────────────────────────────────────────┘
```

---

## Key Components

### Backend

| Component | File | Responsibility |
|-----------|------|----------------|
| **Sensor bridge** | `__app_modules/wellness/fitness/services/fitness-controller/` | Separate process on the gym machine: reads ANT+ and BLE sensors and publishes to the event bus |
| **WebSocketEventBus** | `__backend/src/1_adapters/eventbus/WebSocketEventBus.mjs` | Pub/sub event bus with WebSocket server. Broadcasts `fitness` and `vibration` topics to browser clients |
| **FitnessConfigService** | `__app_modules/wellness/fitness/server/application/FitnessConfigService.mjs` | Reads fitness config (users, devices, zones, governance policies) from YAML |
| **FitnessPlayableService** | `__app_modules/wellness/fitness/server/application/FitnessPlayableService.mjs` | Resolves playable content for fitness (Plex media with governed labels) |
| **SessionService** | `__app_modules/wellness/fitness/server/application/services/SessionService.mjs` | Session CRUD operations with format normalization (v2/v3) |
| **SessionDatastore** | `__app_modules/wellness/fitness/server/adapters/persistence/YamlSessionDatastore.mjs` | Persists session data as YAML files at `household/history/fitness/{date}/{sessionId}.yml` |
| **SessionStatsService** | `__app_modules/wellness/fitness/server/domain/services/SessionStatsService.mjs` | Computes participant statistics (peak/avg HR, total coins, zone durations) from decoded timeline data |
| **ZoneService** | `__app_modules/wellness/fitness/server/domain/services/ZoneService.mjs` | Zone resolution, group zone computation, threshold defaults, priority ordering |
| **TimelineService** | `__app_modules/wellness/fitness/server/domain/services/TimelineService.mjs` | Delta-encodes/decodes heart rate series for efficient YAML storage |
| **AmbientLedAdapter** | `__app_modules/wellness/fitness/server/adapters/AmbientLedAdapter.mjs` | Controls ambient LED strips via Home Assistant scenes (rate-limited, circuit-breaker protected) |
| **Voice memo transcription** | `__app_modules/wellness/fitness/server/adapters/ai/transcriptionProfiles/fitness.mjs` (the profile the shared transcription service runs) | Two-stage transcription: Whisper (with fitness context hints) → GPT-4o cleanup |
| **ScreenshotService** | `__app_modules/wellness/fitness/server/application/services/ScreenshotService.mjs` | Saves session screenshots (base64 decode → file storage) |
| **FitnessAPI** | `__app_modules/wellness/fitness/server/api/fitness.mjs` | REST endpoints (see API Reference below) |

> **Shared watch state.** Workout progress is the household media memory (`media/memory/**`), which the Library app can also write: **marking an item unwatched there sets its playhead to 0 and clears `completedAt`**, which fitness reads (episode `completedAt` and watched state in show views). Marking watched sets 100% and keeps or stamps `completedAt`. See [content-progress.md](../content/content-progress.md#watched--unwatched-marks). Once an episode has a `completedAt` or a Plex `viewCount` ≥ 1, show views treat it as watched for good (the sequential lock never re-closes on a replay), overriding the library rule. Both marks are written only by the library's completion rule (or a natural end), so a long video stopped with real content left keeps its resume point.

> **When a workout counts as watched.** Show checkmarks and `completedAt` use the per-library `watch_completion` rule in the household media config (`household/media/config.yml`), under `watch_completion.libraries.plex/14_fitness`: up to 45 min, 50% played; longer, 95% played **and** at most 5 min left; never with under 30 s of recorded watch time. Each item is judged by its own library, so Piano and School courses served by `FitnessPlayableService` (Lectures library) use the default 90%. Without the block, Fitness falls back to the default. The Fitness player does not judge completion; it reports `completed` only on a natural end. See [content-progress.md](../content/content-progress.md#per-library-rule-watch_completion).

### Frontend — Session Layer (`__app_modules/wellness/fitness/browser/hooks/fitness/`)

| Component | File | Responsibility |
|-----------|------|----------------|
| **FitnessSession** | `FitnessSession.js` | Central orchestrator. Owns all subsystems. Routes device data through the processing pipeline. Manages session lifecycle (start, tick, end). |
| **DeviceEventRouter** | `DeviceEventRouter.js` | Routes incoming device payloads to type-specific handlers (ANT+ HR, BLE jumprope, vibration sensors) via a registry pattern |
| **DeviceManager** | `DeviceManager.js` | Tracks physical devices and their current sensor readings. Handles device timeout/stale detection |
| **UserManager** | `UserManager.js` | Maps devices to users (via config). Resolves `deviceId → userId`. Provides `getAllUsers()` with current vitals |
| **ZoneProfileStore** | `ZoneProfileStore.js` | **SSoT for current zone per user.** Derives zones from HR + zone thresholds. Applies hysteresis to prevent jitter near boundaries |
| **TreasureBox** | `TreasureBox.js` | Coin accumulation engine. Awards coins based on HR zone on each tick. Tracks per-user coin totals and per-zone buckets |
| **GovernanceEngine** | `GovernanceEngine.js` | Phase state machine (pending/unlocked/warning/locked). Enforces exercise requirements for governed video content. Manages challenges |
| **FitnessTimeline** | `FitnessTimeline.js` | Time-series data store. Holds `series` (keyed arrays of HR, zone, coins per user) and `events` (discrete session events) |
| **TimelineRecorder** | `TimelineRecorder.js` | Records per-tick data snapshots into FitnessTimeline. Collects device metrics, user metrics, cumulative values |
| **SessionLifecycle** | `SessionLifecycle.js` | Manages session timing: tick timer, autosave timer, empty roster timeout. Separated from FitnessSession for SRP |
| **PersistenceManager** | `PersistenceManager.js` | Validates session data, encodes timeline series (run-length encoding), calls REST API to persist |
| **ParticipantRoster** | `ParticipantRoster.js` | Builds the participant roster from devices, users, and activity monitor data |
| **DisplayNameResolver** | `DisplayNameResolver.js` | SSoT for resolving display names (handles group labels, guest names, primary/secondary distinction) |
| **GuestAssignmentService** | `GuestAssignmentService.js` | Handles temporary device reassignment to guest users |
| **ActivityMonitor** | (in FitnessSession) | Tracks which users are actively broadcasting HR data vs. idle/dropped out |
| **EventJournal** | `EventJournal.js` | Structured event log for session events (zone changes, coin awards, governance transitions) |
| **DeviceAssignmentLedger** | `DeviceAssignmentLedger.js` | Tracks device-to-user assignments including guest overrides |

### Frontend — UI Layer (`__app_modules/wellness/fitness/browser/`)

| Component | File | Responsibility |
|-----------|------|----------------|
| **FitnessApp** | `Apps/FitnessApp.jsx` | Top-level route component. Loads config from API. Manages navigation (menu/show/player/plugin). Wraps everything in `FitnessProvider` |
| **FitnessContext** | `context/FitnessContext.jsx` | React context provider. Bridges WebSocket data to session. Provides state to all UI components |
| **FitnessShow** | `Fitness/player/FitnessShow.jsx` | Show/season browser. Chooses the initial incomplete season, preserves explicit season selections, and builds the episode play queue |
| **FitnessPlayer** | `FitnessPlayer.jsx` | Video player. Manages play queue, video element, playback controls. Enforces governance lock (pause/mute when locked) |
| **FitnessPlayerOverlay** | `FitnessPlayerOverlay.jsx` | Overlay UI shown during governance lock. Displays participant zones, target requirements, countdown timers |
| **FitnessSidebar** | `FitnessSidebar.jsx` | Side panel showing user avatars, HR readings, zone colors, coin counts |
| **FitnessChart** | `widgets/FitnessChart/FitnessChart.jsx` | Real-time race chart (SVG) showing cumulative coin progress per participant. A thin context reader feeds a memoised `FitnessChartView`; `chartLiveInputs.js` hands the view new inputs only on a new timeline tick or a drawn roster change (identity, zone colour, activity), and throttles the legend's live HR to 1 Hz — the context re-renders on every heart-rate sample, which used to re-render the chart 15–17×/s |
| **FitnessPluginContainer** | `FitnessPlugins/FitnessPluginContainer.jsx` | Plugin system for fitness mini-apps (chart, session browser, vibration monitor, pose detection) |
| **FitnessNavbar** | `FitnessNavbar.jsx` | Navigation bar with content categories |
| **FitnessPlayerFooter** | `FitnessPlayerFooter.jsx` | Seek bar, playback controls, timestamp display |
| **VolumeProvider** | `VolumeProvider.jsx` | Context for coordinating video and music volume levels |

#### Show season-selection contract

`FitnessShow` may automatically select the first incomplete season when a show is
opened, and may advance an automatically selected completed season when progress
data changes. Once the user explicitly selects a season, that selection is
authoritative until navigation leaves the show. Automatic progress handling must
never replace a valid explicit selection, even when the selected season is
complete or fresh progress data arrives.

Season decisions emit structured `fitness.show.season_selected`,
`fitness.show.season_auto_selected`, and defensive
`fitness.show.season_explicit_restored` events with the source and destination
season IDs so selection changes can be reconstructed from production logs.

#### Who did an episode (per-rider history)

The household watched state above is one shared mark: it can say an episode was
done, not by whom. The session log can. `FitnessShow` asks
`GET /api/fitness/sessions/episode-history?episodes=<ids>` once per show (all
its episode ids, comma-separated) and gets, per episode, every session that
**played** it — newest first, with `playedMs` (how long that video ran in the
session) and each rider's `minutes`, `rings`, `isGuest` and `hrAvg`. It reads
the per-month session index (`QueryEpisodeHistory`). Since `INDEX_VERSION` 9
the index lists each video a session played as `media.items
[{contentId, playedMs, rings}]` (audio skipped); older entries only name the
primary, and match on that.

A rider's `minutes` are their zone minutes for the whole session, **capped at
`playedMs`** — nobody rode a 15-minute episode for 139 minutes. The cap fixes
the absurd figures; it cannot split one rider's minutes between two episodes
of the same session.

**Credit rule** (`browser/lib/episodeHistory.js`): a rider did the episode when
they rode at least **half** of it. A rider with no recorded zone minutes, or an
episode with no duration, is credited — the session is the only evidence.

- **Grid chip.** The green watched chip shows up to three overlapping avatars of
  credited *household* riders (never guests), newest first, `+N` past three, in
  place of the check mark, dated by the newest of them. With no credited
  household rider — or if the history call fails — the chip is the plain
  media-server one, unchanged. An in-progress episode keeps its % badge.
- **Episode panel** (`player/EpisodePanel.jsx`). The show screen's left column
  always shows what is inside the focused episode — the next-up one on load,
  then whatever is tapped (title strip) or reached with the pad. Top to bottom:
  a **breadcrumb** "Show › Episode title" (SVG chevron; the governed lock and
  voice-memo button at its end; no episode number); the **rail**
  (`player/EpisodeStillsRail.jsx`): the season's poster (2:3) beside a 16:9
  **thumbnail** of the same height with the runtime ("50 min") on a solid chip
  in its bottom-right corner; the description (four lines) directly under the
  rail; **Resume m:ss + Start over** on a resumable show with a saved position
  (resume bar along the button's foot) else **Play** (a sequential-locked
  episode gets Unlock or a "Locked" note in the same slot); then — only when
  there is any — the **history** (`completionRows`): one row per time it was
  actually done, newest first — who (credited riders, guests included,
  household names), when in words (`whenInWords`: Today, Tuesday, 3 weeks ago,
  May 2025) and the circumstances (session minutes, rings, other videos in
  that session). Nobody is listed for not having done it, and an episode
  nobody has done shows no history section at all. Every image is shown whole
  (`object-fit: contain`), sizes are fixed by aspect ratio from first paint,
  nothing rests at a fractional opacity, and nothing is under 16px.
- **Thumbnail grid** (`player/EpisodeStillsRail.jsx`,
  `player/episodeStillsGrid.js`). Always a 3×3 grid of stills from inside the
  episode. The stills (runtime order) are split into nine consecutive slices,
  one per cell (`cellPools`) — cell 0 is the opening minutes, cell 8 the
  closing ones; with fewer than nine they are spread one per cell. Once a
  second (`CELL_MS`) one cell, in reading order (top-left, top-centre,
  top-right, …), moves on to the next still of its own slice with a 300 ms
  fade-in **over** the old still, which stays solid beneath — the picture
  keeps refreshing without changing all at once. The next still is preloaded
  (hidden `<img>`) a tick ahead; a cell only swaps to a still that has loaded,
  otherwise it keeps its picture and the next cell takes its turn. A still
  that fails, or that is one flat colour (a fade to black or white — luminance
  spread under 8 on a 16×9 canvas sample, `isFlatLuma`), is stepped over for
  good. Until each cell has a first still loaded the episode's own art stands
  in. Nothing advances under `prefers-reduced-motion` (static grid), while the
  page is hidden, or while the rail is scrolled out of view.
- **In-episode stills** (`player/useEpisodeStills.js`). One GET per focused
  episode (after focus rests 250 ms, cached per episode) to the media server's
  metadata through the app proxy, for the video part's id and whether it has
  a preview index; the stills are then
  `/api/v1/proxy/plex/library/parts/<part>/indexes/sd/<offsetMs>?w=240&h=135`
  — up to 81 (`stillCount`: never closer than 5 s apart, so a short video gets
  fewer), at the middles of equal slices of 5 %…95 % of the runtime (no title
  card, no credits). Only URLs are built up front; the grid loads nine, then
  one a second. An episode whose part has no index keeps its art, static
  (`fitness.show.stills_unavailable`); in the fitness library that is 1
  episode in 8,267 at the time of writing. Logs: `fitness.show.stills_loaded`
  / `stills_failed` (hook), `fitness.show.stills_grid_live`, and sampled
  `fitness.show.still_failed` / `still_flat` (rail).
- **Gamepad / arrow keys.** The D-pad or left stick walks the grid (columns
  read from the grid; `useGamepadKeys`), focus selects and puts a solid ring on
  the card; A / Enter plays the focused episode (Resume when it resumes). A
  button already held when the grid takes the keys needs a release and a new
  press. Focus never launches, and a locked
  episode is left to its tap-to-unlock path. Keys belong to the sidebar menu
  while it is open and to the player while something plays. Episodes are
  compared by `episodeKey` (`plex`, else `id`) — playable items may carry only
  `id`.

Logs: `fitness.episode_history.query` (backend: requested, matched, scanned,
totalMs), `fitness.show.episode_history_loaded` /
`fitness.show.episode_history_failed`, `fitness.show.episode_focus` (debug),
`fitness.show.panel_play` (mode: play / resume / start-over),
`fitness.show.pad_play_locked`.

---

## Sequence Diagrams

### Sequence 1: Sensor Data → UI Update (Happy Path)

The primary data flow for a single heart rate reading.

```
ANT+ Sensor          Backend              WebSocket        FitnessContext      FitnessSession
    │                    │                    │                  │                    │
    │  HR=130 bpm        │                    │                  │                    │
    ├───────────────────▶│                    │                  │                    │
    │                    │  broadcast         │                  │                    │
    │                    │  ('fitness',       │                  │                    │
    │                    │   {deviceId,HR})   │                  │                    │
    │                    ├───────────────────▶│                  │                    │
    │                    │                    │  onMessage()      │                    │
    │                    │                    ├─────────────────▶│                    │
    │                    │                    │                  │                    │
    │                    │                    │                  │  ingestData()      │
    │                    │                    │                  ├───────────────────▶│
    │                    │                    │                  │                    │
    │                    │                    │                  │         ┌──────────┤
    │                    │                    │                  │         │ 1. DeviceEventRouter.route()
    │                    │                    │                  │         │ 2. recordDeviceActivity()
    │                    │                    │                  │         │ 3. DeviceManager.registerDevice()
    │                    │                    │                  │         │ 4. UserManager.resolveUserForDevice()
    │                    │                    │                  │         │ 5. user.updateFromDevice()
    │                    │                    │                  │         │ 6. ZoneProfileStore.syncFromUsers()   ← BEFORE the box
    │                    │                    │                  │         │ 7. TreasureBox.recordHeartRateForDevice()
    │                    │                    │                  │         │ 8. [if zone changed]
    │                    │                    │                  │         │    GovernanceEngine.notifyZoneChange()
    │                    │                    │                  │         └──────────┤
    │                    │                    │                  │                    │
    │                    │                    │                  │  batchedForceUpdate()
    │                    │                    │                  │◀───────────────────┤
    │                    │                    │                  │                    │
    │                    │                    │                  │  [next rAF]        │
    │                    │                    │                  │  version++         │
    │                    │                    │                  │  React re-render   │
    │                    │                    │                  │                    │
    │                    │                    │                  │  useEffect([version])
    │                    │                    │                  ├───────────────────▶│
    │                    │                    │                  │  updateSnapshot()   │
    │                    │                    │                  │                    │
```

**Key invariant:** `batchedForceUpdate()` uses `requestAnimationFrame` to coalesce multiple WebSocket messages within the same frame into a single React render.

**Render gate (2026-11-11).** A sensor packet calls `batchedForceUpdate()` only
when it changed something shown: `context/fitnessRenderGate.js` signs every
device field except its arrival clocks (`lastSeen`, `timestamp`, …) plus the
session-level state a packet can move (session start, user mutations, the zone
store's output signature, the transport-stall edge), and the provider compares
that signature after each `ingestData`. A 1 s keepalive still re-renders while
packets flow. ANT+ sensors broadcast at ~4 Hz and the garage hears each packet
on two dongles, so most packets repeat the last reading; before the gate every
250 ms throttle window re-rendered (~118 per 30 s with a single sensor), now
the provider renders at the rate readings change (~30 per 30 s per sensor).
`UserManager.setRoster()` is not a mutation: the provider hands the roster
builder's own output back on every render, and bumping `mutationVersion` there
invalidated the roster cache each render and doubled every reading's renders.

**Selector consumers.** The context value is a new object on every provider
render, so every `useFitnessContext()` reader re-renders with live readings.
Components that read only config, flags or callbacks use
`useFitnessSelector(selector, isEqual?)` instead (shallow-equal by default) and
re-render only when their selection changes: `ImmersiveFrame`,
`IdentityProvider`, `FitnessModuleMenu`, `MenuMusicController`,
`EmergencyPlaybackController`, `FitnessVideo`, `usePresenceGate`,
`GarageHumanActivityPublisher`, `WorkoutRunner`, `FitnessInstructionContainer`,
`useFitnessPlaylist` and the app-shell audience/pressure-mat bridges. Pinned by
`context/FitnessContext.renderBudget.test.jsx`.

---

### Sequence 2: Session Lifecycle

```
                        HR Data Arrives
                             │
                             ▼
                    ┌────────────────────┐
                    │  Pre-Session Buffer│
                    │  (threshold: 3)    │
                    └────────┬───────────┘
                             │ 3 valid HR samples from distinct devices
                             ▼
                    ┌────────────────────┐
                    │  ensureStarted()   │
                    │  Creates session   │
                    │  ID, timeline,     │
                    │  timebase          │
                    └────────┬───────────┘
                             │
              ┌──────────────┼──────────────┐
              ▼              ▼              ▼
     ┌────────────┐  ┌────────────┐  ┌────────────┐
     │ Tick Timer  │  │ Autosave   │  │ Timeline   │
     │ (5s)       │  │ Timer (15s)│  │ Recording  │
     │            │  │            │  │            │
     │ Each tick: │  │ Each save: │  │ Per HR:    │
     │ • collect  │  │ • validate │  │ • append   │
     │   metrics  │  │ • encode   │  │   to series│
     │ • award    │  │ • POST     │  │ • track    │
     │   coins    │  │   /save    │  │   events   │
     │ • check    │  │            │  │            │
     │   empty    │  │            │  │            │
     │   roster   │  │            │  │            │
     └──────┬─────┘  └──────┬─────┘  └────────────┘
            │               │
            │ empty roster  │ 60s timeout
            │ timeout       │
            ▼               ▼
     ┌────────────────────────────┐
     │      endSession()          │
     │  • Stop timers             │
     │  • Final autosave          │
     │  • Clear state             │
     └────────────────────────────┘
```

**A short delivery gap is not an outage.** A tick is collected as usual until
the whole pipeline has been silent for `transportHoldMs` (10s); the devices
keep their last readings through it (`transportStallMs`, 1.2s, holds them).
Past `transportHoldMs` collection stops, and the missed ticks are padded with
nulls when packets return. Collection used to stop at `transportStallMs`: with
one sensor in the room, each 1.2s radio gap that met a tick wrote a null (45 of
398 ticks in a solo session with a weak wrist-watch radio, 2026-12-25). The
bridge logs each such gap (`radio gap Nms` in its journal, and one
`fitness.ant.radio_gaps` summary per sensor per minute in the log store), a
strap that sends without counting beats (`fitness.ant.hr_beat_frozen`), and
`fitness.ant.sensor_up` / `fitness.ant.sensor_down`.

**A silent sensor pipeline is not an empty room.** When no device at all has
delivered a packet (`DeviceManager.lastPacketAt` older than `transportStallMs`),
every participant drops off the roster at once even though their straps are
still broadcasting at the bridge. The empty-roster clock is held for the length
of such a silence, up to `emptySessionTransportHold` (180s), and restarts from
zero once packets resume. A dead bridge (silence past the cap) still lets the
session end. Logged as `fitness.session.empty_roster_held_transport_stall` /
`fitness.session.empty_roster_hold_released`; every end ships
`fitness.session.ended` with its `reason` and `transportSilenceMs`.

---

### Sequence 3: Tick Processing (Every 5 Seconds)

```
Tick Timer fires
     │
     ▼
_collectTimelineTick()
     │
     ├──▶ TimelineRecorder.recordTick()
     │       │
     │       ├──▶ For each active device:
     │       │       • Read HR from DeviceManager
     │       │       • Read zone from UserManager
     │       │       • Append to timeline series
     │       │       •   series["userId:hr"][tickIndex] = 130
     │       │       •   series["userId:zone"][tickIndex] = "active"
     │       │
     │       ├──▶ TreasureBox.processTick()
     │       │       │
     │       │       ├── For each user with HR:
     │       │       │     • Determine zone from HR
     │       │       │     • Check if user is active (ActivityMonitor)
     │       │       │     • Award coins based on zone rate
     │       │       │     • Update cumulative coin series
     │       │       │
     │       │       └── _notifyMutation()
     │       │             └── mutation callback → forceUpdate()
     │       │
     │       └──▶ Return tick result
     │
     ├──▶ Update timebase (intervalCount, lastTickTimestamp)
     │
     └──▶ _checkEmptyRosterTimeout()
            • If no active devices for 60s → endSession()
```

---

### Sequence 4: Video Playback with Governance

```
User selects workout video
     │
     ▼
FitnessApp.handlePlayFromUrl()
     │
     ├──▶ Fetch media metadata (labels, type)
     ├──▶ Set play queue [{media, labels, governed: true}]
     │
     ▼
FitnessPlayer mounts
     │
     ├──▶ Check: labels ∩ governedLabelSet ≠ ∅ ?
     │       │
     │       YES → playIsGoverned = true
     │       │
     │       ├──▶ GovernanceEngine.setMedia({id, labels})
     │       │
     │       └──▶ Video starts PAUSED + MUTED
     │
     ▼
GovernanceEngine.evaluate() [on next pulse/zone change]
     │
     ├──▶ Read zone data from ZoneProfileStore
     ├──▶ Evaluate base requirements (e.g., "active: all")
     │
     ├── Requirements NOT met → phase: 'pending' → video LOCKED
     │       │
     │       ▼
     │   FitnessPlayerOverlay renders lock screen:
     │   ┌─────────────────────────────────────────────┐
     │   │  ┌────┐                                     │
     │   │  │ 🧑 │ User_2    Cool ●━━━━━▶ Active ●     │
     │   │  ├────┤                                     │
     │   │  │ 👦 │ User_4     Cool ●━━━━━▶ Active ●     │
     │   │  ├────┤                                     │
     │   │  │ 👨 │ KC       Cool ●━━━━━▶ Active ●     │
     │   │  └────┘                                     │
     │   │       Get your heart rates up to continue!  │
     │   └─────────────────────────────────────────────┘
     │
     ├── Requirements MET for 500ms → phase: 'unlocked' → video PLAYS
     │       │
     │       ├──▶ Challenge timer scheduled (random 30-120s)
     │       └──▶ Overlay dismissed
     │
     ├── Requirements BREAK (after unlocked) → phase: 'warning'
     │       │
     │       ├──▶ Grace period countdown starts
     │       ├──▶ Video keeps playing (with warning tint)
     │       │
     │       ├── Re-satisfied → back to 'unlocked'
     │       └── Grace expires → phase: 'locked' → video PAUSED
     │
     └── Challenge triggered during 'unlocked'
            │
            ├──▶ Overlay shows challenge target (e.g., "warm zone")
            ├──▶ Timer counts down (pauses if base requirements break)
            ├── Success → dismiss, schedule next
            └── Failure → phase: 'locked'
```

---

### Sequence 5: Session Persistence

```
Autosave timer fires (every 15s) OR session ends
     │
     ▼
PersistenceManager._persistSession()
     │
     ├──▶ 1. Validate session
     │       • Duration >= 60s?
     │       • Has participants?
     │       • Has timeline data?
     │       • First save only: any real activity? (junk rule, below)
     │       [FAIL → skip save, log reason]
     │
     ├──▶ 2. Build session payload
     │       │
     │       ├── sessionId, startTime, endTime, duration
     │       ├── participants: { userId: { display_name, is_primary, hr_device } }
     │       ├── media: [{ title, plex_id, duration_seconds, labels }]
     │       ├── timeline: {
     │       │     timebase: { startTime, intervalMs, tickCount },
     │       │     series: { "userId:hr": [...], "userId:zone": [...] },
     │       │     events: [{ type, tick, data }]
     │       │   }
     │       ├── treasureBox: { totalCoins, buckets: { green: N, yellow: N } }
     │       └── summary: { participants: { userId: { peakHr, avgHr, totalCoins } } }
     │
     ├──▶ 3. Encode series (run-length encoding for compression)
     │
     ├──▶ 4. POST /api/v1/fitness/save_session
     │       │
     │       └──▶ Backend: SessionService.saveSession() → store.update()
     │               └── Write to household/history/fitness/{YYYY-MM-DD}/{sessionId}.yml
     │
     └──▶ 5. Log save result
```

#### Saving a session: one ID, and what the answer means

A save names its session at the root (`sessionId`), in the nested block (`session.id`), or
both. The kiosk sends both: `fs_20261010021500` at the root and `20261010021500` nested.
`canonicalSaveId` reduces them to 14 digits once, before anything is read. That one ID is
used for the prior read, the write, the change notice, the ended event and the response.

| Status | Code | Meaning |
|---|---|---|
| 200 | | The session is stored. `sessionId` is its canonical ID. |
| 400 | `SESSION_ID_MISMATCH` | The two IDs name different sessions. Nothing was read, written or published. |
| 400 | `INVALID_SESSION_ID` | No ID, or one of them is not 14 digits. |
| 400 | `INVALID_PARTICIPANT` | A participant is not an object. |
| 403 | | The client is not on `session_write_whitelist`. |
| 503 | `SESSION_STORAGE_UNAVAILABLE` | The session was not stored. The cause is in the log (`fitness.sessions.save.error`). |

What happens after the write cannot turn a stored session into a failure. If the ended event
or the sensor alert could not be delivered, the answer is still 200 and `warnings` lists
`ended_event_not_delivered` or `transport_alert_not_recorded`.

The answer holds no storage path. `sessionData` is the public projection
(`PUBLIC_SESSION_FIELDS` in `sessionRecords.mjs`) without the frame manifest. Session detail
uses the same field list, so an extension field of the stored record is never shown.
`filename` repeats `sessionId` for old readers and is deprecated.

Local time text in a save is read in the session's `timezone`, or UTC when it has none, the
same rule the store uses. A save announces the ended event when a payout would read
something new: the session had no stored end, or its end, its start, its participant IDs or
its `finalized` flag changed. Instants are compared in whole seconds, as the file keeps them,
so saving an ended session again unchanged announces nothing. The event names its household.

Every server edit of a stored session (`saveSession`, `endSession`, `addParticipant`,
`addSnapshot`, `recordStrengthRun`, the merge) reads and writes inside the store's write
queue for that session, so two of them at once keep both changes. The queue is in memory:
it orders the writes of one server process, not of two.

#### Session Storage Format

Sessions are stored as YAML with two format versions:

```yaml
# V3 (current) — nested session block with human-readable times
version: 3
sessionId: "20260215190302"
session:
  start: "2026-02-15 7:03:02 pm"
  end: "2026-02-15 7:45:18 pm"
  duration_seconds: 2536
timezone: "America/Denver"
participants:
  user_2: { display_name: "User_2", is_primary: true, hr_device: "90001" }
  user_4:  { display_name: "User_4",  is_primary: true, hr_device: "28689" }
timeline:
  interval_seconds: 5
  tick_count: 507
  series:                          # JSON text, run-length encoded: a value, or [value, count]
    "user_2:hr": "[120,[121,2],119]"
    "user_2:zone": "[[\"a\",3],\"w\"]"
    "user_2:rings": "[0,[1,2],3]"  # "coins" in files from before 2026-08-26
  events:
    - { type: "zone_change", tick: 42, data: { user: "user_2", from: "cool", to: "active" } }
treasureBox:
  totalCoins: 1847
  buckets: { green: 450, yellow: 620, orange: 500, red: 277 }
media:
  - { title: "30 Min HIIT", plex_id: 12345, duration_seconds: 1800 }
strength:                          # Present ONLY when a workout was run in this session
  runs:
    - workoutId: full-body-friday-k3f9
      title: Full Body Friday
      completedAt: "2026-08-11T17:00:00.000Z"
      participants: [user_2]       # Stable ids from the session's participants block
      setsCompleted: 5             # What was PERFORMED
      setsPlanned: 8               # What was PRESCRIBED — carried beside, never instead
      groups:                      # Only the groups actually reached
        - index: 0
          kind: sets               # sets | superset | circuit (derived from group size)
          exercises:
            - { slug: barbell-bench-press, setsCompleted: 2, setsPlanned: 4, reps: 8, load: "135 lb" }

# V2 (legacy) — root-level fields, normalized to v3 on read
startTime: 1739664182000
endTime: 1739666718000
durationMs: 2536000
roster: [{ name: "user_2", isPrimary: true, hrDeviceId: "90001" }]
```

A strength run is appended by
`POST /api/v1/fitness/sessions/:sessionId/strength`, whose body carries the workout id and
the WORK steps the runner finished. Planned counts come from the stored workout, so a plan
can never be filed as performance. Bailing and restarting therefore reads as two runs, and
the day's total is the sum. Shape pinned by
`tests/unit/domains/fitness/sessionStoredShape.char.test.mjs`.

One case does replace: a run with the same `workoutId` and the same `completedAt` as a
stored run is the same run reported again (a retried request, a double tap on Done), and
it takes the stored run's place. A workout completed at times 1, 1 and 2 leaves two runs.

Strength runs are held by the server. The kiosk's whole-session autosave does not carry
them, so they are protected in three places:

- The `Session` entity copies the strength block it is given and hands out copies, so no
  caller holds its array. `addStrengthRun` and `absorbStrengthRuns` are the only ways in.
- `SessionService.recordStrengthRun` runs as one step of the store's per-session write
  queue (`YamlSessionDatastore.update`): the record is read, the run added and the file
  written with no other save of that session in between.
- Every `YamlSessionDatastore.save` stores the union of the runs already in the file and
  the runs being saved (`mergeStrengthRuns`), inside the same queue. An autosave that
  races a strength completion keeps both, in either order, and a payload carrying an
  older copy of the runs cannot drop a newer stored one.

No save removes a strength run.

`participants` on a run is who that workout belongs to. It is the session's roster at the
moment the run was logged, so somebody who joins the session later is not in it. School
credit reads it: see
[Whose strength work counts](./school-course-contract.md#whose-strength-work-counts).

#### Session merge

`POST /api/v1/fitness/sessions/merge` with `{ sourceSessionId, targetSessionId }` folds the
source session into the target, which keeps its id. The merged session spans the earliest
start to the latest end, with the gap between the fragments filled with null ticks. It
holds the participants, events, rings, voice memos, Strava links, strength runs, frame
manifest entries and frame files of both.

The merge is refused with a 400, before anything is read or written, when:

| Code | Reason |
|---|---|
| `SAME_SESSION` | Both ids name one session. Ids are compared in canonical form (the 14 digits), so `fs_20261010020000` and `20261010020000` are the same session. |
| `INVALID_SESSION_ID` | An id is not 14 digits, or its digits are not a real date and time (month 13, 30 February, hour 25). |

It is refused after both records are read, still before any write, when:

| Code | Reason |
|---|---|
| `SESSION_FINALIZED` | Either session was explicitly ended. |
| `MERGE_WINDOW_ELAPSED` | Either session ended longer ago than the resume/merge window (30 minutes, `SESSION_RESUME_MERGE_WINDOW_MS`). Past that window the recap may already have rendered the session and cleared its frames. See [session time-lapse](./session-timelapse.md). |

A stored session with a prefixed or otherwise unusual id is still readable; only the merge
asks whether the ids are distinct, real dates.

The merge runs in three steps. Each is recorded durably in a journal file,
`_merge/{targetId}_{sourceId}.yml`, beside the date folders of the session history:

1. **copy**: the source's frame files are copied into the target's frame folder. The
   source is not touched. A frame already there with the same bytes is not copied again.
   A source frame whose name the target already uses for a different image is stored as
   `{name}_m{sourceId}.{ext}`, so both images are kept. Frames in the source folder that
   no manifest lists are copied too.
2. **verify**: the source is folded into the target inside the target's write queue, so
   an autosave of the target cannot land in between. The target is saved with a flush to disk and marked
   `metadata.mergedFrom: [sourceId]`. It is then read back and checked: the mark, every
   source strength run, every source manifest entry and every copied frame file must be
   there. If anything is missing the merge stops with `MERGE_NOT_VERIFIED`, the source
   is left whole and the journal goes back to **copy**, so the next call copies again
   before it checks again.
3. **retire**: a source frame is removed only when the target holds a byte-identical
   copy. Then the source manifest, its media folder and last its record are removed.

A merge that stopped part way (a restart, a full disk) is finished by posting the same
merge again. The journal and the `mergedFrom` mark say how far it got, so the source is
never folded in twice, and a resumed merge is not refused for the window or for
finalization. If the source's media folder cannot be removed (something the merge does
not know is in it), the source record is kept, `fitness.sessions.merge.source_not_retired`
is logged with what is left, the journal stays at `retire`, and the response carries
`sourceRetired: false`. Posting the merge again retries the cleanup.

A merge joins two records for good. Grouping (the first section of this page) joins
sessions only on the screen: it reads the list rows, writes nothing, and the raw files stay
as they are. Two sessions can be shown as one block and still be refused by the merge.

#### What is and is not guaranteed

| Guaranteed | How |
|---|---|
| One session has one ID, however a caller spells it | 14 digits, reduced on every save, end, delete, merge and School submission |
| End is final | A later save cannot clear `finalized`, so an autosave already on its way does not make the session resumable. It can still replace the end time and the rest of what the kiosk owns |
| Strength runs, the frame manifest and extension fields survive an autosave | They are taken from the stored record inside the write queue |
| A merge keeps the runs and frames of both sides, or stops with the source whole | The journal and the check before the source is removed |

| Not guaranteed | |
|---|---|
| Order between two server processes | The write queues are in memory |
| Delivery of `fitness.session.ended` | A bus failure is a warning on the save. Economy also reconciles by itself |
| Frames after the recap | The recap moves them to the trash. See [session time-lapse](./session-timelapse.md) |
| An autosave flushed to disk | The file is replaced whole, so it is never half written, but only the merge and the School verdict wait for the flush |

A series that cannot be read is unknown, not empty. `fitness session heal` sets its rider
aside: they are not folded into anybody, nobody is folded into them, and the stored text and
summary are written back as they were. The plan and the sweep name them.

#### Session span, units and extension fields

A session has one span: the root `startTime` and `endTime` of the `Session` entity, both
epoch milliseconds. `durationMs` is derived from them in `Session.setSpan`, which is the
only code that changes the span (`Session.end` and the session merge both go through it).

| Where | Start and end | Duration |
|---|---|---|
| `Session` entity, API responses | `startTime`, `endTime`: epoch ms | `durationMs`: milliseconds |
| v3 file, nested block | `session.start`, `session.end`: local time text in the record's `timezone` | `session.duration_seconds`: whole seconds |
| v2 file | root `startTime`, `endTime`: epoch ms | root `durationMs`: milliseconds |
| Ended event (`endedPayloadFor`) | `startMs`, `endMs`: epoch ms | none |
| List row (`findByDate`) | `startTime`: epoch ms | `durationMs`: milliseconds |

The kiosk writes the v3 text as `YYYY-MM-DD HH:mm:ss.SSS` (24 hour). Older files hold
`YYYY-MM-DD h:mm:ss a`. The store reads both, to the whole second. `startMs` on a
time-lapse record is a different value: the session instant of the recap's first frame.

`POST /api/v1/fitness/sessions/:sessionId/end` takes `endTime` in epoch ms. The entity
sets the new span, and the YAML store (`dehydrateSessionRecord`) writes the nested v3
block from it: `session.end` as `YYYY-MM-DD HH:mm:ss` in the record's timezone and
`session.duration_seconds` as the new span in seconds. That is the one place milliseconds
become seconds for storage. A v3 file keeps whole seconds, so `endSession` returns the
session as stored, and the HTTP response and the ended event carry that stored end.

The store rewrites a side of the nested block only when the span was revised and that
side's instant changed. Every other save (autosave, a snapshot, a strength run, a recap
status) leaves `session.start`, `session.end` and `session.duration_seconds` exactly as
they are. Some finalized sessions in history hold a `duration_seconds` that disagrees
with their start and end. Those are left alone until they are reviewed; nothing
recalculates them on read or on an unrelated save.

**Extension fields.** A root field of the stored record that the `Session` entity does not
model is an extension field. `reconstituteSession` carries it on `session.extensions`, and
the store writes it back at the root, so a load, edit and save by the server keeps it. A
whole-session save from the kiosk keeps the extension fields already in the file and takes
none from the request body. The legacy root `id` and the `integrity` stamp are not
extension fields: the first is read as `sessionId`, the second is recomputed on every save.

**Storage paths:**
- Session YAML: `household[-{id}]/fitness/log/{YYYY-MM-DD}/{sessionId}.yml`
- Frames: `{mediaRoot}/fitness/households/{household}/sessions/{YYYY-MM-DD}/{sessionId}/screenshots/`
- Frame manifest: `snapshots.yml` in the same session folder
- Trash after a recap: `{mediaRoot}/fitness/households/{household}/_trash/{YYYY-MM-DD}/{sessionId}/`

#### Session media

The household is part of the media key. A session ID is a start time, so two households can
hold the same one, and writing, reading or deleting one household's frames never touches the
other's. The rendered recap video is outside this rule: it is in `video/fitness/`, named by
session ID, riders and title.

**The old shared folder.** Older versions wrote to `{mediaRoot}/fitness/sessions/{date}/{id}/`,
with no household in the path. Nothing new is written there. `LegacySessionMedia` decides who
owns such a folder by looking for the session's YAML in every household:

| Households with that session | What the server does |
|---|---|
| One | That household reads it beside its new folder. Deleting the session, merging it away or finishing its recap treats those frames like the others |
| Several | Nobody reads it. It is never moved or deleted. A merge that would need its frames is refused with `LEGACY_MEDIA_OWNER_UNCLEAR` |
| None | Nobody reads it. It is never moved or deleted |

When one of several claimants deletes its session, `{mediaRoot}/fitness/legacy-media-quarantine.yml`
keeps both names, so the other does not inherit the pictures. If that list cannot be read, no
shared folder has an owner. Starting the server or reading a session moves nothing.

**Moving the old folders** is an operator's command. It lists every shared folder with its
claimants and changes nothing until `--apply` is given, and then moves only those with one
owner. Run it when no workout is being recorded:

```bash
node tools/cli/fitness.cli.mjs media scope-households            # dry run
node tools/cli/fitness.cli.mjs media scope-households --apply
```

---

### Sequence 6: WebSocket Connection and Reconnection

```
Browser loads FitnessApp
     │
     ▼
WebSocketService.connect()
     │
     ├──▶ ws = new WebSocket('ws://host:port/ws')
     │
     ├──▶ ws.onopen → subscribe(['fitness', 'vibration'])
     │       Send: { type: 'subscribe', topics: ['fitness', 'vibration'] }
     │
     ├──▶ ws.onmessage → route by topic
     │       │
     │       ├── topic: 'fitness' → session.ingestData(payload)
     │       │                      batchedForceUpdate()
     │       │
     │       └── topic: 'vibration' → handleVibrationEvent()
     │
     ├──▶ ws.onclose → reconnect with exponential backoff
     │       (100ms → 200ms → 400ms → ... → 30s max)
     │
     └──▶ ws.onerror → log, attempt reconnect
```

**Sensor bridge → backend (`__app_modules/wellness/fitness/services/fitness-controller/src/server.mjs`).** The garage
bridge is a Node `ws` client, so it must detect a black-holed socket itself — a
lossy link can leave the socket OPEN with no FIN/RST while `send()` buffers into
nothing. It pings every 5s and terminates the socket when nothing (pong or
message) has come back for 20s, then reconnects with backoff 1s → 2s → … → 30s.
The server's own pong-miss sweep (`eventbus.client_stale`, 3 × 30s) is the
backstop, not the primary detector.

---

## Data Flow: HR Reading End-to-End

The complete path for a single heart rate reading, naming every component it touches:

```
1.  ANT+ HR Monitor broadcasts HR=130 bpm over wireless
         │
2.  FitSyncAdapter (backend) receives via USB ANT+ stick
         │
3.  WebSocketEventBus.broadcast('fitness', {
         deviceId: '90001', type: 'heart_rate', heartRate: 130
    })
         │
4.  WebSocket delivers to browser client
         │
5.  WebSocketService.onMessage() → callback
         │
6.  FitnessContext subscription handler:
    │   session.ingestData(payload)
    │   batchedForceUpdate()
         │
7.  FitnessSession.ingestData()
    │   → DeviceEventRouter.route(payload)
    │     → ANT+ handler: DeviceManager.registerDevice()
         │
8.  FitnessSession.recordDeviceActivity()
    │   ├── DeviceManager.registerDevice()          → device.heartRate = 130
    │   ├── UserManager.resolveUserForDevice()       → user = "user_2"
    │   ├── user.updateFromDevice()                  → user.currentData.heartRate = 130
    │   ├── ZoneProfileStore.syncFromUsers()          → profile.currentZoneId = "active"
    │   ├── TreasureBox.recordHeartRateForDevice()   → acc.highestZone = "active"
    │   └── [if zone changed]
    │       GovernanceEngine.notifyZoneChange("user_2", {fromZone: "cool", toZone: "active"})
    │       → debounce 100ms → evaluate()
         │
9.  batchedForceUpdate() → requestAnimationFrame → version++
         │
10. React re-render → useEffect([version]) → updateSnapshot()
         │
11. UI components read from FitnessContext:
    ├── FitnessSidebar: "User_2: 130 bpm [Active ●]"
    ├── FitnessChart: coin line moves up
    ├── FitnessPlayerOverlay: zone progress bar updates
    └── FitnessPlayer: governance lock/unlock decision
```

### No reading: null everywhere

A strap that is present but not reading is a real state, not "keep the last
value". The garage bridge sends `ComputedHeartRate: null` when the strap has no
real reading (and, after a wake-up, until real beats are confirmed). The browser
treats that as follows:

- **The device reads null at once.** An HR packet with a null or missing
  reading sets `device.heartRate = null`. Liveness follows the *reading*, not the
  packet: `device.lastHeartRateAt` moves only on a real reading, and a device
  with none for `hrStaleMs` (5 s) reads null on the next prune even while its
  packets keep arriving. An inactive device never holds a reading. During a
  whole-pipeline transport stall the reading is held, as cadence is — then no
  device's silence says anything about its strap.
- **Nothing accrues at once.** TreasureBox is handed `null`, never a held value,
  so it takes its dropout path (interval restarts, no award), and the per-packet
  zone-store sync is skipped.
- **The user follows after a grace.** The user keeps their last reading for
  `HR_LOSS_GRACE_MS` (5 s, `UserManager.js`) since their last real one, so a strap
  blip (a beat freeze, a short radio gap) does not drop a solo child out of
  governance and freeze the video. Past the grace — checked on every null packet
  and every prune tick — `currentData.heartRate` goes null with
  `hrInactive: true`: the chart/timeline records a gap and governance excludes
  the user, so a stale reading can satisfy no zone requirement.
- **The committed zone resets when the loss is confirmed.** At that same moment
  `ZoneProfileStore.resetZoneState(userId)` drops the hysteresis state, so the
  5 bpm exit margin cannot hold a zone that no real reading supports.
- **Warm-up on every reconnect.** The first 3 real readings after a device is
  first seen, loses its reading, goes inactive or is removed — and at the start
  of every session — are discarded (straps can replay a cached value on
  connect). Null packets do not count toward the 3.
- **Observability.** One `info` line per edge, never per packet:
  `fitness.device.hr_reading_lost` (`deviceId`, `userId`, `reason`),
  `fitness.device.hr_loss_confirmed` (`deviceId`, `userId`; grace elapsed) and
  `fitness.device.hr_reading_restored` (`deviceId`, `userId`).

---

## Zone System

Zones map heart rate ranges to exercise intensity levels. Each zone has a coin rate (coins earned per tick).

```
Zone Hierarchy (lowest → highest):

  ┌──────────┬───────────────┬────────┬───────────┐
  │   Zone   │  Default Min  │ Color  │ Coin Rate │
  ├──────────┼───────────────┼────────┼───────────┤
  │ rest     │      0 bpm    │ gray   │     0     │
  │ cool     │     60 bpm    │ blue   │     0     │
  │ active   │    100 bpm    │ green  │     1     │
  │ warm     │    120 bpm    │ yellow │     3     │
  │ hot      │    140 bpm    │ orange │     5     │
  │ fire     │    160 bpm    │ red    │     7     │
  └──────────┴───────────────┴────────┴───────────┘

Per-user overrides can adjust thresholds (e.g., User_2's "warm" starts at 110).
```

### Threshold precedence — which zone table pays

`TreasureBox.resolveZone(userId, hr)` resolves thresholds in this order, and the
order is the contract:

```
usersConfigOverrides   →   ZoneProfileStore profile   →   global zone table
   (per-user config)          (per-user, live)              (fallback)
```

Three rules keep the paying table and the displayed table the same one. All three
exist because on 2026-09-01 they did not, and a learner was paid rings on the
global table for a whole session while his tile, his zone series and the garage
LED all read his personal one.

1. **A missing profile is NEVER cached.** `resolveZone` caches only a threshold
   map it actually built. Caching the miss made a single early read decide the
   rest of the session. A miss instead emits `treasurebox.zone_override_miss` at
   **warn**, once per user per session (unguarded it would fire ~1/s and bury
   itself), and means one specific thing: *this user never reached
   `syncFromUsers`*. It is not the guest case — a present, synced guest gets a
   profile carrying the base zone config and resolves normally.
2. **The box PULLS a store-owned config revision; nothing pushes invalidation.**
   `ZoneProfileStore` owns a zone-config revision bumped **only** when some
   user's `zoneConfig` `id:min` set changes; `resolveZone` reads
   `getZoneConfigRevision()` and clears its cache when it moves. The earlier push
   model (`invalidateZoneOverrideCache()`, called from `FitnessSession`) was
   deleted: every call site had to remember to invalidate and one already did
   not, and `syncFromUsers` reports `changed` when *heart rate* moves — i.e. on
   nearly every packet — so the cache was being dropped constantly while claiming
   to avoid per-sample profile clones. There is no longer a call site that can
   forget.
3. **Sync precedes scoring.** In `FitnessSession.recordDeviceActivity` the
   `_syncZoneProfiles` block sits **above** the `recordHeartRateForDevice` feed.
   Both are gated by the same `startupDiscarded` flag, so both open on the same
   packet; with the box first, its very first `resolveZone` found no profile and
   fell back to global thresholds, and since `acc.highestZone` is a high-water
   mark, one sample above global-active but below the rider's personal active
   paid a spurious ring for that interval. Hoisting is safe:
   `user.updateFromDevice()` has already run, `getPresentParticipantIds()` reads
   only DeviceManager/UserManager, `registerDevice()` ran earlier, and
   `notifyZoneChange` only arms a 100 ms debounce — so governance now sees the
   zone the ring is about to be scored against, with no synchronous side effect
   either way. Pinned by `FitnessSession.zoneSyncOrder.test.js`.

Note that **colour** was always read live: the box asks
`ZoneProfileStore.getZoneState()` uncached on every sample. Only the **award**
path went through the cached override map, which is why the display was right and
the payout was wrong.

### Zone Hysteresis (ZoneProfileStore)

Prevents visual jitter when HR hovers near a zone boundary:

```
HR oscillating: 99 → 101 → 99 → 101

WITHOUT hysteresis:     cool → active → cool → active  (flickering)
WITH hysteresis:        cool ──────────────────────────  (stable for 3s before committing)

Rules (household `zone_stability:` in fitness config.yml; defaults shown):
  • First zone transition: instant (no wait)
  • A change after a quiet cooldown (5s since the last commit): instant down;
    up needs 2 samples over 1s (Fire: 2s with a reading above the floor, or 5s)
  • A change inside the cooldown (a bounce back): must hold 3s to commit
  • Leaving a zone: HR must fall exit_margin_bpm below its floor (default 5;
    the household runs 2 since 2026-11-23)
```

### Ladder validation (ZoneProfileStore)

Hysteresis stabilizes *which* rung a rider is on. Validation decides whether the
ladder itself may be trusted at all. `ZoneProfileStore.#buildProfileFromUser` is
the only place a ladder becomes a rider's committed reality — the fire toast,
the zone LEDs, TreasureBox rings and coins and the GovernanceEngine all read the
profile it produces — so it is the only place the ladder is validated.

`validateZoneLadder` (`types.js`) is the sole definition of a trustworthy ladder:

| Rule | Why |
|---|---|
| Thresholds increase in canonical id order (`cool < active < warm < hot < fire`) | Sortability is not enough. `[cool:60, warm:0, hot:160]` sorts into `[0, 60, 160]` and looks fine, while leaving a warm rung every rider clears |
| Every **earned** rung at or above `MIN_COOL_BASELINE` | A low rung above the bottom is the defect. The bottom rung is exempt: everyone is at least cool, and the shipped global config genuinely has `cool: 0` |
| At least two rungs | A one-rung ladder cannot express a transition |

`buildZoneConfig` holds the matching producer-side contract: every rung it
returns has a real threshold, or it is not a rung. It never fabricates one.

**On rejection** the rider keeps their last known-good ladder. With no
known-good yet (bootstrap), they get **no committed zone** — blank LED, no
rings, no celebration — rather than a guessed one. A profile built on a fallback
ladder is never memoized into `_profileCache`, or a cache hit would replay the
fallback without re-validating.

```
fitness.zone_ladder.rejected    warn   userId, reason, thresholds, fellBackTo
fitness.zone_ladder.recovered   info   userId, rejectedForMs, rejectedTicks
```

Both are **unsampled**, logged on entering and leaving the rejected state rather
than per tick, so a persistently broken config costs two lines per session.
`reason` is one of `below-baseline`, `not-increasing`, `missing-threshold`,
`too-few-rungs`.

> **Why this exists.** `buildZoneConfig` used to resolve an unresolvable
> threshold to `0`. Zero is finite, so every `Number.isFinite` guard downstream
> accepted it, and a rung at 0 is enterable by any rider with a pulse — the zone
> climb then ran to the top rung. On 2026-09-16 a rider holding a steady 134bpm
> against a warm threshold of 140 was celebrated for reaching Fire, and the same
> committed zone pays rings and coins.
> Design: `ops:docs/superpowers/specs/2026-09-16-zone-ladder-validation-design.md`

---

## Participant Sort Order

### SSOT

`sortByZoneRank` in `__app_modules/wellness/fitness/browser/domain/ParticipantFactory.js` is the
**single source of truth** for heart-rate participant ordering.

`activeHeartRateParticipants` from `FitnessContext` is delivered **PRE-SORTED**.
Consumers must render in the order given and **must not re-sort**. A consumer that
re-sorts reintroduces a second comparator that will drift from this one — which is
exactly how the 2026-07-21 bug survived as long as it did.

### The order

1. Live zone rank, descending (`fire` top → `cool` bottom; unknown zone below `cool`)
2. Progress within that zone, descending
3. Active before inactive
4. `id` ascending (stable tiebreak)

### Why progress is only a within-zone tiebreaker

Every user has their own BPM ranges, so **raw BPM is not comparable across users**.
120 BPM might be `cool` for one rider and `hot` for another. Zone rank normalizes
that; progress-within-zone then orders riders who are genuinely in the same band.

Worked example (the real 2026-07-21 case): a rider at **115 BPM who is 2/3 through
their zone outranks** a rider at **127 BPM who is only 1/3 through the same zone**.
The lower absolute BPM is the higher relative effort, and relative effort is what
the roster is ranking.

### Sorting ranks the DISPLAYED zone

The comparator reads `displayZoneId` — the zone of the rider's display record
(`lib/displayZone.js`, see governance-system-architecture.md "The display
record") — falling back to the committed zone, then `rawZoneId`, when a rider
has no record.

The reason is coherence: **card color, progress bar fill, and sort order must track
together.** All three read the display record. Since 2026-11-17 that record's
zone *is* the hysteresis-smoothed committed zone (see [Zone Hysteresis](#zone-hysteresis-zoneprofilestore))
whenever the rider has one, so sort, cards, governance and coin awards agree;
the record only differs before anything is committed.

### Progress lookup: `zoneProgressIndex`

`__app_modules/wellness/fitness/browser/domain/zoneProgressIndex.js` is the SSOT for resolving
a participant's progress entry. `FitnessContext` builds it from `userVitalsMap` and
exposes it as `zoneProgressIndex`; resolve through `lookupZoneProgress(index, keys)`.

**Resolve by stable ID — never by display name.** `resolveDisplayName` returns the
configured **group label** (e.g. `"Dad"`) as soon as 2+ HR participants are present.
A name-keyed lookup therefore misses precisely when a second rider joins, and a
`?? 0` at the call site silently pins that rider to zero progress — sorting them to
the bottom of their zone. That was the 2026-07-21 defect.

Pass the richest key set available, IDs first:

```js
lookupZoneProgress(zoneProgressIndex, {
  profileId, id, name, displayLabel, deviceId
});
```

Two riders can legitimately share a group label, so a **label-only hit is ambiguous**
and may return a plausible-but-wrong rider's progress. Treat it as a best-effort
fallback, not an identification.

Do **not** rebuild an index from `userZoneProgress`. That map is a lossy projection:
it is keyed by given name only, and its values carry none of `profileId`, `deviceId`,
`name` or `displayLabel`. An index built from it can still only resolve by given name.

### Diagnostic

`fitness.zone_progress.lookup_miss` (warn, sampled) fires when a participant has a
live heart rate but no resolvable progress entry. It is the signal that **the index
and the entity disagree on identity** — a new alias scheme, a renamed profile, or a
participant whose ID never made it into `userVitalsMap`. Treat any sustained
occurrence as a sort-correctness bug, not as noise.

---

## Ring System (TreasureBox)

Rings are awarded per user based on their current zone at each tick:

```
Every 5-second tick:
  For each active user:
    1. Get their current HR zone (from ZoneProfileStore)
    2. Look up the ring rate for that zone
    3. Award rings: user.totalRings += zone.ringRate
    4. Update cumulative series: series["userId:rings"][tick] = user.totalRings
    5. Update zone bucket: buckets[zone.color] += zone.ringRate

The race chart visualizes cumulative rings per user over time.
Flat segments = rest/cool zone (no rings).
Steep segments = hot/fire zone (high ring rate).
```

**A saved rider with no rings series earned zero rings.** Persistence drops
every all-zero series (`PersistenceManager.encodeSeries`), so a rider who stayed
in cool/rest has `<id>:beats` on disk but no `<id>:rings`. When the session
detail replays the race chart, `sessionDataAdapter.js` serves such a rider a
zero `rings` series. Without it `buildBeatsSeries` falls through to its legacy
`heart_beats` fallback and plots cumulative **heartbeats** on the RINGS axis — an
all-cool 70-second warm-up read "118" (2026-11-12). Payouts, standings and the
session list read `summary.participants[id].rings` and were never affected.

### Strap reassignment: stints move as deltas

Rings, beats, zones and activity are all keyed by **user id**; a `SessionEntity`
is only a **stint** record (one occupant on one strap from `startTick`). When a
strap is corrected to another person (reassignment inside
`governance.usage_threshold_seconds`), `FitnessSession.reassignStint` moves the
open stint's data — timeline window via `stintTransfer.js`, rings via
`TreasureBox.moveStint`, beats via `TimelineRecorder.moveStintBeats`, activity via
`ActivityMonitor.moveStintActivity` — always as the stint's **delta** above its
starting value, then relabels the stint. A handover moves nothing. Per-person
cumulative series therefore never decrease; `cumulativeGuard.js` flattens and
logs (`fitness.persistence.cumulative_regressed`) any that do at save time. See
`assign-guest.md` → Correction vs Handover.

### Junk sessions

A strap that flashes a few seconds of heart rate and then goes quiet (a stray
guest strap advertising nearby) is not a workout. `shared/junkSession.mjs` holds
the one rule, used by the browser and the server: a session is **junk** when it
has under a minute of HR readings (12 ticks) **and** no timeline events, voice
memos, rings, strength runs, outside record (Strava link or `session.source`),
or equipment series that took two or more distinct values. Any single sign of
activity clears it.

- **Save gate:** `PersistenceManager.validateSessionPayload` holds the *first*
  save of a junk session (`no-activity`, logged as a sampled
  `fitness.persistence.validation_skipped`). Once a session has saved, a quiet
  stretch never stops later saves.
- **History list:** `YamlSessionDatastore.findByDate` leaves junk records out of
  the list and everything built on it (index shards, weekly totals,
  suggestions). The file stays on disk and its detail URL still opens.

The `provisional` flag (sub-5-min, not finalized) only marks a session as
resumable; it does not hide or clean anything up.

### Ring celebrations

The UI calls these earned units **rings** (older config and saved sessions may
still call them `coins`). `TreasureBox` remains the accounting authority: after
it has committed a ring award it emits a structured event containing the user,
zone, awarded amount, per-user total, and session total. `FitnessContext`
derives configured threshold crossings from that event; it never infers them
from a React render or chart sample.

`ring_celebrations` is an optional top-level fitness config block:

```yaml
ring_celebrations:
  enabled: true
  sound: fitness/ux/ring.mp3
  icon: fitness/ux/spinning-ring.svg
  volume: 0.8
  duration_ms: 3500
  coalesce_window_ms: 1500
  max_visible_contributors: 3
  individual:
    thresholds: [100, 200, 250, 500, 750, 1000, 1500]
  group:
    min_contributors: 2
    thresholds: [500, 1000, 1500, 2000]
```

Individual thresholds are once per person per session. Group thresholds use the
session total only after the configured number of distinct people have earned
rings. Existing totals seed the tracker on reload/resume, so old earnings never
replay as new celebrations.

The existing centered Fitness toast is updated in place: when another ring
threshold arrives while a ring card is visible, it adds the person/total to the
same card and restarts its animation and full timeout. A non-ring notice (for
example governance or rider selection) is never changed into a ring card; ring
events accumulate and display as one card once that notice clears. The card uses
the supplied spinning ring image, configured profile avatars with initials
fallback, and a dedicated one-shot sound that does not duck video or interrupt
governance audio cues.

### Reaching Fire

Crossing into the Fire zone gets a toast of its own, and it is deliberately not
a card. Every other toast — rider selection, challenge start/success, ring
celebrations — is a panel with a border and a shadow, which is the shape of a
system message. This one is frameless: avatar, name, and `ON FIRE` floating over
the video, with `fitness/ux/fireball.gif` behind the avatar at four times its
bounding box, centred on it. That gif has no alpha channel (its background is solid black), so
it is composited with `mix-blend-mode: screen`, which maps black to transparent
and leaves the flame — `multiply` would knock out white and leave a black square
instead. The avatar renders plain here, without the `zone-fire` pulse and
sunbeams `CircularUserAvatar` applies elsewhere, so there is only one flame in
the frame. Under `prefers-reduced-motion` the gif is hidden and the avatar keeps
a static heat glow.

Detection reads the **stabilized** `currentZoneId` from `ZoneProfileStore`, the
same value `GovernanceEngine` agrees with, so its hysteresis (upward
confirmation on a second sample 1s later, 5s cooldown, 3s stability, 5bpm exit
margin) is what prevents chatter at the 160bpm line — and what keeps a single
corrupt packet (two 204 bpm spikes on 2026-10-23) from ever reaching Fire. On top
of that, `fireZoneTracker` seeds silently on a person's first observation — a
reload mid-workout never congratulates someone for a zone they were already in —
treats a `resumed` zone entry (a rider back from a break) the same way, and
enforces a five-minute per-person quiet period, because interval work
legitimately re-crosses that line many times in a session.
`fitness.fire_toast.shown` carries `zoneEntryId` and `previousZoneId`, the join
keys to the `fitness.zone_state.transition` row that justified it.

Fire waits its turn. If a challenge or ring card holds the slot, the crossing is
queued and shown the moment it clears (`fireToastQueue`), so no moment is
stomped and none is silently dropped; two people crossing together get a toast
each, in order, rather than being merged into one card. The mirror screen is
suppressed, as it is for the ring sound. Unlike ring celebrations this has no
config block — it is always on, with the cooldown a module constant.

### Weekly rings on the Fitness home screen

`FitnessMomentum` uses the exact persisted `participants[id].rings` session
summary consumed by `fitnessRingsProvider`; it does not translate minutes into a
second score. The household and per-person bars are fixed calendar weeks from
Monday 04:00 local through the next Monday 04:00, matching
`weeklyWindow.mjs` and the State Gates producer. Monday therefore resets the
current bar even though Sunday is less than seven days old.

Bar height is rings against that person's best of the four weeks. Each bar has
its ring count above it and its Monday below it as a day-month date ("19 Oct",
`dayLabel`; no slash for a child to misread), both bold at 13–17px in a solid
grey, and cyan for the current week. The current week is marked by that cyan
text and its full-brightness fill (past weeks' fills are darkened with
`brightness(0.62)`), never by an outlined box. Green, yellow, orange, and red
remain as the composition bands: session zone minutes are weighted by the
configured per-zone ring rates and normalized back to the exact stored ring
total. The top-right household total uses the canonical `RingIcon`. The sampled
`momentum.render` event includes `householdRings` and `weekStartMs` so a stale or
mis-bucketed home screen can be reconstructed from production logs.

Each card opens [weekly rewards](../economy/rewards.md) for the selected learner.
Its rail shows bank Silver, decided Gem wins by area and earned Pearls.
The garage gamepad switches learners with left and right, selects contests
with up and down, and opens standings with A. B closes standings or the board.

The widget computes from the home screen's `sessions` source, which FitnessApp
persists in localStorage (see Screen Framework → Data Coordination), so the bars
render from the last payload on mount and update when the fetch lands rather
than showing skeletons on every return from the player.

**Nothing moves after first paint.** The widget also keeps its own last good
card for the current fitness week (`kioskCache.js`, `localStorage`
`dayside.cache.fitnessMomentum.card:fitness`, schema version 1, keyed by the
week's Monday 04:00, capped at 256 KB): the computed weeks per member and the
standings (silver, gems held). Before the reads land it paints that card —
real last-known numbers and gems — and the fresh reads replace it in place; a
card kept from another week is dropped, so last week's gems never show in a new
one. With nothing kept it paints a placeholder in the final layout: one card
per roster member (or per kept member while the roster is still unknown) with
avatar and name, a solid blank hero slot, four solid bar slots and a reserved
foot (the coin over a blank count), and the headline keeps its Gems chip, until
the standings say who has a wallet. No shimmer and no opacity: placeholders are
solid `#2a2f38`. The "no rings yet" note sits in the headline's own line, so it
never pushes the cards down when it appears. `momentum.render` logs `source`
(`fresh` | `cache` | `placeholder`); cache hits and misses log `kiosk-cache.*`.

A card reads top to bottom, with no slack between rows: the avatar with the
name as a tag over its lower edge; **this week's rings** (ring icon + number,
at the name's size); the four week bars with their counts and dates, which
take all remaining height; then the **rail** at the foot. The home layout puts
this panel under the suggestions, so the rail is the lowest thing on the touch
screen and a child can reach it. The rail holds **bank silver** and one chip per
area the person holds gems in this week, in Move · School · Games order. Every
token is its picture over its count on one line: the silver coin over the
balance, a plain gem in the area's colour (`GemIcon`, no icon on its face) over
the number held. Held is earned plus a contest gem while leading, the same
gems the board draws whole. Nothing in progress or zero is drawn; a child with
nothing held shows the coin alone. The data is the `standings` screen source,
`GET /api/v1/earnings/standings` (`silver`, and `gems: [{area, held, color}]`
rolled up from the Rewards Board itself), injected by FitnessApp when the layout
uses `fitness:momentum`, persisted like `sessions` and refetched after a
workout. A person without a wallet gets no rail at all: the card
(`is-walletless`) spans only the first three rows, so its panel ends at its
bars, and the bars and dates stay on the shared baseline. With the economy off,
or the call failing, there are no rails and the ring bars stand alone.

The cards share four grid rows (`subgrid`), so every card's hero, bars and foot
line up across the panel and the tallest foot sets the row. Sizes follow one
person's column (`--col`: the cards row is the size container, divided by the
head count the widget passes as `--cols`) with floors: name and hero 18–24px,
week counts and dates 13–17px, coin and gem 26–40px, counts 20–28px. When five
columns cannot fit everything, the bars give up height first. The widget pads its own panel 10–12px
(`.screen-widget:has(> .fitness-momentum)`), not the theme's 16px.

### Leaving the player → the session just finished

Closing the player (X, Escape, end of queue, or the close watchdog) resolves a
redirect via `player/postEpisodeRedirect.js`. A short browse-out with no memo
returns to the still-mounted show; otherwise FitnessApp sets the home screen,
records the session as pending, and navigates straight to
`/fitness/home/session-{id}` — the same deep link a reload restores. The pending
id seeds `ScreenProvider` `initialReplacements` with the session-detail pane, so
home mounts already showing that session (the sessions widget adopts the seeded
pane instead of pushing its own). After `whenFinalPersistSettled()` the player
refetches `sessions` through FitnessApp's routed actions, so the final stats and
voice memo appear without a manual re-navigation.

The URL stays authoritative for closing: whenever the path changes to one with no
`/session-{id}` segment while the sessions widget's pane is open — a close with
no active session, browser Back from a session URL, or starting a video from home
(`/fitness/play/{id}`) — the widget closes the pane and clears the selection.
Opening stays selection-driven, so the guarantee is one-way: a closed pane never
survives in a session-less URL.

**The coin ceremony.** It celebrates silver that is in the bank, never a
projection. `useWorkoutCoinCeremony` (mounted in `GlobalOverlays`) reads the
ring-payout entries the economy minted (`GET /api/v1/earnings/workout/:sessionId/paid`)
on screen load (recent sessions, so a payout minted while the screen was off
plays), when a close lands on the finished session (`announceWorkoutFinished`
fires `fitness-workout-finished {sessionId}` after the last save settles; not a
short browse-out back to the show), and on the `fitness` topic's
`coins-changed {userId}` (that learner's recent sessions). A workout that minted
nothing shows no "+N"; the payout's own `coins-changed` brings the ceremony
later. `WorkoutCoinCeremony` (z-index 1900, above the navbar) shows one card per
kid from that kid's own unseen entries: "+N" silver and the wallet total
("-> 27 silver"). One coin sound plays through fitness's own cue element
(`ringCelebrationAudio.js`) with School's `school/_ux/coin.mp3`. A click,
Enter/Space/Escape (consumed in the capture phase) or the clock (4 s + 1.5 s per
extra card, max 10 s) dismisses it. localStorage `fitness.coinCeremony.seen.v2` (grouped rides are looked up by segment id)
keeps each shown entry's txnId; entries older than 7 days are ignored, a first
load is not silent, and a reload never replays (with unusable storage, an
in-memory set covers the page's life). Logs:
`fitness.coin_ceremony.shown {sessionId, txnIds, learners, totalSilver}`,
`.dismissed {reason}`, `.skipped {reason: fetch-failed}`, `.none-minted` (debug).

---

## Render Update Model

The fitness UI uses a version-counter pattern instead of React's standard prop-based reactivity:

```
┌──────────────────────────────────────────────────────────┐
│                    Version Counter Pattern                │
│                                                          │
│  WebSocket msg ──▶ session.ingestData() ──┐              │
│                                           │              │
│  Governance pulse ──▶ onPulse() ──────────┤              │
│                                           │              │
│  TreasureBox mutation ──▶ callback() ─────┤              │
│                                           ▼              │
│                                   forceUpdate()          │
│                                   setVersion(v+1)        │
│                                        │                 │
│                                        ▼                 │
│                                   React render           │
│                                        │                 │
│                                        ▼                 │
│                              useEffect([version])        │
│                              updateSnapshot()            │
│                                                          │
│  Why: FitnessSession stores state in plain JS objects    │
│  (Maps, arrays), not React state. React can't detect     │
│  mutations to these. The version counter forces renders. │
│                                                          │
│  Performance: batchedForceUpdate() uses rAF to coalesce  │
│  multiple WebSocket messages within a frame.             │
│  Governance callbacks currently use direct forceUpdate() │
│  (not batched — potential render amplification issue).    │
└──────────────────────────────────────────────────────────┘
```

---

## API Reference

All endpoints are under `GET/POST /api/fitness/...` (router: `__app_modules/wellness/fitness/server/api/fitness.mjs`).

| Method | Endpoint | Purpose |
|--------|----------|---------|
| `GET` | `/api/fitness` | Load fitness config (users, devices, zones, governance, playlists with Plex thumbnails) |
| `GET` | `/api/fitness/governed-content` | Content catalog with governance labels |
| `GET` | `/api/fitness/show/:id` | Resolve Plex show by ID |
| `GET` | `/api/fitness/show/:id/playable` | Playable episodes with watch state and progress classification |
| `POST` | `/api/fitness/save_session` | Save a whole session. See [Saving a session](#saving-a-session-one-id-and-what-the-answer-means) |
| `POST` | `/api/fitness/save_screenshot` | Store base64 session screenshot |
| `POST` | `/api/fitness/kiosk_screenshot` | Store a whole-screen kiosk capture (garage keypad key 6) under `media/logs/fitness/screenshots/<date>/`; logs `fitness.kiosk_screenshot.saved` |
| `GET` | `/api/fitness/sessions/dates` | List all dates with saved sessions |
| `GET` | `/api/fitness/sessions` | Query sessions by date or date range |
| `GET` | `/api/fitness/sessions/episode-history?episodes=` | Per-episode sessions (durationMs, totalRings, videoCount, primaryTitle) and riders (minutes, rings, guest flag), newest first |
| `GET` | `/api/fitness/sessions/:sessionId` | Session detail with decoded timeline |
| `POST` | `/api/fitness/voice_memo` | Transcribe voice memo (Whisper → GPT-4o cleanup) |
| `POST` | `/api/fitness/zone_led` | Sync ambient LED with current zone state |
| `GET` | `/api/fitness/zone_led/status` | LED controller status |
| `GET` | `/api/fitness/zone_led/metrics` | LED controller metrics (uptime, request rates, scene histogram) |
| `POST` | `/api/fitness/zone_led/reset` | Reset LED controller state |
| `GET` | `/api/fitness/receipt/:sessionId` | Fitness receipt as PNG, from the stored session. Reads `treasureBox` or the older `totals`. With no recorded tick interval it leaves out active time and minute labels |
| `GET` | `/api/fitness/receipt/:sessionId/print` | Print fitness receipt |
| `POST` | `/api/fitness/simulate` | Start fitness session simulation (testing) |
| `DELETE` | `/api/fitness/simulate` | Stop simulation |
| `GET` | `/api/fitness/simulate/status` | Simulation status |

---

## Ambient LED System

The `AmbientLedAdapter` controls physical LED strips that change color with the group HR zone, creating an immersive workout environment.

```
HR Zone Change (ZoneProfileStore)
     │
     ▼
FitnessContext (useZoneLedSync) → POST /api/fitness/zone_led
     │   each committed change within ~250ms, at most one POST a second
     │   (was 5s, which left the lights ~2s behind the zone on 2026-11-23)
     ▼
AmbientLedAdapter
     │
     ├── Rate limiter (throttle_ms, 2s) — a change inside the window is
     │   applied when the window ends (latest wins), never dropped
     ├── Deduplication — skip if same scene as last
     ├── Grace period (30s) — delay "off" to avoid flicker during transient drops
     ├── Circuit breaker (5 max failures, exponential backoff up to 60s)
     │
     ▼
Home Assistant API → scene.activate()
     │
     Zone → Scene mapping:
     ├── cool    → scene.fitness_cool
     ├── active  → scene.fitness_active
     ├── warm    → scene.fitness_warm
     ├── hot     → scene.fitness_hot
     ├── fire    → scene.fitness_fire
     ├── fire_all → scene.fitness_breathing  (ALL users in fire zone)
     └── off     → scene.fitness_off
```

---

## Configuration

Fitness configuration is loaded from `data/household/config/fitness.yml` via `GET /api/fitness`:

```yaml
devices:
  heart_rate:
    "90001": user_2          # ANT+ device ID → user ID mapping
    "28689": user_4
    "28690": user_1
  cadence:
    "54321": equipment_bike

users:
  primary:                  # Always shown in sidebar
    - id: user_2
      name: User_2
      hr: 90001
    - id: user_4
      name: User_4
      hr: 28689
  secondary:                # Shown only when device is active
    - id: user_3
      name: User_3
      hr: 90002

zones:                      # Heart rate zone definitions
  - id: cool
    name: Cool
    min: 0
    color: "#6ab8ff"
    coins: 0
  - id: active
    name: Active
    min: 100
    color: "#51cf66"
    coins: 1
  # ... etc

governance:
  grace_period_seconds: 30
  governed_labels: ["Aerobics", "Kids Fitness"]
  policies:
    default:
      base_requirement:
        - active: all       # All participants in Active zone or higher
      challenges:
        - interval: [30, 120]
          minParticipants: 2
          selections:
            - zone: warm
              time_allowed: 45
              min_participants: 1

ambient_led:
  scenes:
    off: scene.fitness_off
    cool: scene.fitness_cool
    active: scene.fitness_active
    warm: scene.fitness_warm
    hot: scene.fitness_hot
    fire: scene.fitness_fire
    fire_all: scene.fitness_breathing   # All participants in fire zone
  throttle_ms: 2000                      # Minimum time between HA API calls
  dark_mode:                             # Optional. Fire scenes put HA into "dark mode"
    sensor: binary_sensor.room_dark_mode #   (white overhead kept off). On the transition
    manual_override: input_boolean.room_overhead_manual_override  # INTO fire (not while
    overhead_lights: [light.room_overhead]  # already dark), a manual override that is on
                                         #   is stale (taken outside dark mode): it is
                                         #   cleared BEFORE the scene call, then the
                                         #   overhead is left to HA's dark_on enforcement
                                         #   (it snapshots the overhead before killing it;
                                         #   an adapter-side kill would record "off" and
                                         #   strand the garage dark). Logs
                                         #   fitness.zone_led.stale_override_cleared.

equipment:
  - id: bike_001
    name: Exercise Bike
    type: bike
    cadence_device: "54321"
```

When a workout counts as watched is not Fitness config: see `watch_completion` in the household media config.

---

## File Reference (Complete)

### Backend

| File | Layer | Purpose |
|------|-------|---------|
| `__backend/src/1_adapters/eventbus/WebSocketEventBus.mjs` | System | Pub/sub event bus with WebSocket server |
| `__backend/src/5_composition/bootstrap.mjs` | System | Wiring: creates fitness router with injected dependencies |
| `__app_modules/wellness/fitness/services/fitness-controller/` | Service | ANT+ and BLE sensors → event bus |
| `__app_modules/wellness/fitness/server/adapters/AmbientLedAdapter.mjs` | Adapter | Zone → LED scene control via Home Assistant |
| `__app_modules/wellness/fitness/server/adapters/ai/transcriptionProfiles/fitness.mjs` | Adapter | Voice memo transcription profile |
| `__app_modules/wellness/fitness/server/adapters/StravaClientAdapter.mjs` | Adapter | Strava API OAuth + activity streams |
| `__backend/src/1_adapters/harvester/fitness/FitnessSyncerAdapter.mjs` | Adapter | FitnessSyncer OAuth, token cache, circuit breaker |
| `__backend/src/1_adapters/harvester/fitness/FitnessSyncerHarvester.mjs` | Adapter | Activity harvesting, incremental merge, archival |
| `__app_modules/wellness/fitness/server/adapters/persistence/YamlSessionDatastore.mjs` | Adapter | YAML session persistence at `household/history/fitness/{date}/` |
| `__app_modules/wellness/fitness/server/domain/entities/Session.mjs` | Domain | Session entity (v2/v3 format, timeline, participants) |
| `__app_modules/wellness/fitness/server/domain/entities/Zone.mjs` | Domain | Zone entity (HR range, priority, color) |
| `__app_modules/wellness/fitness/server/domain/entities/Participant.mjs` | Domain | Participant entity |
| `__app_modules/wellness/fitness/server/domain/value-objects/SessionId.mjs` | Domain | SessionId format validation (YYYYMMDDHHmmss) |
| `__app_modules/wellness/fitness/server/domain/value-objects/ZoneName.mjs` | Domain | Zone name enum |
| `__app_modules/wellness/fitness/server/application/services/SessionService.mjs` | Application | Session CRUD, format normalization, date queries |
| `__app_modules/wellness/fitness/server/domain/services/ZoneService.mjs` | Domain | Zone resolution, group zone, threshold defaults |
| `__app_modules/wellness/fitness/server/domain/services/SessionStatsService.mjs` | Domain | Participant stats (peak/avg HR, coins, zone durations) |
| `__app_modules/wellness/fitness/server/domain/services/TimelineService.mjs` | Domain | Delta encoding/decoding for timeline series |
| `__app_modules/wellness/fitness/server/application/FitnessConfigService.mjs` | Application | Config loading, playlist enrichment, member names |
| `__app_modules/wellness/fitness/server/application/FitnessPlayableService.mjs` | Application | Content resolution with watch state; watched judged by the item's library rule |
| `__app_modules/wellness/fitness/server/application/services/ScreenshotService.mjs` | Application | Screenshot persistence (base64 → file) |
| `__app_modules/wellness/fitness/server/application/ports/ISessionDatastore.mjs` | Port | Session persistence contract |
| `__app_modules/wellness/fitness/server/application/ports/IZoneLedController.mjs` | Port | Ambient LED control contract |
| `__app_modules/wellness/fitness/server/api/fitness.mjs` | API | REST endpoints |

### Frontend — Hooks/Session

| File | Purpose |
|------|---------|
| `__app_modules/wellness/fitness/browser/hooks/fitness/FitnessSession.js` | Session orchestrator (central node) |
| `__app_modules/wellness/fitness/browser/hooks/fitness/DeviceEventRouter.js` | Device payload routing |
| `__app_modules/wellness/fitness/browser/hooks/fitness/DeviceManager.js` | Raw device tracking |
| `__app_modules/wellness/fitness/browser/hooks/fitness/UserManager.js` | Device → user mapping |
| `__app_modules/wellness/fitness/browser/hooks/fitness/ZoneProfileStore.js` | Zone stabilization (SSoT: current zone) |
| `__app_modules/wellness/fitness/browser/hooks/fitness/TreasureBox.js` | Coin engine |
| `__app_modules/wellness/fitness/browser/hooks/fitness/GovernanceEngine.js` | Governance state machine |
| `__app_modules/wellness/fitness/browser/hooks/fitness/FitnessTimeline.js` | Time-series data structure |
| `__app_modules/wellness/fitness/browser/hooks/fitness/TimelineRecorder.js` | Tick recording into timeline |
| `__app_modules/wellness/fitness/browser/hooks/fitness/SessionLifecycle.js` | Timer management (tick, autosave) |
| `__app_modules/wellness/fitness/browser/hooks/fitness/PersistenceManager.js` | Session validation + API persistence |
| `__app_modules/wellness/fitness/browser/hooks/fitness/ParticipantRoster.js` | Roster building |
| `__app_modules/wellness/fitness/browser/hooks/fitness/DisplayNameResolver.js` | Display name SSoT |
| `__app_modules/wellness/fitness/browser/hooks/fitness/GuestAssignmentService.js` | Guest device reassignment |
| `__app_modules/wellness/fitness/browser/hooks/fitness/DeviceAssignmentLedger.js` | Device ownership tracking |
| `__app_modules/wellness/fitness/browser/domain/ActivityMonitor.js` | Active/idle/dropout detection |
| `__app_modules/wellness/fitness/browser/hooks/fitness/EventJournal.js` | Structured session event log |
| `__app_modules/wellness/fitness/browser/hooks/fitness/SessionSerializerV3.js` | Session payload serialization |
| `__app_modules/wellness/fitness/browser/hooks/fitness/buildSessionSummary.js` | Post-session summary computation |
| `__app_modules/wellness/fitness/browser/hooks/fitness/zoneMetadata.js` | Zone system metadata helpers |
| `__app_modules/wellness/fitness/browser/hooks/fitness/participantDisplayMap.js` | Participant rendering config |

### Frontend — UI

| File | Purpose |
|------|---------|
| `__app_modules/wellness/fitness/browser/FitnessApp.jsx` | App entry point, routing, config load |
| `__app_modules/wellness/fitness/browser/context/FitnessContext.jsx` | React context provider |
| `__app_modules/wellness/fitness/browser/player/FitnessPlayer.jsx` | Video player + governance lock |
| `__app_modules/wellness/fitness/browser/player/FitnessPlayerOverlay.jsx` | Lock screen overlay |
| `__app_modules/wellness/fitness/browser/player/FitnessSidebar.jsx` | Users, zones, coins sidebar |
| `__app_modules/wellness/fitness/browser/widgets/FitnessChart/FitnessChart.jsx` | Real-time race chart |
| `__app_modules/wellness/fitness/browser/player/FitnessPlayerFooter.jsx` | Seek bar and controls |
| `__app_modules/wellness/fitness/browser/player/FitnessModuleContainer.jsx` | Plugin host |
| `__app_modules/wellness/fitness/browser/player/frames/FitnessFrame.jsx` | Layout frame |

---

## Addendum: Recurring Bug Patterns

Analysis of 14 audit/bug documents, 72 fix commits (Dec 2025 – Feb 2026), and 2 production postmortems reveals six recurring categories of issues. Each category has produced multiple bugs and absorbed significant debugging effort. Understanding these patterns is essential context for any future fitness work.

---

### Category 1: Timer & Render Lifecycle (CRITICAL — 2 production crashes)

**Pattern:** `setInterval` / `forceUpdate` / `requestAnimationFrame` interactions create runaway feedback loops on low-power hardware.

| Incident | Date | Impact | Root Cause |
|----------|------|--------|------------|
| Tick timer runaway (1,198 starts/min) | Feb 16 | Page crash, 338 renders/sec, 12 min outage on garage TV | `_startTickTimer()` called from `updateSnapshot()` on every render. No guard against duplicate interval. |
| Timer thrashing on startup (137 events in 10 min) | Jan 31 | Competing state updates, UI jank | Multiple timer starts within milliseconds from React re-mounting without cleanup. |
| Scrollbar thrashing during music | Jan 31 | Visual flicker in sidebar | Marquee text measurement loop (100ms timeout) triggering layout recalculation. |
| CSS filter FPS drop | Jan 31 | Choppy video during governance warning | `filter: blur()` on video element forced GPU compositing every frame. |

**Structural cause:** FitnessSession stores state in plain JS objects (Maps, arrays). React can't detect mutations, so the system uses a `version` counter + `forceUpdate()` to trigger renders. Multiple sources (`onPulse`, `onStateChange`, TreasureBox mutation, WebSocket data) can all call `forceUpdate()` independently. The `batchedForceUpdate()` mechanism (rAF coalescing) exists but isn't used by all callers. When unbatched callers fire rapidly, each render can restart timers and trigger more state changes — a positive feedback loop.

**Lessons:**
- Any code path that calls `forceUpdate()` MUST use `batchedForceUpdate()` — never direct.
- Timer starts MUST be idempotent (`if (this._timer) return`).
- Render frequency telemetry (`fitness.render_thrashing`) detects the problem but doesn't prevent it; consider a circuit breaker.

**Reading the two frame signals.** They measure different things and neither is a
substitute for the other:

- **`fitness.video_fps_degraded`** comes from the profiler's
  `getVideoPlaybackQuality` sample and counts what the **decoder** delivered.
  Frames are divided by the **media-time** delta (`video.currentTime`), not
  wall-clock, so a video that starts mid-window is no longer reported as slow
  (`videoFpsSample.js`). A sample whose media time outran wall clock × the
  current `playbackRate` is a **seek** — the footer writes `currentTime` directly
  — and reports `fps: null` rather than a fake low reading. Under a second of
  media played also reports `null`, which the `fps < 20` gate already skips.
- **`crt.frames-skipped`** (Player) counts what the **canvas** never painted.
  Under the CRT shader the `<video>` is hidden and the visible surface is a WebGL
  canvas driven on the main thread, so a starved main thread drops frames the
  decoder never counts. This is the only measure of a *visible* drop on a CRT
  session; read it with the caveats in `__docs/reference/player/README.md`
  (per-instance counters, unverified Firefox fidelity, detection without
  attribution).

---

### Category 2: SSOT Violations (HIGH — 22 commits to fix display names alone)

**Pattern:** The same value is derived/cached/stored in multiple places with different logic, leading to inconsistent UI.

| Instance | Commits to Fix | Scope |
|----------|---------------|-------|
| Display names (7 sources of truth) | 22 (full refactor: `DisplayNameResolver` module) | FitnessUsers, FitnessContext, ParticipantRoster, UserManager, governance overlay |
| Governance `videoLocked` (overlay re-derived vs engine state) | 4 (`unify SSoT`, `eliminate overlay re-derivation`, `sync _composeState`) | FitnessPlayerOverlay, GovernanceEngine, FitnessPlayer |
| Zone data (ZoneProfileStore vs TreasureBox vs GovernanceEngine) | 5 | Three subsystems each maintained independent zone state |
| `preferGroupLabels` trigger | 3 | Sidebar, getUserVitals, card visibility — each checked independently |

**Structural cause:** FitnessSession has 15+ subsystems, each with its own internal state. UI components often reach into multiple subsystems and combine their data with local logic. When the combination logic differs between components (e.g., sidebar says "User_1" while overlay says "Dad"), the user sees inconsistency.

**Lessons:**
- New derived values must have exactly ONE computation site, exposed via a single accessor.
- If two components need the same derived value, extract it into a shared selector — don't let each component derive it.
- The `DisplayNameResolver` refactor (22 commits) is the canonical example of the cost of fixing an SSOT violation after the fact.

---

### Category 3: Config Propagation Failures (HIGH — 12 commits)

**Pattern:** Configuration loaded at startup doesn't reach all subsystems, especially after re-configuration or in historical/replay modes.

| Instance | Symptom | Root Cause |
|----------|---------|------------|
| `zoneConfig` not reaching TreasureBox | Coins awarded at wrong rates | `updateSnapshot()` didn't pass `zoneConfig` to `TreasureBox.configure()` |
| `zoneConfig` not reaching GovernanceEngine | Lock screen shows wrong thresholds | GovernanceEngine.configure() didn't accept zoneConfig directly |
| `zoneConfig` null in historical chart mode | Zone slopes not enforced, flat lines | Chart app didn't propagate config in replay path |
| Zone abbreviation map missing `rest`/`fire` | Zone colors wrong on chart edges | Abbreviation map only had 4 of 6 zones |
| `DEFAULT_ZONE_COIN_RATES` wrong zone names | Coin slope calculations incorrect | Used internal IDs instead of display names |
| Governance lock screen hydration race | Lock screen briefly shows wrong users | Governance state propagates slower than participant data |

**Structural cause:** Configuration flows through a signature-change detection pattern: `configurationSignature` (JSON-stringified config) triggers a `useEffect` that calls `session.configure(...)`. But `configure()` must propagate to all 15 subsystems, and it's easy to miss one. Historical/replay modes bypass the normal config path entirely, so they need their own propagation logic.

**Lessons:**
- When adding a new subsystem or config field, audit ALL consumers — not just the primary path.
- Historical/replay modes MUST receive the same config as live mode. Test both paths.
- The "signature change" pattern is fragile — consider a centralized config bus where subsystems subscribe to changes.

---

### Category 4: Persistence & Format Drift (HIGH — 10 commits, 2 audits)

**Pattern:** Frontend and backend disagree on the session data contract, causing data loss or bloat during save/load cycles.

| Instance | Date | Impact |
|----------|------|--------|
| Events dropped (v2/v3 contract break) | Feb 6 | Media, challenge, and voice memo events silently lost. Frontend writes root `events`, backend only reads `timeline.events`. |
| Readable timestamps replaced with unix ms | Feb 6 | Session files no longer human-readable. Backend normalizer dropped `session.start`/`session.end` strings. |
| Event duplication (10x file bloat) | Feb 12 | 70KB files (vs 7KB normal). Events stored in BOTH `timeline.events` AND root `events`. UI state events (overlay changes) fire on every join/leave. |
| Zone abbreviation not expanded on read | Feb 15 | Historical chart shows wrong zone colors. `"a"` not mapped back to `"active"` for `getZoneColor()`. |
| Cumulative vs instantaneous confusion | Feb 15 | Coin lines drop to zero mid-chart. Sparse cumulative series treated as instantaneous, causing gaps instead of flat lines. |

**Structural cause:** The session format evolved from v2 (flat, legacy) to v3 (nested, structured) during the DDD migration. The frontend `PersistenceManager` and backend `SessionService` were updated independently, creating contract mismatches. Zone data uses abbreviations (`a`, `w`, `h`) for storage efficiency but the expansion map was incomplete.

**Lessons:**
- Frontend and backend MUST share a schema definition (or at least a round-trip test).
- Any storage optimization (abbreviations, delta encoding) needs a complete, tested expansion map.
- Cumulative metrics (coins, beats) need forward-fill on read — a null means "same as previous", not zero.

---

### Category 5: Governance State Machine Instability (HIGH — 26 governance fix commits)

**Pattern:** The governance engine resets, thrashes, or enters unwinnable states, causing spurious video lock/unlock cycles.

| Instance | Date | Impact |
|----------|------|--------|
| 21 governance resets in 10 minutes | Jan 31 | Video locks/unlocks repeatedly. Each page reload resets governance to `null`, which cycles through `null → pending → unlocked`. |
| 60-70s pending phase (expected but confusing) | Jan 31 | User perceives governance as broken when one participant is in cool zone. Lock screen briefly shows wrong users. |
| Challenge target unachievable | Feb 16 | Challenge required "hot" zone but all participants were 20+ bpm below threshold. Challenge auto-failed. |
| `onStateChange` → unbatched `forceUpdate()` | Feb 16 | Every `_invalidateStateCache()` call triggered a direct `forceUpdate()`, bypassing rAF batching. Combined with tick timer restart, caused the Feb 16 crash. |

**Structural cause:** Governance depends on data from multiple async sources (ZoneProfileStore, TreasureBox, participant roster) that arrive at different times. The engine evaluates on every pulse and zone change, but the evaluation can trigger state changes that trigger more evaluations. The `onStateChange` callback was added without using the batched update mechanism.

**Lessons:**
- ALL governance callbacks MUST use `batchedForceUpdate()`.
- Challenges need a feasibility check before activation (are any participants within reach of the target zone?).
- The governance engine should never reset to `null` on transient media unavailability — add a debounce/grace period before resetting.

---

### Category 6: Page Reload & Crash Loops (MEDIUM — 2 incidents)

**Pattern:** Errors trigger page reloads, which trigger re-initialization, which triggers the same errors — creating a crash loop.

| Instance | Date | Impact |
|----------|------|--------|
| 17 reloads in 10 minutes (11 within 6 seconds) | Jan 31 | Complete session loss. Error boundary or memory pressure triggers reload. Governance resets on each reload. State never stabilizes. |
| 2 crash-reloads from render thrashing | Feb 16 | Firefox main thread saturated at 338 renders/sec. Page crashes and reloads. Thrashing resumes immediately because the same conditions exist after reload. |

**Structural cause:** The fitness app initializes eagerly on mount — WebSocket subscribes, session starts, timers begin, governance evaluates. If the conditions that caused the crash persist (e.g., rapid HR data + unbatched forceUpdate), the crash recurs immediately. There's no backoff or degraded mode after a crash-reload.

**Lessons:**
- Add a reload counter/backoff: if the page has reloaded N times within M seconds, enter a degraded mode that skips heavy initialization.
- The render thrashing detector should become a circuit breaker — not just log the problem but actively stop timers and pause WebSocket processing.
- Consider persisting a "crash flag" in sessionStorage that prevents immediate re-initialization.

---

### Bug Category Heatmap

```
                           Incidents   Fix Commits   Production Crashes
                           ─────────   ───────────   ──────────────────
Timer & Render Lifecycle      4+           8              2
SSOT Violations               4+          22              0
Config Propagation            6+          12              0
Persistence & Format          5+          10              0
Governance State Machine      4+          26              1
Page Reload / Crash Loops     2            3              2
                           ─────────   ───────────   ──────────────────
Total                        25+          81              5
```

**Key insight:** The timer/render and governance categories overlap significantly — the Feb 16 crash was caused by governance callbacks (Category 5) triggering unbatched renders (Category 1) that restarted timers (Category 1) in a feedback loop. This overlap is the system's most dangerous failure mode.

---

### Source Documents

| Document | Date | Category |
|----------|------|----------|
| `ops:docs/_wip/audits/2026-02-16-fitness-session-crash-postmortem.md` | Feb 16 | Timer, Governance, Crash Loop |
| `ops:docs/_wip/bugs/2026-01-31-fitness-state-machine-audit.md` | Jan 31 | Governance, SSOT, Timer, Crash Loop |
| `ops:docs/_wip/audits/2026-02-15-session-chart-historical-rendering-audit.md` | Feb 15 | Config Propagation, Persistence |
| `ops:docs/_wip/audits/2026-02-12-fitness-events-deduplication-audit.md` | Feb 12 | Persistence |
| `ops:docs/_wip/audits/2026-02-06-fitness-session-persistence-nerf-audit.md` | Feb 6 | Persistence |
| `ops:docs/_wip/audits/2026-02-03-fitness-module-architecture-audit.md` | Feb 3 | SSOT, Architectural Debt |
| `ops:docs/_wip/audits/2026-02-03-fitness-display-name-architecture-problems.md` | Feb 3 | SSOT |
| `ops:docs/_wip/bugs/2026-02-03-fitness-music-player-scrollbar-thrashing.md` | Feb 3 | Timer/Render |
| `ops:docs/_wip/bugs/2026-02-03-fitness-music-player-not-playable.md` | Feb 3 | Config Propagation |
| `ops:docs/_wip/bugs/2026-02-02-fitness-zoom-seek-offset-bug.md` | Feb 2 | State Machine |
| `ops:docs/_wip/bugs/2026-01-27-fitness-watch-history-not-syncing.md` | Jan 27 | Persistence |

---

## See Also

- `governance-engine.md` — Governance API reference, configuration, testing patterns
- `governance-system-architecture.md` — Governance event flow, SSoT boundaries, hysteresis details
- `fingerprint-unlock.md` — Identity event pipeline, unlock flows, fingerprint enrollment and reader health
- `emergency-lockdown.md` — Panic lockdown ceremony, screen lock, and equipment shutdown
- `session-timelapse.md` — Camera capture, recap sweep, and timelapse generation
- `voice-memo.md` — Voice memo recording/transcription system
- `assign-guest.md` — Guest device reassignment feature
- `display-name-resolver.md` — Display name resolution logic
