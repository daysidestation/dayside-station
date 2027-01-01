# Contributing to DaysideStation

**Start with the [contributor rules](../__docs/reference/core/governance.md).**
Pick what you are changing to find the owner, contract, worked example and checks.
Use this page for local setup and the [first widget walkthrough](#add-a-widget-and-a-shared-capability).

## Development Setup

### Prerequisites

- Node.js 22.23.2 (see `.nvmrc`)
- npm
- Docker (for testing containerized builds)

### 1. Clone and install

```bash
git clone https://github.com/daysidestation/dayside-station.git DaysideStation
cd DaysideStation
npm ci --legacy-peer-deps
cd frontend && npm ci --legacy-peer-deps && cd ..
cd __backend && npm ci --legacy-peer-deps && cd ..
```

Git hooks are installed by the root npm installation. In an existing checkout, run
`npm run hooks:install` after pulling the tooling move to update `core.hooksPath`. Update any external commands or jobs that use the old root-level `cli/`, `docker/`, or `scripts/` paths to use `tools/`.

For a first contribution, go straight to [the widget example](#add-a-widget-and-a-shared-capability)
after installation. The example and `npm run governance` work without a household,
credentials or running Station servers.

### 2. Configure for development

```bash
cp __docs/configuration/.env.example .env
# Set DAYSIDE_DATA_PATH to your own configuration/data directory.
# Set DAYSIDE_ENV to the environment you configure there.
```

Use the [configuration reference](../__docs/reference/core/configuration.md) for
the system, household, and integration configuration layout. Credentials and
personal data belong in that external directory.

For the shared VS Code settings, open the [Dayside Station workspace](../__docs/DaysideStation.code-workspace).

### 3. Start development servers

```bash
npm run dev
```

This starts both frontend and backend with hot reload. Logs are written to `dev.log`.

- Frontend: http://localhost:3111
- Backend: http://localhost:3112

## Project Structure

```
DaysideStation/
├── __app_modules/     # Application features: server, browser, CLI, satellites
├── __capabilities/    # Shared features
├── __backend/         # Server infrastructure and application composition
├── frontend/          # Browser shell, routing, shared UI
├── shared/            # Portable contracts and utilities
├── __docs/            # Maintained documentation
├── tools/             # CLI, Docker, and development tooling
├── tests/             # Shared tests, fixtures, and harnesses
└── __platforms/       # Platform projects and recipes
```

Start feature work in `__app_modules/<category>/<app>/`. Work on shared behavior in
`__capabilities/<capability>/`. Many tests live beside their source. Test runner configs live under
`tests/_infrastructure/config/`. See the
[contributor map](../__docs/reference/core/project-layout.md) for ownership and
dependency conventions.

## Add a widget and a shared capability

The [example application](../tools/governance/templates/__app_modules/category/reading-goal)
shows “Read for 15 minutes”. It imports a formatter from a
[shared browser capability](../tools/governance/templates/__capabilities/duration-label).
For a real change, keep code used by only one application inside that application.
Check for an existing capability before creating one.

### Copy the two owners

Run these commands once from the root of a clean checkout. The example uses the
`personal` category. After adding a browser or server directory, run
`npm run prepare` again to link its dependencies.

```bash
examples=tools/governance/templates
cp -R "$examples/__app_modules/category/reading-goal" __app_modules/personal/
cp -R "$examples/__capabilities/duration-label" __capabilities/
npm run prepare
node tools/scripts/setup-owner-dependencies.mjs --check
```

The [manifest](../tools/governance/templates/__app_modules/category/reading-goal/manifest.yaml)
declares one widget and no launch, route or feature switch. Its stable ID and
widget key are both `reading-goal`. It needs no host services or inputs and can
draw immediately (`data: none`). For a widget that loads data, declare `host`,
`self` or `mixed` and export a [loading shape](../__docs/reference/core/loading-shapes.md).
An independently mounted widget needs a manifest even if the compiler skips a
directory without one.

### Declare public entries

Add these two lines inside `OWNER_ENTRY_POLICY` in
[owner-entry-policy.mjs](../tools/scripts/owner-entry-policy.mjs) for review
by the application and capability owners.

```js
  '__app_modules/personal/reading-goal/browser/widget.mjs': null,
  '__capabilities/duration-label/browser/public.mjs': null,
```

Here `null` marks a browser entry with no server layer. The widget imports
`formatMinutes` from `public.mjs`. Keep `format.mjs` private. Capabilities may
never import applications. Entry visibility grants no runtime permissions.
For a route or operation, follow the [API contract playbook](../__docs/runbooks/api-contract-playbook.md)
separately.

### Verify the result

```bash
npm run registration:generate
git diff -- frontend/src/composition/generated shared/registration/generated frontend/api.contract.yml
npm run registration:check
npm run governance
npm run test:file -- __app_modules/personal/reading-goal/browser/widget.test.jsx
```

Only `widgets.mjs` and `catalog.mjs` should change in the generated output. Keep
those changes with the manifest. Registration makes the widget available for a
layout to place on a screen.

Check the [governance report](../__docs/reference/core/governance.md) for coverage
and repair instructions. Expect one more experience, capability and shared UI
owner, with no findings for either new directory. Use
`npm run --silent governance -- --json` to see every finding. For an unapproved
entry, compare the manifest's file and export with the component and policy.

A private import can pass the rendering test, so check the boundaries too.
The API test starts a temporary local server and needs loopback access.

```bash
npm run audit:owners
npm run audit:layers
npm run test:file -- tests/unit/registration frontend/api.contract.test.mjs
```

The registration suite compares the installed widget keys with
[the compatibility baseline](../tests/unit/registration/baseline.json).
The same new key can appear in four failing comparisons. Show the registration
maintainer the observed `widgets.keys` diff and confirm that existing keys,
aliases, routes and permissions are unchanged. After review, add only the approved
key at the observed position and rerun the suite. Investigate any other difference
separately. Never regenerate the baseline to silence a failure.

## Running Tests

```bash
npm run governance          # Local policy checks and coverage
npm run governance -- --full # Broader source inspection
npm run check:parse         # Parse and conflict-marker checks
npm run audit:owners        # Application/capability boundaries
npm run audit:links         # Static local import contracts
npm run audit:docs          # Links and file paths in the reference pages
npm run test:isolated       # Isolated feature tests
npm run test:unit:vitest    # Gated unit tests
npm run test:file -- <path> # One Vitest test file
```

### Architecture CI

The [Architecture workflow](workflows/architecture.yml) starts by installing root
locked dependencies with `npm ci --ignore-scripts --legacy-peer-deps --no-audit
--no-fund`. The peer-resolution setting matches the Docker build and the existing
lockfile graph. Skipping scripts keeps static checks independent of native builds
and household services. The registration compiler also needs the locked frontend dependencies.

The workflow runs ownership, layer, filesystem, ESM-link and public-tree audits,
then the architecture violation controls and static tooling tests. The public-tree
audit requires a documented exact-path allowance for large authored source;
generated fixtures should stay below its per-file limit. The frozen Jeopardy
journal is split across its main and continuation files and recombined by the
fixture loader without changing records or checksums.

## Code Style

- Follow the [language and boundary rules](../__docs/reference/core/governance.md#rules-for-every-change). Existing JavaScript modules and React components remain supported.
- Functional components with hooks
- Structured logging via DaysideLogger

## Submitting Changes

Agents working in this checkout follow the [publishing instructions](../AGENTS.md).
For external contributors working from a fork, the workflow is

1. Fork the repository
2. Create a feature branch (`git checkout -b feature/my-feature`)
3. Make your changes
4. Run tests (`npm test`)
5. Commit with descriptive message
6. Push and open a Pull Request

## Documentation

- Update relevant docs in `__docs/` when changing functionality
- AI context files in `__docs/ai-context/` help Claude understand the codebase
- See [CLAUDE.md](../CLAUDE.md) for project conventions
