# Compiled application registration Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** Move application, presentation and feature ownership to local declarations while preserving existing entry points.

**Architecture:** Compile literal owner data into checked-in outputs. Keep policy, route observation and hardware behavior independent. This plan ships without the [runtime plan](2026-12-28-host-runtime.md).

**Tech Stack:** Node ESM, Babel AST, React, React Router, Vite, Vitest and Playwright.

**Spec:** [Approved design](../specs/2026-12-28-application-registry-design.md). Read both documents before starting.

## Global Constraints

- No production directory scanning or runtime code generation.
- Never interpolate arbitrary expressions into generated code.
- Keep app code out of the launcher bundle.
- Backend outputs contain no React, icon imports or frontend modules.
- Browser outputs contain no server internals or grants.
- No new apps, permissions, feature switches, URL changes, runtime plugin installation or UI redesign.
- Preserve existing URLs, persisted IDs, household configuration, access contracts, hardware protocols and session data. Use synthetic devices and rooms for tests.
- Run from the repository root. Commit only task paths. Publish verified commits directly to main under repository policy.

## Review Focus

- R2 — An imported or computed manifest value fails without running owner code.
- R3 — Two parameter names describing the same route collide while a specific child remains valid.
- R4 — Reversed discovery order and a deleted owner cannot leave unstable or orphaned output.
- R5 — A shadowed binding or route outside SetupCheck cannot satisfy inventory.
- R8 — School and Weekly Review keep one identity across launch and placement.

---

## File structure and conventions

Task numbers below use R. Put the compiler in `tools/scripts/registration/`, portable results in `shared/registration/generated/`, browser results in `frontend/src/composition/generated/` and feature output in `__backend/src/5_composition/generated/`. These three directories are compiler-owned. Every migration runs `npm run registration:generate` before verification and stages all three directories with its source changes. The tests in `tests/unit/registration/` exercise one layer at a time.

Use these data shapes throughout. All IDs are strings. Optional fields are marked with ?. File references are relative to their owning manifest or a vetted shell adapter. No arbitrary expressions.

```ts
type Entry = { file:string, exported:string }
type Route = { path:string, redirectTo?:string, activityId?:string, feature?:string|null }
type Presentation = { entry:Entry, requires:string[], optional:string[] }
type Experience = { id:string, label:string, feature:string|null, description?:string,
  icon?:Entry, order?:number, home?:string, routes?:Route[], kind?:'web'|'station',
  entry?:Entry, provides?:string[], configuration?:string,
  launch?:Presentation & { key:string, order:number, param:null|{name:string,options?:string},
    modes:string[], appContainer:boolean, participant?:Entry, aliases?:string[], stationPreview?:string },
  widget?:Presentation & { key:string, inputs:string[] } }
type Manifest = { owner:string, experiences:Experience[], features:Feature[] }
```

A launch mode is one of standalone, agenda, layout, fitness or remote. The AppContainer subset comes from existing public launch eligibility, never from a general ability to render. Use an explicit appContainer boolean on launch declarations. Feature is the current FEATURES row plus explicit order. Its pages contain only extra coverage. Derive app paths and hosted launch keys from references. Preserve original prefix order via baseline comparison where order matters. A null feature means always available at that layer. A single record can provide both launch and widget. A route's path selects the independently reviewed operation. Use literal entry references to existing exports including Tabler icons via a constrained package allowlist. No renaming of LauncherApp or ScreenApp files in this migration.

Run brace-expanded commands in Bash or zsh. Paths shared across R7–R10 are the existing registration sites from which rows are removed, and compiler output directories are created in R4. Stage tracked deletions too. Use one task per clean commit. Each migration must preserve baseline order by recording original positions on legacy rows before any removals. Only public AppContainer launches contribute to SCREEN_APP_IDS and backend screenApps. Internal launchers and widgets inherit their own feature checks separately. For parity, observe labels and routes separately from the intentional new alias-to-wordmark lookup. Use Vitest renderHook under the providers in useAppLauncher.test.jsx. For compiler tests use node:fs temporary directories and the R2 fixture, never the real checkout for negative writes.

Continue with the [StationApp shell](2026-12-28-station-shell.md) and then the [host runtime](2026-12-28-host-runtime.md). Coordinate input subscriptions through the shell. Preserve one browser publisher and keep app activity registration separate from device command ownership.

Each task lists input and output contracts. Test snippets are assertions to place in the named Vitest file with the imports and fixtures described. For each failing run confirm the named assertion or missing new export fails. An unrelated failure requires diagnosis. Every passing run must exit zero with all named cases collected.

### Task 1: Freeze the independent compatibility baseline

**Files:**
- Create: `tests/unit/registration/baseline.json`
- Create: `tests/unit/registration/observe.mjs`
- Test: `tests/unit/registration/baseline.test.jsx`

**Interfaces:**
- Consumes: Existing getAllApps(), useAppLauncher('Station'), FEATURES, SCREEN_APP_DEFINITIONS and browserRoutesFromSource(source, sourceFile).
- Produces: observe() → Promise<JSON object> in observe.mjs and reviewed baseline.json, generated once from the pre-migration checkout.

- [ ] **Step 1: Write the failing test**

```js
it('captures shipped behavior', async () => {
  const seen = await observe()
  expect(seen).toEqual(baseline)
  expect(seen.features).toHaveLength(23)
  expect(Object.keys(seen.definitions)).toHaveLength(16)
  expect(seen.routes).toHaveLength(166)
})
```

- [ ] **Step 2: Verify failure** — Run `node_modules/.bin/vitest run --config tests/_infrastructure/config/vitest.config.mjs tests/unit/registration/baseline.test.jsx` and verify the failure above.
- [ ] **Step 3: Implement the listed outputs** — Record ordered IDs, labels, icon export names, params, participant bindings, redirects, features, widget keys, legacy aliases, activity IDs and observed renderers. Use the installed inventory from frontend/api.contract.test.mjs including nested Admin and AppContainer entries for the 166 operations. Render launcher fixtures using existing guest, legacy, scoped, step-up and disabled-feature contexts. Record values before replacing any source and review the JSON manually. Never refresh it in generation.
- [ ] **Step 4: Verify success** — Rerun `node_modules/.bin/vitest run --config tests/_infrastructure/config/vitest.config.mjs tests/unit/registration/baseline.test.jsx`. Expect PASS.
- [ ] **Commit**

```bash
git add -- tests/unit/registration/baseline.json tests/unit/registration/observe.mjs tests/unit/registration/baseline.test.jsx
git commit -m "Freeze launch and feature behavior before registry migration"
```

### Task 2: Parse owner manifests without execution

**Files:**
- Create: `tools/scripts/registration/read.mjs`
- Create: `tests/unit/registration/fixture.mjs`
- Test: `tests/unit/registration/read.test.mjs`

**Interfaces:**
- Consumes: Absolute repository root and text of a candidate manifest.
- Produces: parseManifest(source:string,path:string) → Manifest and discover(root:string) → Array<{path:string,manifest:Manifest}> in read.mjs. fixture.mjs exports fixture() → Manifest.

- [ ] **Step 1: Write the failing test**

```js
it('rejects code and unknown properties', () => {
  for (const text of ['import "./boom.js"', 'export default {...other}', 'export default {owner:run()}', 'export default {extra:0}'])
    expect(() => parseManifest(text,'owner/manifest.mjs')).toThrow(/owner\/manifest.mjs/)
  expect(parseManifest('export default '+JSON.stringify(fixture()),'ok')).toEqual(fixture())
})
```

- [ ] **Step 2: Verify failure** — Run `node_modules/.bin/vitest run --config tests/_infrastructure/config/vitest.config.mjs tests/unit/registration/read.test.mjs` and verify the failure above.
- [ ] **Step 3: Implement the listed outputs** — Mirror the Babel parser setup from frontend/scripts/browser-route-inventory.mjs with config disabled. Accept one literal object with plain unique keys, strings, booleans, numbers, arrays and null. Reject prototype keys, computed keys, expressions and unknown nested fields with locations. Enumerate only __app_modules/<category>/<app>/manifest.mjs, frontend/src/composition/manifest.mjs and __backend/src/5_composition/manifest.mjs inside the real root. Fixture owner demo defines a /demo WebApp, /demo-station StationApp, demo-item launch and widget, and demo feature.
- [ ] **Step 4: Verify success** — Rerun `node_modules/.bin/vitest run --config tests/_infrastructure/config/vitest.config.mjs tests/unit/registration/read.test.mjs`. Expect PASS.
- [ ] **Commit**

```bash
git add -- tools/scripts/registration/read.mjs tests/unit/registration/fixture.mjs tests/unit/registration/read.test.mjs
git commit -m "Read declarative owner manifests without imports"
```

### Task 3: Resolve identities and coverage

**Files:**
- Create: `tools/scripts/registration/resolve.mjs`
- Test: `tests/unit/registration/resolve.test.mjs`

**Interfaces:**
- Consumes: discover(root) records plus reserved Route[] and vetted entry exports supplied by the test fixture or build.
- Produces: resolve(records,{reserved:Route[],exports:Map<string,string[]>}) → {experiences:Experience[],features:Feature[]} in resolve.mjs. Map keys are normalized repository paths or approved packages.

- [ ] **Step 1: Write the failing test**

```js
it('distinguishes collisions from children', () => {
  const manifest = fixture()
  manifest.experiences[0].routes = [{path:'/demo'}, {path:'/demo/:a'}, {path:'/demo/teacher'}]
  const records = [{path:'demo/manifest.mjs',manifest}]
  expect(resolve(records,options).features[0].pages).toContain('/demo')
  manifest.experiences[0].routes.push({path:'/demo/:b'})
  expect(() => resolve(records,options)).toThrow(/demo.*:b/)
  expect(() => resolve([...records,...records],options)).toThrow(/owner/)
})
```

- [ ] **Step 2: Verify failure** — Run `node_modules/.bin/vitest run --config tests/_infrastructure/config/vitest.config.mjs tests/unit/registration/resolve.test.mjs` and verify the failure above.
- [ ] **Step 3: Implement the listed outputs** — Construct options from the fixture entries and empty reserved list. Validate owner, feature, experience and lookup keys including aliases. Normalize case, trailing slashes, parameter names and splats using router semantics. Reject reserved duplicates, redirect cycles, unresolved features, missing homes, path traversal and unapproved exports with both owners and fields. Derive coverage from home prefixes, aliases and overrides, retaining overlapping feature restrictions. Sort by order then ID.
- [ ] **Step 4: Verify success** — Rerun `node_modules/.bin/vitest run --config tests/_infrastructure/config/vitest.config.mjs tests/unit/registration/resolve.test.mjs`. Expect PASS.
- [ ] **Commit**

```bash
git add -- tools/scripts/registration/resolve.mjs tests/unit/registration/resolve.test.mjs
git commit -m "Validate registered identities and derive feature coverage"
```

### Task 4: Generate deterministic artifacts and check drift

**Files:**
- Create: `tools/scripts/registration/emit.mjs`
- Create: `tools/scripts/registration/cli.mjs`
- Create: `tools/scripts/registration/write.mjs`
- Modify: `package.json`
- Modify: `frontend/package.json`
- Modify: `frontend/vite.config.js`
- Modify: `tools/scripts/git-hooks/pre-push`
- Modify: `.github/workflows/architecture.yml`
- Modify: `tools/docker/Dockerfile`
- Create: `shared/registration/generated`
- Create: `frontend/src/composition/generated`
- Create: `__backend/src/5_composition/generated`
- Test: `tests/unit/registration/output.test.mjs`

**Interfaces:**
- Consumes: resolve result, root and independently parsed literal entry exports.
- Produces: emit(model) → Map<relativePath,string> in emit.mjs, publish(root,files,{check:boolean}) → Promise<void> in write.mjs. CLI main(root,{check}) → Promise<void> in cli.mjs.

- [ ] **Step 1: Write the failing test**

```js
it('is reproducible and removes stale owned artifacts', async () => {
  const model = resolve(records,options)
  const files = emit(model)
  expect(emit(resolve([...records].reverse(),options))).toEqual(files)
  await publish(root,files,{check:false})
  const next = emit({experiences:[],features:[]})
  await expect(publish(root,next,{check:true})).rejects.toThrow(/stale/)
  await publish(root,files,{check:true})
  await publish(root,next,{check:false})
  await publish(root,next,{check:true})
})
```

- [ ] **Step 2: Verify failure** — Run `node_modules/.bin/vitest run --config tests/_infrastructure/config/vitest.config.mjs tests/unit/registration/output.test.mjs` and verify the failure above.
- [ ] **Step 3: Implement the listed outputs** — Use two independent fixture owners with distinct IDs in a temporary root. Emit generated-file warnings, relative specifiers, stable literals and a file inventory. Start with portable catalog.mjs exporting launch definitions, station types and capability data, browser directory.mjs exporting web metadata, and backend features.mjs exporting FEATURES. Strip server fields from browser and portable outputs. CLI resolves imports by AST against existing owner policy. Validate all before staging, swap via sibling temporary files with rollback on error, remove only obsolete inventoried artifacts. Test a failed validation leaves prior bytes untouched. Add root registration:generate and registration:check scripts. Preserve frontend asset prebuild, rerun on manifest add/change/delete via Vite, check in CI and pre-push before builds, ensure Docker copies generator and inputs. Run `npm run registration:generate` before testing. Always emit valid empty exports when discovery finds no owners. Keep all artifact directories independently importable. Extend the fixture test to remove all owners and check no demo IDs remain.
- [ ] **Step 4: Verify success** — Rerun `node_modules/.bin/vitest run --config tests/_infrastructure/config/vitest.config.mjs tests/unit/registration/output.test.mjs`. Expect PASS.
- [ ] Run `npm run registration:generate && npm run registration:check` twice. Expect the same bytes, a clean second check and no writes in check mode.
- [ ] **Commit**

```bash
git add -- tools/scripts/registration/emit.mjs tools/scripts/registration/cli.mjs tools/scripts/registration/write.mjs package.json frontend/package.json frontend/vite.config.js tools/scripts/git-hooks/pre-push .github/workflows/architecture.yml tools/docker/Dockerfile shared/registration/generated frontend/src/composition/generated __backend/src/5_composition/generated tests/unit/registration/output.test.mjs
git commit -m "Generate reproducible registration outputs and reject drift"
```

### Task 5: Observe generated routes independently

**Files:**
- Create: `tools/scripts/registration/routes.mjs`
- Modify: `frontend/scripts/browser-route-inventory.mjs`
- Modify: `frontend/api.contract.test.mjs`
- Modify: `tests/unit/deviceActivity/coverage.test.mjs`
- Test: `tests/unit/registration/routes.test.mjs`

**Interfaces:**
- Consumes: Resolved experiences, independently reviewed SPA rows from frontend/api.contract.yml and browserRoutesFromSource(source,sourceFile).
- Produces: renderRoutes(experiences,operations) → string in routes.mjs producing registeredRoutes(adapters) → React fragment in browser Routes.jsx. Inventory follows that exact named import through a literal invocation.

- [ ] **Step 1: Write the failing test**

```js
it('refuses untrusted mounts', () => {
  expect(inspect(valid).opaque).toEqual([])
  for (const source of [shadowed,ungated,missing,duplicate,spread])
    expect(inspect(source).opaque.length).toBeGreaterThan(0)
  expect(() => renderRoutes([connect],[])).toThrow(/connect/)
})
```

- [ ] **Step 2: Verify failure** — Run `node_modules/.bin/vitest run --config tests/_infrastructure/config/vitest.config.mjs tests/unit/registration/routes.test.mjs` and verify the failure above.
- [ ] **Step 3: Implement the listed outputs** — Build fixture files in a temporary frontend tree with /connect, its reviewed operation and a literal SetupCheck boundary. inspect calls browserRoutesFromSource with that fixture path. Mutate import binding, move outside setup, drop or duplicate invocation and spread route props. Validate exact wrapper templates from approved operations and actual imports independently. Fail closed on unknown metadata. Preserve nested Admin handling. Extend activity coverage to inspect actual generated wrappers alongside handwritten routes. Retain negative tests for removed gates and changed grants when relocating their fixture sources. Run `npm run registration:generate` before testing.
- [ ] **Step 4: Verify success** — Rerun `node_modules/.bin/vitest run --config tests/_infrastructure/config/vitest.config.mjs tests/unit/registration/routes.test.mjs`. Expect PASS.
- [ ] **Commit**

```bash
git add -- tools/scripts/registration/routes.mjs frontend/scripts/browser-route-inventory.mjs frontend/api.contract.test.mjs tests/unit/deviceActivity/coverage.test.mjs tests/unit/registration/routes.test.mjs
git commit -m "Inspect literal generated routes under the actual setup boundary"
```

### Task 6: Provide compatibility adapters and pilot Home Line

**Files:**
- Create: `__app_modules/household/homeline/manifest.mjs`
- Create: `tools/scripts/registration/legacy.mjs`
- Modify: `tools/scripts/registration/emit.mjs`
- Modify: `tools/scripts/registration/cli.mjs`
- Modify: `frontend/src/main.jsx`
- Modify: `frontend/src/lib/ui/chrome/useAppLauncher.js`
- Modify: `frontend/src/lib/appRegistry.js`
- Modify: `__capabilities/screen-host/portable/appIds.mjs`
- Modify: `__capabilities/screen-host/portable/appDefinitions.mjs`
- Modify: `__backend/src/5_composition/featureCatalog.mjs`
- Modify: `frontend/src/lib/ui/chrome/webAppRoutes.test.js`
- Modify: `tests/live/flow/station/connect.runtime.test.mjs`
- Modify: `shared/registration/generated`
- Modify: `frontend/src/composition/generated`
- Modify: `__backend/src/5_composition/generated`
- Test: `tests/unit/registration/homeline.test.jsx`

**Interfaces:**
- Consumes: R1 baseline, R4 model, R5 renderRoutes, existing useAppLauncher(app), getApp(id) and FEATURES.
- Produces: Temporary mergeRows(oldRows,newRows,key,order) → ordered array in legacy.mjs or emitted portable equivalent. Browser loaders.mjs exports loadForPath(path:string) → lazy import function or undefined, launches.mjs exports browser entries, Routes.jsx exports registeredRoutes.

- [ ] **Step 1: Write the failing test**

```js
it('maps native and web calls to one identity', async () => {
  expect(launcherLabelForPath('/call')).toBe('Connect')
  expect(loadForPath('/call')).toBe(loadForPath('/connect/call/tv%202'))
  expect(getApp('videocall').param).toEqual({name:'device'})
  expect(FEATURES.find(x => x.id==='homeline')).toEqual(baseline.features.find(x => x.id==='homeline'))
  expect(await observe()).toEqual(baseline)
})
```

- [ ] **Step 2: Verify failure** — Run `node_modules/.bin/vitest run --config tests/_infrastructure/config/vitest.config.mjs tests/unit/registration/homeline.test.jsx` and verify the failure above.
- [ ] **Step 3: Implement the listed outputs** — Declare connect with /connect, /connect/call, /connect/call/:dst and /call retaining activity ID call. Reference kiosk.mjs, tv.mjs, screen-view.mjs and assets.mjs, keep /share/screen extra. Remove corresponding handwritten entries. Share lazy component identity across aliases. Merge disjoint inventories at existing exports, including launch order and feature order via original ordinal positions. Emit the merge helper into portable output to avoid importing tooling at runtime. Reject duplicate keys. Retain access wrappers and availability filtering. Extend existing browser suite to assert disabled Home Line blocks routes and hides tile and switcher. Run `npm run registration:generate` before testing. Export separate WebApp and StationApp route fragment factories using the same template logic so station routes remain outside BrowserAppViewport. For shells that delegate rendering, observe the imported adapter as well. Preserve all literal utility routes.
- [ ] **Step 4: Verify success** — Rerun `node_modules/.bin/vitest run --config tests/_infrastructure/config/vitest.config.mjs tests/unit/registration/homeline.test.jsx`. Expect PASS.
- [ ] Run `node_modules/.bin/vitest run --config tests/_infrastructure/config/vitest.config.mjs tests/unit/registration frontend/api.contract.test.mjs tests/unit/deviceActivity/coverage.test.mjs frontend/src/lib/ui/chrome __backend/src/5_composition/features.test.mjs`. Expect parity and all checks passing.
- [ ] **Commit**

```bash
git add -- __app_modules/household/homeline/manifest.mjs tools/scripts/registration/legacy.mjs tools/scripts/registration/emit.mjs tools/scripts/registration/cli.mjs frontend/src/main.jsx frontend/src/lib/ui/chrome/useAppLauncher.js frontend/src/lib/appRegistry.js __capabilities/screen-host/portable/appIds.mjs __capabilities/screen-host/portable/appDefinitions.mjs __backend/src/5_composition/featureCatalog.mjs frontend/src/lib/ui/chrome/webAppRoutes.test.js tests/live/flow/station/connect.runtime.test.mjs shared/registration/generated frontend/src/composition/generated __backend/src/5_composition/generated tests/unit/registration/homeline.test.jsx
git commit -m "Pilot generated browser and launch registrations with Home Line"
```

### Task 7: Migrate Fitness and Weekly Review

**Files:**
- Create: `__app_modules/wellness/fitness/manifest.mjs`
- Create: `__app_modules/personal/weekly-review/manifest.mjs`
- Modify: `__app_modules/wellness/fitness/browser/index.js`
- Modify: `__app_modules/personal/weekly-review/browser/index.js`
- Modify: `frontend/src/composition/screens/widgets/builtins.js`
- Modify: `tools/scripts/registration/emit.mjs`
- Modify: `frontend/src/main.jsx`
- Modify: `frontend/src/lib/ui/chrome/useAppLauncher.js`
- Modify: `frontend/src/lib/appRegistry.js`
- Modify: `__capabilities/screen-host/portable/appIds.mjs`
- Modify: `__capabilities/screen-host/portable/appDefinitions.mjs`
- Modify: `__backend/src/5_composition/featureCatalog.mjs`
- Modify: `shared/registration/generated`
- Modify: `frontend/src/composition/generated`
- Modify: `__backend/src/5_composition/generated`
- Create: `__app_modules/wellness/fitness/browser/generated`
- Test: `tests/unit/registration/fitness.test.jsx`

**Interfaces:**
- Consumes: R6 adapters, existing getModule(moduleId), getModuleManifest(moduleId), registerBuiltinWidgets() and local module metadata.
- Produces: Browser widgets.mjs exports installWidgets(registry,group) → void with builtin and fitness groups. Generated fitness.mjs exports fitnessKeys and aliases for the existing gated bridge.

- [ ] **Step 1: Write the failing test**

```js
it('keeps old game IDs and layout keys', () => {
  expect(getModule('cycle_game')).toBeDefined()
  expect(getModule('cycle_game')).toBe(getModule('fitness:cycle-game'))
  expect(getModuleManifest('cycle_game').id).toBe('cycle_game')
  expect(getWidgetRegistry().get('fitness:weight')).toBeDefined()
  expect(getApp('weekly-review').label).toBe('Weekly Review')
})
```

- [ ] **Step 2: Verify failure** — Run `node_modules/.bin/vitest run --config tests/_infrastructure/config/vitest.config.mjs tests/unit/registration/fitness.test.jsx` and verify the failure above.
- [ ] **Step 3: Implement the listed outputs** — Move /fitness/* and both features through R6. Declare all 19 module keys and ten dashboard bindings. Keep Fitness imports confined to the Fitness bundle by generating owner-local registration under __app_modules/wellness/fitness/browser/generated/fitness.mjs with the same ownership checks as R4. Preserve runtime game wrappers, existing module metadata, supervision and alias normalization. Restrict internal Fitness launches to Fitness. Give Weekly Review one launch and layout identity. Replace both old widget registrations with an idempotent installer. Preserve /app/weekly-review and its preview copy. Run `npm run registration:generate` before testing. Register Fitness-only presentations via an approved local facade in browser/index.js. Never import owner internals from global outputs.
- [ ] **Step 4: Verify success** — Rerun `node_modules/.bin/vitest run --config tests/_infrastructure/config/vitest.config.mjs tests/unit/registration/fitness.test.jsx`. Expect PASS.
- [ ] Run `node_modules/.bin/vitest run --config tests/_infrastructure/config/vitest.config.mjs tests/unit/registration frontend/api.contract.test.mjs tests/unit/deviceActivity/coverage.test.mjs frontend/src/lib/ui/chrome __backend/src/5_composition/features.test.mjs`. Expect parity and all checks passing.
- [ ] **Commit**

```bash
git add -- __app_modules/wellness/fitness/manifest.mjs __app_modules/personal/weekly-review/manifest.mjs __app_modules/wellness/fitness/browser/index.js __app_modules/personal/weekly-review/browser/index.js frontend/src/composition/screens/widgets/builtins.js tools/scripts/registration/emit.mjs frontend/src/main.jsx frontend/src/lib/ui/chrome/useAppLauncher.js frontend/src/lib/appRegistry.js __capabilities/screen-host/portable/appIds.mjs __capabilities/screen-host/portable/appDefinitions.mjs __backend/src/5_composition/featureCatalog.mjs shared/registration/generated frontend/src/composition/generated __backend/src/5_composition/generated __app_modules/wellness/fitness/browser/generated tests/unit/registration/fitness.test.jsx
git commit -m "Compile Fitness and Weekly Review presentations without changing their hosts"
```

### Task 8: Migrate dedicated stations and shell choices

**Files:**
- Create: `__app_modules/learning/school/manifest.mjs`
- Create: `__app_modules/learning/piano/manifest.mjs`
- Create: `frontend/src/composition/manifest.mjs`
- Modify: `frontend/src/Apps/station/screenLinks.js`
- Modify: `frontend/src/composition/screens/ScreenRenderer.test.jsx`
- Modify: `frontend/src/main.jsx`
- Modify: `frontend/src/lib/ui/chrome/useAppLauncher.js`
- Modify: `frontend/src/lib/appRegistry.js`
- Modify: `frontend/src/composition/screens/widgets/builtins.js`
- Modify: `__capabilities/screen-host/portable/appIds.mjs`
- Modify: `__capabilities/screen-host/portable/appDefinitions.mjs`
- Modify: `__backend/src/5_composition/featureCatalog.mjs`
- Modify: `shared/registration/generated`
- Modify: `frontend/src/composition/generated`
- Modify: `__backend/src/5_composition/generated`
- Test: `tests/unit/registration/stations.test.jsx`

**Interfaces:**
- Consumes: R6 loaders and launch inventory, R7 widget installer, existing screenLinks(featuresOff).
- Produces: Portable catalog.mjs exports stationTypes keyed by screen, fitness, piano and school with launch and widget references keyed by experience ID.

- [ ] **Step 1: Write the failing test**

```js
it('keeps the same identity across entry modes', () => {
  expect(Object.keys(stationTypes).sort()).toEqual(['fitness','piano','school','screen'])
  expect(stationTypes.school.launch.key).toBe('school')
  expect(stationTypes.school.widget.key).toBe('school')
  expect(stationTypes.piano.widget.key).toBe('piano')
  expect(getApp('weekly-review')).toBeDefined()
})
```

- [ ] **Step 2: Verify failure** — Run `node_modules/.bin/vitest run --config tests/_infrastructure/config/vitest.config.mjs tests/unit/registration/stations.test.jsx` and verify the failure above.
- [ ] **Step 3: Implement the listed outputs** — Keep ScreenRoute and StationEntry logic in shell adapters. Register the four screen URL patterns, /piano/*, School deep links with specific teacher routes retained and /app/school supported. Use existing OwnedPiano and School adapters. Preserve root station ID and /. Generate screenLinks preview selection from current three descriptions plus trial. Declare shell tools, Admin and genuine shell-owned widgets. Exercise two synthetic screen configurations using different menus on the same renderer and assert no instance names in generated output. Run `npm run registration:generate` before testing. During preview migration keep the current Gratitude entry until its owner moves in R10. Keep launch modes for AppContainer separate from Fitness-only modes.
- [ ] **Step 4: Verify success** — Rerun `node_modules/.bin/vitest run --config tests/_infrastructure/config/vitest.config.mjs tests/unit/registration/stations.test.jsx`. Expect PASS.
- [ ] Run `node_modules/.bin/vitest run --config tests/_infrastructure/config/vitest.config.mjs tests/unit/registration frontend/api.contract.test.mjs tests/unit/deviceActivity/coverage.test.mjs frontend/src/lib/ui/chrome __backend/src/5_composition/features.test.mjs`. Expect parity and all checks passing.
- [ ] **Commit**

```bash
git add -- __app_modules/learning/school/manifest.mjs __app_modules/learning/piano/manifest.mjs frontend/src/composition/manifest.mjs frontend/src/Apps/station/screenLinks.js frontend/src/composition/screens/ScreenRenderer.test.jsx frontend/src/main.jsx frontend/src/lib/ui/chrome/useAppLauncher.js frontend/src/lib/appRegistry.js frontend/src/composition/screens/widgets/builtins.js __capabilities/screen-host/portable/appIds.mjs __capabilities/screen-host/portable/appDefinitions.mjs __backend/src/5_composition/featureCatalog.mjs shared/registration/generated frontend/src/composition/generated __backend/src/5_composition/generated tests/unit/registration/stations.test.jsx
git commit -m "Register station types and preserve hosted School and Piano entries"
```

### Task 9: Move remaining WebApps and aliases

**Files:**
- Create: `__app_modules/{household/{home,auto,showrunner},media/{feed,media},money/finance,personal/{life,notes},wellness/health,learning/study}/manifest.mjs`
- Modify: `frontend/src/lib/ui/chrome/useAppLauncher.test.jsx`
- Modify: `frontend/src/lib/ui/chrome/webApps.geometry.test.jsx`
- Modify: `frontend/src/main.jsx`
- Modify: `frontend/src/lib/ui/chrome/useAppLauncher.js`
- Modify: `frontend/src/lib/appRegistry.js`
- Modify: `frontend/src/composition/screens/widgets/builtins.js`
- Modify: `__capabilities/screen-host/portable/appIds.mjs`
- Modify: `__capabilities/screen-host/portable/appDefinitions.mjs`
- Modify: `__backend/src/5_composition/featureCatalog.mjs`
- Modify: `shared/registration/generated`
- Modify: `frontend/src/composition/generated`
- Modify: `__backend/src/5_composition/generated`
- Test: `tests/unit/registration/web.test.jsx`

**Interfaces:**
- Consumes: R6 adapters, R1 launcher cases.
- Produces: directory.mjs exports webApps and matchWebApp(path:string) → experience metadata or undefined for utilities.

- [ ] **Step 1: Write the failing test**

```js
it('resolves same-component and redirect aliases', async () => {
  expect(matchWebApp('/budget').id).toBe('finance')
  expect(matchWebApp('/finance').home).toBe('/finances')
  expect(matchWebApp('/showrunner').id).toBe('showrunner')
  expect(matchWebApp('/showtime').id).toBe('showrunner')
  expect(matchWebApp('/media/channels/foo')).toBeUndefined()
  expect(await observe()).toEqual(baseline)
})
```

- [ ] **Step 2: Verify failure** — Run `node_modules/.bin/vitest run --config tests/_infrastructure/config/vitest.config.mjs tests/unit/registration/web.test.jsx` and verify the failure above.
- [ ] **Step 3: Implement the listed outputs** — Expand the listed brace paths. Transfer web entries and related feature coverage one owner at a time. Preserve /finance redirect, /budget mount, Auto legacy admin grant, scoped sessions, live wordmark and root switcher-only listing. Use specific route matches before root. Keep separate utility ownership for channels. Include each owner's existing launches and widgets, including Home, Finance and Health. Run `npm run registration:generate` before testing.
- [ ] **Step 4: Verify success** — Rerun `node_modules/.bin/vitest run --config tests/_infrastructure/config/vitest.config.mjs tests/unit/registration/web.test.jsx`. Expect PASS.
- [ ] Run `node_modules/.bin/vitest run --config tests/_infrastructure/config/vitest.config.mjs tests/unit/registration frontend/api.contract.test.mjs tests/unit/deviceActivity/coverage.test.mjs frontend/src/lib/ui/chrome __backend/src/5_composition/features.test.mjs`. Expect parity and all checks passing.
- [ ] **Commit**

```bash
git add -- __app_modules/{household/{home,auto,showrunner},media/{feed,media},money/finance,personal/{life,notes},wellness/health,learning/study}/manifest.mjs frontend/src/lib/ui/chrome/useAppLauncher.test.jsx frontend/src/lib/ui/chrome/webApps.geometry.test.jsx frontend/src/main.jsx frontend/src/lib/ui/chrome/useAppLauncher.js frontend/src/lib/appRegistry.js frontend/src/composition/screens/widgets/builtins.js __capabilities/screen-host/portable/appIds.mjs __capabilities/screen-host/portable/appDefinitions.mjs __backend/src/5_composition/featureCatalog.mjs shared/registration/generated frontend/src/composition/generated __backend/src/5_composition/generated tests/unit/registration/web.test.jsx
git commit -m "Derive web navigation and preloads from application owners"
```

### Task 10: Finish coverage and retire merging

**Files:**
- Create: `__app_modules/{games/{party-games,emulator},household/{camera,donow},media/{newsreporter,livestream},money/economy,personal/{calendar,gratitude,journalist,triage},wellness/nutribot}/manifest.mjs`
- Modify: `tools/scripts/registration/legacy.mjs`
- Modify: `tools/scripts/registration/emit.mjs`
- Modify: `__docs/reference/core/project-layout.md`
- Modify: `frontend/src/main.jsx`
- Modify: `frontend/src/lib/ui/chrome/useAppLauncher.js`
- Modify: `frontend/src/lib/appRegistry.js`
- Modify: `frontend/src/composition/screens/widgets/builtins.js`
- Modify: `__capabilities/screen-host/portable/appIds.mjs`
- Modify: `__capabilities/screen-host/portable/appDefinitions.mjs`
- Modify: `__backend/src/5_composition/featureCatalog.mjs`
- Modify: `shared/registration/generated`
- Modify: `frontend/src/composition/generated`
- Modify: `__backend/src/5_composition/generated`
- Test: `tests/unit/registration/parity.test.jsx`

**Interfaces:**
- Consumes: R1 observed baseline and R4–R9 checked-in outputs.
- Produces: Existing FEATURES, getApp, getAllApps, SCREEN_APP_IDS, SCREEN_APP_DEFINITIONS and widget lookups backed solely by generated entries.

- [ ] **Step 1: Write the failing test**

```js
it('has no lost or double-owned registrations', async () => {
  expect(await observe()).toEqual(baseline)
  expect(new Set(SCREEN_APP_IDS).size).toBe(16)
  expect(FEATURES.map(x=>x.id)).toEqual(baseline.features.map(x=>x.id))
  expect(SCREEN_APP_DEFINITIONS).toEqual(baseline.definitions)
})
```

- [ ] **Step 2: Verify failure** — Run `node_modules/.bin/vitest run --config tests/_infrastructure/config/vitest.config.mjs tests/unit/registration/parity.test.jsx` and verify the failure above.
- [ ] **Step 3: Implement the listed outputs** — Move remaining applets, participant references, widgets and feature-only rows with original job, API, admin, usedBy and service lists. Assign bank to economy, controllers to emulator and lesson to School. Preserve parameter options and screen lookup ordering. Remove temporary merges and check that all consumers use the generated views. Document contributor workflow for adding, aliasing, renaming and removal, independent access review and generated-file checks. Run `npm run registration:generate` before testing. Use git add -u for removed legacy.mjs. Before removal ensure CLI and all generated imports no longer reference it.
- [ ] **Step 4: Verify success** — Rerun `node_modules/.bin/vitest run --config tests/_infrastructure/config/vitest.config.mjs tests/unit/registration/parity.test.jsx`. Expect PASS.
- [ ] Run `node_modules/.bin/vitest run --config tests/_infrastructure/config/vitest.config.mjs tests/unit/registration frontend/api.contract.test.mjs tests/unit/deviceActivity/coverage.test.mjs frontend/src/lib/ui/chrome __backend/src/5_composition/features.test.mjs`. Expect parity and all checks passing.
- [ ] Run `npm run registration:check && npm run build --prefix frontend && node_modules/.bin/playwright test -c tests/_infrastructure/config/playwright.station.config.mjs`. Expect zero drift and all desktop and mobile scenarios passing. Verify the release-image workflow builds the same files from a clean checkout.
- [ ] **Commit**

```bash
git add -- __app_modules/{games/{party-games,emulator},household/{camera,donow},media/{newsreporter,livestream},money/economy,personal/{calendar,gratitude,journalist,triage},wellness/nutribot}/manifest.mjs tools/scripts/registration/legacy.mjs tools/scripts/registration/emit.mjs __docs/reference/core/project-layout.md frontend/src/main.jsx frontend/src/lib/ui/chrome/useAppLauncher.js frontend/src/lib/appRegistry.js frontend/src/composition/screens/widgets/builtins.js __capabilities/screen-host/portable/appIds.mjs __capabilities/screen-host/portable/appDefinitions.mjs __backend/src/5_composition/featureCatalog.mjs shared/registration/generated frontend/src/composition/generated __backend/src/5_composition/generated tests/unit/registration/parity.test.jsx
git commit -m "Complete generated catalogs and remove duplicate registration sources"
```
