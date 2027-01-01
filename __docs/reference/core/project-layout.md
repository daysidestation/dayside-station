# Contributor map

Start with the [contributor rules](./governance.md) for contracts, examples and enforcement. Use this map to find the files and their owners.

Most feature work belongs in `__app_modules/<category>/<app>/`. Each application owns the
surfaces it needs: `server/`, `browser/`, `cli/`, `portable/`, and `services/`.
Tests for that feature usually live beside its implementation.

The [application index](../../../__app_modules/README.md) groups applications into
learning, games, wellness, media, household, personal, and money. Categories help
contributors browse related applications; ownership and dependency checks remain
at the application level.

The [application model](./application-model.md) says what a WebApp, StationApp, Applet, Widget and panel are, and where
each gets its data. See the [application taxonomy and registration spec](../../../docs/superpowers/specs/2026-12-28-application-registry-design.md)
for WebApps, StationApps, Applets, Widgets and their ownership.

| Root | Responsibility |
| --- | --- |
| `__app_modules/` | Application features, integrations, UI, commands, and owned satellites |
| `__capabilities/` | Shared features such as playback, content catalogs, printing, and device control |
| `__backend/` | Server entry point, system infrastructure, configuration, and installed composition |
| `frontend/` | Browser entry point, routing, application composition, and shared styles |
| `shared/` | Portable contracts and utilities |
| `tools/cli/` | Stable command entry points; application commands forward to their owner |
| `tests/` | Shared test helpers, fixtures, harnesses, and cross-feature tests |
| `tools/scripts/` | Development, build, and architecture checks |
| `tools/docker/` | Production image, entry point, and test compose |
| `__platforms/` | Platform build projects and device tools |
| `__docs/` | Configuration, architecture, feature references, and runbooks |

The double underscore identifies a developer-focused source or documentation
root. Runtime import aliases such as `#system/*` and `#backend/*` retain their
names; their package mappings point to the renamed directories.

Application owners expose reviewed entry points listed in
[`owner-entry-policy.mjs`](../../../tools/scripts/owner-entry-policy.mjs). Code in one
owner uses those entries to reach another owner. Capabilities provide shared
behavior without depending on application modules. Server domain, application,
adapter, rendering, API, and composition boundaries remain enforced by the
architecture checks. An owner may have several entries: a named facet, such as
School's `teacher-panel.mjs`, exposes one purpose and is reviewed like the rest.
The [DDD reference](layers-of-abstraction/ddd-reference.md#owner-entry-roles)
explains the role each entry has.

A capability's server is laid out as `domain/`, `application/` (`ports/`,
`usecases/`, `contracts/`), `adapters/`, `api/`, one `composition.mjs` that
builds and wires its adapters, and one `public.mjs` that other owners import.
`__capabilities/state-gates/server` and `__capabilities/location/server` follow
this shape. Location is the household location service: phone ingest, the
timeline, named places and the phone gap watch; see
[Location](../integrations/location.md).

Root, frontend, and backend dependencies retain separate installations.
`npm run prepare` links each owner's server and browser dependencies to the
appropriate installation. `node tools/scripts/setup-owner-dependencies.mjs --check`
verifies those links.

Follow the [API contract playbook](../../runbooks/api-contract-playbook.md) for
adding, changing or retiring routes and other registered operations.

Reusable HTTP test transports live in `tests/_lib/memory-http/`.

Personal data, authoring drafts, logs, coverage, and scratch captures stay out
of version control. `_deleteme/` is an ignored local quarantine.

School's maintained example decks and vocabulary packages live in
`__app_modules/learning/school/seeds/`. Their YAML ships with the module in the Docker
image; installed copies belong in the external data and media directories.

Tool configs live with their workflows: test runners use
`tests/_infrastructure/config/`, and nodemon uses `tools/scripts/config/`.
Run one test file with `npm run test:file -- <path>`, or use
`npm run test:browser -- <path>` for browser tests. The specialized teacher
and reading commands keep their existing npm names.

Project history lives in `ops:docs/project-history.md`; branding sources and
font licenses live in `__docs/assets/branding/`. The local agent settings
example is `__docs/ai-context/CLAUDE.local.example.md`. Root agent entry files, package manifests, Git ignore files, and `.nvmrc`
remain at the root. The environment template lives in
[`__docs/configuration/`](../../configuration/.env.example), the optional VS Code
workspace is [under `__docs/`](../../DaysideStation.code-workspace), and the
main Docker build uses [`Dockerfile.dockerignore`](../../../tools/docker/Dockerfile.dockerignore).
That image holds no device code. When a page needs a file from a device folder, such as `<owner>/chromium/`, admit that one
file in `Dockerfile.dockerignore` and in the Dockerfile's "Unexpected device input" check. The build stops on any other.

## Register an application or feature

1. Add `__app_modules/<category>/<app>/manifest.yaml`. Shell entries live in
   `frontend/src/composition/manifest.yaml`. The compiler also reads an optional
   `manifest.yaml` in the backend composition folder, for backend features that
   belong to no application. None exists today; add it only for such a feature. Use one YAML document with unique
   keys, no aliases or tags and no parallel `manifest.mjs` or `manifest.yml`.
   Declare `owner`, `experiences` and `features`. Use `[]` for an empty list.
   Keep household settings in configuration. Use `id` for the machine name,
   `label` for display and `entry.file` and `entry.exported` for public exports.
   Give standalone StationApps `kind: station`, a home route, an icon, a description
   and a `stationOrder` for the launcher. The existing `order` controls route order.
2. Give each experience a stable ID and feature ID, or `null` for an always available
   experience. Declare launch and widget presentations together when they share an ID.
   Enable `launch.appContainer` only for public screen apps. Set `launch.order` for
   portable lists and use `launch.browserOrder` only when browser search differs.
   Set `launch.call: true` on an app that is a live call: a widget underneath then never clears it by itself.
   The compiler derives screen keys and route prefixes. List only extra pages on a feature.
3. Keep persisted IDs when changing a label. For a renamed entry, retain the old launch
   key in `launch.aliases` or keep an additional route. Use `redirectTo` only when
   navigation should change the URL. Before removal, migrate saved references and
   check menus, layouts, deep links and feature settings.
4. Review each route independently in `frontend/api.contract.yml` following the
   [API contract playbook](../../runbooks/api-contract-playbook.md). Confirm the
   installed route, gate and activity ID. A manifest grants no access.
   For a new WebApp renderer, request review of the shell template in
   [routes.mjs](../../../tools/scripts/registration/routes.mjs) and its access policy in
   [browserEntryContract.mjs](../../../__backend/src/5_composition/access/browserEntryContract.mjs).
   Match the SPA declaration's renderer, surface and access requirements to the reviewed wrapper.
5. Run `npm run registration:generate` from the repository root after every change,
   including deletions. Review and commit the generated changes with the manifest.
   Check `shared/registration/generated/inventory.json` for output paths.
   Run `npm run registration:check` and
   `node_modules/.bin/vitest run --config tests/_infrastructure/config/vitest.config.mjs tests/unit/registration frontend/api.contract.test.mjs`.
   Review any deliberate compatibility changes against the observed baseline.

Each `launch` and `widget` also declares `data` (`none`, `host`, `self` or `mixed`), and one that waits declares a
`placeholder` with its own shape. See [loading shapes](./loading-shapes.md).

## Give a child a capability

Declare the service name in the owner's launch or widget `requires` or `optional`
array and regenerate the registry. Declare named widget data sources in
`dataSources` for built-ins or `inputs` for Fitness dashboard widgets.
Supply a narrow binding from the host and read it through `usePresentation()`
from `__capabilities/screen-host/browser/runtime.mjs`. Reuse station input,
settings and activity ownership. Keep device handles, credentials and the queue
in the host. Missing required services prevent mounting. Test optional services
both present and absent. A binding cannot grant access or resolve a pending check.

Register child subscriptions and track cleanup with `lifecycle.own(stop)`.
The returned function releases early. The scope also disposes services with a
`dispose` method, so pass a child-specific wrapper around shared resources.
Use `lifecycle.signal` to ignore late responses after teardown.

For an ordinary exit, including Back, dismissal or remote replacement, call
`lifecycle.close(result)`. An applet can register a save check with
`lifecycle.guard` and return `{allow, persisted}`. A fixed widget has no close
action. A dismissible widget can request removal of its own placement. Only the
host can revoke a scope on access loss or teardown. Revocation aborts immediately
and skips guards. Keep recoverable drafts before shutdown.

Migrate one child at a time to a single exit path. Retire AppContainer's `clear`
prop and the item launch `onExit` bridge when their respective last consumers
use scoped close. In Fitness, replace `onClose` with scoped close and
`registerCloseGuard` with scoped guard, then remove each adapter after its last
consumer migrates. Weekly Review already uses scoped exit in both presentations.
Use `tests/unit/registration/handoff.test.jsx` to check ownership across hosts.

## Configure a StationApp

Mount `StationApp` from `__capabilities/screen-host/browser/station.mjs` inside
the existing access gates. Pass a stable `kind` and verified `deviceId`
(null for a browser trial) as props or in `config`. Supply layout, input
requirements and domain ports in `config`. Read geometry, connection,
settings, input, inputHealth and controls through
`useStation()`. Nested mounts inherit the outer owner. Keep one mix, input
manager and publication lifecycle per station. School opts in on standalone
learner routes. Layout widgets and previews stay embedded. The teacher
console and Dayside Station launcher stay outside this shell.

Keep physical bindings in device configuration. Check authorization for
the exact target before exposing controls. Never infer access from a route
or configured ID, issue automatic power commands or end a session solely
on a remote request. Missing snapshot access must leave local input usable.

The shell calls `useStationConfig(kind, deviceId, layout)`. The portable resolver applies
these layers in order. Later settings win by leaf, including zero and false.
Arrays replace earlier arrays.

| Source | Settings |
| --- | --- |
| `builtin` | Diagnostics off |
| `fleet` | `stationDefaults` in [hardware/devices.yml](../../../__config/templates/household/hardware/devices.example.yml) |
| `kind` | `stationTypes[kind]` alongside `devices` in that file |
| `legacy` | Existing layout settings such as `input.type` and `resolution` |
| `device` | `devices[id].station` in the hardware file |
| `instance` | Top-level `station` in the [screen layout](../../../__config/templates/household/screens/kitchen.example.yml) |

Use `values` for effective settings and `sources['audio.level']` to see which
layer supplied a value. Invalid settings are skipped and listed by layer and
path in `issues`. Input accepts a primary `type` and a `types` list of keyboard,
numpad, remote, touch, mouse, pointer or gamepad. A list replaces the
previous selection and an empty list disables station input adapters.
Native browser controls still work. A failed adapter reports degraded
input while working adapters stay available. Resolution width and height
are positive integers. When both are set, `geometry.scale` and
`--station-scale` give the uniform fit for a fixed design surface.
Responsive layouts can keep using the actual station bounds. Audio level and ceiling use 0–1. The lowest ceiling applies across
all layers. A false `controls.volume` or `controls.mute` stays disabled.
`audio.mute` and `diagnostics` are booleans.

`useDeviceConfig(options, kind, deviceId)` retains the device directory and
returns the selected fleet, kind and device overrides under `stationSettings`.
Keep hardware bindings, IDs and permissions in their existing owners. Settings
grant no access and leave [DeviceSnapshot enrollment](../devices/device-snapshot.md) unchanged.

### Inspect a station in Admin

Open Household → Devices, select the device and open Settings. Choose a
station type to preview fleet, type and device policy. The selector only
changes the preview. Layout and instance settings are resolved on the
station itself. Save to change this device or clear an override to inherit.
Visible stations refresh policy every 30 seconds and on return to the
foreground. A failed refresh retains the last policy for the same identity.

On devices with a screen source, expand Station monitor to see activity
allowed by DeviceSnapshot. Health and input history also require a verified
device ID, Diagnostics enabled and VictoriaLogs configured. The station
reports its display and input status while visible, on changes and every
minute. The open monitor checks the last hour every five seconds and shows
up to eight recent input outcomes. The timestamp identifies the last report.
An empty history alone does not establish that a device is offline.
Input records include device class, semantic action and disposition.
They exclude key text, coordinates, credentials and command payloads.
