# Backend Architecture

What the shared server code in `__backend/` holds, and how harvested data, schedules and
the admin API work. Two other pages own the neighbouring subjects:

- [Contributor map](project-layout.md): where to put new code. Most features live in
  `__app_modules/` and `__capabilities/`, each with its own `server/` folder.
- [DDD reference](layers-of-abstraction/ddd-reference.md): what each layer is, and
  [what may import what](layers-of-abstraction/ddd-reference.md#the-dependency-rule).

## The shared layers

`__backend/index.js` starts the server. It serves pages, the API, webhooks and `/ws` on one
port: the port in `app.ports`, or that port plus one in development, where Vite holds the first.
`__backend/src/app.mjs` builds the app.

| Folder in `__backend/src/` | Holds |
|---|---|
| `0_system/` | Configuration, secrets, logging, the clock, file access, HTTP helpers, the scheduler |
| `1_adapters/` | Shared code for outside services: AI, harvesters, messaging, hardware, proxies, the WebSocket event bus |
| `1_rendering/` | Shared drawing for paper and images: canvas, PDF, QR codes, placeholders |
| `2_domains/` | Shared business rules, and the kernel in `core/` |
| `3_applications/` | Shared use cases and the ports they need |
| `4_api/` | Shared routers and middleware. `v1/routers/api.mjs` maps each path under `/api/v1` to its router |
| `5_composition/` | Builds everything and hands each part what it needs. `bootstrap.mjs` holds the shared factories, `modules/` the wiring of one feature each |

An application's or capability's own `domain/`, `application/`, `adapters/`, `rendering/`, `api/`
and `composition/` folders follow the same rules as the numbered ones. The guides for each
layer: [domain](layers-of-abstraction/domain-layer-guidelines.md),
[application](layers-of-abstraction/application-layer-guidelines.md),
[API](layers-of-abstraction/api-layer-guidelines.md),
[rendering](layers-of-abstraction/rendering-layer-guidelines.md),
[adapter](adapter-layer-guidelines.md) and
[system](layers-of-abstraction/system-layer-guidelines.md).

## Harvesters

A harvester reads one outside service and saves the result. Most live in
`__backend/src/1_adapters/harvester/`. `createHarvesterServices` in `bootstrap.mjs` registers
them, and `HarvesterService` runs one by its service id, from the scheduler or from
`/api/v1/harvest/:serviceId`.

Some services answer two questions: what happened, and what is waiting. The answers are kept in
separate files, so that a snapshot never overwrites history.

| Store | Path | Shape | Examples |
|---|---|---|---|
| `YamlLifelogDatastore` | `users/{username}/lifelog/{service}` | Keyed by date | Sent mail, finished tasks, past events |
| `YamlCurrentDatastore` | `users/{username}/current/{service}` | Replaced on each run | Unread mail, upcoming events |

Gmail and Google Calendar write both. Weather belongs to the household and goes to its shared
store. An entropy source chooses its store with `dataSource: lifelog` or `dataSource: current`.

## Scheduled jobs

Jobs are listed in `data/system/config/jobs.yml`. When each last ran is kept in
`data/system/scheduling/`. The scheduler starts only in the container, or when
`ENABLE_CRON=true`, and only when `scheduler.enabled` allows it for the environment. So a
development server does not run the household's jobs a second time.

| Route under `/api/v1/scheduling` | What |
|---|---|
| `GET /status` | Scheduler state |
| `GET /jobs` | The jobs |
| `GET /running` | Jobs running now |
| `POST /run/:jobId` | Run one job |

### What a scheduled run reports

The scheduler records a job as failed only when its handler rejects. A handler that returns an error as a value looks like a success. So a run that achieved nothing it was asked to do rejects: the service it needs is down, or every item failed. A run that did part of the work resolves, and logs each item that failed. A run with nothing to do, or for a feature that is not set up, resolves.

A job that moves rows between files saves the new place first and rejects when that save is not confirmed, so the rows stay where they were. The `archive-rotation` job works this way: an archive it cannot read or save leaves the recent file whole, and the next run tries again.

## Admin API

`__backend/src/4_api/v1/routers/admin/index.mjs` exports `createAdminRouter`, which mounts one
router per admin subject under `/api/v1/admin`. Some come from an owner: the list editor, art,
sheet music and State Gates, for example. A router whose dependencies are missing is not mounted.

### Config files

`/api/v1/admin/config` reads and writes YAML files, for the YAML editor and the forms built on it:

- `GET /files` lists the files that can be edited.
- `GET /files/*` reads one, as raw YAML and as a parsed object.
- `PUT /files/*` writes one, from raw YAML or a parsed object. It needs the revision that was read,
  and answers 409 when the file has changed since.

Allowed files are those in `system/config/` and app settings approved by path in
`HOUSEHOLD_APP_CONFIG_ADMIN_ACCESS` in `shared/contracts/householdConfig.mjs`. The credential folders and `system/config/auth.yml` are
masked: never read or written here. Paths outside the data folder are refused.

See [Admin components](../admin-components.md) for the browser side.
