# Backend Coding Standards

> Code conventions and standards for the DaysideStation backend. These rules apply across all layers.

**Related:** [Backend Architecture](./backend-architecture.md) | [DDD Reference](./layers-of-abstraction/ddd-reference.md) | [Patterns and Anti-Patterns](./layers-of-abstraction/patterns-and-antipatterns.md)

---

## Naming Conventions

### Files & Folders

| Type | Convention | Examples |
|------|------------|----------|
| Classes | `PascalCase.mjs` | `SessionService.mjs`, `PlexAdapter.mjs` |
| Value Objects | `PascalCase.mjs` | `SessionId.mjs`, `ZoneName.mjs` |
| Utilities | `camelCase.mjs` | `time.mjs`, `id.mjs` |
| Router files | `{domain}.mjs` | `play.mjs`, exporting `createPlayRouter` |
| Barrel files | `index.mjs` | Always `index.mjs`, never `index.js` |
| Directories | `kebab-case` | `home-automation/`, `value-objects/` |

### Classes, Functions, Variables

| Type | Convention | Examples |
|------|------------|----------|
| Classes | `PascalCase` | `SessionService`, `ValidationError` |
| Factory functions | `camelCase` with `create` prefix | `createFleetRouter()`, `createPlayRouter()` |
| Methods | `camelCase` | `getSession()`, `findByDate()` |
| Private members | `#camelCase` | `#httpClient`, `#buildPath()` |
| Variables | `camelCase` | `sessionDatastore`, `dataRoot` |
| Boolean variables | `is`/`has`/`can` prefix | `isActive`, `hasParticipants`, `canComplete` |

### Constants & Enums

| Type | Convention | Examples |
|------|------------|----------|
| Module constants | `SCREAMING_SNAKE_CASE` | `TELEGRAM_API_BASE`, `DEFAULT_TIMEOUT_MS` |
| Enum objects | `PascalCase` | `MessageType`, `ZoneName` |
| Enum values | `SCREAMING_SNAKE_CASE` | `MessageType.VOICE`, `ZoneName.WARM` |
| Enum arrays | `SCREAMING_SNAKE_CASE` plural | `ZONE_NAMES`, `MESSAGE_TYPES` |

---

## Import & Export Patterns

### Path Aliases

Use `#` aliases for cross-layer imports. Never use relative paths that traverse layers.

| Alias | Points To | Use For |
|-------|-----------|---------|
| `#system/*` | `__backend/src/0_system/*` | Utils, config, logging |
| `#adapters/*` | `__backend/src/1_adapters/*` | Shared adapters |
| `#rendering/*` | `__backend/src/1_rendering/*` | Shared server-side presentation (thermal, PDF) |
| `#domains/*` | `__backend/src/2_domains/*` | Shared entities, value objects, domain services |
| `#apps/*` | `__backend/src/3_applications/*` | Shared use cases, containers, ports |
| `#api/*` | `__backend/src/4_api/*` | Shared HTTP helpers, middleware, routers |
| `#composition/*` | `__backend/src/5_composition/*` | Wiring |
| `#shared/*` | `shared/*` | Contracts and code used by server and browser |
| `#backend/*`, `#frontend/*` | `__backend/*`, `frontend/src/*` | Tools and tests |
| `#fixtures/*`, `#testlib/*` | `tests/_fixtures/*`, `tests/_lib/*` | Tests |

Code inside one owner uses relative paths. Code in another owner is reached only through an entry listed in
`tools/scripts/owner-entry-policy.mjs`; see [owner entry roles](./layers-of-abstraction/ddd-reference.md#owner-entry-roles).

```javascript
// GOOD - alias imports, with the full file name
import { ValidationError } from '#domains/core/errors/index.mjs';
import { formatLocalTimestamp } from '#system/utils/time.mjs';

// BAD - relative path across layers
import { ConversationId } from '../../../2_domains/messaging/value-objects/ConversationId.mjs';
```

### Import Organization

Group imports in this order, separated by blank lines:

1. Node.js built-ins (`path`, `crypto`). `fs` is only for [the filesystem gateway](./layers-of-abstraction/ddd-reference.md#filesystem-access)
2. External packages (`yaml`, `moment-timezone`)
3. `#system/*` imports
4. `#domains/*` imports
5. `#adapters/*` imports
6. `#apps/*` imports
7. Relative imports (`./`, `../`)

```javascript
import path from 'path';
import moment from 'moment-timezone';

import { loadYaml } from '#system/utils/FileIO.mjs';
import { ValidationError } from '#domains/core/errors/index.mjs';

import { serializeSession } from '../../domain/entities/Session.mjs';
```

### Barrel Files

A module with a public API has an `index.mjs` that re-exports it. Name the file in the import: Node does not resolve a bare folder.
Importing a single file directly, such as `#system/utils/time.mjs`, is also fine and is the more common form.

```javascript
// GOOD
import { ValidationError } from '#domains/core/errors/index.mjs';

// BAD - does not resolve
import { ValidationError } from '#domains/core/errors';
```

### Export Conventions

| What | Pattern | Example |
|------|---------|---------|
| Classes | Named + default | `export class Foo {}` then `export default Foo;` |
| Factory functions | Named, and default if the file has one factory | `export function createRouter() {}` |
| Utilities | Named exports | `export function formatDate() {}` |
| Constants | Named exports | `export const DEFAULT_TIMEOUT = 5000;` |
| Barrel files | Named re-exports | `export { Foo } from './Foo.mjs';` |

**Why named + default for classes?**
- Named export enables tree-shaking and explicit imports
- Default export provides convenient single-class-per-file imports

---

## Class Patterns

### Private Fields

Use ES2022 `#` private fields for all private members. Never use underscore prefix.

```javascript
// GOOD - ES2022 private fields
class SessionService {
  #sessionDatastore;
  #logger;

  constructor(config) {
    this.#sessionDatastore = config.sessionDatastore;
    this.#logger = config.logger || console;
  }

  #isStale(session) { ... }
}

// BAD - underscore prefix (not truly private)
class SessionService {
  _sessionDatastore;

  _isStale(session) { ... }
}
```

### Constructor Validation

Required dependencies throw immediately. Optional dependencies default gracefully. A missing dependency is a wiring fault, so a plain `Error` is enough in domain-facing code; adapters throw `InfrastructureError`.

```javascript
constructor(config) {
  // Required - fail fast with clear message
  if (!config.sessionDatastore) throw new Error('sessionDatastore is required');
  if (!config.dataRoot) throw new Error('dataRoot is required');

  // Assign required
  this.#sessionDatastore = config.sessionDatastore;
  this.#dataRoot = config.dataRoot;

  // Optional - graceful defaults
  this.#logger = config.logger || console;
  this.#timeout = config.timeout ?? 5000;
}
```

### Factory Methods

Entities use static factory methods for creation. Constructors are for reconstitution from storage.

The id and the time come from the caller. The domain makes neither.

```javascript
// __app_modules/wellness/health/server/domain/nutrition/entities/NutriLog.mjs (shortened)
export class NutriLog {
  constructor(props) { /* checks and assigns every field */ }

  // New log
  static create({ id, timestamp, userId, items }) {
    if (!(timestamp instanceof Date)) throw new ValidationError('timestamp is required for NutriLog.create', { field: 'timestamp' });
    if (!id) throw new ValidationError('id is required for NutriLog.create', { field: 'id' });
    return new NutriLog({ id, userId, items, status: 'pending' /* ... */ });
  }

  // Stored log, called by the datastore
  static from(obj, timezone) { /* ... */ }
}
```

### Getters Over Public Fields

Expose state through getters, not public fields.

```javascript
// GOOD - getters protect encapsulation
class Session {
  #id;
  #status;

  get id() { return this.#id; }
  get status() { return this.#status; }
  get isActive() { return this.#status === 'active'; }
}

// BAD - public fields allow external mutation
class Session {
  id;
  status;
}
```

### No Entity Serialization Methods

Entities MUST NOT define `toJSON()` / `static fromJSON()`; datastores own
hydration/dehydration (see the [hydration pattern](./adapter-layer-guidelines.md#hydration-pattern-datastores)). The storage
format is an adapter concern — an entity that serializes itself couples the
domain model to the file shape.

```javascript
// GOOD - datastore owns both directions; entity exposes getters
class YamlFooDatastore extends IFooDatastore {
  #hydrate(raw) { return new Foo({ id: raw.id, name: raw.name }); }
  #dehydrate(foo) { return { id: foo.id, name: foo.name }; }
}

// BAD - entity defines its own storage format
class Foo {
  toJSON() { return { id: this.#id, name: this.#name }; }
  static fromJSON(data) { return new Foo(data); }
}
```

The rules `domains-tojson` and `domains-fromjson` in
`tools/scripts/audit-layer-imports.mjs` stand at zero, so the audit refuses a new one.

---

## Function Patterns

### Dependency Injection

Pass dependencies as a single config object, not positional arguments.

```javascript
// GOOD - config object with destructuring
export function createPlayRouter(config) {
  const { registry, watchStore, logger = console } = config;
  // ...
}

// GOOD - in constructor
constructor(config) {
  const { httpClient, token, logger = console } = config;
  this.#httpClient = httpClient;
  this.#token = token;
  this.#logger = logger;
}

// BAD - positional arguments
export function createPlayRouter(registry, watchStore, logger) { ... }
```

Some adapters, such as `OpenAIAdapter`, take config values and services as two objects: `constructor(config, deps = {})`. Keep the
form a family already has.

### Factory Functions

Factory functions that create instances use `create` prefix and return configured objects.

```javascript
// Factory for services (in composition)
export function createExampleServices(config) {
  const { dataRoot, logger = console } = config;
  const exampleDatastore = new YamlExampleDatastore({ dataRoot });
  return { exampleService: new ExampleService({ exampleDatastore, logger }) };
}

// Factory for routers (in the API layer)
export function createExampleRouter(config) {
  const { exampleService, logger = console } = config;
  const router = Router();
  router.get('/report', asyncHandler(exampleReportHandler({ exampleService, logger })));
  return router;
}
```

### Handler Factories

Express handlers are always factory functions that return the handler.

```javascript
// GOOD - factory returns handler
export function homeDashboardToggleHandler({ operation }) {
  return async (req, res) => {
    const entityId = requireParam(req.body, 'entityId');
    res.json(await operation.execute({ entityId }));
  };
}

// BAD - direct handler export
export async function homeDashboardToggleHandler(req, res) {
  // No way to inject dependencies
}
```

### Pure Utilities

Stateless utility functions are simple named exports. No factory pattern needed.

```javascript
// GOOD - pure function, named export
export const slugify = (text) => { ... };

// BAD - unnecessary factory for pure function
export function createSlugifier() {
  return (text) => { ... };
}
```

---

## Error Handling

### Error Types

Use a typed error class. A plain `Error` is only for a missing constructor dependency.

| Error Type | When to Use | Layer |
|------------|-------------|-------|
| `ValidationError` | Input doesn't meet requirements | Domain |
| `DomainInvariantError` | Business rule would be violated | Domain |
| `EntityNotFoundError` | Referenced entity doesn't exist | Domain/App |
| `ConfigurationError` | Invalid or missing configuration | System |
| `InfrastructureError` | External system failure | Adapter |
| `ApplicationError` | Use case precondition failed | Application |

### Error Structure

All errors include a machine-readable `code` for programmatic handling.

```javascript
throw new ValidationError('Duration must be positive', {
  code: 'INVALID_DURATION',
  field: 'duration',
  value: duration
});

throw new DomainInvariantError('Cannot complete session that is not active', {
  code: 'SESSION_NOT_ACTIVE',
  details: { currentStatus: this.#status }
});

throw new EntityNotFoundError('Session', sessionId);
```

### Throwing vs Returning

A fault is thrown. An answer the caller expects, such as `conflict`, is returned by name: see [outcomes and faults](./layers-of-abstraction/patterns-and-antipatterns.md#6-outcomes-are-returned-faults-are-thrown).

```javascript
// GOOD - throw and let caller decide
async execute({ sessionId, householdId }) {
  const session = await this.#sessionDatastore.findById(sessionId, householdId);
  if (!session) {
    throw new EntityNotFoundError('Session', sessionId);
  }
  return session;
}

// BAD - returning failure objects
async execute({ sessionId, householdId }) {
  const session = await this.#sessionDatastore.findById(sessionId, householdId);
  if (!session) {
    return { success: false, error: 'Session not found' };
  }
  return { success: true, data: session };
}
```

### Never Swallow Errors

Log degradation, but never silently swallow errors.

```javascript
// GOOD - log and re-throw or degrade gracefully with logging
try {
  classification = await this.#classifyProduct(product);
} catch (error) {
  this.#logger.warn?.('classify.failed', { error: error.message });
  classification = null; // graceful degradation
}

// BAD - silent swallow
try {
  classification = await this.#classifyProduct(product);
} catch (e) { }
```

### Let Errors Propagate

Handlers let errors propagate. Middleware handles translation to HTTP.

```javascript
// GOOD - handler lets errors propagate
return async (req, res) => {
  res.json(await getSession.execute({ sessionId: req.params.id }));
};

// BAD - handler catches and formats
return async (req, res) => {
  try {
    res.json(await getSession.execute({ sessionId: req.params.id }));
  } catch (error) {
    res.status(500).json({ error: error.message });
  }
};
```

A handler that has to answer 500 itself uses `sendInternalError` from `4_api/utils/internalError.mjs`.

---

## JSDoc Requirements

### Required Elements by Type

| Type | Required JSDoc | Elements |
|------|----------------|----------|
| Classes | Yes | `@class`, description, `@property` for public getters |
| Public methods | Yes | `@param`, `@returns`, `@throws` |
| Private methods | Optional | `@private` if documented |
| Factory functions | Yes | `@param`, `@returns`, `@example` |
| Utilities | Yes | `@param`, `@returns`, `@example` |
| Constants | No | Only if non-obvious |

### Class JSDoc

```javascript
/**
 * Manages fitness session lifecycle and persistence.
 *
 * @class SessionService
 */
class SessionService {
```

### Method JSDoc

```javascript
/**
 * Find sessions by date range.
 *
 * @param {Date} startDate - Start of range (inclusive)
 * @param {Date} endDate - End of range (inclusive)
 * @param {string} [householdId] - Filter by household
 * @returns {Promise<Session[]>} Sessions in range
 * @throws {ValidationError} If startDate > endDate
 */
async findByDateRange(startDate, endDate, householdId) {
```

### Factory JSDoc

```javascript
/**
 * Create the example services.
 *
 * @param {Object} config
 * @param {string} config.dataRoot - Base data directory
 * @param {Object} [config.logger=console] - Logger instance
 * @returns {{ exampleService: ExampleService }}
 *
 * @example
 * const { exampleService } = createExampleServices({ dataRoot: '/data' });
 */
export function createExampleServices(config) {
```

### Value Object JSDoc

```javascript
/**
 * Immutable session identifier.
 *
 * Format: YYYYMMDDHHmmss (timestamp-derived, sortable)
 *
 * @class SessionId
 *
 * @example
 * const id = SessionId.generate(startedAt);
 * const parsed = SessionId.from('20260127143052');
 */
class SessionId {
```

### Enum JSDoc

```javascript
/**
 * Valid message types for conversations.
 *
 * @enum {string}
 */
export const MessageType = Object.freeze({
  TEXT: 'text',
  VOICE: 'voice',
  IMAGE: 'image',
});
```

---

## Anti-Patterns

### Naming

| Anti-Pattern | Example | Instead |
|--------------|---------|---------|
| Underscore private | `_privateMethod()` | `#privateMethod()` |
| Generic names | `data`, `item`, `thing` | Domain terms: `session`, `entry` |
| Generic `itemId` | `itemId` for any identifier | Domain-specific: see table below |
| Verb-less functions | `session()` | `getSession()`, `createSession()` |
| Abbreviated names | `sess`, `cfg`, `msg` | `session`, `config`, `message` |

### Domain Identifiers

Use domain-specific names for identifiers — never the generic `itemId`.

| Domain | Identifier Name | Format | Example |
|--------|----------------|--------|---------|
| Content/Media | `contentId` | `source:localId` | `plex:12345` |
| Feed | `feedItemId` | `source:localId` | `reddit:abc123` |
| Nutrition | `entryId` | UUID or shortId | `550e8400-...` |
| Gratitude | `optionId` | UUID | `a1b2c3d4-...` |
| Adapter-native | `itemId` (acceptable) | varies | Plex ratingKey, ABS ID |

The `ItemId` value object (`__capabilities/content-catalog/server/domain/value-objects/ItemId.mjs`) parses compound `source:localId` strings. The agenda has its own `ItemId`, for agenda items.

### Imports

| Anti-Pattern | Example | Instead |
|--------------|---------|---------|
| Relative path traversal | `../../../2_domains/messaging/...` | `#domains/messaging/...` |
| Folder without a file name | `#domains/core/errors` | `#domains/core/errors/index.mjs` |
| Another owner's internals | `__capabilities/<x>/server/domain/...` from an app | The owner's listed entry |
| Importing from wrong layer | Adapter imports in domain | Use dependency injection |

### Exports

| Anti-Pattern | Example | Instead |
|--------------|---------|---------|
| Multiple defaults | Two `export default` | One default per file |
| Exporting internals | Exporting private helpers | Only export public API |

### Classes

| Anti-Pattern | Example | Instead |
|--------------|---------|---------|
| Public mutable fields | `this.status = 'active'` | Private field + getter |
| Constructor business logic | Calculations in constructor | Factory method |
| Anemic entities | All logic in services | Entity owns its behavior |
| Missing validation | Constructor accepts anything | Validate and throw |

### Functions

| Anti-Pattern | Example | Instead |
|--------------|---------|---------|
| Positional args | `createRouter(a, b, c)` | `createRouter({ a, b, c })` |
| Direct handler export | `export async function handle(req, res)` | Factory: `handler(config) => (req, res) => {}` |
| Stateful utilities | Utility that caches internally | Make it a service class |
| Config in utilities | Utility imports configService | Pass values as parameters |

### Error Handling

| Anti-Pattern | Example | Instead |
|--------------|---------|---------|
| Generic Error | `throw new Error('bad')` | `throw new ValidationError('...', { code })` |
| Silent swallow | `catch (e) { }` | Log and handle or re-throw |
| Return failure objects for faults | `return { success: false }` | Throw error, or return a named outcome |
| Handler catch blocks | `catch (e) { res.status(500)... }` | Let middleware handle |
| Missing error code | `throw new ValidationError('bad')` | Include `{ code: 'ERROR_CODE' }` |

### Domain Layer

| Anti-Pattern | Example | Instead |
|--------------|---------|---------|
| `new Date()` in domain | `this.#createdAt = new Date()` | Receive timestamp as parameter |
| `toJSON()` in entity | Serialization in domain | Repository handles serialization |
| Adapter imports | `import { YamlStore }` | Pure domain, no I/O |
| Infrastructure imports | `import { configService }` | Pass values via constructor |

### General

| Anti-Pattern | Example | Instead |
|--------------|---------|---------|
| Magic strings | `if (status === 'active')` | `if (status === Status.ACTIVE)` |
| Magic numbers | `timeout: 5000` | `timeout: DEFAULT_TIMEOUT_MS` |
| Commented-out code | `// old implementation...` | Delete it (git has history) |
| TODO without context | `// TODO: fix this` | `// TODO(username): description + issue link` |

---

## Admin Save Models

Admin editing surfaces fall into two interaction models. Pick by intent; do not mix within one surface.

| Model | Use for | Mechanism |
|-------|---------|-----------|
| **Curation** (frequent small edits, low stakes) | ContentLists rows, Art crop/tag, PlaybackHub controls | Autosave per action + toast on failure + Undo for destructive ops. No Save button. |
| **Configuration** (deliberate, review-before-commit) | Config file editors, per-app config forms, Household member/device editors | Stage edits → explicit Save/Revert via the shared `SaveBar` + `useUnsavedGuard(dirty)`. Never hand-roll the save bar. |

### Rules

- **Configuration surfaces MUST use `SaveBar` and `useUnsavedGuard` from `frontend/src/modules/Admin/shared/`.** The guard wires `beforeunload` and AdminNav's ConfirmModal interception so staged edits are never silently discarded on nav-away. `ConfigFormWrapper` already includes both; editors with bespoke data flows call them directly (see `frontend/src/modules/Admin/Household/MemberEditor.jsx`).
- **Curation surfaces MUST surface mutation failures.** Optimistic local updates that fail silently leave the UI lying. Wrap writes so a rejection shows a `notifyFailure`/`runWithFeedback` toast and re-syncs state (refetch). See `__capabilities/content-catalog/browser/admin/ListsFolder.jsx`'s `mutate()` helper.
- **One confirmation model.** Destructive config actions use `frontend/src/lib/ui/ConfirmModal.jsx`. Destructive curation actions prefer an Undo toast (`frontend/src/modules/Admin/shared/feedback.js` `showUndoToast`) over a modal gate. Never `window.confirm`.
- **Shared formatters live in `frontend/src/modules/Admin/utils/formatters.js`.** Do not re-implement `formatSize`/`formatDuration`/`cronToHuman`/`capitalize` locally — import them. Extend the shared version (with a test) if a caller needs more.
