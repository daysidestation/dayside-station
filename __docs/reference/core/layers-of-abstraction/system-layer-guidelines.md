# System Layer Guidelines

> Guidelines for `__backend/src/0_system/` - the runtime plumbing layer in DDD architecture.

---

## Core Principle

**The system layer provides runtime services and utilities that all layers depend on, containing no business logic.**

This is the foundation layer. Domain, adapters, and applications all import from system - never the reverse.

| Layer | Contains | Examples |
|-------|----------|----------|
| **System** | Runtime plumbing, cross-cutting utilities | Config loading, logging, scheduling, time formatting |
| **Adapters** | External integrations | Repositories, API clients, messaging |
| **Rendering** | Server-side presentation | Thermal receipts, PDF output, canvas layout |
| **Domain** | Timeless business logic | Entities, value objects, domain services |
| **Applications** | Workflow orchestration | Use cases, containers, ports |

**The Isolation Test:** If your system code would need to import from an adapter, an application or a business domain, it doesn't belong in system layer.

**What the system layer does NOT know:**
- What business domains exist (fitness, nutrition, finance)
- What external services are used (Telegram, Plex, OpenAI)
- What use cases the application has
- How entities are structured or validated

---

## System Services vs Utilities

The system layer contains two distinct categories:

### System Services

**Stateful components with lifecycle management.** They are instantiated, configured, started, and stopped.

| Characteristic | Description |
|----------------|-------------|
| **Lifecycle** | Has `start()`, `stop()`, or initialization phase |
| **State** | Maintains internal state (connections, caches, intervals) |
| **Singleton-ish** | Typically one instance per application |
| **Dependencies** | Often depends on other services or config |

**Examples:** `ConfigService`, `Scheduler`, `EventBusImpl`, the log dispatcher, `ProxyService`

```javascript
// System service pattern
export class Scheduler {
  #intervalId = null;
  #running = false;

  constructor({ config, logger }) {
    this.#config = config;
    this.#logger = logger;
  }

  start() { /* begin interval */ }
  stop() { /* cleanup */ }
  isRunning() { return this.#running; }
}
```

### Utilities

**Stateless, pure functions.** No instantiation needed - import and call.

| Characteristic | Description |
|----------------|-------------|
| **Pure** | Same input → same output, no side effects |
| **Stateless** | No internal state between calls |
| **Importable** | Direct function imports, no instantiation |

**Examples:** `formatLocalTimestamp()`, `shortId()`, `parseToDate()`, `sanitizeForYAML()`

```javascript
// Utility pattern
export function formatLocalTimestamp(date = new Date(), timezone = DEFAULT_TIMEZONE) {
  // Pure transformation - no state, no side effects
  return formatted;
}
```

---

## Composition & Wiring

Layers connect in `__backend/src/5_composition/` and in the `server/composition/`
folder of each owner. Composition is a separate outer layer. Wiring does not
belong in `0_system/`.

### Composition Responsibilities

| Responsibility | Description |
|----------------|-------------|
| **Instantiate adapters** | Create concrete adapter instances with config |
| **Create services** | Wire adapters into domain/application services |
| **Build routers** | Connect services to API routes |
| **Manage lifecycle** | Start/stop order for services with dependencies |

### Factory Function Pattern

Each owner exports a factory function that returns its configured services:

```javascript
/**
 * Create fitness domain services
 * @param {Object} config - Configuration values (not ConfigService)
 * @returns {Object} Fitness services
 */
export function createFitnessServices({ dataRoot, logger = console }) {
  const sessionDatastore = new YamlSessionDatastore({ dataRoot });
  const sessionService = new SessionService({ sessionDatastore, logger });
  return { sessionDatastore, sessionService };
}
```

The example shows the shape only. Real factories take more.

### Composition Rules

| Rule | Rationale |
|------|-----------|
| **Config values, not ConfigService** | Factories receive resolved values, not the service itself |
| **Optional dependencies degrade gracefully** | Missing optional config → null adapter, not error |
| **Log disabled features** | When optional deps missing, log why feature is disabled |
| **No business logic** | Composition only wires - logic lives in domain/application |

---

## Import Rules

### ALLOWED imports in `0_system/`

| Source | Examples |
|--------|----------|
| **Node.js core** | `fs`, `path`, `crypto`, `url` |
| **npm packages** | `yaml`, `moment-timezone`, `uuid`, `ws` |
| **Other system modules** | Utils can import config, logging can import utils |

### FORBIDDEN imports in `0_system/`

| Forbidden | Why | Instead |
|-----------|-----|---------|
| `#domains/*`, except `#domains/core/utils/*` | System has no business knowledge | Pass values via parameters |
| `#adapters/*` | Adapters depend on system, not reverse | Inject adapters in composition |
| `#apps/*`, `#api/*`, `#rendering/*` | They depend on system | Inject in composition |

There is one exception (Decision D4): system code may import the pure shared
utilities in `#domains/core/utils/`, such as `DEFAULT_TIMEZONE`. Only
`utils/FileIO.mjs` and five named modules import `fs`; see
[filesystem access](./ddd-reference.md#filesystem-access).

### Import Aliases

```javascript
// GOOD - system utilities
import { formatLocalTimestamp } from '#system/utils/time.mjs';
import { ConfigService } from '#system/config/ConfigService.mjs';

// BAD - reaching into domain from system util
import { ConversationId } from '#domains/messaging/value-objects/ConversationId.mjs';
```

---

## Error Handling

System layer defines its own error types for infrastructure concerns.

### System Error Types

| Error Type | When to Use | Examples |
|------------|-------------|----------|
| `ConfigurationError` | Invalid or missing configuration | Missing required env var, malformed config file |
| `SchedulerError` | Scheduler/job execution failures | Job timeout, invalid cron expression |
| `EventBusError` | Event pub/sub failures | Client disconnect, broadcast failure |
| `FileIOError` | File system operation failures | Read/write failures, permission denied |
| `InfrastructureError` | External system failure, thrown by adapters | Missing adapter setting |
| `ExternalServiceError`, `RateLimitError`, `PersistenceError`, `TimeoutError` | Kinds of `InfrastructureError` | A service refused, a save failed, a call took too long |

### Error Structure

```javascript
// 0_system/utils/errors/ConfigurationError.mjs
export class ConfigurationError extends Error {
  constructor(message, { code, key, value, details } = {}) {
    super(message);
    this.name = 'ConfigurationError';
    this.code = code;       // Machine-readable: 'MISSING_SECRET'
    this.key = key;         // Which config key: 'OPENAI_API_KEY'
    this.value = value;     // What was provided (sanitized)
    this.details = details; // Additional context
  }
}
```

### Usage

```javascript
// Missing required configuration
if (!apiKey) {
  throw new ConfigurationError('API key required', {
    code: 'MISSING_SECRET',
    key: 'OPENAI_API_KEY'
  });
}

// Invalid configuration value
if (intervalMs < 1000) {
  throw new ConfigurationError('Interval must be at least 1000ms', {
    code: 'INVALID_VALUE',
    key: 'scheduler.intervalMs',
    value: intervalMs
  });
}
```

### Rules

- Always include `code` for programmatic handling
- Never expose secrets in error messages or `value` field
- System errors propagate up - let application layer decide how to handle

---

## File Structure & Naming

### Standard System Layer Structure

```
0_system/
├── auth/          # JWT and password helpers
├── boot/          # Crash handlers, data permission checks, empty install
├── clock/         # SystemClock, ControlledClock
├── config/        # ConfigService, configLoader, configValidator
├── encryption/
├── eventbus/      # IEventBus, in-memory EventBusImpl
├── http/          # HTTP client, streaming, middleware/
├── logging/       # dispatcher.mjs, logger.mjs, transports/
├── modules/       # Finds and imports module manifests
├── persistence/
├── proxy/         # ProxyService
├── runtime/       # Request context, process and server metrics
├── scheduling/    # Scheduler, TaskRegistry
├── secrets/       # ISecretsProvider, SecretsHandler
├── services/      # HttpClient
├── testing/
└── utils/         # FileIO.mjs, time.mjs, id.mjs, strings.mjs, errors/
```

`WebSocketEventBus` is an adapter: `1_adapters/eventbus/WebSocketEventBus.mjs`.

`0_system/config/` loads and validates config; it does not declare where a
household app's config file lives. That mapping is a naming contract, not
config internals, so it lives in `shared/contracts/householdConfig.mjs`
instead — `configLoader.mjs`, the admin application layer, and the admin
frontend all read the same registry rather than each hand-maintaining their
own path list. See [configuration](../configuration.md) for the registry
itself.

### Naming Conventions

| Type | Pattern | Examples |
|------|---------|----------|
| **Services** | `PascalCase.mjs` | `ConfigService.mjs`, `Scheduler.mjs` |
| **Utilities** | `camelCase.mjs` | `time.mjs`, `id.mjs`, `strings.mjs` |
| **Interfaces** | `IPascalCase.mjs` | `IEventBus.mjs`, `IProxyAdapter.mjs` |
| **Errors** | `PascalCaseError.mjs` | `ConfigurationError.mjs` |
| **Index files** | `index.mjs` | Barrel exports at each folder |

---

## JSDoc Conventions

### System Service JSDoc

```javascript
/**
 * Centralized configuration accessor.
 *
 * Receives pre-loaded, validated config via constructor.
 * All methods are simple property lookups - no I/O, no fallbacks.
 *
 * @class ConfigService
 * @property {Object} config - Frozen configuration object
 *
 * @example
 * const configService = new ConfigService(loadedConfig);
 * const apiKey = configService.getSecret('OPENAI_API_KEY');
 */
export class ConfigService {
```

### Service Method JSDoc

```javascript
/**
 * Get secret value by key.
 *
 * @param {string} key - Secret key name
 * @returns {string|null} Secret value, or null if not found
 */
getSecret(key) {
```

### Utility Function JSDoc

```javascript
/**
 * Format a date as a local timestamp string.
 *
 * @param {Date} [date=new Date()] - Date to format
 * @param {string} [timezone=DEFAULT_TIMEZONE] - IANA timezone
 * @returns {string} Formatted timestamp (YYYY-MM-DD HH:mm:ss)
 *
 * @example
 * formatLocalTimestamp(new Date(), 'America/New_York')
 * // => '2026-01-26 14:30:45'
 */
export function formatLocalTimestamp(date = new Date(), timezone = DEFAULT_TIMEZONE) {
```

### Composition Factory JSDoc

```javascript
/**
 * Create fitness domain services.
 *
 * @param {Object} config
 * @param {string} config.dataRoot - Base data directory
 * @param {Object} [config.logger=console] - Logger instance
 * @returns {Object} Fitness services { sessionDatastore, sessionService, ... }
 */
export function createFitnessServices(config) {
```

### Required JSDoc Elements

| Element | Required On | Purpose |
|---------|-------------|---------|
| `@class` + description | Services | What this service does |
| `@param` / `@returns` | All public methods and functions | Input/output contract |
| `@throws` | Methods that throw | Document error conditions |
| `@example` | Utilities, factory functions | Show typical usage |

---

## Anti-Patterns Summary

| Anti-Pattern | Example | Fix |
|--------------|---------|-----|
| **Domain imports in system** | `import { ConversationId } from '#domains/messaging/...'` | System has no domain knowledge |
| **Adapter imports in system** | `import { TelegramAdapter } from '#adapters/...'` | Only composition imports adapters |
| **Business logic in utils** | `calculateCaloriesBurned()` in time.mjs | Move to domain layer |
| **Service without lifecycle** | Service class with no start/stop that could be pure functions | Make it a utility |
| **Utility with state** | Function that caches internally between calls | Make it a service |
| **Config access in utilities** | `import { configService } from '#system/config/index.mjs'` in a utility | Pass values as parameters |
| **Hardcoded paths** | `const dataDir = '/data/household'` | Use ConfigService |
| **Swallowed errors** | `catch (e) { }` | Throw system errors, let app layer handle |
| **Generic Error** | `throw new Error('config missing')` | `throw new ConfigurationError('...', { code })` |
| **Business logic in composition** | Calculating values, transforming data while wiring | Composition only wires |
| **Singletons via module scope** | `export const scheduler = new Scheduler()` | Export class, instantiate in composition |
| **Domain-specific code** | `GratitudeCardRenderer.mjs` in system layer | Move to the owner's `server/rendering/` |

---

## Import Aliases

`package.json` declares the aliases. The [coding standards](../coding-standards.md#path-aliases) list them.
