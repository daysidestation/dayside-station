# Application Layer Guidelines

> Guidelines for the orchestration layer: `server/application/` of each owner (`__app_modules/<category>/<app>/`, `__capabilities/<capability>/`), and `__backend/src/3_applications/` for applications that several owners share.

---

## Core Principle

**The application layer orchestrates business workflows without knowing implementation details.**

Use cases coordinate domain entities and call abstract gateways/repositories. They express *what* the system does, not *how* it connects to external services.

**The Abstraction Test:** If you could swap Telegram for Discord, Plex for Jellyfin, or OpenAI for Anthropic without touching any application file, your abstraction is correct.

---

## Abstraction Boundaries

| Domain | Application Layer KNOWS | Application Layer DOES NOT KNOW |
|--------|------------------------|--------------------------------|
| **Messaging** | messages, conversations, replies, keyboards | Telegram, Discord, Slack, webhook URLs |
| **AI** | prompts, completions, chat messages, tokens | OpenAI, Anthropic, Ollama, model names, API keys |
| **Media** | media items, playback, libraries, metadata | Plex, Jellyfin, local filesystem, S3 |
| **Storage** | entities, repositories, save/load/query | YAML, JSON, SQLite, file paths, directory structure |
| **Finance** | transactions, accounts, budgets, categories | Buxfer, Plaid, CSV imports, bank APIs |
| **Fitness** | activities, workouts, heart rate, calories | Strava, Garmin, Apple Health, FIT files |
| **Audio/Video** | media type (audio vs video), duration, bitrate | MP3, MP4, codec names, container formats |
| **Config** | system/household/user scopes, feature flags | YAML structure, file locations, env vars |
| **Time** | dates, timestamps, timezones, durations | moment.js internals, date-fns, cron expressions |
| **Users** | userId, householdId, permissions, roles | auth tokens, session storage, OAuth providers |

---

## Import Rules

### ALLOWED imports

- The domain - entities, value objects, domain services
- `#system/utils/*` - pure utilities (time, errors), except `FileIO.mjs`
- The owner's own ports, and `#apps/common/ports/*`
- Another owner's entry whose role is `domain` or `application` (see [owner entry roles](./ddd-reference.md#owner-entry-roles))
- External packages for domain logic (`moment-timezone`)

### FORBIDDEN imports

- Adapters - never import one directly
- Rendering - inject a port; applications do not import presentation implementations
- API - HTTP behavior belongs in the API layer
- `#system/config/*` - config internals (paths, loaders)
- `#system/utils/FileIO.mjs` and Node's `fs`, `path`, `os`, `crypto`, `stream`, `child_process`, `vm` - use a port
- Vendor SDKs

The layer audit also refuses global `fetch`, global timers, `process`, a generic event bus and calls on the config service.
`Date.now()` and `new Date()` are being removed: `apps-no-ambient-clock` has a baseline that may only fall. Inject a clock.

---

## Naming Rules

### In code

- Use generic names: `messagingGateway`, `aiGateway`, `mediaRepository`
- Never: `telegramClient`, `openaiService`, `plexAdapter`

### In comments/docstrings

```javascript
// GOOD
@param {Object} deps.messagingGateway - Gateway for sending messages

// BAD
@param {Object} deps.messagingGateway - TelegramAdapter instance
```

---

## Constructor Validation

Required dependencies throw; optional dependencies default gracefully:

```javascript
constructor(deps) {
  // Required - fail fast. A missing dependency is a wiring fault, so a plain Error is enough
  if (!deps.messagingGateway) throw new Error('messagingGateway is required');

  // Optional - graceful default
  this.#logger = deps.logger || console;
}
```

---

## Port Interfaces

**Ports** are abstract interfaces that define what the application layer *needs* without specifying *how*.

**Location:** `application/ports/` of the owner. Ports that many owners use, such as `IMessagingGateway` and `IAIGateway`,
are in `3_applications/common/ports/`.

### Port interface example

```javascript
// __app_modules/wellness/nutribot/server/application/ports/IImageDownloader.mjs
/** Application-owned capability for retrieving image bytes. */
export class IImageDownloader {
  async download(_url) {
    throw new Error('IImageDownloader.download must be implemented');
  }
}
```

The adapter extends the class, so a missing method fails with the port's name. Some owners write a typedef and a check function
instead, such as `isOccurrenceRepository`. The use case then checks each dependency when it is built. The audit counts a port
that nothing imports (`ports-zero-importers`) and an adapter that does not extend its port (`adapters-port-not-extended`).

**Why here and not in the domain?**

- Ports define what the *application* needs from the outside world
- Domain layer is pure business logic with no external dependencies
- Adapters *implement* these ports

---

## Path and Configuration Rules

### No Path Construction

Application layer never builds file paths:

```javascript
// BAD - application knows path structure
const dataPath = `${dataDir}/users/${username}/lifelog/journalist`;
this.#repository = new Repository({ dataPath });

// GOOD - the datastore is injected and knows its own paths
const entries = await this.#journalEntries.findByDateRange(conversationId, startDate, endDate);
```

### No Config Structure Knowledge

Application receives values, doesn't know where they came from:

```javascript
// BAD - knows config key names and structure
const auth = this.#configService.getUserAuth?.('payroll');
const baseUrl = auth.base_url || auth.base;
const authKey = auth.cookie_name || auth.authkey;

// GOOD - receives pre-resolved config object
constructor(deps) {
  this.#payrollConfig = deps.payrollConfig; // { baseUrl, authKey, ... }
}
```

### Scope Awareness Only

Application may know *which scope* to use, not *how scopes are stored*:

```javascript
// GOOD - knows conceptual scopes
const log = await this.#foodLogStore.findById(userId, logId);
const session = await this.#sessionStore.findById(sessionId, householdId);

// BAD - knows storage details
const householdFitnessConfig = yaml.load(`${dataDir}/household/fitness/config.yml`);
```

---

## Error Handling

### Throw, Don't Return Failure Objects

This is about faults. An answer the use case expects, such as `conflict` or `not_found`, is returned by name: see
[outcomes and faults](./patterns-and-antipatterns.md#6-outcomes-are-returned-faults-are-thrown).

```javascript
// BAD - silent failure
catch (error) {
  return { success: false, error: error.message };
}

// GOOD - let errors propagate
catch (error) {
  this.#logger.error?.('usecase.operation.failed', { error: error.message });
  throw error;
}
```

### Log Silent Degradation

When optional features fail, log it:

```javascript
// BAD - swallowed silently
try {
  classification = await this.#classifyProduct(product);
} catch (e) { }

// GOOD - logged degradation
try {
  classification = await this.#classifyProduct(product);
} catch (e) {
  this.#logger.warn?.('classify.failed', { error: e.message });
}
```

### No Vendor-Specific Error Handling

```javascript
// BAD - knows about Telegram errors
const isTelegramError = error.message?.includes('Telegram error');

// GOOD - generic transport error
const isTransportError = error.code === 'ETIMEDOUT' ||
  error.code === 'ECONNRESET' ||
  error.isTransient === true;
```

---

## Anti-Patterns Summary

| Anti-Pattern | Example | Fix |
|--------------|---------|-----|
| **Vendor name in code** | `telegramGateway`, `plexClient` | Use `messagingGateway`, `mediaRepository` |
| **Vendor name in comments** | `// TelegramAdapter instance` | `// Gateway for sending messages` |
| **Direct adapter import** | `import { TelegramAdapter } from '#adapters/...'` | Inject via container |
| **Path construction** | `` `${dataDir}/users/${id}/file.yml` `` | Delegate to repository |
| **Config key knowledge** | `config.getUserAuth('payroll').base_url` | Receive resolved config object |
| **Format-specific logic** | `if (file.endsWith('.mp4'))` | Use `mediaItem.type === 'video'` |
| **Vendor error parsing** | `error.message.includes('Telegram')` | Use error codes or `isTransient` flag |
| **fs/path imports** | `import fs from 'fs/promises'` | Use repository methods |
| **SDK imports** | `import OpenAI from 'openai'` | Use injected `aiGateway` |
| **Silent catch blocks** | `catch (e) { }` | Log with `logger.warn?.()` |
| **Reading the clock** | `Date.now()` | Use an injected clock |

---

## Container Pattern

An application with many use cases has a Container that hands them their dependencies. Composition builds the adapters and passes them in. A small owner needs no container: its composition builds the use cases directly.

### Container Responsibilities

```javascript
// __app_modules/wellness/nutribot/server/application/NutribotContainer.mjs (shortened)

export class NutribotContainer {
  // Adapters, injected from outside
  #messagingGateway;
  #foodLogStore;

  // Use cases, created here on first use
  #discardFoodLog;

  constructor(config, options = {}) {
    this.#messagingGateway = options.messagingGateway;
    this.#foodLogStore = options.foodLogStore;
    this.#logger = options.logger || console;
  }

  getDiscardFoodLog() {
    if (!this.#discardFoodLog) {
      this.#discardFoodLog = new DiscardFoodLog({
        messagingGateway: this.#messagingGateway,
        foodLogStore: this.#foodLogStore,
        logger: this.#logger,
      });
    }
    return this.#discardFoodLog;
  }
}
```

### Container Rules

| Rule | Rationale |
|------|-----------|
| Containers receive adapters, create use cases | Single point of wiring |
| Use lazy initialization (`if (!this.#x)`) | Avoid creating unused instances |
| Validate required dependencies in getters | Fail fast with clear errors |
| Never import adapters in container | Adapters injected by composition |

> **Containers never import concrete adapters — no exceptions (Decision D1).** Composition builds the concrete adapters and injects them.

---

## File Structure

```
<owner>/server/application/       (or 3_applications/{app}/)
├── ports/                    # What the application needs (I{Noun}{Role}.mjs)
├── usecases/                 # Business workflows ({Verb}{Noun}.mjs)
├── services/                 # Services shared by use cases (optional)
└── {App}Container.mjs        # Hands dependencies to use cases (optional)
```

### Naming Conventions

| Type | Pattern | Examples |
|------|---------|----------|
| Use cases | `{Verb}{Noun}.mjs` | `LogFoodFromText`, `SendMorningDebrief`, `ProcessVoiceEntry` |
| Ports | `I{Noun}{Role}.mjs` | `IMessagingGateway`, `IFoodLogDatastore`, `INoteRepository` |
| Containers | `{App}Container.mjs` | `NutribotContainer`, `JournalistContainer` |
| Services | `{App}Service.mjs` | `HarvesterService`, `FinanceHarvestService` |
