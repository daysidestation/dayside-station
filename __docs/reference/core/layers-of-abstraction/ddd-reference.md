# Domain-Driven Design Reference

> Layer-agnostic principles and patterns for Domain-Driven Design. These concepts apply across all layers of the architecture.

---

## What is DDD?

**Domain-Driven Design** is an approach to software development that:
1. Places the **domain model** at the center of the system
2. Creates a **ubiquitous language** shared by developers and domain experts
3. Separates **core business logic** from infrastructure concerns

**The goal:** Software that directly reflects how the business thinks about problems, making it easier to understand, modify, and extend.

---

## The Dependency Rule

**Dependencies always point inward toward the domain.**

```
┌─────────────────────────────────────────────────┐
│  4_api (Presentation)                           │
│  ┌─────────────────────────────────────────┐    │
│  │  3_applications (Use Cases)             │    │
│  │  ┌─────────────────────────────────┐    │    │
│  │  │  2_domains (Core Business)      │    │    │
│  │  │                                 │    │    │
│  │  │    Entities, Value Objects,     │    │    │
│  │  │    Domain Services, Rules       │    │    │
│  │  │                                 │    │    │
│  │  └─────────────────────────────────┘    │    │
│  │                 ↑                       │    │
│  │  1_adapters (Infrastructure)            │    │
│  └─────────────────────────────────────────┘    │
└─────────────────────────────────────────────────┘
```

| Layer | May import at runtime | Must not import at runtime |
|-------|-----------------------|--------------------------------|
| `5_composition` | Any layer, solely to wire dependencies | Business logic or HTTP behavior |
| `4_api` | API/shared HTTP utilities and injected dependencies | Applications, domains, adapters, rendering, configuration internals, Node I/O |
| `3_applications` | Domains, application-owned ports, pure system utilities | Adapters, API, rendering, configuration internals, Node I/O |
| `2_domains` | Lower domain levels and the documented pure shared-kernel utilities | Everything else, including clocks and persistence |
| `1_adapters` | Domains, application-owned port contracts, system utilities | API, rendering, peer adapters, configuration singletons |
| `1_rendering` | Domains and pure system utilities | API, applications, adapters |
| `0_system` | External packages and other system code | All higher numbered layers (except the documented domain shared-kernel utility exception) |

`5_composition` is the only sanctioned cross-layer zone. A route receives an
already-wired use case or port; it does not import or construct it. These rules
are authoritative where older examples in this reference use broader imports.

`npm run audit:layers` checks this table and fails on any rule above its baseline in `tools/scripts/audit-baseline.json`.
A count can stay level while a new site replaces an old one, so every commit also lists the sites it added and removed.
For a branch, run `npm run audit:layers -- --site-diff=origin/main`.

`apps-no-api`, `adapters-no-api` and `rendering-no-api` reject dependencies on
HTTP handlers from those layers. This includes static re-exports through a mixed
public entry. Import the service or port where it is allowed. Wire the router in
composition. Keep the public entry’s layer in [the entry policy](../../../../tools/scripts/owner-entry-policy.mjs)
aligned with what it assembles. A computed module name still requires review.

**The inner layers are stable; the outer layers are volatile.**

### Filesystem Access

**`0_system/utils/FileIO.mjs` is the only module authorized to import `node:fs`,
with five named exceptions that hold a file handle or stream a request/response
helper cannot express:** `utils/exclusiveFileLock.mjs`, `http/streamFile.mjs` and
the three log transports (`logging/transports/file.mjs`, `sessionFile.mjs`,
`sessionEventsFile.mjs`). The list is `ALLOWED_FS_MODULES` in
`tools/scripts/audit-direct-fs-imports.mjs`; the rest of `0_system` is scanned like any
other layer. Every other layer — adapters included — reaches the filesystem
exclusively through FileIO's exported helpers. There is no exception for "just one read."

Owner CLIs (`__app_modules/*/*/cli/`, `__capabilities/*/cli/`) operate on the live
data tree and are held to the same rule. CLIs that predate the gate are frozen in
`tools/scripts/audit-direct-fs-cli-baseline.json`: a listed file may keep its import,
nothing new may join the list, and a listed file that no longer imports `fs` must
be removed from it. `services/` and `scripts/` are standalone programs and are
not scanned.

The gateway exists so that path containment, `EACCES` diagnostics, atomic
staging-and-rename, and the distinction between *missing* and *unreadable* are
decided in one place instead of re-improvised per adapter.

Enforced by `npm run audit:layers` (`adapters-no-direct-fs`, `apps-no-fs`,
`apps-no-fileio`, `api-no-fileio`, `api-no-node-infrastructure`,
`composition-no-fileio`, `composition-no-direct-runtime-io`) and by a
pre-commit gate that rejects the import outright.

Both static gates also traverse `__app_modules/<category>/<owner>/server/` and
`__capabilities/<owner>/server/`, applying the same layer rules to `domain`,
`application`, `adapters`, `api`, `rendering`, and `composition`. The staged
commands read Git index bytes. Destination adapters and composition have no
direct-filesystem exemption; only the existing system root is allowed.
The filesystem gate also checks owner server entries such as `public.mjs`.
`__capabilities/location/server` is a worked example: vendor names (the
GeoPulse store) appear only under `adapters/geopulse/`, a test fails if they
reach `domain/`, `application/` or `api/`, the router receives its use cases
from `composition.mjs`, and Life reads location history through the
`ReadLocationHistory` contract exported from `public.mjs`.
The same idea is a repository-wide ratchet, `inner-layers-vendor-neutral`, in
`npm run audit:layers`. A file under `domain/`, `application/` or `api/`
(owner servers and the numbered backend layers) that contains a vendor name
counts once; the count may fall and may not rise. Comments count. The word
list and the allowlist are in `tools/scripts/vendor-names.mjs`. An allowlist
entry excuses one word under one path and states why the name is ours.
`npm run audit:layers -- --list=inner-layers-vendor-neutral` prints each file
with the names found. After cleaning a file, run `--update` and commit the
lower baseline.
Document why a single-implementation port needs only one adapter and test the real implementation. A port that is meant to take more
than one outside service has a contract: a map of rule name to check, in a
`tests/<Port>.contract.mjs` file beside the port, run against every adapter by
`describePortContract` (`tests/_lib/portContract.mjs`). It fails unless the
labels stand for at least two different adapter classes, one in memory
(`InMemory...`) and one not. The same class under two labels counts once.
Application tests use the in-memory adapter in place of hand-made fakes. `brokenRules` turns the same rules on a
deliberately wrong adapter. Ports with a contract today:

| Port | Owner | Adapters under the contract |
|---|---|---|
| `INoteRepository` | Notes | files, Joplin Data API, in memory (with and without notebooks) |
| `IProductLookup` | Health | Open Food Facts, Nutritionix, in memory |
| `IHealthObservationSource` | Health | Strava lifelog, watch lifelog, in memory |
| `IFinanceProvider` | Finance | Buxfer, YNAB, in memory |
| `IJournalEntryRepository` | Journalist | stored journal, in memory |
| `IActivityProvider` | Instruct | manual, in memory |
| `IResultReceipts` | Instruct | native reconciliation, in memory |

Legacy waivers tied to physical paths (including API `utils/internalError` and
admin storage paths) are not automatically granted at new owner paths. This
stricter destination behavior is intentional pending explicit review of each
exemption migration.
Public entry graphs, browser tooling and build inclusion require separate
certification before relocating product source.
The Vitest regression gate also inventories `__app_modules/` and `__capabilities/`.
`node tools/scripts/gate-vitest.mjs --list` emits a sorted JSON array using the gate's
actual ownership policy without launching tests or changing reports/baselines;
`--list` takes precedence over `--update`. This inventory does not certify
execution, resolver behavior, or build inclusion.
The SCSS gate discovers imported stylesheet entries in `frontend/src` and
owner `browser/` directories under `__app_modules/` and `__capabilities/`. It compiles
entries once with their Sass partials, without evaluating JavaScript; server
sources and symlinks are excluded. Existing cache exclusions remain; vendor
exclusion applies only to destination browsers, preserving legacy frontend
discovery. Missing roots
are allowed; other directory-read failures are surfaced.
The static ESM link gate also checks owner `server/` files in both destination
roots, including public entries and `.mjs`/`.js`/`.cjs` files. Working-tree and
staged modes retain root versus backend package-import alias scope; staged
checks read indexed source and manifests. Destination browser, vendor/cache,
and symlink entries are excluded. This checks existing local link contracts
without evaluating source; native package/build certification remains separate.

Using the gateway is necessary but not sufficient — `3_applications`, `4_api`
and `5_composition` may not import FileIO *at all*. They must not touch storage
even through it; a named adapter owns that mechanic and is injected. In
practice the callers are `1_adapters` and `0_system`. (`1_rendering` is not
barred by a rule today, but it reaches the filesystem through injected
dependencies rather than importing FileIO directly.)

**Picking the right helper matters as much as using the module.** The common
failure is reaching for a forgiving reader in a place that needs a strict one:

| Need | Use | Not |
|------|-----|-----|
| Read text where unreadable must not be mistaken for absent | `readTextFromPath` | `readFile` (returns `null`, masks every error) |
| Read text where absent and unreadable both mean "nothing" | `readFile` | — |
| Replace a file so readers never observe a partial write | `saveYaml`, `saveYamlToPath`, `writeFile`, `writeFileAtomic`, `saveYamlToPathAtomic`, `writeBinaryAtomic` (all stage beside the target and rename; the first three keep an existing file's mode) | — |
| Read YAML where a missing file means "empty" but unreadable or corrupt must not | `loadYaml` (throws on `EACCES` and on malformed YAML) | `loadYamlSafe` for ledgers, wallets, anything that is later rewritten |
| Read a YAML document that will be amended and written back | `loadYamlForUpdate(path, isValid)` (only a verified absence is "nothing yet"; unreadable, malformed, empty or wrong-shaped throws) | `loadYamlSafe`, or `loadYaml(path) \|\| {}` |
| Replace a file whose content could not be used | `keepUnreadableCopy` first (keeps the bytes as `<file>.unreadable-<hash>`), then an atomic write | writing over it |
| Read YAML where malformed content may be treated as absent (caches, optional config) | `loadYamlSafe` (null for missing or malformed; still throws when unreadable) | — |
| Create only if absent, preserving `EEXIST` | `writeFileExclusive` | `writeFile` |
| Read a small owner-only control file that must not be a link, shared or swapped mid-read | `readOwnedPrivateFile` | `readFile` |

A ledger read with `readFile` turns a permissions failure into silent data loss, and
a ledger read with `loadYamlSafe` turns a corrupt file into an empty one that the
next append then overwrites. `resolveYamlPath` and `loadYaml` treat only
`ENOENT`/`ENOTDIR` as absent; anything else throws.

**Before a read-modify-write.** One file often holds many records, so amending one rewrites them all. Check the shape
of the whole document before changing it, build a new document instead of editing a cached one, and let a refused read
fail the save. Choose per store what an unusable file does: refuse the write (approvals, School plans, finance notes),
or keep the bytes aside and go on (relay day logs, Device Mixes).

**When one change is two writes,** a failure can fall between them. Give the change an identity both files carry, so a
retry or the next read can tell that the second write is missing and finish it. School plan history and vehicle trips
work this way. In SQLite, use one transaction.

---

## Strategic Design

### Bounded Contexts

A **bounded context** is a boundary within which a particular model applies. The same word can mean different things in different contexts.

| Term | In Fitness Context | In Nutrition Context | In Finance Context |
|------|-------------------|---------------------|-------------------|
| Session | A workout period | N/A | N/A |
| Log | Session recording | Food diary entry | Transaction record |
| Goal | Heart rate target | Calorie target | Budget target |
| Item | Workout activity | Food item | Line item |

**Rule:** Don't force a single model to cover multiple contexts. Let each context have its own vocabulary.

### Context Mapping

When bounded contexts need to communicate, define explicit relationships:

| Pattern | Description | Example |
|---------|-------------|---------|
| **Shared Kernel** | Contexts share a small common model | `core` domain used by all |
| **Customer-Supplier** | Upstream context provides what downstream needs | `fitness` provides data to `lifelog` |
| **Anti-Corruption Layer** | Translate between incompatible models | Adapters transforming external API responses |
| **Published Language** | Well-documented interchange format | API response schemas |

### Domain Hierarchy

**Rule:** Import DOWN only. Level 3 can use Level 2, but Level 2 cannot use Level 3. One folder in `2_domains/` cannot use another on its own level. A folder without a level fails the audit.

The table below gives every domain folder in `2_domains/` a level (Decision D6). It covers the legacy `2_domains/` tree only; domains that live under an owner (`__capabilities/<owner>/server/domain/`, such as location) are bounded by their owner and are not listed here. Most names in it are historical: their code has moved to an owner, and the row keeps the level that moved domain is held to. The folders still in `2_domains/` are `access`, `barcode`, `common`, `content`, `core`, `cost`, `devices`, `entropy`, `finance`, `journaling`, `messaging`, `midi`, `notification`, `scan`, `scheduling` and `shutdown`. `content` is Level 1 (shared), which legalizes `fitness → content` and `barcode → content`. Every new domain must be added to this table in the same change that creates it.

| Level | Domain folders |
|-------|----------------|
| **0 — Foundation** | `core` |
| **1 — Shared** | `access`, `content`, `common`, `messaging`, `notification`, `scheduling`, `entropy`, `state-gates` |
| **2 — Features** | `ambient`, `art`, `automotive`, `barcode`, `camera`, `concierge`, `content-filter`, `cost`, `devices`, `donow`, `economy`, `exercise`, `feed`, `finance`, `fitness`, `gaming`, `gratitude`, `home-automation`, `journaling`, `lifeplan`, `livestream`, `measures`, `media`, `midi`, `nutrition`, `piano`, `pianoaudio`, `playback-hub`, `scan`, `school`, `shutdown`, `trigger` |
| **3 — Aggregators** | `health`, `journalist`, `lifelog`, `weekly-review` |

### Owner entry roles

Code in one owner reaches another only through the entries listed in
[`owner-entry-policy.mjs`](../../../../tools/scripts/owner-entry-policy.mjs). Each entry has a role, and the layer audit
treats an import of that entry as an import of that layer.

| Role | The entry exposes |
|---|---|
| `domain` | Values and rules without I/O |
| `application` | Use cases, ports and projections |
| `adapters` | A concrete adapter that another owner extends or reuses |
| `rendering` | A renderer |
| `api` | A router or a request parser |
| `composition` | Factories that build and wire the owner |
| `cli` | A command |
| none (`null`) | Browser, portable and tool code, outside the server layers |

The layer table under [The Dependency Rule](#the-dependency-rule) decides who may import each role.

---

## Tactical Design

### Building Blocks

| Building Block | Purpose | Identity | Mutability | Location |
|----------------|---------|----------|------------|----------|
| **Entity** | Objects with identity that persists over time | Has unique ID | Controlled mutation | `domain/entities/` |
| **Value Object** | Objects defined by their attributes, not identity | No ID, identified by value | Immutable | `domain/value-objects/` |
| **Aggregate** | Cluster of entities/value objects with a root | Root has ID | Root controls mutation | `domain/entities/` |
| **Domain Service** | Stateless operations across multiple entities | N/A | N/A | `domain/services/` |
| **Domain Event** | Something that happened in the domain | Names what happened and when | Immutable | `domain/events/` |
| **Repository** | Abstraction for entity persistence | N/A | N/A | Port in `application/ports/`, store in `adapters/` |
| **Factory** | Complex object creation | N/A | N/A | Entity static methods |

The folders are those of an owner's `server/` directory. The shared folders `2_domains/<domain>/`, `3_applications/<app>/`
and `1_adapters/<family>/` have the same shape.

### Entities

Entities have **identity** - two entities with identical attributes are still different if they have different IDs.

The agenda's `Occurrence` (`__app_modules/household/agenda/server/domain/entities/Occurrence.mjs`), shortened:

```javascript
export class Occurrence {
  #id;
  #status;
  #closed;
  #held;

  // Reads expose state. Nothing outside can assign it.
  get status() { return this.#status; }
  get isClosed() { return this.#closed !== null; }

  // The entity owns the rule for its own change of state.
  close(outcome, { at, on, snapshot = null } = {}) {
    if ((this.#status === 'skipped') !== (outcome === 'skipped')) {
      throw new ValidationError(`A ${this.#status} meeting cannot close as ${outcome}`, { code: 'invalid_close' });
    }
    this.#closed = { at, on };
    this.#status = outcome;
    this.#held = outcome === 'held' ? snapshot : null;
  }

  // Factories say why an instance exists.
  static planned(id) { return new Occurrence({ id, origin: 'recurring' }); }
  static fromPlain(plain, { version = 0 } = {}) { /* checked rebuild from the plain form */ }
}
```

**Key principles:**
- Protect invariants through controlled mutation (methods, not direct property access)
- Factory methods for creation, constructors for reconstitution
- Rich behavior, not anemic data bags

### Value Objects

Value objects have **no identity** - they are defined entirely by their attributes.

`GeoFix` (`__app_modules/household/auto/server/domain/value-objects/GeoFix.mjs`), shortened:

```javascript
export class GeoFix {
  #lat;
  #lon;

  constructor({ lat, lon }) {
    if (Math.abs(lat) > 90 || Math.abs(lon) > 180) {
      throw new ValidationError('GeoFix out of range', { code: 'FIX_OUT_OF_RANGE', field: 'lat,lon' });
    }
    this.#lat = lat;
    this.#lon = lon;
    Object.freeze(this);
  }

  get lat() { return this.#lat; }
  get lon() { return this.#lon; }

  distanceKmTo(other) { /* great-circle distance */ }

  // Equality by value
  equals(other) { return other instanceof GeoFix && other.lat === this.#lat && other.lon === this.#lon; }
}
```

**Key principles:**
- Immutable (use `Object.freeze(this)`)
- Operations return new instances
- Equality based on attribute values
- Self-validating

**When to use value objects:**
- Measurements (`GeoFix`, `OdometerReading`)
- Identifiers (`ConversationId`, `SessionId`, `OccurrenceId`)
- Dates (`LocalDate`)
- Named sets of values (`ZoneName`, `MessageType`)

### Aggregates

An **aggregate** is a cluster of entities and value objects treated as a unit. The **aggregate root** is the entry point.

```
Occurrence (aggregate root)
├── id: OccurrenceId
├── itemChanges: Map of ItemChange
├── oneOffItems: OneOffItem[]
├── presence: { away, added }
└── held: HeldRecord | null      (what the meeting showed, frozen when it closes)
```

**Aggregate rules:**

| Rule | Rationale |
|------|-----------|
| Reference aggregates by ID only | Prevents tight coupling between aggregates |
| Modify only through root | Root enforces invariants |
| Delete cascades to children | Children don't exist without root |
| One aggregate per transaction | Keeps transactions small |

```javascript
// GOOD - reference by ID
class Session {
  addParticipant(participantId) { ... }
}

// BAD - holds reference to other aggregate
class Session {
  addParticipant(participant: User) { ... }
}
```

### Domain Services

**Domain services** contain logic that doesn't naturally fit in an entity or value object.

`ZoneService` (`__app_modules/wellness/fitness/server/domain/services/ZoneService.mjs`), shortened:

```javascript
export class ZoneService {
  constructor({ zoneConfig = null } = {}) { this.zoneConfig = zoneConfig; }

  /** The zone of one heart rate. */
  resolveZone(hr, thresholds = null) {
    return resolveZone(hr, thresholds || this.zoneConfig || this.getDefaultThresholds());
  }

  /** The highest zone among all participants. */
  getGroupZone(heartRates, thresholds = null) { /* logic that spans several people */ }
}
```

**When to use domain services:**
- Logic spans multiple entities
- Logic doesn't belong to any single entity
- Stateless operations (no instance state)

**Domain service rules:**
- No state that changes between calls. Settings may arrive in the constructor
- Pure business logic - no I/O, no infrastructure
- Named with domain vocabulary

### Domain Events

**Domain events** capture something that happened in the domain.

`OccurrenceHeld` (`__app_modules/household/agenda/server/domain/events/OccurrenceHeld.mjs`):

```javascript
export const OCCURRENCE_HELD = 'OccurrenceHeld';

export function occurrenceHeld(occurrence) {
  return Object.freeze({
    type: OCCURRENCE_HELD,
    occurrenceId: occurrence.id.toString(),
    heldAt: occurrence.held.heldAt.toISOString(),
    heldOn: occurrence.held.heldOn.toString(),
    heldLate: occurrence.held.heldLate,
  });
}
```

State Gates keeps its events in one file, `__capabilities/state-gates/server/domain/events/GateEvents.mjs`.

**Event rules:**
- Immutable (past cannot change)
- Named in past tense (`OccurrenceHeld`)
- Contains all data needed to understand what happened
- No behavior, only data
- Published by a use case through an owner's port, such as `IAgendaEventPublisher` or `IStateGatesEventPublisher`

---

## Ports and Adapters (Hexagonal Architecture)

**Ports** define what the application needs. **Adapters** implement how.

```
                    ┌─────────────────────┐
                    │   Application       │
                    │                     │
   ┌────────────────┤  Uses: Ports        ├────────────────┐
   │                │  (abstract needs)   │                │
   │                └─────────────────────┘                │
   │                          │                            │
   │                          │                            │
   ▼                          ▼                            ▼
┌──────────┐           ┌──────────┐               ┌──────────┐
│ Telegram │           │  OpenAI  │               │   YAML   │
│ Adapter  │           │ Adapter  │               │  Store   │
└──────────┘           └──────────┘               └──────────┘
```

### Port Interface Pattern

```javascript
// 3_applications/common/ports/IMessagingGateway.mjs (shortened)

export class IMessagingGateway {
  async sendMessage(_chatId, _text, _options = {}) {
    throw new Error('IMessagingGateway.sendMessage not implemented');
  }

  async updateMessage(_chatId, _messageId, _updates) {
    throw new Error('IMessagingGateway.updateMessage not implemented');
  }
}

export function isMessagingGateway(obj) { /* checks the required methods */ }
```

An adapter for a class port extends it. Some owners write a port as a typedef and a check function instead, such as the
agenda's `IOccurrenceRepository` with `isOccurrenceRepository`; the use case then checks its dependencies when it is built.

### Adapter Implementation Pattern

```javascript
// 1_adapters/messaging/TelegramAdapter.mjs (shortened)

import { IMessagingGateway } from '#apps/common/ports/IMessagingGateway.mjs';

export class TelegramAdapter extends IMessagingGateway {
  constructor({ token, httpClient, transcriptionService, logger }) {
    super();
    if (!token) throw new InfrastructureError('Telegram bot token is required', { code: 'MISSING_CONFIG', field: 'token' });
    this.token = token;
    this.httpClient = httpClient;
    this.logger = logger || console;
  }

  async sendMessage(chatId, text, options = {}) {
    // Builds the Telegram payload, then callApi('sendMessage', params)
  }
}
```

### Port Naming Conventions

| Port Type | Naming | Example |
|-----------|--------|---------|
| Gateway (outbound) | `I{Noun}Gateway` | `IAIGateway`, `IMessagingGateway` |
| Persistence | `I{Entity}Repository` or `I{Entity}Datastore` | `IOccurrenceRepository`, `INoteRepository`, `ISessionDatastore`, `IFoodLogDatastore` |
| Service (external) | `I{Noun}Service` | `ITranscriptionService` |

### Port Location

| Folder | Contains |
|-------|----------|
| `<owner>/server/application/ports/` | Ports of one owner |
| `3_applications/*/ports/` | Ports of shared applications. `3_applications/common/ports/` holds those many owners use |
| `<owner>/server/adapters/`, `1_adapters/*/` | Adapter implementations |

### Optional Provider Capabilities

Some behaviour only makes sense for a subset of providers. Capability probing
stays inside an infrastructure anti-corruption adapter; application services
call a semantic port and never receive the concrete provider object. For the
content system, `RegistryContentCatalogGateway` owns optional source-method
checks and exposes operations such as `resolvePlayables`, `progressNamespace`,
and `findAlternates`. Unsupported operations return the port's documented null
or result variant.

Content-source implementations currently expose these optional hooks to that
gateway:

| Method | Implemented by | Purpose |
|--------|----------------|---------|
| `getCapabilities(item)` | adapters with domain-specific rules | Overrides the info router's generic derivation |
| `resolveFilePath(localId)` | `FileAdapter`, `FilesystemCanvasAdapter` | Local id → absolute path |
| `localIdForFilePath(absPath)` | `FileAdapter`, `FilesystemCanvasAdapter` | Absolute path → local id |

The last two exist because filesystem-backed sources are rooted at overlapping
directories — the canvas root defaults to `<media>/img/art`, inside the `files`
root — so the same file carries different ids and different capabilities.
The gateway pairs them up so the admin can offer a working id when a list row's
action and its source's capabilities disagree. Remote and app sources implement
neither and are skipped. Absolute paths never cross the adapter boundary.

Both path methods must reject paths outside their own root, and must compare with
the separator appended (`base + path.sep`) so a sibling directory sharing the
prefix doesn't match.

---

## Code Reached From Outside the Household

These rules apply to anything a guest, a peer household or a relay can reach. The [guest architecture](../../sharing/guest-architecture.md) explains them.

- **The station decides.** A gateway carries messages. It never holds policy, and no domain or application code depends on which gateway carries them.
- **Name operations, never addresses.** An outside message selects a registered operation. It cannot supply a URL, path, topic or handler name.
- **The owner of the data registers the operation**, with its permission, input check and output projection. Registering grants nothing.
- **Shared capabilities import no app.** Composition connects an app's operations to Sharing and Connectivity.
- **Provider code stays in adapters.** Provider names, types and branches do not appear in domains, use cases, policy or guest pages.
- **Guest pages are a separate build.** They import portable contracts only.

---

## Repository Pattern

**Repositories** abstract persistence. The domain thinks in entities; the adapter handles storage.

### Repository Interface

```javascript
// __app_modules/wellness/health/server/application/nutrition/ports/IFoodLogDatastore.mjs (shortened)

export class IFoodLogDatastore {
  async save(nutriLog) { throw new Error('IFoodLogDatastore.save must be implemented'); }
  async findById(userId, id) { throw new Error('IFoodLogDatastore.findById must be implemented'); }
  async findByDate(userId, date) { throw new Error('IFoodLogDatastore.findByDate must be implemented'); }
}
```

### Repository Implementation

```javascript
// __app_modules/wellness/health/server/adapters/persistence/yaml/YamlFoodLogDatastore.mjs (shortened)

function dehydrateNutriLog(log) {
  return { /* the stored shape, field by field */ };
}

export class YamlFoodLogDatastore extends IFoodLogDatastore {
  #timezone;

  // The adapter owns both directions. The entity does not know the file shape.
  #hydrate(userId, stored) { return NutriLog.from(stored, this.#timezone); }

  async save(nutriLog) { /* writes dehydrateNutriLog(nutriLog) */ }
  async findById(userId, id) { /* reads the record, returns #hydrate(...) or null */ }
}
```

### Repository Rules

| Rule | Rationale |
|------|-----------|
| Returns domain entities, not raw data | Domain layer works with entities |
| Handles serialization internally | Domain doesn't know storage format |
| One repository per aggregate root | Aggregates are persistence units |
| Query methods return entities or collections | Never return storage primitives |

---

## Use Case Pattern

**Use cases** orchestrate domain logic to accomplish application-specific goals.

`CloseDueOccurrences` (`__app_modules/household/agenda/server/application/usecases/CloseDueOccurrences.mjs`), cut down to
its steps:

```javascript
export class CloseDueOccurrences {
  constructor({ schedule, occurrences, clock, events = null, logger = console /* and more ports */ }) {
    if (!isOccurrenceRepository(occurrences) || !isClock(clock)) throw new Error('CloseDueOccurrences dependencies required');
    Object.assign(this, { schedule, occurrences, clock, events, logger });
  }

  async closeDue({ householdId, seriesId }) {
    const now = this.clock();                                    // 1. Time comes from a port
    const open = await this.occurrences.listOpen({ householdId, seriesId }); // 2. Load the aggregates
    for (const occurrence of open /* those that are due */) {
      const outcome = occurrence.outcomeAtClose();               // 3. The domain decides
      occurrence.close(outcome, { at: now, on, snapshot });
      await this.occurrences.save({ householdId, occurrence, expectedVersion: occurrence.version }); // 4. One save per aggregate
      this.logger.info?.('agenda.occurrence.closed', { seriesId, outcome });
      if (outcome === 'held') await this.publish(occurrenceHeld(occurrence)); // 5. Tell others after the save
    }
  }
}
```

### Use Case Rules

| Rule | Rationale |
|------|-----------|
| Single responsibility | One use case = one business operation |
| Receives abstract dependencies | No concrete adapters |
| Coordinates, doesn't implement | Domain logic lives in domain |
| Returns entities or a named result | An expected answer is [returned by name](./patterns-and-antipatterns.md#6-outcomes-are-returned-faults-are-thrown) |

---

## Error Classification

| Error Type | Meaning | Layer | Example |
|------------|---------|-------|---------|
| `ValidationError` | Input doesn't meet requirements | Domain | Invalid duration, missing required field |
| `DomainInvariantError` | Business rule would be violated | Domain | Can't complete inactive session |
| `EntityNotFoundError` | Referenced entity doesn't exist | Domain/App | Session not found |
| `InfrastructureError` | External system failure | Adapter | Database connection failed |
| `ApplicationError` | Use case precondition failed | Application | User not authorized |

### Error Structure

```javascript
class ValidationError extends Error {
  constructor(message, { code, field, value } = {}) {
    super(message);
    this.name = 'ValidationError';
    this.code = code;     // 'INVALID_DURATION'
    this.field = field;   // 'duration'
    this.value = value;   // -5
  }
}
```

An expected miss can return a named outcome. When an existing repository throws `EntityNotFoundError`, the use case may translate that specific miss into the expected outcome. A failed read must propagate as a fault so the HTTP boundary can report the failure accurately.

### Error Handling by Layer

| Layer | Throws | Catches |
|-------|--------|---------|
| Domain | `ValidationError`, `DomainInvariantError` | Nothing (pure) |
| Adapter | `InfrastructureError` | Vendor-specific errors → wraps |
| Application | `ApplicationError`, `EntityNotFoundError` | Domain errors → decides handling |
| API | HTTP errors | All errors → maps to responses |

---

## Ubiquitous Language

**Use domain vocabulary everywhere** - in code, comments, logs, API responses, and conversations.

| Instead of | Use | Why |
|------------|-----|-----|
| `user` | `participant` (in fitness) | Domain term |
| `record` | `session`, `entry`, `log` | Specific to context |
| `item` | `activity`, `food`, `transaction` | Context-specific |
| `data` | `timeline`, `series`, `snapshot` | Meaningful |
| `object` | Entity or value object name | Precise |
| `thing` | Never | Meaningless |

### In Code

```javascript
// BAD
const data = await getData(id);
if (data.status === 'done') { ... }

// GOOD
const session = await sessionDatastore.findById(sessionId, householdId);
if (session.isCompleted()) { ... }
```

### In Logs

```javascript
// BAD
logger.info('processed item', { id: x.id });

// GOOD
logger.info('session.completed', { sessionId: session.id, duration: session.getDurationMs() });
```

### In Comments

```javascript
// BAD
// Check if the thing is finished

// GOOD
// A session can only be completed if it's currently active
```

---

## Testing by Layer

| Layer | Test Type | What to Test | Dependencies |
|-------|-----------|--------------|--------------|
| Domain | Unit | Entity behavior, invariants, value objects | None (pure) |
| Domain Service | Unit | Cross-entity logic | Domain entities only |
| Application | Integration | Use case orchestration | In-memory adapters and a fixed clock |
| Adapter | Integration | External system interaction | Real or mock externals |
| API | E2E | Request/response cycle | Full stack or mocks |

### Domain Testing (Pure)

```javascript
it('refuses to close a skipped meeting as held', () => {
  const occurrence = Occurrence.planned(OccurrenceId.of('family-night', '2026-06-01'));
  occurrence.skip();
  expect(() => occurrence.close('held', { at: new Date(), on: '2026-06-01' })).toThrow(ValidationError);
});
```

### Use Case Testing

Build the use case with in-memory adapters and a fixed clock, call `execute`, then check the result and what was stored.
`__app_modules/household/agenda/server/application/usecases/CloseDueOccurrences.test.mjs` is an example.

---

## Quick Reference

### Layer Responsibilities

| Layer | Responsibility | Contains |
|-------|---------------|----------|
| `0_system` | Runtime plumbing | Config, logging, scheduling, HTTP helpers, utils, and `utils/FileIO.mjs` — the sole filesystem gateway ([rules](#filesystem-access)) |
| `1_adapters` | External integrations | Repositories, gateways, API clients |
| `1_rendering` | Server-side presentation | Thermal receipts, PDF output, canvas layout |
| `2_domains` | Pure business logic | Entities, value objects, domain services |
| `3_applications` | Use case orchestration | Use cases, containers, ports |
| `4_api` | HTTP presentation | Routes, handlers, middleware |
| `5_composition` | Wiring | Factories that build and connect the other layers |

### File Locations

New code goes to its owner. The numbered layers hold what several owners share.

| Artifact | In an owner's `server/` | Shared |
|----------|----------|----------|
| Entity | `domain/entities/{Entity}.mjs` | `2_domains/{domain}/entities/` |
| Value Object | `domain/value-objects/{ValueObject}.mjs` | `2_domains/{domain}/value-objects/` |
| Domain Service | `domain/services/{Service}Service.mjs` | `2_domains/{domain}/services/` |
| Port | `application/ports/I{Name}.mjs` | `3_applications/{app}/ports/` |
| Use Case | `application/usecases/{Verb}{Noun}.mjs` | `3_applications/{app}/usecases/` |
| Container | `application/{App}Container.mjs` | `3_applications/{app}/` |
| Adapter | `adapters/{Name}Adapter.mjs` | `1_adapters/{family}/` |
| Datastore | `adapters/persistence/{Format}{Entity}Datastore.mjs` | `1_adapters/{family}/` |
| Renderer | `rendering/{Output}Renderer.mjs` | `1_rendering/` |
| Router | `api/{domain}.mjs` | `4_api/v1/routers/` |
| Wiring | `composition/` | `5_composition/` |

An owner is a folder `__app_modules/<category>/<app>/` or `__capabilities/<capability>/`. The
[contributor map](../project-layout.md) lists them.

### Decision Tree

```
Is this logic specific to DaysideStation?
├── No → 2_domains (universal truth)
└── Yes → 3_applications (application-specific)

Does this touch external systems?
├── Yes → 1_adapters (implementation)
└── No → Is it orchestration?
         ├── Yes → 3_applications
         └── No → 2_domains

Does this handle HTTP?
├── Yes → 4_api
└── No → (check above)
```

---

## Related Documentation

- [Patterns and Anti-Patterns](./patterns-and-antipatterns.md): faults that pass every import check
- [Domain Layer Guidelines](./domain-layer-guidelines.md)
- [Application Layer Guidelines](./application-layer-guidelines.md)
- [System Layer Guidelines](./system-layer-guidelines.md)
- [API Layer Guidelines](./api-layer-guidelines.md)
- [Rendering Layer Guidelines](./rendering-layer-guidelines.md)
- [Adapter Layer Guidelines](../adapter-layer-guidelines.md)
