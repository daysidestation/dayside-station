# Configuration System Reference

[Contributor rules](./governance.md#configuration) · [Add a household YAML setting](../../runbooks/contributing-configuration.md)

## Overview

DaysideStation uses a hierarchical, file-based configuration system with:
- **YAML Source of Truth** - All config from YAML files, never hardcoded
- **Environment-Aware Loading** - Overrides via `system-local.{ENV}.yml`
- **Service Resolution** - Logical names resolved to hosts per environment
- **Multi-Level Config** - System > Household > User > App-specific
- **Secrets Isolation** - Tokens separated from config

---

## Core Concepts

### Separation of Concerns

| Concern | Location | Varies By |
|---------|----------|-----------|
| App ports, timezone | `system/config/system.yml` + `system/config/system-local.{env}.yml` | Environment |
| Service URL resolution | `system/config/services.yml` | Environment |
| Shared services (MQTT, printer) | `system/config/adapters.yml` | - |
| Per-household services | `household[-{id}]/integrations.yml` | Household |
| Per-household secrets | `household[-{id}]/auth/*.yml` | Household |
| Household identity | `household[-{id}]/household.yml` | Household |
| User profiles | `users/{username}/profile.yml` | User |
| User secrets | `users/{username}/auth/*.yml` | User |

### Key Principle: Households Define What, System Defines Where

- **Households** say which services they use
- **System** (`services.yml`) gives the address of each service per environment
- Households never reference environment names (no abstraction leak)

### How an override is merged

`system-local.{env}.yml` is laid over `system.yml` with `deepMerge`
(`__backend/src/0_system/utils/deepMerge.mjs`). Mappings merge key by key. Everything else follows these rules:

| Base | Override | Result | Rule |
|---|---|---|---|
| `x: 1` | `x: null` | `x: 1` | A null does not clear a value that the base sets |
| (no `x`) | `x: null` | `x: null` | A null is kept for a new key |
| `list: [1, 2]` | `list: [0]` | `list: [0]` | A list replaces the whole list |
| `x: 1` | (no `x`) | `x: 1` | A missing key changes nothing |

There is no way to reset a value to "unset" from an override. Set the value you want, or remove the key from the base.
This is decision D9 in the [decision register](layers-of-abstraction/decision-register.md).

---

## Environment Variables (.env)

```bash
DAYSIDE_BASE_PATH=/path/to/DaylightStation  # Root directory
DAYSIDE_ENV={env.prod_host}                    # Environment name
```

| Variable | Purpose | Example |
|----------|---------|---------|
| `DAYSIDE_BASE_PATH` | Root directory | `/media/{user}/.../DaysideStation` |
| `DAYSIDE_TLS_DIR`, `DAYSIDE_TLS_PORT` | Certificate folder and port of the [second HTTPS door](finding-the-station.md#the-second-door) | not set, `3443` |
| `DAYSIDE_ENV` | Selects `system-local.{ENV}.yml` | `docker`, `{env.prod_host}`, `{env.dev_host}` |

---

## Environments

| Env | Machine | App Port | Notes |
|-----|---------|----------|-------|
| `docker` | Docker container | 3111 | Production |
| `{env.prod_host}` | Docker host | 3112 | Dev (3111 taken by prod) |
| `{env.dev_host}` | Laptop | 3111 | Dev (services over the home network) |

---

## File Layout

```
data/
├── system/
│   ├── config/
│   │   ├── system.yml              # Base config (ports, timezone)
│   │   ├── system-local.{env}.yml  # Overrides per environment (docker, {env.prod_host}, {env.dev_host})
│   │   ├── services.yml            # Service → URL per environment
│   │   ├── adapters.yml            # Shared service config
│   │   ├── bots.yml                # Bot ids and webhook paths
│   │   ├── auth.yml                # Sign-in settings
│   │   ├── logging.yml             # Log levels
│   │   └── media-routines.yml      # homeAssistant.configDir — where the Library app reads HA routines
│   ├── auth/                       # System credentials, one file per service
│   ├── secrets.yml                 # System-wide API keys
│   ├── history/ai-usage/           # AI usage ledger
│   └── apps/                       # App-specific config
│
├── household/                  # Default household — DOMAIN-FIRST
│   ├── household.yml           # Identity, users
│   ├── integrations.yml        # Which providers the household uses
│   ├── auth/                   # One credential file per provider
│   ├── screens/  assets/       # Not domains — different scope
│   ├── fitness/                # A DOMAIN owns everything for itself
│   │   ├── exercise-index.yml  #   live state
│   │   ├── workouts/           #   live state
│   │   └── log/                #   append-only, date-keyed, prunable
│   ├── school/  piano/  finance/  weather/  automotive/    …one per domain
│   ├── hardware/               #   devices.yml, scales.yml, barcode/, omr/, pressure-mats/
│   ├── gaming/                 #   rules, content, manifests, profiles, assets
│   ├── media/                  #   config.yml = DOMAIN, app.yml = SURFACE; screens.yml (screen registry; screens-removed.yml keeps what it dropped),
│   │                           #   routines.yml (imported routine catalog) — written by the app only
│   ├── history/                #   media-plays/<day>.yml (play ledger), media-routines (routine runs), media-occasions
│   └── triggers/               #   sources/responses/endpoints + bindings/ + state/
│
├── household-jones/            # Secondary household
│   ├── household.yml
│   ├── integrations.yml
│   └── auth/
│
└── users/
    └── {username}/
        ├── profile.yml
        ├── auth/
        └── apps/
```

---

## System Configuration

### system.yml (Base Configuration)

Production defaults and shared settings:

```yaml
app:
  port: 3111              # Backend API port (Docker default)

households:
  default: default        # Default household ID

timezone: America/Los_Angeles

logging:
  fileSink:               # Durable general backend log (all optional)
    path: null            # Absolute path; default <mediaDir>/logs/backend.log
    maxSizeMb: 25         # Rotate at this size
    maxFiles: 8           # Generations kept, including the live file

http:
  allowed_origins: []     # Extra web origins allowed to write to the API and
                          # get CORS headers (default none)
  frame_ancestors: true   # Send `frame-ancestors 'self' <allowed_origins>` on
                          # the app's pages; false turns it off
```

**`http.allowed_origins`.** Web origins other than the app's own that may send
`POST`/`PUT`/`PATCH`/`DELETE` to the API from a browser, and that get CORS
headers. Each entry is `scheme://host[:port]`; a path is dropped and an entry
that is not an http(s) origin is skipped with a `security.allowed-origin.invalid`
warning. Empty by default: the app's own pages are allowed under any hostname
without being listed, and non-browser callers are never affected. Read once at
startup by `app.mjs`; see
[network-exposure.md](network-exposure.md#cross-site-requests-application-layer).

**`http.frame_ancestors`.** On by default: every page of the built frontend is
served with `Content-Security-Policy: frame-ancestors 'self'` plus the
`http.allowed_origins` entries, so no other site can frame the app. Set it to
`false` only if a dashboard on another origin must frame the app and cannot be
listed. Read once at startup; production (Docker) only, since Vite serves the
pages in dev.

**`logging.fileSink`.** The durable general backend log — the sink that carries
`http.response`, `plex.stream.mint` and every other backend event, and the one
thing that survives a container restart. Defaults to `<mediaDir>/logs/backend.log`
at a 200 MB ceiling, roughly three to four days at the measured intake. That
window is sized for how problems are actually reported (the next morning, by
whoever hit them), not for how small the file can be made.

`media/logs/` is the sanctioned home for heavy logs and is Dropbox-synced on
prod; for the periodic writers that sync cost is an accepted decision. **Do not
add a `.dropboxignore` to it** — excluding an already-synced folder can remove
the remote copy.

`backend.log` is the exception. It appends continuously (~3 KB/s), so Dropbox
re-uploaded it without pause, and with prod and a macbook dev server writing the same synced file it could not
converge and left "conflicted copy" files. Every environment sets
`logging.fileSink.path` to a non-synced but still
persistent location, so the survives-a-restart guarantee is intact:

| Env | Path |
|-----|------|
| `docker` | `/usr/src/app/logs/backend.log` (bind mount → `DockerDrive/dayside-logs`) |
| `{env.dev_host}` | `~/Library/Logs/DaylightStation/backend.log` |
| `{env.prod_host}` | `DockerDrive/dayside-logs/backend-{env.prod_host}.log` |

The Docker entry needs the `logs` bind mount in the container run configuration;
without it the path lands in the container's ephemeral layer and dies on
redeploy. Point any of these back at `media/logs/` and the sync loop returns.

Unusable values (zero, negative, non-numeric) fall back to the defaults rather
than producing a transport that rotates on every line. Read by
`__backend/src/0_system/logging/generalSinks.mjs`.

**AI usage ledger.** Every OpenAI/Anthropic/Jev API call is recorded twice: an
`openai.usage` / `anthropic.usage` / `jev.usage` info event in the structured log (model,
tokens in/out, estimated `costUsd`, duration, status), and a durable JSONL row
appended to `<dataDir>/system/history/ai-usage/YYYY-MM.jsonl` — the billing
trail that outlives the log store's 7-day retention. Cost estimates come from
`__backend/src/1_adapters/ai/aiPricing.mjs`; unknown models record `costUsd: null`
(tokens still recorded) until a price is added there or via the `pricing:` map
on the provider's integration config. Written by
`__backend/src/1_adapters/ai/AiUsageLedger.mjs`; recording never breaks the call
it observes.

The content filter's two `media` features: `content-filter-cards` (card text drafts) and
`content-filter-subtitles` (reading a film's subtitles, Films from their subtitles in
`content-filter.md`). The subtitles rows come from the filter worker, which cannot write the data
volume: it returns them with its results and the app records them (`origin: worker:content-filter`).

Audio is priced too. Whisper asks for `verbose_json` and bills the returned
`duration` (`audioSeconds` on the row) at the per-minute rate; callers still get
plain text. Text-to-speech (`1_adapters/ai/OpenAITTSAdapter.mjs`) writes one row per synthesis
with `characters`, priced per million characters (`tts-1`, `tts-1-hd`). Audio
rates live in the same `aiPricing.mjs` and take the same `pricing:` overrides.
The AI-calling CLIs (`backfill-toc-offset`, `journalist-debrief-preview`,
`finance-jev-replay`) write to the same directory under their own writer file
(`YYYY-MM.cli.jsonl`, via `tools/cli/_aiUsage.mjs`), attributed `<app>/cli`.
`node tools/cli/openai-usage.cli.mjs ledger --by app,feature` splits spend by owner;
`ledger --untagged` lists the rows no app claimed, grouped by origin — the
place to look for a consumer that escaped scoping; `ledger --untagged --by
caller` names the code that made each call (see `caller` below).
The provider side of the same CLI reads OpenAI's own records: `costs`
(billed dollars), `usage` (EVERY usage report — completions, images, audio,
embeddings, moderations; `--kind images` for one), `audit` (key created or
revoked, logins, with actor and IP) and `projects` (keys with their owner).
These need an admin key (`admin_key:` in `system/auth/openai.yml`); OpenAI
serves them to no other key type. `logs` lists the project's stored requests
(the dashboard's Logs page) and reads with the project key. Our ledger cannot
see spend that never went through the app: a leaked key's calls show up only
in `usage`/`costs`, as a gap in `reconcile`.

Each row also carries **`app`**, **`feature`** and **`origin`**. `app`/`feature`
are the attribution: one shared adapter serves every app, so consumers get a
scoped view — `adapter.scoped({ app })` in composition, `.scoped({ feature })`
in a use case — whose calls pass the tags down as a per-call `usageTags` option
(`1_adapters/ai/usageAttribution.mjs`; `OpenAIAdapter`, `AnthropicAdapter`,
`JevAdapter`, `OpenAITTSAdapter`, `VoiceTranscriptionService` and
`TelegramVoiceTranscriptionService` all have `scoped()`; views are
read-only, and the ports' default `scoped()` returns the gateway itself). Mastra agent
rows get theirs from the agent map in `5_composition/agentUsageRecorder.mjs`.
Composition hands every consumer a scoped view, never the bare adapter
(`scopedGateway(sharedAiGateway, { app })` in `app.mjs`). The guard
`5_composition/aiGatewayScoping.wiring.test.mjs` checks every reference to a
root — `sharedAiGateway`, the `decisionGateway` binding, `aiAnthropicAdapter`,
`voiceTranscriptionService`, `householdAdapters.get('ai'|'decision')`,
`hardwareAdapters.ttsAdapter`, and anything assigned from a provider adapter
constructor — in `app.mjs` and `5_composition/`: each must be its declaration,
a null/truthiness check, a producer's `return`, or the first argument of
`scopedGateway(…)` / `.scoped(…)` with literal tags naming an `app`. Anything
else (a bare key, a positional argument, a spread, a ternary branch, tags
without an app) fails with file:line. Apps (features in parentheses):
`health` (below), `journalist` (`text-entry`, `journal-prompt`,
`multiple-choice`, `therapist-analysis`, `morning-debrief`,
`debrief-interview` — narrowed per use case in `JournalistContainer#aiFor`,
*before* the `LoggingAIGateway` wrapper, which has no `scoped()`), `homebot`
(`gratitude`), `finance` (`categorization` — the hourly `job:budget`
harvest's LLM tagger and its Jev category judge, both narrowed in
`createFinanceServices`), `feed`, `lifeplan`, `fitness` (`voice-memo`),
`harvester` (`shopping`), `feedback` (`transcription`), `gaming`,
`piano-games` (`opponent-dialogue`, the gpt-5.6-luna table talk, narrowed in
`__app_modules/learning/piano/server/composition/pianoGames.mjs`), `piano`
(`lesson-good-faith`, `lesson-legit-notes`, and `sheetmusic-segments`: the Jev
boundary scorer for Learn segment proposals, which spends nothing unless the
household piano config sets `sheetmusic.admin.boundaryScorer` to `calibrate` or
`jev`; see `__docs/reference/piano/sheet-music-player.md`, Admin: sheet music),
`school` (`card-ladder`,
`language`), `trigger`, `agents` (paged-media-toc rows are
`media/paged-media-toc`), `weekly-review`, `ai-console`.
`5_composition/aiUsageAttribution.consumers.test.mjs` drives a real call
through each of the finance, homebot, journalist and piano-games gateways into
a real ledger file and asserts the row. Telegram voice memos are
billed per bot by `SystemBotLoader` (nutribot → `health/voice-log`, else the bot
name). Health features: `photo-log`, `text-log`, `voice-log`, `upc-log`,
`scale-log`, `revision` (bot revisions and web entry corrections),
`meal-instruction`, `icon-pick` (artwork queue, the nearest-icon decision
model, and the barcode log's LLM icon fallback), `auditor-triage` (the Jev
pre-audit screen), plus the agent rows `auditor`, `coach`, `coach-commentary`
and `reconciliation-preview` (the `health-reconciliation-preview` CLI's
`--live-model` auditor turns, tagged by its recorder's `attribution` override
rather than `AGENT_ATTRIBUTION`, which would bill them to `auditor`).
`health/voice-log` is all nutribot speech-to-text — every Whisper call for a
nutribot memo, including a spoken correction or a spoken scale description —
plus the parse of a voice food log; the parse of a spoken correction is billed
to the flow it lands in (`revision`, `scale-log`). `tests/unit/composition/healthAiFeatures.test.mjs` drives
each one.
Untagged rows record `app: null` — the value `ledger --untagged`,
`listCosts({ app: null })` and Health's AI-usage reader filter on. The ledger
itself is the runtime guard behind the static one: `AiUsageLedger.record()`
adds a **`caller`** field to any row without an `app` — the first stack frame
outside `1_adapters/ai/`, `__capabilities/agent-runtime/server/adapters/` and node internals, as
`<path under __backend/src>:<line> (<function>)`, found through V8's async stack
traces — and logs `ai.usage.unattributed` (warn; caller, provider, endpoint,
model, agentId, origin) the first time each caller appears in a process. A
consumer that escapes scoping therefore names itself in the durable ledger,
not only in the 7-day log store. Rows written before 2026-09-25 carry neither
`app` nor `caller`.
`origin` is the entry point the call ran under
(`http:METHOD /path`, `job:<id>`, `telegram:<bot>`, `tick:<name>`,
`cli:<name>`), read from `0_system/runtime/aiContext.mjs`; it is for finding
untagged callers and is never used as attribution. It is set by
`aiOriginMiddleware` (`0_system/http/middleware/aiOrigin.mjs`, mounted after the
body parsers). The HTTP origin is resolved lazily. The guarantee is narrower
than "no URL value": no value routing bound to a route parameter, at any
router level (a parent router's `:username` included), ever appears — the
middleware records every params object the router assigns, and a path segment
equal to one of those values becomes `:<name>`. Once a string-path route has
matched, the origin is that redacted `baseUrl` plus the route pattern
(`http:GET /api/v1/users/:username/prefs/:section`). Before a match, or for a
regex route, it is the URL with the query string dropped, param values
redacted and id-looking segments replaced by `:id`; a literal segment no
router bound and that does not look like an id is kept. The slot settles when
the response finishes or closes (the string is kept, the request released).
Also set by the
system scheduler (`runInJobContext` on `SchedulerOrchestrator`) and the agent
scheduler, `createBotWebhookHandler`, the nutrition cleanup and artwork timers,
and the AI-calling CLIs. `listCosts` filters by any of `agentId` / `app` /
`feature`.

Rows may also carry **`wire`** (`toon` | `json` | `passthrough`), set per call by
the structured wire layer through the same `usageTags` path (see
[ai-structured-wire-layer.md](ai-structured-wire-layer.md)); rows written
without the layer, or with it in `mode: off`, have no `wire` key. Compare
`wire` values only within one `app`/`feature` — different callers have
different prompts — e.g. `ledger --by app,feature,wire`. The layer's own
setting is `ai[].wire` in `integrations.yml` (`mode: off | input | full`,
`sample: 0..1`; default off, restart to change); the AI entry otherwise
takes `provider` and the `pricing:` overrides above.

**Typed decisions (`decision` capability).** TypeSafe's Jev model sits behind
`IDecisionGateway` (`3_applications/common/ports/`), not `IAIGateway`: callers
send one `state` plus named `yesNo` / `choice` / `score` questions and get
calibrated probabilities back, never text. The key lives in
`system/auth/jev.yml` (`api_key`, read via `getSystemAuth('jev', 'api_key')`).
Enable it for a household with `decision: [{ provider: jev }]` in
`integrations.yml`, then `adapters.get('decision')`; unconfigured households
get a NoOp whose `evaluate()` throws. Jev bills input tokens only.
Consumers today: nutrition icon choice and audit triage, the card-ladder typed
judge (its model step, ahead of the chat model), and finance transaction categorization (`TransactionCategoryJudge`,
shadow by default; `jev.mode` in the household finance `gpt.yml`, see
`__docs/reference/finance/categorization.md`).

Pricing is per 1M tokens and models four rates — `input`, `cachedInput`,
`cacheWrite`, `output` — plus an optional `long` block for long-context rates.
Cache hits matter: on the gpt-5.6 family they bill at a tenth of the input rate.
Both providers report them, but differently — OpenAI nests
`prompt_tokens_details.cached_tokens` *inside* `prompt_tokens`, Anthropic
reports `cache_read_input_tokens` *outside* `input_tokens` — so the adapters
normalize to "cached is a subset of prompt" before pricing. The long-context
threshold defaults to 128K prompt tokens; that boundary is an assumption, not a
published figure, and is overridable per model with `longThreshold`. Every call
this codebase makes today is far below it. OpenAI `reasoning_tokens` are logged
separately: they already bill inside `completion_tokens`, but they are otherwise
invisible spend.

### system-local.{ENV}.yml (Environment Overrides)

Per-environment overrides merged on top of system.yml.

**Docker (system-local.docker.yml)**
```yaml
# system.yml has the Docker port/scheduler defaults; this file carries the
# per-machine log path, which cannot live in system.yml because ConfigService
# .get() does no env resolution — it returns whatever literal is there.
logging:
  fileSink:
    path: /usr/src/app/logs/backend.log
```

**Linux Dev (system-local.{env.prod_host}.yml)**
```yaml
app:
  port: 3112              # Different from Docker to avoid conflicts

logging:
  fileSink:
    path: /media/{user}/DockerDrive/dayside-logs/backend-{env.prod_host}.log
```

**Macbook Dev (system-local.{env.dev_host}.yml)**
```yaml
# Uses default ports (3111) - no Docker running
logging:
  fileSink:
    path: ~/Library/Logs/DaylightStation/backend.log
```

Note that `app.ports.{env}` and `scheduler.enabled.{env}` in `system.yml` are
env-keyed maps resolved by dedicated accessors (`getAppPort`,
`isSchedulerEnabled`). Generic `configService.get('some.path')` has no such
resolution, so anything machine-specific reached that way belongs in these
files instead.

---

## Service Resolution

### The Problem

Services like Plex have a different address per environment:
- Docker: `http://plex:32400` (container name on a shared Docker network)
- Dev on the Docker host: `http://localhost:32400`
- Dev on a laptop: `http://192.0.2.10:32400`

### The Solution: services.yml

`data/system/config/services.yml` maps each service name to a **full URL**
(scheme, host and port) per environment name:

```yaml
# data/system/config/services.yml

mqtt:
  docker: mqtt://mosquitto:1883
  {env.prod_host}: mqtt://localhost:1883
  {env.dev_host}: mqtt://192.0.2.10:1883

plex:
  docker: http://plex:32400
  {env.prod_host}: http://localhost:32400
  {env.dev_host}: http://192.0.2.10:32400

homeassistant:
  docker: http://homeassistant:8123
  default: http://192.0.2.10:8123
```

- The environment name is `system.env` if set, otherwise `$DAYSIDE_ENV`,
  otherwise `default`. The Docker image's entrypoint sets
  `DAYSIDE_ENV=docker`, so a container install only needs `docker:` keys.
- A service with no key for the running environment falls back to its
  `default:` key, then to nothing (the service is treated as unconfigured).
- The value is returned as is. Write the whole URL; a bare hostname is not
  combined with a port from anywhere else.
- Integrations look the URL up by provider name (`plex`, `homeassistant`,
  `immich`, `audiobookshelf`, `komga`, ...), the same name used for the
  credential file `household/auth/<provider>.yml`.
- The file is read once at boot. Restart after changing it.

### Resolution Flow

```
Plex adapter for the default household
    ↓
provider name: plex
    ↓
data/system/config/services.yml
    plex.{DAYSIDE_ENV}  (docker → http://plex:32400)
    ↓  no key for this env?
    plex.default
    ↓
Result: http://plex:32400, merged with household/auth/plex.yml
```

### ConfigService Helpers

- `resolveServiceUrl(serviceName)` returns the URL for the current environment, or `null`.
- `resolveServiceWebUrl(serviceName)` returns a browser-facing URL: the service's `webUrl` (a literal URL, or the name of another environment key in the same entry), else `resolveServiceUrl`.
- `getServiceCredentials(serviceName, householdId)` combines the resolved URL with household auth for that service.

Some keys are read directly by a module at boot and have no household
indirection. `beeloo` is one: the self-hosted worksheet site that School's
printed-activity program prints pages from (`lifecycle-runtime.mjs`
`buildWorksheetPlatforms`). Its value is a full base URL, e.g.
`docker: http://<container>:<port>`. With no entry for the running environment,
School logs `school.worksheets.unwired` and the program answers "Worksheets are
unavailable" instead of failing to boot. See
[School programs → Printed activities](../school/programs.md#printed-activities--a-page-done-on-paper).

For a new install, the [integration checklist](../../runbooks/install-integrations.md)
lists the `services.yml` entry for each supported service.

---

## Shared Services

### adapters.yml

Settings of shared adapters, used by all households.

```yaml
# system/config/adapters.yml

thermal_printer_defaults:
  upsideDown: true
  timeout: 20000

thermal_printers:           # one entry per printer location
  kitchen:
    host: 192.0.2.20
    port: 9100
```

An adapter reads its block with `configService.getAdapterConfig(name)`. The addresses of network services
(Plex, Home Assistant, MQTT) are in `services.yml`, not here.

---

## Household layout: one domain, one folder

`household/<domain>/` owns everything for that domain. Inside a domain, **`log/`
is the one reserved name** — append-only, date-keyed, prunable. Everything else
in the folder is live state.

Two things stay at the household root because they are not domains: `auth/`
(the bootstrap loads it before any path resolver exists) and `screens/` +
`assets/` (a different scope — per-surface and shared static).

**Do not add an `apps/`, `common/`, `shared/` or `state/` root.** A second root for one domain leaves no rule for where a
file belongs, and readers then look in the wrong one. One such folder is left: `history/` holds the Library app's play ledger,
routine runs and occasions. `configLoader` also still reads app configs from a legacy `apps/` folder, below the registry.

Two rules follow:

- **Resolve through `ConfigService.getHouseholdPath(rel, hid)`** (or
  `DataService.household.read/write`). A path built by hand as
  `<dataDir>/household/...` ignores `hid` and always names the default household.
- **Per-user data is NOT household data.** It stays at `users/{id}/apps/{app}/`
  and is reached with `getUserDir(userId)`. A domain can have both — `school`
  keeps household assignments and syllabi while each learner's attempts, report
  cards and sittings stay under their own user directory. Renaming one must
  never rename the other.

### Where an app config lives: `shared/contracts/householdConfig.mjs`

App configs do not go in a `household/config/` directory. `shared/contracts/householdConfig.mjs`
is the only place an app's config path is declared — one registry, one map
from app name to a domain-grouped path under the household folder:

```javascript
// shared/contracts/householdConfig.mjs
export const HOUSEHOLD_APP_CONFIGS = Object.freeze({
  scales:      'hardware/scales',
  chess:       'gaming/chess',
  vehicles:    'automotive/vehicles',
  media:       'media/config',      // the DOMAIN (plex host, protocol, board ids)
  'media-app': 'media/app',         // the LibraryApp SURFACE (browse menu, searchScopes)
  …
});
```

**Folder = the domain.**
**Filename = the facet** — `config` for domain policy, another name for a
surface or a second facet.

**There is no fallback.** An app not in this registry has no config: reads
resolve to `null` rather than degrading to a flat file, and writes refuse
with a `NotFoundError` rather than silently creating a file nothing else will
ever read back. Declare its location here, then separately decide whether Admin should see it.

| Consumer | What it derives |
|---|---|
| `configLoader.loadHouseholdApps` | the app union built at boot |
| `ConfigService.#resolveHouseholdAppConfigPath` | read AND write path resolution |
| `APP_CONFIGS` in `1_adapters/persistence/yaml/YamlAdminConfigStore.mjs` | the admin per-app editor |
| `READABLE_CONFIG_FILES` and `EDITABLE_CONFIG_FILES` | paths approved for listing, reading and writing |
| `frontend/src/modules/Admin/utils/adminConfigPaths.js` | the admin UI's fetch paths |

It lives in `shared/` rather than `0_system/config/` because `3_applications/`
may not import `#system/config/*` (rule `apps-no-config-internals`), and a
naming contract is not config internals — no logic, no I/O.

**Review editor access separately.** In the same module, set
`HOUSEHOLD_APP_CONFIG_ADMIN_ACCESS` for the exact extensionless path to
`none`, `read` or `write`. A missing or unknown value denies access. A new
registration or rename cannot expose an unapproved path. Write includes
read. Both extensions share this decision. Keep secrets out of these files.
The auth directories and system auth file remain masked. The dedicated
per-app editor requires explicit membership and write access.

**The admin per-app editor's IDs are not always the registry's app names.**
`ADMIN_ID_TO_APP` in `YamlAdminConfigStore.mjs` maps them. Two differ: the admin ID
`media` resolves to the app name `media-app`, because the admin edits the
LibraryApp SURFACE (browse menu, searchScopes at `household/media/app.yml`) —
never the `media` DOMAIN config (`household/media/config.yml`), which holds
the Plex host and protocol and has no admin editor of its own. The admin ID
`shopping` resolves to the app name `harvest` — the admin calls it Shopping;
the app is `harvest`. Every other admin ID matches its app name directly.

Configs that are NOT in the registry, deliberately:
- `home/dashboard` is read directly by `YamlHomeDashboardConfigRepository`
  rather than through the app union.
- `triggers/` is bindings, not app config.
- `gaming/retroarch/catalog.yml` is read and written via
  `dataService.household` (the RetroArch sync regenerates its `games:` list).
  Its `overrides:` map survives sync and carries per-game settings, including
  `resume` (savestate auto-load). Per-console `core_name` and
  `launch.game_overrides` live in the registered `games` config. See
  `__docs/reference/gaming/retroarch-game-overrides.md`.
- `household.yml`, `integrations.yml` and `hardware/devices.yml` are not app
  configs either. The first two are loaded by `configLoader`'s own dedicated
  loaders (household identity at the household root, `loadHouseholdIntegrations`
  for integrations), not through the `HOUSEHOLD_APP_CONFIGS` union.
  `integrations.yml` is still reachable through the admin YAML browser — it's
  one of the few entries added to `EDITABLE_CONFIG_FILES` by hand rather than derived,
  because `IntegrationsQueryService` is read-only and the file would otherwise
  be editable only by shelling into the container. `household.yml` and
  `hardware/devices.yml` deliberately stay off that list: both have a
  dedicated admin write surface (`HouseholdAdminService`, including device
  CRUD) instead of the generic YAML browser.

### Recovering from a settings warning

Open **Admin → System → Config** with installation settings read access.
The warning names the file, the failed check's key when known and the repair.
A syntax error includes the parser's line and column when available.
Named household folders appear as `household-*/`. The report omits values,
reference targets and parser excerpts. An entry in this report grants no file access.

A registered household app file must contain a YAML mapping. An empty file,
a date or a list at the root is invalid. The loader also checks selected fields
used at startup, including the Agenda switches and Fitness users, selectors
and equipment. Other keys pass through unchanged. For example, if
`household/agendas/config.yml` has `enabled: "false"`, replace the string
with the boolean `enabled: false`. A missing app file can use an existing
legacy `apps/` setting unless the app requires the registered location.
A damaged registered file suppresses that fallback. Other apps stay loaded.

The warning reflects the last load. Repair the original file, keeping references
and unknown keys. The YAML editor requires the revision it read. When a
structured editor cannot read the existing document, use the raw editor for
an explicit repair if you have write access. Reload registered settings with
`POST /api/v1/system/reload` or restart the station. Restart to pick up changes
to legacy files, system settings or services assembled only at startup.

Malformed core system and household documents stop startup. A missing
profile for a listed member or a head outside the roster also fails validation.
Check the reported source and membership before restarting.

### Referencing another YAML (`$ref`)

A household app config can hand a piece of itself to another file. A mapping
whose only key is `$ref` is replaced by that file's document:

```yaml
# household/media/config.yml
continue_watching:
  $ref: continue-watching.yml
```

- The value is a relative path ending in `.yml` or `.yaml`, resolved against
  the directory of the file that holds the `$ref`.
- The referenced file may hold refs of its own; they resolve the same way,
  up to 8 levels deep.
- A `$ref` beside other keys is left as written; nothing is merged.
- Every target must stay inside the household folder.

A failed reference resolves to `null` and appears in Admin. Sibling settings
remain available. A root reference must resolve to a mapping.

| Case | Warning |
|---|---|
| Value is not a string ending in `.yml`/`.yaml` | `config.ref.invalid` |
| Absolute path, or a path that leaves the household folder | `config.ref.outside_root` |
| A file that refers to itself or to a file above it | `config.ref.cycle` |
| More than 8 levels deep | `config.ref.too_deep` |
| Missing, unreadable or empty file | `config.ref.unreadable` |

The folder check uses paths without resolving symlinks. Edit the original
YAML to preserve references. The notification form preserves other sections
and refuses to replace a referenced `quiet_hours` or `cooldowns` section.

Refs apply to household app configs: the ones `configLoader.loadHouseholdApps`
loads at boot and `ConfigService.reloadHouseholdAppConfig` reloads on
`/system/reload`. Both go through `resolveAppConfigRefs`
(`__backend/src/0_system/config/resolveYamlRefs.mjs`). Other YAML reads do not
follow `$ref`.

### Media DOMAIN config keys (`household/media/config.yml`)

**`continue_watching`.**
Which plays carry on (the phone's Continue watching) offers, and as what:
the item itself, the list it was queued from, or nothing. The media config
holds only a reference:

```yaml
continue_watching:
  $ref: continue-watching.yml
```

`household/media/continue-watching.yml` is the whole policy: an ordered list
of rules, first match wins. When the file has any valid rule, the built-in
rules do not apply, so the household writes them out itself where it wants
them:

```yaml
rules:
  - device: [fleet:speaker-a, fleet:speaker-b]
    hours: 20:00-07:00
    count: history
  - list: query:christmas-ambiance
    count: history
  - from: [menu, program, programme, watchlist, query, list]   # built-in
    entry: false
    count: parent
  - clip: true                                                  # built-in
    count: history
```

`count` is `continue`, `parent` or `history`. Matchers: `device`, `list`,
`surface`, `from`, `initiation`, `hours` (local, may wrap midnight), `clip`,
`entry`; `device` and `list` take `*` wildcards. Only the first 32 entries
are read; later ones are ignored. Invalid rules are dropped.
The built-ins apply only when there is no valid rule: no file, an unresolved
`$ref`, or every rule invalid. In the last case the service logs
`media.carry-on.policy_invalid` with `{ rules: <count given> }`. Read per
request (`readContinueRules`,
`__app_modules/media/media-library/server/domain/continuePolicy.mjs`), so
`/system/reload` applies an edit. Rules and built-ins:
`__docs/reference/media/media-app.md`, "Why a play counts toward carry on".

**`play_reading.app_screens`.**
Names the screens that belong to an app, so the Library app reads their plays as
app plays (Fitness, piano, school) rather than household watching:

```yaml
play_reading:
  app_screens:
    browser:<id>: fitness      # the garage Fitness browser
    fleet:<screen>: piano      # keys: fleet:, browser: or screen: ledger device ids
```

Values are `fitness`, `piano` or `school`; any other key or value is dropped,
and a missing or malformed block reads as none. It only affects plays recorded
before play contexts existed (2026-12-01): a ledger row that carries its own
`context` is read by that context. Read per request by
`readPlayReadingConfig` (`__app_modules/media/media-library/server/application/playReadingConfig.mjs`)
through `HouseholdMediaMemoryService.appScreens()`, so `/system/reload` applies it.

The same block decides where the Library app may send a play by itself. It is
served to the browser as `appScreens` in `GET /api/v1/media/config`
(`MediaSurfaceConfigService`), and a screen named there (`fleet:<devices.yml
id>` for a configured screen, `browser:<id>` for a browser) is listed under
More in every destination list, never becomes the learned destination, and is
let go when a stored destination names it; only a person picking it aims at
it (`__docs/reference/media/media-app.md`, "Looking and watching"). A kiosk
screen needs its `fleet:` key here, not only its browser's.

## Household Configuration

### Directory Structure

Flat structure at data root:

| Folder | Household ID |
|--------|--------------|
| `household/` | `default` |
| `household-jones/` | `jones` |
| `household-smith/` | `smith` |

### household.yml

Identity and users:

```yaml
version: "1.0"
household_id: default
name: "Default Household"
head: user_1

users:
  - user_1
  - user_9
  - user_2
  - user_3

apps:
  fitness:
    primary_users: [user_1, user_2, user_3]
```

### integrations.yml

Which providers a household uses. A key that is a provider name (`plex`, `homeassistant`) holds that provider's settings. A key
that is a capability (`media`, `ai`, `messaging`, `decision`) holds a list of providers, or a provider per app.

```yaml
# household/integrations.yml

plex:
  protocol: dash
  platform: Chrome

home_automation:
  - provider: homeassistant

ai:
  - provider: openai

decision:
  - provider: jev
```

The address comes from `services.yml` by provider name and the credential from `household/auth/<provider>.yml`. No host or port
belongs here. `5_composition/integrations/IntegrationLoader.mjs` builds the adapters; an unknown key logs
`integration.unknown-key`.

### auth/*.yml

Secrets only. No hosts or config.

```yaml
# household/auth/plex.yml
token: xxxxx

# household/auth/homeassistant.yml
token: xxxxx
```

---

## User Configuration

### Directory Structure

Location: `data/users/{username}/`

### profile.yml

```yaml
version: "1.0"
username: user_2
household_id: default
display_name: "User_2"
birthyear: 2016
type: family_member
group: primary

apps:
  fitness:
    heart_rate_zones:
      active: 120
      warm: 140
      hot: 160
      fire: 180
```

### auth/*.yml

Per-user OAuth tokens and API keys:

```yaml
# users/{username}/auth/strava.yml
access_token: ...
refresh_token: ...
expires_at: 1234567890

# users/{username}/auth/google.yml
refresh_token: ...
```

---

## Secrets Management

### Providers

The layout below is public, so a plain-text file at a documented path is a
treasure map: anyone who gets a copy of the data folder, a backup, or a synced
share knows where every token lives. Pick a provider that keeps nothing useful at
those paths. `secrets.provider` in `system/config/system.yml` selects it:

| Provider | Where values live | Use it when |
|---|---|---|
| `encrypted` | The same files and paths, every value AES-256-GCM encrypted (`ENC[...]`) | Default recommendation for a self-hosted install |
| `infisical` | A self-hosted Infisical project; nothing on disk | You run Infisical |
| `yaml` | Plain text | Development only. At boot it logs `secrets.plaintext {count, files}` |

Every reader goes through the provider. Nothing reads the auth files directly.

No provider protects against someone who controls the running host: the app
must hold its secrets in memory. What they protect is every copy made outside
the running app.

**Which scope a credential belongs to.**

- **system** — the app's own registration with an outside service: OAuth client
  id/secret, bot tokens, app-wide API keys.
- **household** — shared home accounts and devices: media server, home automation,
  kiosks, the family finance login.
- **user** — one person's own accounts and tokens.

**Encrypted files.**

```yaml
secrets:
  provider: encrypted
  encrypted:
    key: { source: env, var: DAYSIDE_SECRETS_KEY }
    # key: { source: file, path: {key-file} }                       # never inside the data folder
    # key: { source: command, command: [op, read, "op://{vault}/{item}/key"] }   # any vault CLI; no shell, 10 s
```

The key is 32 bytes, base64 or hex (`node tools/cli/secrets.cli.mjs keygen`).
A key file inside the data folder is refused at boot. Each file carries
`_encryption: {version, key_id}`; a different key fails the boot naming the file
(`key_mismatch`), and a value copied to another field or file, or altered, fails
with `auth_failed`. So does a file that exists but cannot be read (`unreadable`),
is empty, does not parse or is not a mapping (`malformed`), or names a version
other than 1 (`unsupported_version`). A plain value in an encrypted install is
served and logged `secrets.plaintext_value {file, field}`. Files are written
0600; an existing file keeps its mode. Convert an install with
`secrets.cli.mjs encrypt` (dry run) then `encrypt --apply`; it lists `_backups`
folders that still hold plain text and leaves deleting them to you. App state
(`login`, `sessions`) is never encrypted; `status` counts it separately.
`secrets.cli.mjs decrypt [--apply]` undoes it, and refuses (writing nothing)
unless the configured key is the one every file names.

**Infisical.**

```yaml
secrets:
  provider: infisical
  infisical:
    projectId: {project-id}      # or INFISICAL_PROJECT_ID
    environment: prod
    fallback: yaml               # migration only: a name missing from Infisical is read from YAML
    bootTimeoutMs: 15000         # how long boot waits for the first load (default 15000)
```

`secrets.infisical.householdAuth` (the overlay for file providers, below) is
refused with `provider: infisical` (`INFISICAL_OVERLAY_CONFLICT`, naming the
keys): migrate those names with `migrate-infisical --from-overlay`, then remove
the mapping.

Project layout, one folder level: `/system`, `/household` (`/household_{id}` for
another household), `/user_{username}`. Each file becomes `{service}__{field}`
secrets, case preserved (`plex__token`, `fullykiosk-piano__password`); values
that are not strings are stored as `json:` + JSON. Flat `system/secrets.yml` keys
sit in `/system` unchanged.

Credentials: `INFISICAL_DOMAIN`, `INFISICAL_CLIENT_ID`, `INFISICAL_PROJECT_ID`,
and the client secret as a **read-only mounted file** named by
`INFISICAL_CLIENT_SECRET_FILE` (outside the data folder; keeps it out of
`docker inspect`). `INFISICAL_CLIENT_SECRET` still works and is weaker. Harden
the machine identity in Infisical: trusted IPs limited to the host, a short
access-token TTL, read on the whole project and write only on the token secrets
that refresh at runtime. Give command-line tools a separate read-only identity.
Missing settings fail the boot (`INFISICAL_NOT_CONFIGURED`).

Behaviour: every folder is loaded at boot and reloaded every 5 minutes; a failed
reload keeps the values in effect. Unreachable at boot → the app starts after
`bootTimeoutMs` with `status().state = unavailable`, retries after 5 s, doubling
to every 60 s, and serves the fallback (if set) or nothing. Each name read as
missing meanwhile is logged once (`secrets.read.miss_while_unavailable {scope,
service}`), and recovery logs `secrets.infisical.recovered {missedReads}`: a
component that read its credential once at startup holds nothing until it is
restarted. Writes (a refreshed OAuth token) are in memory at once and written
field by field in the background, one at a time per service, retried with
backoff until they land. A write Infisical refuses for good (a 4xx other than
401/408/429, e.g. an identity not allowed to write that name) is dropped and
logged `secrets.write.rejected {scope, service, status}` at error and counted in
`status().rejectedWrites`; a missing `/user_{name}` folder is created once and
the write retried. SIGTERM waits up to 5 s for writes; in the
container `tools/docker/supervise.sh` passes the signal on and allows 8 s in all.
A command-line tool that
saves a token checks `flushSecrets()`'s `{pending}` and exits non-zero if the
write did not land. Harvesters read user tokens with `getUserAuthFresh`, which
re-lists that user's folder (at most every 30 s), so a token refreshed by a CLI
is seen without a restart. Nothing is cached to disk. Logs:
`secrets.read.first {scope, service, source}` (once per name — the evidence for
what is still read), `secrets.fallback.read`, `secrets.write.retry`,
`secrets.infisical.load_failed`. Never a value.

Moving an install: `secrets.cli.mjs migrate-infisical` (dry run: folder, name,
create/same/skip per secret; never values) then `--apply` with an identity that
can write. It only creates: a name Infisical already holds with another value (a
token refreshed there since) is reported `skip:differs` and left alone unless
`--overwrite` is given. `--only <folder>/<service>` (`household/plex`,
`user_{name}/strava`) limits it to one service. `--from-overlay
--source-project {id}` moves what an old `householdAuth` overlay read, from the
project it read it, into `/household`. Run with `fallback: yaml` for a while,
watch `secrets.fallback.read`, then remove the fallback and the YAML.

**Command line.** Tools read credentials through the provider
(`openSecrets({ dataDir })` in `#composition/secrets/openSecrets.mjs`), never the
files. `node tools/cli/secrets.cli.mjs get household {service} {field}` prints one
value for shell scripts.

### System Secrets (secrets.yml)

System-wide API keys shared across all users/households:

```yaml
# system/secrets.yml
OPENAI_API_KEY: sk-...
GOOGLE_CLIENT_ID: ...
GOOGLE_CLIENT_SECRET: ...
STRAVA_CLIENT_ID: ...
STRAVA_CLIENT_SECRET: ...
TELEGRAM_BOT_TOKEN: ...
```

### Household Secrets (auth/*.yml)

Per-household service tokens:

```yaml
# household/auth/plex.yml
token: ...

# household/auth/homeassistant.yml
token: ...
```

### User Secrets (auth/*.yml)

Per-user OAuth tokens:

```yaml
# users/{username}/auth/strava.yml
access_token: ...
refresh_token: ...
```

### Access Pattern

```javascript
// System secret
configService.getSecret('OPENAI_API_KEY');

// Household secret
configService.getHouseholdAuth('plex', 'default');

// User secret
configService.getUserAuth('strava', 'user_1');
```

### Secrets from Infisical

Some household auth entries are read at boot from a self-hosted Infisical instance
instead of `household/auth/*.yml`. Today that is one: `dayside-android`, the
Android kiosks' private device file (one `{host, token}` entry per device id,
`placeholders:`, and the backend's alias for the living-room device). Consumers do
not change: they still call `configService.getHouseholdAuth('dayside-android')`.

Instance values below are placeholders; the real ones live in `CLAUDE.local.md`:

| Placeholder | Meaning |
|---|---|
| `{infisical-domain}` | Host name of the Infisical instance |
| `{infisical-folder}` | Folder holding the device file and the debug keystore |
| `{infisical-env-file}` | Root-only env file on the prod host |
| `{deploy-script}` | The prod host's deploy script (not in this repo) |
| `{device-ids}` | The device ids in the device file |

**Code.** `__backend/src/1_adapters/secrets/InfisicalClient.mjs` (Universal Auth
login, one read-only secret read: `GET /api/v3/secrets/raw/{name}`, falling back to
`GET /api/v4/secrets/{name}` on 404; a 401 on an access token from an earlier login
logs in again once) and `InfisicalOverlaySecretsProvider.mjs`, which wraps the file
provider and overrides only the mapped names. It hands out a copy of each value, so
a caller cannot change what is in effect. `createSecretsProvider(dataDir,
systemConfig, { env, logger })` builds it; only the server entry
(`5_composition/serverMain.mjs`) passes `env`, so the CLIs and tests read YAML
exactly as before.

**Configuration.** Credentials come only from the container environment:

| Variable | Meaning |
|---|---|
| `INFISICAL_DOMAIN` | Instance URL, no `/api` suffix: `https://{infisical-domain}`. Must be `https` (plain `http` only for `localhost`); anything else is refused and the YAML is used |
| `INFISICAL_CLIENT_ID` | Universal Auth client id of the machine identity |
| `INFISICAL_CLIENT_SECRET` | Its client secret |
| `INFISICAL_PROJECT_ID` | Project id (may instead be `secrets.infisical.projectId` in system config; env wins) |
| `INFISICAL_ENVIRONMENT` | Environment slug, default `prod` (or `secrets.infisical.environment`) |

Which names come from Infisical is system config (`system.yml`), not code:

```yaml
secrets:
  infisical:
    householdAuth:
      dayside-android:            # the getHouseholdAuth name it replaces
        path: {infisical-folder}
        secret: DAYSIDE_ANDROID_PRIVATE
        format: yaml               # yaml | json; the value must parse to a mapping
```

The values apply to the default household (`households.default`).

**Boot behaviour.**

| Situation | Result | Log |
|---|---|---|
| Any of the first four variables missing | YAML exactly as before | `secrets.infisical.not_configured {missing, source}` (info, once) |
| `INFISICAL_DOMAIN` not https | YAML | `secrets.infisical.config_invalid {invalid, reason}` (error) |
| Variables set, no `householdAuth` mapping | YAML | `secrets.infisical.no_mappings` (warn) |
| Read and parsed | Infisical value replaces the YAML for that name | `secrets.infisical.configured {domain, environment, names}`, then `secrets.infisical.loaded {name, path, secret, keys}` (info) |
| Login, read or network fails, or no answer within 5 s | YAML for that name if the file exists, else nothing | `secrets.infisical.load_failed {name, cause, fallback: yaml\|empty, attempt, willRetry}` (error) |
| Value is not YAML, or not a mapping | same as a failure | `cause: "yaml parse error at line N"` or `"secret is not a mapping"` |

After a failure, one background retry runs 60 s later. If it succeeds,
`secrets.infisical.loaded` is logged with `attempt: retry`; readers that look the
auth up on each call see it at once, those that read it once at boot keep the
fallback until the next restart.

**What logs and errors may say.** Names, paths and top-level keys only. A login
error carries the HTTP status and nothing else (a server can echo what was sent).
A read error keeps Infisical's `message` after redacting the client secret, the
access token, every value of the mapped entries (from Infisical and from the YAML
fallback) and any run of 32 or more token characters. A parser message is never
logged (js-yaml quotes the offending line). These events are emitted before the log
dispatcher exists, so they go to stdout at once and are replayed into the log store
(`deferred: true`) when logging starts (`0_system/logging/deferredLogger.mjs`).
Query: `_msg:secrets.infisical* AND _time:1h`.

**Rotating a device token.** Edit the device's token in Infisical; no restart is
needed. When a phone-inbox request presents a token that does not match, the check
asks again (at most once a minute per device). For an entry served from Infisical
that starts a refresh there, single-flight and at most once per 30 s per name; the
request that started it is refused (401), and a later one sees the new token. The
phone app waits five minutes after a 401 before polling again (`PlayInbox`
`UNAUTHORIZED_WAIT_MS`), so a phone picks up a rotated token within about five
minutes. The
old token is refused from then on, and the YAML is never consulted for a name
Infisical has loaded. A failed refresh keeps the value in effect and logs
`secrets.infisical.refresh_failed {name, cause, keeping}` (warn). An entry served
from YAML (Infisical not configured, or never loaded) re-reads its file as before.
Consumers that read the token once at boot (the device adapters) still need a
restart; the new token also has to be built into that device's shell.

**Deploy procedure (prod host).**

1. **Create the machine identity** in Infisical (Organization → Access Control →
   Identities → Create identity). Give it the organization role *No Access*. Under
   its authentication methods add **Universal Auth**: set an access-token TTL of
   one hour or less (the backend logs in at boot, on the one retry and when a
   refresh finds its token expired), and set *Client Secret Trusted IPs* and
   *Access Token Trusted IPs* to the address Infisical sees for the backend. Create
   a client secret and copy the client id and the secret once.

   **Trusted IPs must match what Infisical actually sees.** When Infisical runs
   in Docker on the same host as the backend, a request may reach it from a Docker
   bridge address (for example the gateway of the backend's network), not the
   host's LAN address, and a reverse proxy in front of it puts its own address in
   the way. Set a broad range at first, log in once (step 5), read the client IP
   of that login in Infisical's audit log (Organization → Audit Logs, event
   *Universal Auth login*), and narrow the trusted IPs to it. Audit logs are a
   paid feature on some plans; with none to read, keep the broad range: the
   client secret then rests only on the root-only env file, and the identity can
   read nothing but this project (step 2).
2. **Give it read-only access to these secrets only.** Custom project roles (a
   role limited to one folder) need Infisical's Enterprise plan. Without them,
   keep the secrets in a **dedicated project** that holds nothing else, and add
   the identity to that project only, with the built-in *Viewer* role (Access
   Control → Machine Identities → Add identity). Viewer reads every secret in a
   project, which is why the project must hold only these. Never give the
   identity Viewer on a shared project. With Enterprise, a custom role allowing
   only *Describe* and *Read value* on `environment = prod` and `secretPath =
   {infisical-folder}` can be used instead.
3. **Write the env file** on `{env.prod_host}` as root, readable by root only:

   ```bash
   sudo install -d -m 0700 -o root -g root "$(dirname {infisical-env-file})"
   sudo install -m 0600 -o root -g root /dev/null {infisical-env-file}
   sudo editor {infisical-env-file}
   ```

   ```
   INFISICAL_DOMAIN=https://{infisical-domain}
   INFISICAL_CLIENT_ID={client-id}
   INFISICAL_CLIENT_SECRET={client-secret}
   INFISICAL_PROJECT_ID={project-id}
   INFISICAL_ENVIRONMENT=prod
   ```

   Plain `KEY=value` lines, no quotes and no `export` (Docker's `--env-file`
   takes the text after `=` literally).
4. **Pass it to the container.** `{deploy-script}` is not in this repo; it lives on
   the prod host. Near the top, after its variables, add:

   ```bash
   INFISICAL_ENV_FILE={infisical-env-file}
   INFISICAL_ENV_ARGS=()
   if [ -f "$INFISICAL_ENV_FILE" ]; then
     INFISICAL_ENV_ARGS=(--env-file "$INFISICAL_ENV_FILE")
   fi
   ```

   and in the backend container's `docker run -d \` block, next to its other
   `-e` lines, add:

   ```bash
     ${INFISICAL_ENV_ARGS[@]+"${INFISICAL_ENV_ARGS[@]}"} \
   ```

   (that form is safe under `set -u` when the array is empty). With no file the
   container starts as before and reads the YAML. Add the
   `secrets.infisical.householdAuth` mapping above to `system.yml` if it is not
   there yet.
5. **Redeploy and check.** Run `{deploy-script}`, then query the log store for
   `_msg:secrets.infisical.loaded AND _time:15m`: it should name
   `dayside-android` with keys `{device-ids}`, the living-room alias and
   `placeholders`. A `load_failed` line gives the cause and shows the YAML still
   in use. `docker inspect` shows the env values, so treat access to the Docker
   socket as access to the client secret.

**Rotating the client secret.** In the identity's Universal Auth settings, create a
new client secret; replace `INFISICAL_CLIENT_SECRET` in `{infisical-env-file}`; run
`{deploy-script}`; confirm `secrets.infisical.loaded` after the restart; then revoke
the old client secret. If the identity is ever exposed, revoke all its client
secrets first (the backend keeps the values it already loaded until it restarts,
then falls back to the YAML, or to nothing once the YAML is gone) and then issue one.

**Retiring the YAML.** Once `secrets.infisical.loaded` has been seen across
restarts, `household/auth/dayside-android.yml` can be removed from the data tree.
After that a failed load leaves `getHouseholdAuth('dayside-android')` empty and the
kiosk adapters report missing tokens, so check the log line after each deploy.

---

## ConfigService API

Location: `__backend/src/0_system/config/`

### Initialization

```javascript
import { initConfigService, configService } from './0_system/config/index.mjs';

// At startup (once). It loads secrets, so it is asynchronous.
await initConfigService(dataDir, { secretsProviderFactory });

// Anywhere else
const apiKey = configService.getSecret('OPENAI_API_KEY');
```

### Service Resolution

```javascript
// Full URL for the running environment, or null
const plexUrl = configService.resolveServiceUrl('plex');
// → "http://plex:32400" (docker)

// A household's settings for a provider
const plexConfig = configService.getHouseholdIntegration('default', 'plex');
// → { protocol: 'dash', platform: 'Chrome' }
```

### Other Methods

**Secrets**
```javascript
getSecret(key)                    // System API key
getUserAuth(service, username)    // User's auth for service
getHouseholdAuth(service, hid)    // Household's auth for service
refreshHouseholdAuth(service, hid) // Re-read from Infisical (rate-limited); null if not served from there
householdAuthSource(service, hid)  // 'infisical' | 'file'
```

**Households**
```javascript
getDefaultHouseholdId()           // Returns default household ID
getHouseholdUsers(householdId)    // Returns array of usernames
getHouseholdIntegration(hid, svc) // Returns integration config
```

**Users**
```javascript
getUserProfile(username)          // Returns profile.yml contents
resolveUsername(platform, id)     // Maps external ID to username
```

**Paths**
```javascript
getDataDir()                      // Path to data directory
getHouseholdPath(rel, hid)        // Path inside the household folder
getUserDir(username)              // Path to user data
```

**System**
```javascript
getEnv()                          // Environment name
getAppPort()                      // Public app port (app.ports.{env}, else app.port, else 3111)
```

---

## Port Configuration

### Single App Port Per Environment

Each environment defines ONE port - the public-facing app port:

| Environment | `app.port` | User hits | Backend listens |
|-------------|------------|-----------|-----------------|
| docker (prod) | 3111 | 3111 | 3111 |
| {env.prod_host} (dev) | 3112 | 3112 (Vite) | 3113 (hidden) |
| {env.dev_host} (dev) | 3111 | 3111 (Vite) | 3112 (hidden) |

Webhooks are served on the same port.

### Dev Mode

In dev, Vite runs on `app.port` and proxies to backend on `app.port + 1`:

```javascript
// vite.config.js
server: {
  port: appPort,           // e.g., 3112
  proxy: {
    '/api': `http://localhost:${appPort + 1}`,  // e.g., 3113
  }
}
```

---

## Adding New Configuration

### New Environment

1. Create `system-local.{newenv}.yml` with port overrides
2. Add a URL for the new environment name to each entry in `services.yml`
3. Set `DAYSIDE_ENV={newenv}` in `.env`

### New Household

1. Create `household-{name}/` directory
2. Add `household.yml` with identity and users
3. Add `integrations.yml` with the providers it uses
4. Add `auth/{provider}.yml` for each credential

### New Service

1. Add to `services.yml` with a full URL for each environment (or a `default:`)
2. If shared: add config to `adapters.yml`
3. If per-household: add to each `household[-{id}]/integrations.yml`
4. Add secrets to appropriate `auth/` directory

---

## Troubleshooting

### Household browser sessions

The scoped browser-session runtime reads timing policy from
`system/config/auth.yml`. The installation's `browserSessions` settings can be
overridden by `iam.households.<householdId>.browserSessions`. The defaults are
`absoluteLifetime: "10y"`, `idleTimeout: null` and `offlineGrace: "30d"`.
An omitted value inherits. An explicit `null` disables the optional idle
timeout or offline grace. Durations use an integer followed by `s`, `m`,
`h`, `d`, `w` or `y`.

Shorter settings cap live sessions at their original issue time or last
explicit activity. A session keeps the shorter cap when settings later grow.
Browser polling checks the session without extending its idle deadline.
The browser stores an HttpOnly session cookie with at most 400 days of
retention. A confirmed online session response can refresh that cookie.
The scoped sign-in route returns the cookie. Native and CLI clients use the
explicit bearer endpoint.

Scope rollout is controlled independently by household. Use the private
identity and access rollout plan to prepare and verify a household before
setting its session mode to `scoped`.

### Identity and access inventory

The installed server emits one `access.inventory.window` event per UTC minute
with aggregate HTTP counts and separate WebSocket upgrade counts. Use the
read-only inventory CLI with the installation's log-store URL.

```sh
node tools/cli/identity-access.cli.mjs inventory \
  --since <UTC-start> --until <UTC-end> --evidence <private.json>
```

Set `DAYSIDE_LOGSTORE` or pass `--log-store`. Choose minute-aligned UTC
boundaries and wait for the final window to reach the log store. Capture daily
counts before retention expires. A gap, overflow, overlapping writer window
or missing activity counts as incomplete. Exit codes are `0` for complete
coverage with no unknown callers, `2` for incomplete coverage or unknown
callers, and `1` for a failed source or invalid input.

The private evidence file contains `activities` and `callers` arrays. Each
activity records `activity` and its UTC `at` timestamp. The installation
rehearsal covers `school`, `workout`, `piano`, `film` and `phone-share`.
Record each separately traced caller with `householdId`, `id`, `kind`,
`transport`, `host`, `identifiesBy`, `credentialStore` and
`provisioningOwner`. Use labels for credential storage and identity methods.
Keep secret values and the evidence file in private operations storage.

### "Port already in use"
Check which environment's ports you're using. Docker (3111) and dev (3112) use different ports.

### "Service not found"
Check that `services.yml` has an entry named exactly like the provider (`plex`, `homeassistant`, ...) with a key for the running environment or a `default:` key.

### "Connection refused in dev"
Check that `services.yml` has the correct URL for your environment. Common issue: service mapped to `localhost` but running on a different machine, or a container name used outside the Docker network.

### "Household not found"
Check that the directory name matches the pattern (`household/` for default, `household-{name}/` for others) and that it holds a readable `household.yml`.

---

## Related Files

| File | Purpose |
|------|---------|
| `__backend/src/0_system/config/index.mjs` | Singleton entry point |
| `__backend/src/0_system/config/ConfigService.mjs` | Pure accessor class |
| `__backend/src/0_system/config/configLoader.mjs` | YAML loading & merging |
| `__backend/src/0_system/config/configValidator.mjs` | Validation rules |
| `frontend/vite.config.js` | Frontend port/proxy config |
| `tests/_lib/configHelper.mjs` | Test config helper |

## Third-party assets (`media/vendor`)

Fonts, audio presets, shaders and vendor documents that are not ours to redistribute are not stored in the repo. They are listed in `__docs/assets/assets.manifest.yml` (id, target, source, sha256, licence) and installed into `<media>/vendor/` by:

```bash
npm run install:assets                       # install everything missing, verify sha256
npm run install:assets -- --check            # report missing/mismatched; exit 1, writes nothing
npm run install:assets -- --only <id> --media-dir <dir>
```

- **Production install.** The container image does not include the asset installer or `__docs/assets/assets.manifest.yml` (`.dockerignore` drops `*.yml`), so `install:assets` cannot run inside it. Run it from a repo checkout on the host against the production media mount, or stage the files straight into the volume's `media/vendor/` tree (same relative `target` paths as the manifest):

  ```bash
  npm run install:assets -- --media-dir <host path of the media volume>
  npm run install:assets -- --check --media-dir <host path of the media volume>   # verify; exit 1 if anything is missing
  ```

  Verify afterwards with `GET /vendor/<target>`; every consumer degrades quietly when a file is absent, so a silently empty `/vendor` is the failure to watch for after a volume migration.
- **`local:` entries are never fetched; the operator supplies them** (copy from the previous install, or generate), and `--check` only reports whether they are present:
  - 24 chess pieces (`chess/pieces/*.svg`): the Cburnett set from Wikimedia Commons, renamed to this repo's file scheme.
  - 5 Game Boy shader passes (`shaders/gameboy/gb-pass*.glsl`): libretro `glsl-shaders` Game Boy passes carrying local patches.
  - Scripture font (`fonts/scripture.woff2`): Goudy Scripture (CFF), origin unrecorded; supply your own.
  - DS2278 quick-reference PDF and SVG (`kitchen-relay/`): generated by `__platforms/esp32/targets/kitchen-relay/tools/gen-ds2278-reference.py` from the Zebra DS2278 programming-barcode PDF.
- `url` sources on GitHub are pinned to a commit SHA, not a branch, so an upstream edit cannot break a fresh install.
- Media dir default: `DAYSIDE_MEDIA_PATH`, else `DAYSIDE_BASE_PATH/media` (from the environment or the repo `.env`). The running backend resolves the same directory via `ConfigService.getMediaDir()`.
- Source kinds: `url` (https or file), `npm` (`<pkg>/<path>` under `node_modules`), `local` (owner-provided: never fetched, only checked).
- A hash mismatch aborts that entry only; the file is not written. Re-running is idempotent.
- The backend serves the directory at `/vendor/**` (`4_api/v1/routers/vendor.mjs`) with `Cache-Control: public, max-age=31536000, immutable`, `X-Content-Type-Options: nosniff` and a `Content-Security-Policy` that sandboxes direct navigation to scriptable files such as SVG; an absent file is a 404 so callers can fall back. The Vite dev server proxies `/vendor` to the backend.
- Household data (curriculum, course content) is not media and is not in the manifest; it lives under `data/content/`: the Plex piano curriculum at `data/content/piano/curriculum/<showRatingKey>.json` (read by `CurriculumIndex.mjs`, directory injected from `ConfigService.getDataDir()`; absent per-show file -> `piano.curriculum.unavailable` at debug once per show; unconfigured or unreadable -> warn), the Korean course under `data/content/school/learning-catalog/documents/language/korean-3-2/` (`korean-course.cli.mjs build` reads `--source-dir`, default `<base>/.../korean-3-2/full-course/lessons`), and word-package seeds at `data/content/school/seeds/<package>/` (installed with `tools/scripts/school/seed-word-package.sh`). Repo tests use synthetic fixtures (`tests/_fixtures/school/sample-course/`, `tests/_fixtures/piano/sample-curriculum.json`, `seeds/sample-vocab`).
- Noto Sans KR (`vendor/fonts/noto-sans-kr/`) is resolved by the school document renderers from the same media dir; see `__docs/reference/school/print-documents.md`.
- `npm run audit:public` fails on any tracked binary, or text file of 100 KB or more, that is not named in `tools/scripts/public-tree-allowlist.yml` (`keep`, `largeText`, or the temporary `pending` list, each pending entry tagged with the task that removes it).

### Agenda installation

Agenda is opt-in. The household app registry reads `agendas/config.yml` under the household data directory; its feature installation switch is `enabled: true`. An absent file or any other value leaves Agenda disabled and its API returns feature unavailable. The legacy `apps/agenda.yml` path is not an installation authority. Restart the server after changing the installation switch. Enabling the feature does not transfer ownership of any existing menu. The same file sets `program_jobs: true` to run the agenda's background job and `launch_runtime_dir` / `launch_retention_min_hours` for launch records; see [Household Agenda](../household/agenda.md).
