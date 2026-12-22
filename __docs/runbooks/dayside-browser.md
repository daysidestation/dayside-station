# DaysideBrowser

DaysideBrowser is an independently deployed browser extension under
`__capabilities/content-catalog/services/dayside-browser`. Its shared browser pool and exact operation
registry are provider-neutral. **No operation is registered today**: the server
answers `/health` and refuses every operation as unknown (HTTP 404), and no backend
code calls it, so a deployment does not need it. A provider that needs a browser adds its own typed
operation, with its own schema, policy, backend port, gateway, and tests, and registers
it in `src/server.mjs`. There is no generic navigate, evaluate, fetch, or proxy API.

## Deployment and configuration

Build the pinned Playwright image and package together: both currently use
`1.63.0`, with the `v1.63.0-noble` official image. Validate the supplied compose
configuration before deployment:

```sh
npm test --prefix __capabilities/content-catalog/services/dayside-browser
docker compose -f __capabilities/content-catalog/services/dayside-browser/docker-compose.yaml config --quiet
docker compose -f __capabilities/content-catalog/services/dayside-browser/docker-compose.yaml build
```

Production wiring is checked in at `tools/docker/dayside-browser.compose.yaml`. It
is an overlay for the authoritative backend Compose service name
`daysidestation` documented in `__docs/runbooks/docker-compose-production.md`.
Build the reviewed sidecar from the repository root, then merge the image-only
overlay with the environment's base Compose file. Keeping the overlay
image-only prevents Compose from resolving its build context relative to an
external base file. The overlay durably joins
both services to `dayside-private` and injects
`DAYSIDE_BROWSER_URL=http://dayside-browser:3000` into the backend:

```sh
docker build -t dayside-browser:1.63.0 __capabilities/content-catalog/services/dayside-browser
docker compose -f '<production-base-compose.yml>' \
  -f tools/docker/dayside-browser.compose.yaml config --quiet
docker compose -f '<production-base-compose.yml>' \
  -f tools/docker/dayside-browser.compose.yaml up -d
```

The base file must define `services.daysidestation`; a different local name
must be normalized in that base file rather than silently editing the overlay.
The authoritative base shape uses its Compose `default` network; the overlay
lists both `default` and `dayside-private` so adding the sidecar does not
replace that existing attachment. A deployment whose base renamed `default`
must normalize that existing network as `default` in its base file before
merging this overlay. Preserve all other services.

Publish no sidecar host port. Mount no Dayside Station data or credential files and
pass no account credentials in its environment. Preserve `pwuser`, read-only
root, tmpfs storage, dropped capabilities, no-new-privileges, init, and resource
limits. Chromium needs outbound HTTPS, so this bridge is not Docker
`internal: true`. Browser interception enforces provider destinations; a
deployment firewall/proxy may additionally constrain egress. Bridge isolation
alone does not constrain outbound destinations after a container compromise.

Deploy or update only within the environment's authorized deployment workflow.
The standalone extension compose file does not attach or restart an existing
backend; use the production overlay for durable stack deployment.
Consult `.claude/settings.local.json` and `CLAUDE.local.md` for actual hosts,
paths, stack names, and deployment authority.

## Health and failure handling

`GET /health` returns `{ "status": "ok" }`; the compose healthcheck uses the
container loopback interface. This checks HTTP liveness, not an authenticated
provider operation. Inspect only categorical `browser.operation` outcomes and
HTTP status. Never turn on request-body, browser-console, network-trace,
cookie, or raw provider-error logging.

| Condition | Behavior / response |
| --- | --- |
| Invalid schema or origin | Rejected before browser work, HTTP 400. |
| Unknown operation | HTTP 404. |
| An operation already owns the browser slot | HTTP 409; no overlapping context. |
| An operation does not support what it was given | HTTP 422; no fallback inference. |
| Browser failure, disconnect, poisoned pool | Categorical failure, HTTP 502 when connected. |
| Operation deadline | HTTP 504; context cleanup runs. |

The pool runs one operation at a time, with a fresh nonpersistent context per
operation. Unresolved acquisition or hung cleanup poisons the pool to prevent
overlap; restart the sidecar through the normal operational workflow to recover.
Investigate recurring categorical failures before retrying. A healthy HTTP
endpoint alone cannot prove the pool or provider contract is ready.

## Security boundary and provider updates

An operation receives only what it needs for one job: never an account credential,
cookie, or storage value. It returns typed, validated data and nothing the browser
holds. Its policy names the exact origins it may reach and aborts everything else
before egress. Contexts are neither reused across operations nor persisted.

Caller disconnect and the pool deadline feed an operation-owned abort signal. The
single slot remains owned until the operation settles and its context closes within the cleanup bound. If work ignores abort,
the pool is poisoned and rejects later operations rather than overlap external
work; restart the sidecar through the normal workflow.

For a provider or Playwright update, capture only authorized sanitized evidence,
add a failing regression for the changed contract, and review any policy change.
Do not widen host/path rules merely to make a timeout disappear. Keep image and
npm versions aligned, update the lockfile, rebuild, and run focused and full backend
gates plus extension tests before rollout.
