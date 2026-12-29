# Domain Layer Guidelines

> Guidelines for the pure business logic layer: `server/domain/` of each owner (`__app_modules/<category>/<app>/`, `__capabilities/<capability>/`), and `__backend/src/2_domains/` for domains that several owners share.

---

## Core Principle

**The domain layer contains timeless business logic that would be true in ANY application using these concepts.**

The Abstraction Test: If your domain logic would work identically in a completely different application (a competitor's fitness app, a different nutrition tracker), it belongs in the domain layer. If it's specific to how DaysideStation uses these concepts, it belongs in the application layer.

| Layer | Contains | Example |
|-------|----------|---------|
| **Domain** | Universal truths, formulas, validations | Pace = distance / time. A zone has min/max bounds. |
| **Application** | How THIS app uses domain concepts | "Send morning debrief with grade-adjusted pace via messaging gateway" |

**What the domain layer does NOT know:**
- How entities are persisted (JSON, YAML, SQLite)
- How a stored record is laid out
- What external services exist (Telegram, Plex, OpenAI)
- What this application's use cases are
- What time it is (`Date.now()`, `new Date()`)

---

## Entities vs Value Objects

**Entities** have identity - two sessions with the same data are still different sessions.

**Value Objects** have no identity - two positions with the same latitude and longitude are interchangeable.

| Aspect | Entity | Value Object |
|--------|--------|--------------|
| Identity | Has unique ID | Identified by value |
| Mutability | Controlled mutation via methods | Always immutable |
| Examples | `Session`, `NutriLog`, `Occurrence`, `Series` | `SessionId`, `ConversationId`, `LocalDate`, `GeoFix`, `OdometerReading` |

### Value Object Pattern

`GeoFix` (`__app_modules/household/auto/server/domain/value-objects/GeoFix.mjs`) checks its input, freezes itself and
compares by value. The [DDD reference](./ddd-reference.md#value-objects) shows it.

### Entity Pattern

`NutriLog` (`__app_modules/wellness/health/server/domain/nutrition/entities/NutriLog.mjs`), shortened:

```javascript
export class NutriLog {
  #id;
  #status;

  // A change of state is a method that keeps the rules. This entity returns a changed copy.
  accept(timestamp) {
    if (!this.isPending) throw new ValidationError(`Cannot accept log with status: ${this.#status}`);
    return new NutriLog({ ...this.#state(), status: 'accepted', acceptedAt: this.#formatTimestamp(timestamp) });
  }

  // A new log. The id and the time come from the caller.
  static create({ id, timestamp, userId, items }) { /* checks both, status 'pending' */ }

  // A stored log, rebuilt.
  static from(obj, timezone) { /* ... */ }
}
```

`Occurrence` in the [DDD reference](./ddd-reference.md#entities) changes in place instead. Either is fine. Assigning a field
from outside is not.

---

## Domain Services

**When logic belongs in an entity vs a service:**

| Question | If Yes → | Example |
|----------|----------|---------|
| Operates on THIS instance only? | Entity | `session.end(endTime)`, `occurrence.close(outcome, facts)` |
| Spans multiple instances? | Service | `zoneService.getGroupZone(heartRates)` |
| Needs data the entity doesn't have? | Service | `AgendaCalendar.due({ recurrence, stored, now })` |
| Complex factory logic? | Service | A function that builds the aggregate from several parts |

### Domain Service Pattern

```javascript
// __app_modules/wellness/fitness/server/domain/services/ZoneService.mjs (shortened)
export class ZoneService {
  constructor({ zoneConfig = null } = {}) { this.zoneConfig = zoneConfig; }

  resolveZone(hr, thresholds = null) { /* the zone of one heart rate */ }

  getGroupZone(heartRates, thresholds = null) { /* the highest zone among all participants */ }
}
```

### Key Rules

- Domain services keep **no state between calls** - settings may arrive in the constructor
- Domain services receive **entities as parameters** - they don't fetch data themselves
- Domain services contain **timeless logic** - the same formulas/rules any app would use
- If a service method takes one entity and only operates on it, the logic belongs in the entity

### Smell Test

```javascript
// BAD - service doing entity's job
agendaService.closeOccurrence(occurrence, 'held');

// GOOD - entity owns its state
occurrence.close('held', { at, on, snapshot });
```

---

## Error Handling

**Three shared error types, from `#domains/core/errors/index.mjs`, cover most domain errors:**

| Error Type | Meaning | When to Use |
|------------|---------|-------------|
| `ValidationError` | Input doesn't meet requirements | Bad data coming IN to entity/service |
| `DomainInvariantError` | Business rule would be violated | Operation would break domain rules |
| `EntityNotFoundError` | Referenced entity doesn't exist | Lookup failed within domain logic |

### Error Structure

```javascript
new ValidationError(message, { code, field, value, details });
new DomainInvariantError(message, { code, details });
new EntityNotFoundError(entityType, entityId, { details });
```

### Usage

```javascript
// Validation - bad input
if (duration < 0) {
  throw new ValidationError('Duration must be positive', {
    code: 'INVALID_DURATION',
    field: 'duration',
    value: duration
  });
}

// Invariant - business rule violation
if (this.#status !== 'active') {
  throw new DomainInvariantError('Only an active run can finish', {
    code: 'RUN_NOT_ACTIVE',
    details: { currentStatus: this.#status }
  });
}
```

### Rules

- Always include `code` for programmatic handling
- Never catch and swallow errors silently in domain layer
- Domain throws, application layer decides how to handle

---

## Import Rules

### ALLOWED imports

- The same domain
- `#domains/core/*`: shared errors and pure utilities (time zones, id checks)
- Other domains on a lower level (see Cross-Domain Dependencies)
- Another owner's entry whose role is `domain` (see [owner entry roles](./ddd-reference.md#owner-entry-roles))
- Pure packages that touch no clock, randomness or I/O

### FORBIDDEN imports

| Forbidden | Why | Instead |
|-----------|-----|---------|
| `#system/*` | Domain doesn't know about infrastructure | Pass values via factory methods; pure helpers are in `#domains/core/utils/` |
| `#adapters/*` | Domain doesn't know implementations | Application layer coordinates |
| `#apps/*`, `#api/*`, `#rendering/*` | Domain is lower than application | Never import upward |
| `fs`, `path` | Domain doesn't do I/O | Repositories in adapters |
| Vendor SDKs | Domain doesn't know vendors | Abstract via application ports |

### No Serialization Knowledge

A domain class has no `toJSON()` and no `fromJSON()`. The rules `domains-tojson` and `domains-fromjson` stand at zero, so the
audit refuses a new one. A plain-form function beside the entity (`Occurrence.toPlain()` and `fromPlain()`, `serializeSession()`)
is allowed. The datastore still decides what is written.

### Where Serialization Lives

| Layer | Responsibility |
|-------|----------------|
| Domain | Factory methods with domain-typed parameters |
| Adapter (Repository) | Maps storage format ↔ domain entities |
| System | File access and formatting utilities (`FileIO.mjs`, `time.mjs`) |

The [adapter guidelines](../adapter-layer-guidelines.md) show the hydration pattern, with `YamlFoodLogDatastore` as the example.

---

## No Ports in Domain Layer

**Ports (abstract interfaces for external services) belong in the application layer, not the domain.**

The domain layer is pure business logic with no external dependencies. It doesn't need to "call out" to anything - it just calculates, validates, and enforces rules.

| Layer | Has Ports? | Why |
|-------|------------|-----|
| Domain | **No** | Pure logic - no external dependencies |
| Application | **Yes** | Orchestrates use cases, defines what it needs |
| Adapter | Implements | Concrete implementations of application ports |

### If You're Tempted to Add a Port to Domain

| You want... | Solution |
|-------------|----------|
| Domain to persist itself | Repository in adapter layer, called by application |
| Domain to call external API | Gateway in application layer |
| Domain to send notifications | Messaging gateway in application layer |
| Domain to get current time | Pass time as parameter to factory/method |

### Example - Getting Current Time

```javascript
// BAD - domain reads the system clock
end() { this.endTime = Date.now(); }

// GOOD - time passed as a parameter (Session.mjs in the fitness domain)
end(endTime) {
  if (endTime == null) throw new ValidationError('endTime required', { code: 'MISSING_END_TIME', field: 'endTime' });
  this.setSpan({ endTime });
  this.finalized = true;
}
```

The use case reads the time from its clock port and passes it in. The rules `domains-no-ambient-clock`,
`domains-no-application-ports` and `domains-nondeterminism` stand at zero.

---

## Cross-Domain Dependencies

**Domains can import from lower-level domains only. No circular dependencies.**

The [domain hierarchy](./ddd-reference.md#domain-hierarchy) lists the level of every domain folder. A new folder in
`2_domains/` is added there in the same change. One folder cannot import another on its own level. A domain inside an owner is
bounded by the owner instead: other owners reach it only through an entry with the `domain` role.

### Rules

| Rule | Example |
|------|---------|
| Import DOWN only | `lifelog` can import from `fitness` ✓ |
| No upward imports | `fitness` cannot import from `lifelog` ✗ |
| No circular deps | `fitness` ↔ `nutrition` both ways ✗ |
| Coordination in app layer | Cross-domain workflows are use cases |

### What Each Level Contains

| Level | Purpose | Examples |
|-------|---------|----------|
| 0 - Foundation | Shared errors and pure utilities | `ValidationError`, time zone helpers |
| 1 - Shared | Cross-cutting capabilities | `ConversationId`, `MessageType`, jobs |
| 2 - Features | Business domains | `Session`, `Occurrence`, `Zone` |
| 3 - Aggregators | Combine data from multiple domains | Health, lifelog |

### Cross-Domain Coordination in Application Layer

A use case loads what it needs through one port per source, then hands plain values or entities to the domain that combines
them. Neither domain imports the other.

---

## File Structure & Naming

### Standard Domain Folder Structure

```
<owner>/server/domain/          (or 2_domains/{domain}/)
├── entities/           # Aggregates and entities (Session.mjs)
├── value-objects/      # Immutable value types (SessionId.mjs, ZoneName.mjs)
├── services/           # Logic across entities (ZoneService.mjs)
├── events/             # Things that happened (OccurrenceHeld.mjs), where the domain has any
└── index.mjs           # Barrel exports, where the domain has one
```

### Naming Conventions

| Type | Pattern | Examples |
|------|---------|----------|
| Entities | `PascalCase.mjs` | `Session.mjs`, `NutriLog.mjs`, `Occurrence.mjs` |
| Value Objects | `PascalCase.mjs` | `GeoFix.mjs`, `ConversationId.mjs` |
| Services | `PascalCaseService.mjs` | `ZoneService.mjs` |
| Index files | `index.mjs` | Barrel exports at each level |

### Imports

An import names the file it needs, with its extension. Nothing resolves a bare folder.

```javascript
// Shared domain: the alias
import { ValidationError } from '#domains/core/errors/index.mjs';

// Inside one owner: a relative path
import { SessionId } from '../value-objects/SessionId.mjs';
```

---

## Import Aliases

`package.json` declares the aliases. The [coding standards](../coding-standards.md#path-aliases) list them. The `#` prefix is
Node's own subpath import syntax and needs no bundler.

---

## ID Generation

**Each domain chooses the ID format that fits its semantics.**

| Pattern | When to Use | Example |
|---------|-------------|---------|
| **Timestamp-derived** | Time-series data, sortable records, session logs | `20260126143052` |
| **Timestamp + random** | Sortable but needs uniqueness within same second | `20260126143052-a7b3c` |
| **UUID v4** | Entities with no temporal ordering, distributed systems | `550e8400-e29b-41d4-...` |
| **Prefixed random** | Debugging clarity, logs with mixed entity types | `msg-1706284252-x7k9` |
| **shortId** | User-facing IDs, URLs, compact references | `a7b3c9x` |

### Guidelines

```javascript
// Derived from a time the caller passes in
const id = SessionId.generate(startedAt);      // 20260126143052

// Random: made outside the domain, passed into the factory
import { shortId } from '#system/utils/id.mjs'; // in an adapter or in composition, injected into the use case
const log = NutriLog.create({ id: shortId(), timestamp, userId, items });
```

### Rules

- The domain never makes a random id. `domains-nondeterminism` refuses `Math.random()` and `randomUUID()` there, so the caller supplies it
- An id derived from other values, such as `SessionId.generate(date)`, may be made in the domain
- Constructor accepts `id` as parameter (for reconstitution from storage)
- Document the ID format in the entity's JSDoc
- IDs are **immutable** once assigned
- **Never use `Date.now()` or `new Date()`** - receive timestamp as parameter

---

## JSDoc Conventions

### Entity JSDoc

```javascript
/**
 * Represents a fitness training session.
 *
 * @class Session
 * @property {SessionId} sessionId - Timestamp-derived ID (YYYYMMDDHHmmss)
 * @property {number} startTime - When the session began
 * @property {number|null} endTime - When the session ended (null if active)
 *
 * @example
 * const session = new Session({ sessionId, startTime });
 * session.end(endTime);
 */
class Session {
```

### Factory Method JSDoc

```javascript
/**
 * Create a new food log.
 *
 * @param {Object} props
 * @param {string} props.id - Made by the caller
 * @param {Date} props.timestamp - When it was logged
 * @returns {NutriLog}
 * @throws {ValidationError} If the id or timestamp is missing
 */
static create(props) {
```

### Domain Method JSDoc

```javascript
/**
 * End the session.
 *
 * @param {number} endTime
 * @throws {ValidationError} code MISSING_END_TIME
 */
end(endTime) {
```

### Value Object JSDoc

```javascript
/**
 * One validated GNSS coordinate.
 *
 * @class GeoFix
 * @property {number} lat - Degrees, -90 to 90 (read-only)
 * @property {number} lon - Degrees, -180 to 180 (read-only)
 */
```

### Service JSDoc

```javascript
/**
 * Cross-entity operations for heart rate zones.
 *
 * @class ZoneService
 * @stateless - Keeps no state between calls
 */
class ZoneService {

  /**
   * Find which zone a heart rate falls into.
   *
   * @param {number} hr - Current heart rate in BPM
   * @param {Object} [thresholds] - Custom thresholds
   * @returns {string} Zone name
   */
  resolveZone(hr, thresholds = null) {
```

### Required JSDoc Elements

| Element | Required On | Purpose |
|---------|-------------|---------|
| `@class` + description | All classes | What this entity/service represents |
| `@property` | Entities, Value Objects | Document shape |
| `@param` / `@returns` | All public methods | Input/output contract |
| `@throws` | Methods that throw | Document error conditions with codes |
| `@example` | Factory methods | Show typical usage |
| `@stateless` | Services | Clarify no instance state |

---

## Anti-Patterns Summary

| Anti-Pattern | Example | Fix |
|--------------|---------|-----|
| **Serialization in domain** | `toJSON()`, `fromJSON()` | Factory methods with domain params; repos serialize |
| **Infrastructure imports** | `import { shortId } from '#system/...'` | Pass values via constructor/method params |
| **Adapter imports** | `import { PlexClient } from '#adapters/...'` | Domain has no external dependencies |
| **Raw time functions** | `Date.now()`, `new Date()` | Receive timestamp as parameter from caller |
| **Ports in domain** | `domain/ports/IFooSource.mjs` | Move to `application/ports/` |
| **Upward domain imports** | `fitness` imports from `lifelog` | Only import from lower-level domains |
| **Circular dependencies** | `fitness` ↔ `nutrition` | Coordinate in application layer |
| **Anemic entities** | All logic in services, entities are data bags | Entity owns logic about itself |
| **Service doing entity's job** | `service.close(occurrence)` | `occurrence.close()` |
| **Direct property mutation** | `occurrence.status = 'held'` | `occurrence.close('held', facts)` |
| **Swallowed errors** | `catch (e) { }` | Throw domain errors, let app layer handle |
| **Generic Error** | `throw new Error('bad')` | `throw new ValidationError('...', { code })` |
| **Mutable value objects** | `fix.lat = 5` | Value objects are frozen, return new instances |
| **Relative path imports** | `../../../2_domains/messaging/...` | Use the `#domains/messaging/...` alias |
