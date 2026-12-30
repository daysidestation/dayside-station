# Feed Query System

How YAML query configs drive the feed scroll — from data files through adapter dispatch to rendered cards.

Queries that play something or fill a shelf share the folder: see [Saved queries](../content/queries.md).

---

## Overview

The feed scroll is assembled from **query configs** — YAML files that each define a single content source. Queries live in two locations: **household-level** (shared across all users) and **user-level** (personal preferences). At server startup, household queries are loaded into memory. User queries are loaded on demand when a user requests their feed, and merged with household queries (user overrides household by filename).

### Where Queries Live

```
data/content/lists/
├── queries/       ← Household-level feed source configs (shared)
├── menus/         ← Content playlists for kiosk/TV app
├── programs/      ← Sequenced media programs (morning, evening)
└── watchlists/    ← Scripture/reading tracking lists

data/users/{username}/config/
└── queries/       ← User-scoped feed source configs (personal)
```

Only `queries/` directories are consumed by the feed system. The sibling directories serve other DaysideStation subsystems (content domain's `ListAdapter`).

### Household vs User Queries

Queries are split by scope:

| Scope | Path | Examples | Rationale |
|-------|------|----------|-----------|
| **Household** | `data/content/lists/queries/` | weather, entropy, headlines, health, photos, news | Shared infrastructure — same data regardless of user |
| **User** | `data/users/{username}/config/queries/` | reddit, youtube, googlenews, plex, komga, journal, tasks, fitness, gratitude, scripture-bom, goodreads | Personal subscriptions, accounts, and preferences |

**Merge behavior:** When a user query has the same filename as a household query, the user version takes precedence. This allows household-level defaults that individual users can override. The merge is cached per-user and invalidated on `FeedPoolManager.reset()`.

---

## Query YAML Schema

Each file defines one feed source. The filename (minus `.yml`) becomes the query key used for source filtering.

```yaml
type: <adapter-key>     # Required — maps to a registered source adapter
tier: <tier-name>        # Required — wire | library | scrapbook | compass
priority: <number>       # Optional — higher = more important within tier (default: 0)
limit: <number>          # Optional — max items to fetch from this source
params:                  # Optional — adapter-specific configuration
  <key>: <value>
```

### Fields

| Field | Type | Required | Description |
|-------|------|----------|-------------|
| `type` | string | yes | Adapter key — must match a registered `IFeedSourceAdapter.sourceType` |
| `tier` | string | yes | Which feed tier this source belongs to: `wire`, `library`, `scrapbook`, or `compass` |
| `priority` | number | no | Sort weight within the tier. Higher values surface first in priority-sorted tiers (compass). Default: `0` |
| `limit` | number | no | Maximum items the adapter should return. Adapters respect this as a cap. No default (adapter decides) |
| `params` | object | no | Adapter-specific config passed directly to `fetchItems()`. Each adapter interprets its own params |

### Internal Fields (added at load time)

| Field | Source | Description |
|-------|--------|-------------|
| `key` | `YamlFeedQueryRepository` | The file name without `.yml` (e.g., `reddit`). Used to merge user over household queries and by `#filterQueries()` to match user-enabled sources |
| `meta.queryName` | `FeedPoolManager` | The query `key`, tagged onto each item during `#fetchSourcePage()`. Filter mode can match on it (see [Filter Mode](./feed-assembly-process.md#filter-mode-feedfilterresolver)) |

---

## Example Query Files

These show the shape for each kind of source. Which files exist depends on the household.

> Queries below are marked **(H)** for household-scoped or **(U)** for user-scoped.

### Wire Tier (external content streams)

**`headlines.yml`** **(H)** — Harvested RSS headlines from the multi-page newspaper system
```yaml
type: headlines
tier: wire
limit: 30
```

**`news.yml`** **(H)** — FreshRSS self-hosted feed reader
```yaml
type: freshrss
tier: wire
limit: 20
params:
  excludeRead: true
```

**`reddit.yml`** **(U)** — Reddit posts from configured subreddits
```yaml
type: reddit
tier: wire
priority: 0
limit: 10
params:
  subreddits:
    - worldnews
    - technology
    - science
```

**`googlenews.yml`** **(U)** — Google News RSS by topic
```yaml
type: googlenews
tier: wire
priority: 0
limit: 8
params:
  topics:
    - artificial intelligence
    - space exploration
    - local news
```

**`youtube.yml`** **(U)** — YouTube videos from channels and keyword searches
```yaml
type: youtube
tier: wire
priority: 0
limit: 5
params:
  channels:
    - <channel-id>
  keywords:
    - woodworking
```

### Library Tier (long-form reading material)

**`komga.yml`** **(U)** — Digital magazine issues from Komga
```yaml
type: komga
tier: library
priority: 5
limit: 1
params:
  series:
    - id: <komga-series-id>
      label: Example Magazine
  recent_issues: 6
```

### Scrapbook Tier (personal memories)

**`photos.yml`** **(H)** — Random photos and memories from Immich
```yaml
type: immich
tier: scrapbook
priority: 5
limit: 3
params:
  random: true
  preferMemories: true
```

**`journal.yml`** **(U)** — Personal journal entries
```yaml
type: journal
tier: scrapbook
priority: 5
limit: 2
```

### Compass Tier (life dashboard data)

**`weather.yml`** **(H)** — Current weather conditions
```yaml
type: weather
tier: compass
priority: 3
```

**`gratitude.yml`** **(U)** — Daily gratitude selections
```yaml
type: gratitude
tier: compass
priority: 5
limit: 1
```

**`plex.yml`** **(U)** — Recently added/watched Plex media
```yaml
type: plex
tier: compass
priority: 5
limit: 3
params:
  search:
    - new
    - recent
    - family
```

**`plex-music.yml`** **(U)** — Unwatched music from a specific Plex library
```yaml
type: plex
tier: compass
priority: 5
limit: 1
params:
  mode: children
  parentId: <plex-rating-key>
  unwatched: true
```

**`fitness.yml`** **(U)** — Recent Strava activities
```yaml
type: strava
tier: compass
priority: 10
params:
  source: strava
  daysBack: 3
```

**`health.yml`** **(H)** — Health metrics (weight, steps, calories)
```yaml
type: health
tier: compass
priority: 15
```

**`entropy.yml`** **(H)** — Data freshness alerts (stale integrations)
```yaml
type: entropy
tier: compass
priority: 20
params:
  onlyYellowRed: true
```

**`tasks.yml`** **(U)** — Todoist tasks due today or overdue
```yaml
type: tasks
tier: compass
priority: 25
params:
  source: tasks
  filter: overdue_or_due_today
```

### Non-Feed Query (content domain)

**`dailynews.yml`** **(H)** — Used by the content domain's `SavedQueryService`, not the feed scroll
```yaml
type: freshvideo
sources:
  - news/world_az
  - news/cnn
```

> This file has `type: freshvideo` which has no matching feed adapter, so `FeedPoolManager` logs a warning and returns no items.

---

## Data Flow

```
┌─────────────────────────────────────────────────────────┐
│  data/content/lists/queries/*.yml                        │
│  Household-level queries (weather, headlines, etc.)      │
└──────────────────────┬──────────────────────────────────┘
                       │ Server startup (feed http-runtime.mjs)
                       │ YamlFeedQueryRepository.listHousehold…
                       │ Each parsed object gets its key
                       ▼
┌─────────────────────────────────────────────────────────┐
│  queryConfigs[] (household) + loadUserQueries() function │
│  Both injected into FeedPoolManager constructor          │
└──────────────────────┬──────────────────────────────────┘
                       │ GET /api/v1/feed/scroll
                       ▼
┌─────────────────────────────────────────────────────────┐
│  FeedAssemblyService.getNextBatch()                      │
│  Fresh load? → FeedPoolManager.reset()                   │
│  Load ScrollConfig, then get pool                        │
└──────────────────────┬──────────────────────────────────┘
                       │
                       ▼
┌─────────────────────────────────────────────────────────┐
│  FeedPoolManager.getPool()                               │
│  First call → #initializePool():                         │
│    #getQueryConfigs(username) — merge household + user   │
│      data/users/{username}/config/queries/*.yml           │
│      User queries override household by filename          │
│      Result cached per-user in #userQueryConfigs          │
│    #filterQueries() → match key to enabled sources       │
│    Promise.allSettled fan-out to all sources              │
│    Age-filter results, record cursors                    │
│  Empty pool + sources remain → await #proactiveRefill()  │
└──────────────────────┬──────────────────────────────────┘
                       │
                       ▼
┌─────────────────────────────────────────────────────────┐
│  #fetchSourcePage() — per source                         │
│                                                          │
│  Adapter registry (Map<sourceType, IFeedSourceAdapter>): │
│    reddit, googlenews, youtube, komga, immich, journal,  │
│    plex, weather, gratitude, strava, health, tasks,      │
│    readalong, goodreads, abs-ebooks, freshrss,           │
│    headlines, entropy                                    │
│                                                          │
│  Each returns { items, cursor }                          │
│  First page → FeedCacheService (stale-while-revalidate)  │
│  Subsequent pages → direct fetch (bypass cache)          │
└──────────────────────┬──────────────────────────────────┘
                       │ Pool of unseen items
                       ▼
              ┌────────┴────────┐
              │ ?filter= param? │  (FeedFilterResolver)
              └────────┬────────┘
           yes ┌───────┴───────┐ no
               ▼               ▼
     #getFilteredBatch() ┌────────┴────────┐
     Filter by tier,     │ ?source= param? │
     source, or query    └────────┬────────┘
     Sort by timestamp  yes ┌────┴────┐ no
     Return directly        ▼         ▼
                    Filter + sort  TierAssemblyService
                    by timestamp   .assemble()
                    return directly    │
                             ▼
                    ┌────────────────────┐
                    │ Bucket by tier      │
                    │ Within-tier select  │
                    │ Cross-tier interleave│
                    │ Deduplicate         │
                    │ SpacingEnforcer     │
                    └────────┬───────────┘
                             │
                             ▼
                    ┌────────────────────┐
                    │ Padding pass       │
                    │ markSeen() → refill│
                    │ Cache in LRU (500) │
                    │ Return JSON        │
                    └────────────────────┘
```

---

## Bootstrap Wiring

`installFeedApi` in `__app_modules/media/feed/server/composition/http-runtime.mjs` builds the feed. `__backend/src/app.mjs` calls it.

1. **Load household queries**: `YamlFeedQueryRepository` reads `data/content/lists/queries/*.yml` once and gives each query its `key`.
2. **Create `loadUserQueries`**: reads `data/users/{username}/config/queries/*.yml` when an account first asks for its feed.
3. **Create the adapters**: each gets its own dependencies. An adapter without its server or key is left out: YouTube, Komga, Immich, readalong and Audiobookshelf ebooks.
4. **Create the pool manager**: `FeedPoolManager` receives `sourceAdapters`, `feedCacheService`, `queryConfigs` (household) and `loadUserQueries`.
5. **Create the assembly pipeline**: `ScrollConfigLoader` → `SpacingEnforcer` → `TierAssemblyService` → `FeedAssemblyService`.

---

## Adapter Interface

Every source adapter extends `IFeedSourceAdapter` (`__app_modules/media/feed/server/application/ports/IFeedSourceAdapter.mjs`):

```javascript
class IFeedSourceAdapter {
  get sourceType()                                        // Returns string matching query.type
  async fetchPage(query, username, { cursor } = {})      // Returns { items: Object[], cursor: string|null }
  async fetchItems(query, username)                      // @deprecated — use fetchPage instead
  async getDetail(localId, meta, username)               // Optional: returns { sections: [...] }
}
```

The `query` parameter passed to `fetchPage()` is the full parsed YAML object — adapters read `query.params`, `query.limit`, `query.tier`, and `query.priority` as needed. The `cursor` parameter is an opaque string from a previous `fetchPage` call; `undefined` on first fetch, a source-specific token for subsequent pages. Return `cursor: null` when no more pages are available.

### Type-to-Adapter Mapping

| `type` value | Adapter Class |
|-------------|---------------|
| `reddit` | `RedditFeedAdapter` |
| `googlenews` | `GoogleNewsFeedAdapter` |
| `youtube` | `YouTubeFeedAdapter` |
| `komga` | `KomgaFeedAdapter` |
| `immich` | `ImmichFeedAdapter` |
| `journal` | `JournalFeedAdapter` |
| `plex` | `PlexFeedAdapter` |
| `weather` | `WeatherFeedAdapter` |
| `gratitude` | `GratitudeFeedAdapter` |
| `strava` | `StravaFeedAdapter` |
| `health` | `HealthFeedAdapter` |
| `tasks` | `TodoistFeedAdapter` |
| `readalong` | `ReadalongFeedAdapter` |
| `goodreads` | `GoodreadsFeedAdapter` |
| `abs-ebooks` | `ABSEbookFeedAdapter` |
| `freshrss` | `FreshRSSSourceAdapter` |
| `headlines` | `HeadlineFeedAdapter` |
| `entropy` | `EntropyFeedAdapter` |

---

## Four-Tier System

Each query declares a `tier` that determines how its items are distributed in the final feed.

### Tier Definitions

| Tier | Purpose | Default Flex | Sort Strategy | Examples |
|------|---------|-------------|---------------|----------|
| **wire** | External content streams | `grow: 1, basis: auto` (fills remaining) | `timestamp_desc` | headlines, reddit, youtube, googlenews, freshrss |
| **library** | Long-form reading | `basis: 2` (fixed) | `random` | komga |
| **scrapbook** | Personal memories | `basis: 2` (fixed) | `random` | photos, journal |
| **compass** | Life dashboard | `basis: 6` (fixed) | `priority` | weather, health, fitness, plex, tasks, gratitude, entropy |

`TierAssemblyService` turns the tiers into a batch. The steps, wire decay and interleaving are in [Feed Assembly Process](./feed-assembly-process.md#stage-3-tier-assembly-tierassemblyservice).

---

## User Scroll Config

Per-user overrides in `data/users/{username}/config/feed.yml` under the `scroll:` key:

```yaml
scroll:
  batch_size: 50
  wire_decay_half_life: 2     # wire halves every N batches (exponential, default: 4)
  spacing:
    max_consecutive: 1         # max same-source in a row (default: 1)
    max_consecutive_subsource: 2  # max same-subsource in a row (default: 2)
  tiers:
    wire:
      flex: "1 0 auto"        # grow=1, fills remaining batch space
      min: 20                  # at least 20 wire items
      selection:
        sort: timestamp_desc
      sources:
        feeds:
          flex: dominant       # grow=2, gets 2x share of wire space
          max: 15
        social:
          flex: "1 0 auto"
          max: 11
        news:
          flex: filler         # fills remaining wire space, guaranteed min
          max: 10
          min: 3
          subsources:
            min_spacing: 3     # at least 3 items between same outlet
        video:
          flex: none           # fixed size, no flex
          max: 7
    compass:
      flex: "0 0 6"           # fixed 6 slots
      min: 4
      selection:
        sort: priority
      sources:
        weather:
          max_per_batch: 1
    scrapbook:
      flex: "0 0 5"
      min: 3
    library:
      flex: "0 0 5"
      min: 2
```

`ScrollConfigLoader` deep-merges user config with `TIER_DEFAULTS`:

| Default Key | Value |
|------------|-------|
| `batch_size` | 15 |
| `wire_decay_half_life` | 4 |
| `spacing.max_consecutive` | 1 |
| `spacing.max_consecutive_subsource` | 2 |
| `wire.selection.sort` | `timestamp_desc` |
| `wire.selection.filter` | `read_status`, `recently_shown` |
| `compass.selection.filter` | `staleness`, `recently_shown` |
| `wire.flex` | `grow: 1, basis: auto` (fills remaining) |
| `library.flex` | `basis: 2` (fixed) |
| `scrapbook.flex` | `basis: 2` (fixed) |
| `compass.flex` | `basis: 6` (fixed) |
| `compass.selection.sort` | `priority` |

### Flex Config Formats

Source and tier flex can be specified in multiple ways:

| Format | Example | Result |
|--------|---------|--------|
| Named alias | `flex: filler` | `{ grow: 1, shrink: 1, basis: 0 }` |
| Named alias | `flex: dominant` | `{ grow: 2, shrink: 0, basis: auto }` |
| Named alias | `flex: fixed` or `flex: none` | `{ grow: 0, shrink: 0, basis: auto }` |
| String shorthand | `flex: "1 0 auto"` | `{ grow: 1, shrink: 0, basis: auto }` |
| Number | `flex: 2` | `{ grow: 2, shrink: 1, basis: 0 }` |
| Explicit | `grow: 1`, `shrink: 0`, `basis: 6`, `min: 3`, `max: 20` | Individual fields |
| Legacy | `allocation: 6`, `max_per_batch: 3` | Migrated to `basis`/`max` |

### Source-Level Config

```yaml
sources:
  reddit:
    flex: "1 0 auto"          # flex allocation within tier
    max: 5                     # max items per batch (or max_per_batch)
    min: 1                     # min items per batch (or min_per_batch)
    max_age_hours: 168         # 1 week
    min_spacing: 3             # min gap between same-source items
    color: "#ff4500"           # card accent color
    padding: true              # eligible for padding pass
    subsources:
      max_per_batch: 2         # max items per subreddit/outlet
      min_spacing: 4           # min gap between same-subsource items
```

### Source Filtering

`ScrollConfigLoader.getEnabledSources()` collects all source keys from the user's tier `sources:` config. If any sources are configured, `#filterQueries()` only dispatches queries whose `key` appears in the enabled set. If no sources are configured, all queries pass through.

---

## Frontend Integration

### Scroll Request

`Scroll.jsx` creates a durable feed session with `POST /api/v1/feed/scroll/sessions`, continues it through `GET /api/v1/feed/scroll/sessions/:id`, and resumes previously served items through the same endpoint with `?resume=1`. `GET /api/v1/feed/scroll` returns a batch without a stored session unless `session` is given. Session creation accepts these controls:

| Param | Type | Description |
|-------|------|-------------|
| `limit` | number | Override batch size |
| `focus` | string | Focus on a source key, e.g., `reddit:science` |
| `sources` | string[] | Source filters, e.g., `["komga", "reddit"]` — bypass tier assembly |
| `filter` | string | Compound ID expression resolved by `FeedFilterResolver` — see Filter Mode below |

The API also receives the user's account-scoped source preference map internally. Normal assembly excludes `mute` sources and ranks `more` over normal over `less`. An explicit `filter` skips both on the server.

### API Router

```javascript
// __app_modules/media/feed/server/api/feed.mjs
router.post('/scroll/sessions', createSessionAndFirstBatch);
router.get('/scroll/sessions/:sessionId', continueOrResumeSession);
```

The client stores one session ID per active filter identity in browser `sessionStorage`. This isolates tabs, preserves reload continuity, and prevents one view from resetting another view's source cursors.

### Response Shape

```json
{
  "items": [
    {
      "id": "reddit:abc123",
      "tier": "wire",
      "source": "reddit",
      "title": "Post title",
      "body": "Preview text...",
      "image": "https://...",
      "link": "https://...",
      "timestamp": "2026-02-16T...",
      "priority": 0,
      "meta": {
        "subreddit": "science",
        "sourceName": "r/science",
        "sourceIcon": "https://reddit.com"
      }
    }
  ],
  "hasMore": true,
  "caughtUp": false
}
```

---

## Adding a New Query

1. Decide scope: **household** (shared infrastructure like weather, headlines) or **user** (personal subscriptions, accounts)
2. Create the YAML file in the appropriate directory:
   - Household: `data/content/lists/queries/{name}.yml`
   - User: `data/users/{username}/config/queries/{name}.yml`
3. Define `type`, `tier`, `priority`, `limit`, and `params`
4. Ensure a matching adapter exists (or create one extending `IFeedSourceAdapter`)
5. Register the adapter in `__app_modules/media/feed/server/composition/http-runtime.mjs` by adding it to `feedSourceAdapters`
6. Restart the server (household queries are loaded at startup; user queries are loaded on demand)
7. The new source appears in the scroll feed. If the account's `feed.yml` lists sources under its tiers, add the query's file name there too

### Dual-System Note

Both `queries/` directories are read by two independent systems:
- **Feed system** (`FeedPoolManager`) — interprets `type` as a feed adapter key
- **Content domain** (`SavedQueryService`) — interprets `type` as a content adapter key

Files like `dailynews.yml` (`type: freshvideo`) are used by the content system and skipped by the feed system, which logs `feed.pool.unknown.type`.

> **Note:** When a user query and a household query share a name, the feed uses the user's and `SavedQueryService` uses the household's.

---

## Key Source Files

| File | Purpose |
|------|---------|
| `__app_modules/media/feed/server/composition/http-runtime.mjs` | Composition: loads queries, creates adapters, wires FeedPoolManager + FeedAssemblyService |
| `__app_modules/media/feed/server/adapters/YamlFeedQueryRepository.mjs` | Reads household and user query files |
| `__app_modules/media/feed/server/application/services/FeedPoolManager.mjs` | Session pool management: paginated fetching, age filtering, proactive refill, snapshots, and exhaustion |
| `__app_modules/media/feed/server/application/services/FeedAssemblyService.mjs` | Orchestrator: pool → source preferences → filter/tier assembly → padding → history/cache |
| `__app_modules/media/feed/server/application/services/TierAssemblyService.mjs` | Four-tier assembly: flex allocation, selection, shortfall redistribution, interleaving |
| `__app_modules/media/feed/server/application/services/FlexAllocator.mjs` | CSS flexbox-inspired slot distribution algorithm |
| `__app_modules/media/feed/server/application/services/FlexConfigParser.mjs` | YAML flex config normalization and legacy migration |
| `__app_modules/media/feed/server/application/services/SpacingEnforcer.mjs` | 6-rule spacing enforcement: source/subsource caps, consecutive, spacing |
| `__app_modules/media/feed/server/application/services/FeedCacheService.mjs` | Stale-while-revalidate cache with per-source TTLs |
| `__app_modules/media/feed/server/application/services/FeedFilterResolver.mjs` | 4-layer resolution chain for `?filter=` param |
| `__app_modules/media/feed/server/application/services/ScrollConfigLoader.mjs` | Per-user scroll config loading, merging with defaults, age threshold resolution |
| `__app_modules/media/feed/server/application/ports/IFeedSourceAdapter.mjs` | Port interface: `sourceType`, `fetchPage()`, `getDetail()` |
| `__app_modules/media/feed/server/adapters/sources/*.mjs` | 18 source adapter implementations |
| `__app_modules/media/feed/server/api/feed.mjs` | Express router: session scroll, detail/history lookup, search, item state, workspace, annotations, and portable data |
| `__app_modules/media/feed/browser/Scroll/Scroll.jsx` | React scroll component: finite-session loading, bounded card rendering, masonry, and detail navigation |
