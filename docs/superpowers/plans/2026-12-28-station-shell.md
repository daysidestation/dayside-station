# Shared StationApp shell Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** Make fleet configuration, display geometry, device controls, HID diagnostics and DeviceSnapshot publication reusable for all StationApps.

**Architecture:** Use React composition with one shell per physical station session. A nested station presentation inherits the outer shell and receives scoped input. Existing adapters continue to own device protocols and authorization.

**Tech Stack:** Node ESM, Babel AST, React, React Router, Vite, Vitest and Playwright.

**Spec:** [Approved design](../specs/2026-12-28-application-registry-design.md). Read both documents before starting.

## Global Constraints

- Use the approved station taxonomy and the subsequent shell request. Preserve Dayside Station branding, stable station ID and / route.
- Keep room names, device IDs, schedules and sensor addresses out of manifests and generated registries.
- A remote command alone cannot force teardown.
- Scope common controls to the verified device. No implicit global power toggle, new backend grants or automatic power actions.
- A configured station ID is not a credential. Preserve device-activities.v1 and default-deny rollout.
- Preserve existing URLs, persisted IDs, household configuration, access contracts, hardware protocols and session data. Use synthetic devices and rooms for tests.
- Run from the repository root. Commit only task paths. Publish verified commits directly to main under repository policy.

## Review Focus

- S3 — Moving between displays changes pixel density without changing CSS size.
- S4 — A synthesized click after touch must not double-select or interrupt typing.
- S6 — An old capability lookup resolving after a room change cannot enable a different device.
- S7 — Embedding a station must not acquire another gamepad or volume listener.
- S9 — /school/teacher remains separate and never captures station controls.

---

## File structure and conventions

Use S numbers here. This extension can ship against the current shell first. Recommended order is [registration](2026-12-28-application-registration.md), this shell, then [runtime](2026-12-28-host-runtime.md). Where registration moved a route, edit its owning adapter, never a generated file. Keep original mounts inside existing access wrappers. The shell belongs in `__capabilities/screen-host/browser/station/` behind `__capabilities/screen-host/browser/station.mjs`. A small adapter in each app supplies existing configuration and ports. No universal header, fixed resolution, hardcoded aspect ratio, or forced fullscreen.

```ts
type Bounds = {width:number,height:number}
type Geometry = {layout:Bounds, visible:Bounds, display:Bounds|null, dpr:number,
  pixels:Bounds, orientation:'portrait'|'landscape'|'square'}
type Result = 'ok'|'unsupported'|'denied'|'failed'|'busy'
type Ports = {setVolume?:(level:number)=>Promise<Result>, mute?:(value:boolean)=>Promise<Result>,
  power?:(state:'on'|'off')=>Promise<Result>}
type Config = {deviceId:string|null, input:object|null, ports:Ports}
```

Layout and visible dimensions use CSS pixels. The browser screen dimensions are reported CSS values. Pixels is the rounded layout backing size. Never present that estimate as the physical panel's native resolution. Use device-provided modes only where authoritative telemetry exists. No station instance data is compiled into the app. Test names below use synthetic adapters.

Read [DeviceSnapshot v1](../../../__docs/reference/devices/device-snapshot.md). StationApp owns browser reporting. Only the server derives the per-reader snapshot. This plan adds no new Admin page or wire fields. A missing or denied snapshot must leave local station interaction intact. SessionSnapshot remains the playback authority. Diagnostics use the existing log pipeline separately. S2 and S5 introduce configuration and trace adapters. S7 binds them, S8–S9 migrate owners, S10 consolidates existing publisher mounts after each host works. A new station declares its type, resolution preferences, input requirements and domain ports. It inherits all common services without a per-app observer, keyboard listener, power endpoint or publishing loop.

Each task lists input and output contracts. Test snippets are assertions to place in the named Vitest file with the imports and fixtures described. For each failing run confirm the named assertion or missing new export fails. An unrelated failure requires diagnosis. Every passing run must exit zero with all named cases collected.

### Task 1: Free the shell name without changing navigation

**Files:**
- Create: `frontend/src/Apps/LauncherApp.jsx`
- Modify: `frontend/src/Apps/StationApp.jsx`
- Modify: `frontend/src/main.jsx`
- Test: `tests/unit/registration/entryIdentity.test.mjs`

**Interfaces:**
- Consumes: StationEntry, existing root route, useAppLauncher('Station') and StationLauncherProvider.
- Produces: Default LauncherApp() → React element at frontend/src/Apps/LauncherApp.jsx. Existing root identity and load behavior are unchanged.

- [ ] **Step 1: Write the failing test**

```js
it('keeps the web launcher separate from physical stations', () => {
  const source=readFileSync('frontend/src/Apps/LauncherApp.jsx','utf8')
  expect(source).toContain('function LauncherApp(')
  expect(source).toContain('StationLauncherProvider')
  expect(source).not.toContain('useStation(')
})
```

- [ ] **Step 2: Verify failure** — Run `node_modules/.bin/vitest run --config tests/_infrastructure/config/vitest.config.mjs tests/unit/registration/entryIdentity.test.mjs` and verify the failure above.
- [ ] **Step 3: Implement the listed outputs** — Use git mv to rename the web root implementation and adjust its lazy import and component name. Preserve StationEntry, activity ID root, station directory ID and public branding. If R8 has landed, change frontend/src/composition/manifest.mjs for any moved entry reference, regenerate and stage changed owned outputs. Keep the existing root policy and tests. Import readFileSync from node:fs in the test.
- [ ] **Step 4: Verify success** — Rerun `node_modules/.bin/vitest run --config tests/_infrastructure/config/vitest.config.mjs tests/unit/registration/entryIdentity.test.mjs`. Expect PASS.
- [ ] **Commit**

```bash
git add -- frontend/src/Apps/LauncherApp.jsx frontend/src/Apps/StationApp.jsx frontend/src/main.jsx tests/unit/registration/entryIdentity.test.mjs
git commit -m "Separate LauncherApp from the shared station shell"
```

### Task 2: Resolve fleet configuration with explicit provenance

**Files:**
- Create: `__capabilities/screen-host/portable/stationConfig.mjs`
- Create: `__capabilities/screen-host/browser/station/useStationConfig.js`
- Modify: `frontend/src/lib/hooks/useDeviceConfig.js`
- Modify: `__config/templates/household/hardware/devices.example.yml`
- Modify: `__config/templates/household/screens/kitchen.example.yml`
- Modify: `__docs/reference/core/project-layout.md`
- Test: `__capabilities/screen-host/portable/stationConfig.test.mjs`

**Interfaces:**
- Consumes: Existing household hardware/devices.yml through /api/v1/device/config and the resolved station layout. Keep config.devices compatibility for current useDeviceConfig callers.
- Produces: resolveStationConfig({fleet,kind,instance,device,legacy}) → {values,sources,issues} and useStationConfig(kind:string,deviceId:string|null,instance:object) → same result. sources maps each setting path to its winning layer.

- [ ] **Step 1: Write the failing test**

```js
it('preserves explicit overrides and fleet limits', () => {
  const result=resolveStationConfig({fleet:{audio:{ceiling:0.6},diagnostics:true},
    kind:{audio:{level:0.5}},device:{audio:{level:0}},instance:{diagnostics:false,audio:{ceiling:1}},legacy:{}})
  expect(result.values.audio).toEqual({level:0,ceiling:0.6})
  expect(result.values.diagnostics).toBe(false)
  expect(result.sources['audio.level']).toBe('device')
  expect(result.sources['audio.ceiling']).toBe('fleet')
})
```

- [ ] **Step 2: Verify failure** — Run `node_modules/.bin/vitest run --config tests/_infrastructure/config/vitest.config.mjs __capabilities/screen-host/portable/stationConfig.test.mjs` and verify the failure above.
- [ ] **Step 3: Implement the listed outputs** — Map built-in defaults → stationDefaults → stationTypes[kind] → legacy app settings → devices[id].station → per-instance station block. Preserve existing explicit settings when new layers are absent. Default diagnostics off. Keep new top-level fields alongside devices and preserve the existing hook return shape by adding a stationSettings property. Expose only whitelisted input, display resolution, volume, mute and diagnostic settings from useDeviceConfig. Keep IDs, room authorization, grants and bindings outside override data. Merge plain objects by leaf, replace arrays, honor false and zero, reject malformed values and report paths. Use the strictest ceiling and disabled-control restrictions across layers. Reject stale loads after identity changes. Test two rooms, absent configuration and legacy touch and resolution. Document precedence, sources and example overrides without changing default enrollment.
- [ ] **Step 4: Verify success** — Rerun `node_modules/.bin/vitest run --config tests/_infrastructure/config/vitest.config.mjs __capabilities/screen-host/portable/stationConfig.test.mjs`. Expect PASS.
- [ ] **Commit**

```bash
git add -- __capabilities/screen-host/portable/stationConfig.mjs __capabilities/screen-host/browser/station/useStationConfig.js frontend/src/lib/hooks/useDeviceConfig.js __config/templates/household/hardware/devices.example.yml __config/templates/household/screens/kitchen.example.yml __docs/reference/core/project-layout.md __capabilities/screen-host/portable/stationConfig.test.mjs
git commit -m "Resolve station defaults and overrides with per-field provenance"
```

### Task 3: Observe dimensions without moving content

**Files:**
- Create: `__capabilities/screen-host/browser/station/geometry.js`
- Modify: `frontend/src/lib/ui/observeVisualViewport.js`
- Test: `__capabilities/screen-host/browser/station/geometry.test.jsx`

**Interfaces:**
- Consumes: observeVisualViewport(update) → Stop, ResizeObserver, screen and devicePixelRatio.
- Produces: measure(root:Element,win:Window) → Geometry and observeGeometry(root:Element,notify:(g:Geometry)=>void) → Stop. Stop is a zero-argument disposer.

- [ ] **Step 1: Write the failing test**

```js
it('updates DPR independently of viewport size', () => {
  const env=fakeDisplay(1280,720,1)
  const stop=observeGeometry(env.root,env.changed)
  env.density(2)
  expect(env.last().pixels).toEqual({width:2560,height:1440})
  expect(env.last().layout.width).toBe(1280)
  stop()
  expect(env.listeners()).toBe(0)
})
```

- [ ] **Step 2: Verify failure** — Run `node_modules/.bin/vitest run --config tests/_infrastructure/config/vitest.config.mjs __capabilities/screen-host/browser/station/geometry.test.jsx` and verify the failure above.
- [ ] **Step 3: Implement the listed outputs** — Stub matchMedia, visualViewport and ResizeObserver in fakeDisplay. Rebind a resolution media query after each change. Measure the host content box and visible intersection including viewport offsets, fallback to layout when unavailable. Emit only changed values. Test rotation, soft keyboard, zero-size startup, square and fractional DPR. Reuse the visual viewport helper and preserve its existing API.
- [ ] **Step 4: Verify success** — Rerun `node_modules/.bin/vitest run --config tests/_infrastructure/config/vitest.config.mjs __capabilities/screen-host/browser/station/geometry.test.jsx`. Expect PASS.
- [ ] **Commit**

```bash
git add -- __capabilities/screen-host/browser/station/geometry.js frontend/src/lib/ui/observeVisualViewport.js __capabilities/screen-host/browser/station/geometry.test.jsx
git commit -m "Track station bounds and pixel density with one observer"
```

### Task 4: Unify HID ownership and pointer behavior

**Files:**
- Create: `__capabilities/screen-host/browser/station/input.js`
- Modify: `__capabilities/screen-host/browser/input/InputManager.js`
- Modify: `__capabilities/screen-host/browser/input.mjs`
- Test: `__capabilities/screen-host/browser/station/input.test.jsx`

**Interfaces:**
- Consumes: createInputManager(bus,inputConfig), acquireGamepadInputHost, native pointer events, existing touch and remote adapters.
- Produces: attachStationInput(root:Element,bus:ActionBus,input:object|null) → {ready:Promise<unknown>,destroy:Stop}. Preserve existing adapter configuration keys.

- [ ] **Step 1: Write the failing test**

```js
it('delivers one activation and preserves editing', async () => {
  const h=await inputFixture()
  h.tapThenClick()
  expect(h.select).toHaveBeenCalledTimes(1)
  h.typeIntoField('a')
  expect(h.field.value).toBe('a')
  expect(h.select).toHaveBeenCalledTimes(1)
  h.destroy()
  expect(h.activeLeases()).toBe(0)
})
```

- [ ] **Step 2: Verify failure** — Run `node_modules/.bin/vitest run --config tests/_infrastructure/config/vitest.config.mjs __capabilities/screen-host/browser/station/input.test.jsx` and verify the failure above.
- [ ] **Step 3: Implement the listed outputs** — Mount a real button and editable field with mocked adapter leases. Use native click for mouse, pen and touch controls, forward mapped background gestures only once. Respect editable targets, composition, defaultPrevented and game capture. Preserve configured keyboard, numpad, remote, gamepad hotplug and rescue handling. Test held keys, late adapter readiness after teardown, pointer cancellation and a second connection. Keep MIDI and ANT+ outside HID routing.
- [ ] **Step 4: Verify success** — Rerun `node_modules/.bin/vitest run --config tests/_infrastructure/config/vitest.config.mjs __capabilities/screen-host/browser/station/input.test.jsx`. Expect PASS.
- [ ] **Commit**

```bash
git add -- __capabilities/screen-host/browser/station/input.js __capabilities/screen-host/browser/input/InputManager.js __capabilities/screen-host/browser/input.mjs __capabilities/screen-host/browser/station/input.test.jsx
git commit -m "Share scoped station input without duplicate capture"
```

### Task 5: Trace HID delivery across the fleet

**Files:**
- Create: `__capabilities/screen-host/browser/station/inputTrace.js`
- Modify: `__capabilities/screen-host/browser/station/input.js`
- Modify: `__capabilities/screen-host/browser/input/adapters/KeyboardAdapter.js`
- Modify: `__capabilities/screen-host/browser/input/adapters/RemoteAdapter.js`
- Modify: `__capabilities/screen-host/browser/input/adapters/NumpadAdapter.js`
- Modify: `__capabilities/screen-host/browser/input/adapters/GamepadAdapter.js`
- Modify: `__capabilities/screen-host/browser/input/adapters/TouchAdapter.js`
- Modify: `__capabilities/screen-host/browser/input/deliverPress.js`
- Modify: `frontend/src/lib/input/ActionBus.js`
- Test: `__capabilities/screen-host/browser/station/inputTrace.test.js`

**Interfaces:**
- Consumes: Existing getLogger().child, input manager, action bus captures and scoped consumers. Effective diagnostics setting from S2.
- Produces: createInputTrace({logger,stationId,appId,enabled,now}) → {begin(source):string,record(id,phase,action?,outcome?):void,dispose():void}. Only allowlisted signal metadata enters logging.

- [ ] **Step 1: Write the failing test**

```js
it('correlates a press without logging typed content', () => {
  const log=traceFixture()
  log.key({key:'private@example.org',editable:true})
  log.gamepad('select')
  expect(JSON.stringify(log.events)).not.toContain('private')
  expect(log.events.map(e=>e.phase)).toEqual(['received','mapped','delivered'])
  expect(new Set(log.events.map(e=>e.id)).size).toBe(1)
})
```

- [ ] **Step 2: Verify failure** — Run `node_modules/.bin/vitest run --config tests/_infrastructure/config/vitest.config.mjs __capabilities/screen-host/browser/station/inputTrace.test.js` and verify the failure above.
- [ ] **Step 3: Implement the listed outputs** — Build traceFixture with mocked logger, adapter handlers and captured structured fields. Trigger a mapped gamepad press through the real ActionBus. Use the existing structured logger with station.input, ephemeral press ID, station ID, app ID, device class, phase, allowlisted action, disposition and monotonic elapsed milliseconds. Carry correlation beside the action without changing payloads or emit's boolean meaning. Distinguish captured, dispatched, unhandled, unmapped, suppressed and failed. Never record typed values, printable keys, credentials, payloads, mouse coordinates or device serials. Remove raw key logging on covered paths. Suppress editable fields and untrusted action names. Aggregate held repeats per second, skip pointer motion. Test each HID family, disabled diagnostics, disconnect and reconnect, missing bindings, remote and capture paths. Trace through existing log delivery only.
- [ ] **Step 4: Verify success** — Rerun `node_modules/.bin/vitest run --config tests/_infrastructure/config/vitest.config.mjs __capabilities/screen-host/browser/station/inputTrace.test.js`. Expect PASS.
- [ ] **Commit**

```bash
git add -- __capabilities/screen-host/browser/station/inputTrace.js __capabilities/screen-host/browser/station/input.js __capabilities/screen-host/browser/input/adapters/KeyboardAdapter.js __capabilities/screen-host/browser/input/adapters/RemoteAdapter.js __capabilities/screen-host/browser/input/adapters/NumpadAdapter.js __capabilities/screen-host/browser/input/adapters/GamepadAdapter.js __capabilities/screen-host/browser/input/adapters/TouchAdapter.js __capabilities/screen-host/browser/input/deliverPress.js frontend/src/lib/input/ActionBus.js __capabilities/screen-host/browser/station/inputTrace.test.js
git commit -m "Correlate station HID signals and outcomes without collecting text"
```

### Task 6: Bind volume, mute and safe power controls

**Files:**
- Create: `__capabilities/screen-host/browser/station/controls.js`
- Modify: `frontend/src/composition/screens/session/ScreenSessionControlsHost.jsx`
- Test: `__capabilities/screen-host/browser/station/controls.test.jsx`

**Interfaces:**
- Consumes: Existing screen mix provider, authenticated DaysideAPI and device.capabilities.deviceControl. Existing /api/v1/device/:deviceId/on and /off handlers remain authoritative. Return canPower():boolean for the existing offer check.
- Produces: bindControls({deviceId,api,mix,canControl}) → {ports:Ports,dispose:Stop,ready:Promise<void>,canPower():boolean}. canControl() checks current identity and local policy. mix delegates to the current audio owner.

- [ ] **Step 1: Write the failing test**

```js
it('refuses late grants after disposal', async () => {
  const pending=Promise.withResolvers(), api=vi.fn(()=>pending.promise)
  const old=bindControls({deviceId:'fake-a',api,mix:null,canControl:()=>true})
  old.dispose()
  pending.resolve({capabilities:{deviceControl:true}})
  await old.ready
  expect(await old.ports.power('off')).toBe('denied')
  expect(api).toHaveBeenCalledTimes(1)
})
```

- [ ] **Step 2: Verify failure** — Run `node_modules/.bin/vitest run --config tests/_infrastructure/config/vitest.config.mjs __capabilities/screen-host/browser/station/controls.test.jsx` and verify the failure above.
- [ ] **Step 3: Implement the listed outputs** — Extract existing ScreenSessionControlsHost capability and retry logic. Expose stable methods returning unsupported for unknown or browser-only devices. Verify non-browser ownerId and capability before offering power. Serialize explicit on/off requests to the encoded device URL. Recheck scope on invocation. Preserve active-call protection, backend errors and end-of-queue semantics. Mock denial and double-press. Clamp finite normalized volume to 0–1, preserve fixed level, ceiling, curve, storage and per-app mix. Mute must preserve the prior level. Test no commands on mount. Wake from a powered-off state remains a backend or remote-controller operation.
- [ ] **Step 4: Verify success** — Rerun `node_modules/.bin/vitest run --config tests/_infrastructure/config/vitest.config.mjs __capabilities/screen-host/browser/station/controls.test.jsx`. Expect PASS.
- [ ] **Commit**

```bash
git add -- __capabilities/screen-host/browser/station/controls.js frontend/src/composition/screens/session/ScreenSessionControlsHost.jsx __capabilities/screen-host/browser/station/controls.test.jsx
git commit -m "Scope station controls to the current device and audio owner"
```

### Task 7: Mount the shell in the generic Screen

**Files:**
- Create: `__capabilities/screen-host/browser/station/StationApp.jsx`
- Create: `__capabilities/screen-host/browser/station.mjs`
- Modify: `frontend/src/composition/screens/ScreenRenderer.jsx`
- Modify: `frontend/src/composition/screens/session/ScreenSessionControlsHost.jsx`
- Test: `frontend/src/composition/screens/ScreenRenderer.test.jsx`

**Interfaces:**
- Consumes: S3 geometry, S4 input, S6 ports, ScreenVolumeProvider and existing screen config.
- Produces: StationApp({config:Config,children:ReactNode}) → React element, useStation() → {geometry:Geometry,controls:Ports} and useStationOwner() → boolean indicating an existing parent, exported via station.mjs.

- [ ] **Step 1: Write the failing test**

```js
it('has one owner across nested station mounts', async () => {
  const h=await renderNestedStations()
  expect(h.gamepadLeases()).toBe(1)
  expect(h.volumeListeners()).toBe(1)
  h.unmountChild()
  expect(h.gamepadLeases()).toBe(1)
  h.unmount()
  expect(h.gamepadLeases()).toBe(0)
})
```

- [ ] **Step 2: Verify failure** — Run `node_modules/.bin/vitest run --config tests/_infrastructure/config/vitest.config.mjs frontend/src/composition/screens/ScreenRenderer.test.jsx` and verify the failure above.
- [ ] **Step 3: Implement the listed outputs** — Use real providers and instrument acquisition and disposal in renderNestedStations. Put the owner at the existing full-bleed root. Use inherited context for nested hosts without acquiring leases. Expose geometry and safe-area CSS values on the root, avoid layout transforms. Replace existing input setup, preserve rescue and refresh, move device commands to scoped callbacks and keep one mix provider. Test Strict Mode replay, two different config fixtures, input failure, orientation change and unmount. Expose only requested capabilities to children through H5 when present. Keep untrusted applets outside the station controls API. Explicit host controls use the existing display and command paths, without adding chrome. Bind S2 useStationConfig and S5 createInputTrace once. Expose effective settings and leaf provenance to trusted diagnostics. Test that changing an override updates the affected adapter alone. Add a minimal synthetic fifth station using defaults and no custom listeners.
- [ ] **Step 4: Verify success** — Rerun `node_modules/.bin/vitest run --config tests/_infrastructure/config/vitest.config.mjs frontend/src/composition/screens/ScreenRenderer.test.jsx`. Expect PASS.
- [ ] **Commit**

```bash
git add -- __capabilities/screen-host/browser/station/StationApp.jsx __capabilities/screen-host/browser/station.mjs frontend/src/composition/screens/ScreenRenderer.jsx frontend/src/composition/screens/session/ScreenSessionControlsHost.jsx frontend/src/composition/screens/ScreenRenderer.test.jsx
git commit -m "Host configurable Screen sessions in the shared StationApp"
```

### Task 8: Adopt the shell in Fitness and Piano

**Files:**
- Modify: `__app_modules/wellness/fitness/browser/FitnessApp.jsx`
- Modify: `__app_modules/learning/piano/browser/PianoApp.jsx`
- Modify: `frontend/src/composition/screens/widgets/OwnedPiano.jsx`
- Test: `tests/unit/registration/stationHardware.test.jsx`

**Interfaces:**
- Consumes: S7 StationApp, current Fitness device and mix state, PianoMixProvider, KIOSK_DEVICE_ID and existing command receiver.
- Produces: One StationApp owner per standalone Fitness or Piano mount, with inherited presentation behavior for embedded Piano.

- [ ] **Step 1: Write the failing test**

```js
it.each(['fitness','piano'])('retains domain resources on resize in %s', async kind => {
  const h=await renderHardware(kind)
  h.rotate()
  expect(h.domainStarts()).toBe(1)
  expect(h.volumeChange()).toBe(1)
  h.unmount()
  expect(h.inputOwners()).toBe(0)
})
```

- [ ] **Step 2: Verify failure** — Run `node_modules/.bin/vitest run --config tests/_infrastructure/config/vitest.config.mjs tests/unit/registration/stationHardware.test.jsx` and verify the failure above.
- [ ] **Step 3: Implement the listed outputs** — Use fake workout and MIDI providers with mounted app entry points in renderHardware. Supply already resolved station configuration and explicit mix adapters. Remove duplicate generic listeners only after parity. Preserve Fitness workout ownership, game controls, ANT+, Piano preferred MIDI input, no-soft-keyboard behavior and both refresh paths. Test the embedded Piano visualizer does not claim a second lease and a missing device never borrows another screen's controls.
- [ ] **Step 4: Verify success** — Rerun `node_modules/.bin/vitest run --config tests/_infrastructure/config/vitest.config.mjs tests/unit/registration/stationHardware.test.jsx`. Expect PASS.
- [ ] **Commit**

```bash
git add -- __app_modules/wellness/fitness/browser/FitnessApp.jsx __app_modules/learning/piano/browser/PianoApp.jsx frontend/src/composition/screens/widgets/OwnedPiano.jsx tests/unit/registration/stationHardware.test.jsx
git commit -m "Adopt station services without restarting workouts or MIDI"
```

### Task 9: Host standalone School and verify isolation

**Files:**
- Modify: `__app_modules/learning/school/browser/SchoolApp.jsx`
- Modify: `frontend/src/modules/AppContainer/AppContainer.jsx`
- Modify: `frontend/src/composition/screens/widgets/builtins.js`
- Modify: `__docs/reference/core/project-layout.md`
- Test: `tests/unit/registration/stationSchool.test.jsx`

**Interfaces:**
- Consumes: S7 station context, SchoolDeepLinkRedirect, existing AppContainer standalone mode and school layout binding.
- Produces: Standalone learner entry uses one station owner, hosted School inherits the enclosing owner. TeacherConsoleRoute remains separate.

- [ ] **Step 1: Write the failing test**

```js
it.each([['/school',1],['/app/school',1],['/school/teacher',0],['/',0]])('scopes input on %s', async (path,count) => {
  const h=await renderStationRoute(path)
  expect(h.owners()).toBe(count)
  h.unmount()
  expect(h.owners()).toBe(0)
})
```

- [ ] **Step 2: Verify failure** — Run `node_modules/.bin/vitest run --config tests/_infrastructure/config/vitest.config.mjs tests/unit/registration/stationSchool.test.jsx` and verify the failure above.
- [ ] **Step 3: Implement the listed outputs** — Use memory routing with mocked station devices for renderStationRoute, following School redirects. Pass standalone or embedded mode at the shell boundary. Use the owner context to prevent nested acquisition. Preserve learner deep links, participant identity, teacher access and direct layout props. Add a hosted School case and a browser trial with no power capabilities. Document the shell plugin contract and restrictions in the contributor map.
- [ ] **Step 4: Verify success** — Rerun `node_modules/.bin/vitest run --config tests/_infrastructure/config/vitest.config.mjs tests/unit/registration/stationSchool.test.jsx`. Expect PASS.
- [ ] Run `node_modules/.bin/vitest run --config tests/_infrastructure/config/vitest.config.mjs __capabilities/screen-host frontend/src/composition/screens frontend/src/modules/AppContainer tests/unit/registration frontend/api.contract.test.mjs` then `npm run build --prefix frontend && node_modules/.bin/playwright test -c tests/_infrastructure/config/playwright.station.config.mjs`. Expect all cases green. In a simulated browser inspect 390×844, 844×390, 1280×720 and 1920×1080 at DPR 1 and 2, with no clipping or duplicate actions. Record any real-device checks separately.
- [ ] **Commit**

```bash
git add -- __app_modules/learning/school/browser/SchoolApp.jsx frontend/src/modules/AppContainer/AppContainer.jsx frontend/src/composition/screens/widgets/builtins.js __docs/reference/core/project-layout.md tests/unit/registration/stationSchool.test.jsx
git commit -m "Share School station ownership and preserve teacher and launcher boundaries"
```

### Task 10: Make the shell responsible for browser activity publication

**Files:**
- Create: `__capabilities/screen-host/browser/station/StationActivity.jsx`
- Modify: `__capabilities/screen-host/browser/station/StationApp.jsx`
- Modify: `__capabilities/screen-host/browser/publishers/DeviceStatePublisher.jsx`
- Modify: `frontend/src/composition/screens/ScreenSessionPublishers.jsx`
- Modify: `frontend/src/modules/AppContainer/AppContainer.jsx`
- Modify: `__app_modules/wellness/fitness/browser/FitnessApp.jsx`
- Modify: `__app_modules/learning/piano/browser/PianoApp.jsx`
- Modify: `__app_modules/learning/piano/browser/PianoKiosk/pianoCastReceiver.jsx`
- Modify: `shared/contracts/device-activity/coverage.json`
- Modify: `tests/unit/deviceActivity/coverage.test.mjs`
- Modify: `__docs/reference/devices/device-snapshot.md`
- Modify: `__capabilities/screen-host/browser/station.mjs`
- Test: `tests/unit/deviceActivity/station.test.jsx`

**Interfaces:**
- Consumes: DeviceSnapshot v1, useActivityPublisher(deviceId,source,local), useDeviceActivity, ActivityParent, deviceActivityReader(deviceId,{signal}), current rollout and publisher permissions.
- Produces: StationActivity({ownerId,enabled,source,local,children}) owns one browser publisher per eligible root. useStationSnapshot() → {status,summary} exposes the existing filtered summary only for an authorized reader. Children register activities via the existing activity hooks.

- [ ] **Step 1: Write the failing test**

```js
it.each(['screen','fitness','piano','school'])('owns one browser slot in %s', async kind => {
  const h=await stationFixture(kind)
  await h.openChild()
  expect(h.actions('open')).toHaveLength(1)
  expect(h.slot()).toBe('browser')
  await h.closeChild()
  expect(h.foreground()).toBe(kind)
  expect(h.actions('close')).toHaveLength(0)
  await h.unmount()
  expect(h.actions('close')).toHaveLength(1)
})
```

- [ ] **Step 2: Verify failure** — Run `node_modules/.bin/vitest run --config tests/_infrastructure/config/vitest.config.mjs tests/unit/deviceActivity/station.test.jsx` and verify the failure above.
- [ ] **Step 3: Implement the listed outputs** — Use existing deviceActivity browser fixtures with simulated leases and logical foreground IDs matched to each actual schema. Consolidate publication ownership including standalone School's RouteActivity. Preserve legacy publishers outside the shell, existing source selection, opt-in publishState, screen presence, command ACKs and SessionSnapshot controls. Reuse activityStore for full replacement, revisions, visibility, reconnect and disposal. Keep the server authoritative for grants, aggregation and filtering. Never use an alias for publication, infer enrollment or add HID traces to activity payloads. Bind summary reads on demand through the existing reader, clear on 401/403, cancel stale reads and respect existing reauthentication. Test denied, disabled and unpaired cases, two configured screens, late replies, reconnect, child focus without player ownership, no extra browser lease under nested hosts, and no writes to native slots. Preserve independently verified route coverage. Re-export useStationSnapshot from station.mjs. Verify the fifth synthetic station inherits publishing and scoped reads without mounting a custom publisher. Document how to correlate station.input events by ephemeral ID and distinguish mapping from actual delivery.
- [ ] **Step 4: Verify success** — Rerun `node_modules/.bin/vitest run --config tests/_infrastructure/config/vitest.config.mjs tests/unit/deviceActivity/station.test.jsx`. Expect PASS.
- [ ] Run `node_modules/.bin/vitest run --config tests/_infrastructure/config/vitest.config.mjs tests/unit/deviceActivity frontend/src/composition/screens/ScreenSessionPublishers.test.jsx`. Expect no coverage gaps and passing v1 lease, filtering and recovery tests.
- [ ] **Commit**

```bash
git add -- __capabilities/screen-host/browser/station/StationActivity.jsx __capabilities/screen-host/browser/station/StationApp.jsx __capabilities/screen-host/browser/publishers/DeviceStatePublisher.jsx frontend/src/composition/screens/ScreenSessionPublishers.jsx frontend/src/modules/AppContainer/AppContainer.jsx __app_modules/wellness/fitness/browser/FitnessApp.jsx __app_modules/learning/piano/browser/PianoApp.jsx __app_modules/learning/piano/browser/PianoKiosk/pianoCastReceiver.jsx shared/contracts/device-activity/coverage.json tests/unit/deviceActivity/coverage.test.mjs __docs/reference/devices/device-snapshot.md __capabilities/screen-host/browser/station.mjs tests/unit/deviceActivity/station.test.jsx
git commit -m "Centralize station browser publication and expose filtered DeviceSnapshot state"
```
