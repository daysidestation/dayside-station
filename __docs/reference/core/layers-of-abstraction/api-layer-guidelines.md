# API Layer Guidelines

> Guidelines for the HTTP translation layer: `server/api/` of each owner (`__app_modules/<category>/<app>/`, `__capabilities/<capability>/`), and `__backend/src/4_api/` for shared routers, middleware and helpers.

---

## Core Principle

**The API layer translates HTTP requests into application layer calls and formats responses. It contains no business logic and no wiring.**

The API layer is a driving adapter - it drives the application from HTTP. Its only job is translation:
- Parse HTTP request → call use case → format HTTP response
- Handle HTTP-specific concerns (status codes, headers, content types)
- Apply HTTP middleware (auth, logging, rate limiting)

**The Thin Layer Test:** If your router or handler contains business logic, validation rules, or instantiates adapters, it doesn't belong in the API layer.

**What the API layer does NOT know:**
- How entities are structured or validated (domain layer)
- What external services exist (adapters layer)
- How dependencies are wired together (composition)
- Business rules or workflows (application layer)

| Layer | Responsibility |
|-------|----------------|
| **Composition (5_composition)** | Builds adapters, use cases and routers |
| **API (4_api)** | HTTP ↔ application translation |
| **Application (3_applications)** | Orchestrates use cases via containers |
| **Domain (2_domains)** | Pure business logic |
| **Adapters (1_adapters)** | External system integration |
| **Rendering (1_rendering)** | Server-side presentation (thermal, PDF) |
| **System (0_system)** | Runtime utilities |

---

## Import Rules

### ALLOWED imports

| Source | Examples |
|--------|----------|
| `0_system/utils/` | `nowTs()`, `shortId()`, pure utilities |
| `0_system/http/middleware/` | `tracingMiddleware`, `errorHandlerMiddleware` |
| `4_api/utils/`, `4_api/v1/middleware/` (`#api/*`) | Shared HTTP helpers and middleware |
| Another owner's entry with the `api` role | A shared route or request parser |

### FORBIDDEN imports

| Forbidden | Why | Instead |
|-----------|-----|---------|
| `3_applications/*` | Containers are injected | Receive via factory params |
| `1_adapters/*` | Webhook handlers, parsers are injected | Receive via factory params |
| `2_domains/*` | API has no domain knowledge | Work with plain objects from use cases |
| `0_system/config/` | Config values come from composition | Receive resolved values via params |
| `#system/utils/FileIO.mjs`, `fs`, `path`, `os`, `crypto`, `stream`, `child_process` | API does no I/O of its own | Call a use case |
| Global `fetch` and `process` | Hidden dependencies | Inject what the route needs |

### The Injection Rule

Everything except system utilities comes through the factory function:

```javascript
// BAD - router imports and instantiates adapter
import { TelegramWebhookParser } from '#adapters/telegram/TelegramWebhookParser.mjs';
const parser = new TelegramWebhookParser({ botId });

// GOOD - router receives pre-built handler
export function createNutribotRouter(nutribotApi, { webhookHandler, secretToken, logger }) {
  // webhookHandler already has parser wired in
}
```

**Composition is the only place where layers meet**: `5_composition/` and the `server/composition/` of each owner.

---

## File Structure

```
<owner>/server/api/           # Routers and handlers of one app or capability
__backend/src/4_api/
├── v1/
│   ├── routers/              # Shared routers. index.mjs also re-exports the owners' routers
│   │   ├── api.mjs           # Mounts every router under /api/v1
│   │   └── admin/
│   ├── handlers/             # home-dashboard
│   ├── middleware/           # Webhook validation and idempotency, dev proxy, SchoolCalc ingress
│   ├── parsers/              # Content query and range parsing
│   ├── presenters/           # Domain result to response shape
│   └── utils/
├── middleware/               # Identity, access, household and device resolution
├── setup/                    # First-run setup routes
└── utils/                    # validation, responses, internalError, wildcard, ...
```

Where to mount a new route, and how its contract is registered, is in the
[API contract playbook](../../../runbooks/api-contract-playbook.md).

---

## Versioning Strategy

**Version is a folder and a mount path, not a name.** Routers and handlers never contain version numbers. There is one version,
`/api/v1`. A changed operation stays compatible or is retired through the playbook.

---

## Router Patterns

### Factory Signature

Routers take one object of named dependencies:

```javascript
/**
 * @param {Object} deps
 * @param {Function} deps.generateQRCode
 * @param {Object} deps.contentExpression
 * @param {Object} [deps.logger]
 */
export function createQRCodeRouter({ generateQRCode, contentExpression, logger = console } = {}) {
  const router = express.Router();
  // ... mount routes
  return router;
}
```

Some routers take the application service first and the rest as options: `createNutribotRouter(nutribotApi, options)`.

### Router Responsibilities

| Do | Don't |
|----|-------|
| Mount handlers at endpoints | Instantiate adapters |
| Apply middleware to routes | Contain business logic |
| Configure route-level options | Import from adapters or applications |
| Return configured Express Router | Access config directly |

### Standard Router Structure

```javascript
export function createExampleRouter({ exampleApi, logger = console }) {
  const router = Router();

  // 1. Apply middleware
  router.use(tracingMiddleware());

  // 2. Mount handlers
  router.get('/report', asyncHandler(exampleReportHandler({ exampleApi, logger })));

  // 3. Apply error handler
  router.use(errorHandlerMiddleware());

  return router;
}
```

Do not add `requestLoggerMiddleware`. `app.mjs` mounts it once for all of `/api/v1`, and a second mount logs each request twice.

---

## Handler Patterns

### Factory Pattern (Always)

Handlers are always factory functions that return Express handlers:

```javascript
// 4_api/v1/handlers/home-dashboard/toggle.mjs
export function homeDashboardToggleHandler({ operation }) {
  return async (req, res) => {
    const source = { ...req.query, ...req.body };
    const entityId = requireParam(source, 'entityId');
    const desiredState = requireParam(source, 'desiredState');
    const result = await operation.execute({ entityId, desiredState });
    res.json(result);
  };
}
```

### Handler Responsibilities

| Do | Don't |
|----|-------|
| Extract data from request | Contain business logic |
| Call an injected use case or application service | Catch and swallow errors |
| Format successful responses | Import from adapters or domains |
| Log request metadata | Instantiate services |

### Naming Convention

**`{domain}{Action}Handler`**

| Good | Bad |
|------|-----|
| `nutribotReportHandler` | `getReport` |
| `homeDashboardToggleHandler` | `handleToggle` |

### Error Handling

Handlers let errors propagate. Middleware handles translation:

```javascript
// GOOD - let errors propagate
export function exampleHandler(deps) {
  const { container, logger } = deps;

  return async (req, res) => {
    // No try/catch - errorHandlerMiddleware catches
    const result = await container.getUseCase().execute(req.body);
    res.json(result);
  };
}

// BAD - swallowing errors
return async (req, res) => {
  try {
    const result = await container.getUseCase().execute(req.body);
    res.json(result);
  } catch (error) {
    res.status(500).json({ error: error.message }); // Don't do this
  }
};
```

---

## HTTP Utilities

Shared HTTP helpers live in `4_api/utils/`. These are opt-in - handlers import what they need.

### Location

| File | Gives |
|---|---|
| `validation.mjs` | `requireParam`, `requireParams`: a missing value throws an error with status 400 |
| `responses.mjs` | `sendSuccess`, `sendError` |
| `internalError.mjs` | `sendInternalError`: the only way to answer 500 by hand (`api-handrolled-500` stands at zero) |
| `wildcard.mjs` | `splatPath`: the rest of a wildcard path |
| `accessErrorStatus.mjs` | HTTP status for an access error |
| `admittedTarget.mjs` | Whether a request matches the target it was admitted for |
| `participantHttp.mjs` | Viewer, body fields, `If-Match` and error answers of participant routes |

---

## Middleware

### Shared Middleware (0_system/http/middleware/)

Cross-cutting concerns that apply broadly:

- `tracingMiddleware` - Request tracing
- `requestLoggerMiddleware` - Request logging
- `errorHandlerMiddleware` - Error → HTTP status mapping
- `crossSiteGuard` / `corsOptionsFor` - Refuse cross-site writes; CORS only for `http.allowed_origins` (see `network-exposure.md`)
- `exceptPaths` - Keep app-wide middleware off routes that guard themselves
- `asyncHandler` - Async error wrapper

### Layer-Specific Middleware (4_api/middleware/)

- `householdResolver.mjs` - Resolve household context from requests
- `tokenResolver.mjs`, `deviceResolver.mjs`, `networkTrustResolver.mjs`, `screenIdentityResolver.mjs`, `serviceAccess.mjs` - Who or what is calling
- `accessGuard.mjs`, `permissionGate.mjs`, `featureGate.mjs`, `outsideDoor.mjs` - Whether the call may go on

---

## Anti-Patterns Summary

| Anti-Pattern | Example | Fix |
|--------------|---------|-----|
| **Adapter import** | `import { TelegramWebhookParser } from '#adapters/...'` | Receive via factory params |
| **Container import** | `import { NutribotContainer } from '#apps/...'` | Receive via factory params |
| **Domain import** | `import { Session } from '#domains/...'` | Work with plain objects |
| **Instantiating adapters** | `new YamlJournalDatastore({ dataRoot })` | Composition wires, router receives |
| **Business logic in handler** | `if (calories > 2000) grade = 'F'` | Move to domain or use case |
| **Config access** | `configService.get('nutribot.botId')` | Receive resolved values via params |
| **Swallowed errors** | `catch (e) { res.status(500).json({...}) }` | Let errors propagate, or use `sendInternalError` |
| **Version in names** | `createApiV1Router`, `nutribotV2Handler` | Use folder structure for versions |
| **Direct handler export** | `export async function handle(req, res)` | Factory pattern: `export function handler(deps) { return async (req, res) => ... }` |
| **Positional factory args** | `createRouter(container, logger, options)` | Deps object: `createRouter({ container, logger, ...options })` |

---

## JSDoc Conventions

### Router Factory

```javascript
/**
 * Create Example Express Router
 *
 * @param {Object} deps
 * @param {Object} deps.exampleApi - Application service
 * @param {Function} [deps.webhookHandler] - Pre-built webhook handler
 * @param {Object} [deps.logger] - Logger instance
 * @returns {import('express').Router}
 */
export function createExampleRouter(deps) {
```

### Handler Factory

```javascript
/**
 * Create report handler
 *
 * @param {Object} deps
 * @param {Object} deps.exampleApi - Application service
 * @param {Object} [deps.logger] - Logger instance
 * @returns {Function} Express request handler
 */
export function exampleReportHandler(deps) {
```

---

## Quick Reference

### Layer Boundaries

| API Layer KNOWS | API Layer DOES NOT KNOW |
|-----------------|-------------------------|
| HTTP verbs, status codes, headers | Domain entities, validation rules |
| Request/response formats | How adapters work internally |
| Which use case to call | How dependencies are wired |
| Route paths and middleware | Business logic or workflows |

### File Naming

| Type | Pattern | Examples |
|------|---------|----------|
| Routers | `{domain}.mjs` | `nutribot.mjs`, `fleet.mjs` |
| Handlers | `{resource}.mjs` | `report.mjs`, `directInput.mjs` |
| Handler functions | `{domain}{Action}Handler` | `nutribotReportHandler`, `homeDashboardToggleHandler` |
| Router factories | `create{Domain}Router` | `createNutribotRouter`, `createFleetRouter` |

### Import Cheat Sheet

```javascript
// ✅ ALLOWED
import { nowTs } from '#system/utils/index.mjs';
import { tracingMiddleware } from '#system/http/middleware/index.mjs';
import { requireParam } from '#api/utils/validation.mjs';

// ❌ FORBIDDEN
import { TelegramWebhookParser } from '#adapters/telegram/TelegramWebhookParser.mjs';
import { HarvesterService } from '#apps/harvester/HarvesterService.mjs';
import { ConversationId } from '#domains/messaging/value-objects/ConversationId.mjs';
```

### Dependency Flow

```
Composition
    │
    ├── Creates adapters (TelegramWebhookParser, etc.)
    ├── Creates containers and services (NutribotContainer, etc.)
    ├── Wires webhook handlers
    │
    └── Passes to router factories
            │
            └── Routers mount handlers
                    │
                    └── Handlers call the injected use case
```
