# Composable host runtime Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** Let hosts launch and place experiences safely while children use only declared capabilities.

**Architecture:** Portable functions handle eligibility, lifetimes and transitions. React adapters map existing host services into those contracts. Ship independently using existing registry metadata until the [registration plan](2026-12-28-application-registration.md) provides equivalent declarations.

**Tech Stack:** Node ESM, Babel AST, React, React Router, Vite, Vitest and Playwright.

**Spec:** [Approved design](../specs/2026-12-28-application-registry-design.md). Read both documents before starting.

## Global Constraints

- Capability availability never grants permission.
- A remote command alone cannot force teardown.
- Do not rely on asynchronous work completing during browser shutdown.
- No general service locator, host-name checks or replacement event bus.
- Keep each child on one exit path during migration and retire the adapter when its last legacy consumer migrates.
- Preserve existing URLs, persisted IDs, household configuration, access contracts, hardware protocols and session data. Use synthetic devices and rooms for tests.
- Run from the repository root. Commit only task paths. Publish verified commits directly to main under repository policy.

## Review Focus

- H1 — Unknown room access must delay startup even with full hardware support.
- H2 — A stale guard for the same ID cannot close a newer instance.
- H3 — A second replacement during a pending save reports busy.
- H4 — Revoking a suspended caller must prevent result delivery to another caller.
- H7 — A late finalize response cannot discard an unconfirmed local recording.

---

## File structure and conventions

Use H numbers below. Portable files under `__capabilities/screen-host/portable/runtime/` must import no UI or device modules. The browser runtime facade exports scoped bindings only. Host adapters own credentials, room identity, providers, focus and cleanup. Keep capability identifiers in owner declarations. Use synthetic fixtures and deferred promises with explicit resolution. Never give the child a registry, navigation stack, host identity or raw hardware.

```ts
type Request = { id:string, params:Record<string,unknown>, mode:'standalone'|'agenda'|'layout'|'fitness'|'remote' }
type Needs = { requires:string[], optional:string[] }
type Checks = { valid:boolean, access:boolean|null, supervised:boolean|null, enabled:boolean, room:boolean|null }
type Decision = 'ready'|'invalid'|'pending'|'denied'|'unavailable'
type Guard = () => Promise<{allow:boolean, persisted?:boolean}>
type Stop = () => void
type Scope = { signal:AbortSignal, own:(stop:Stop)=>Stop, guard:(g:Guard)=>Stop,
  close:(result?:unknown)=>Promise<'closed'|'blocked'|'stale'>, revoke:Stop }
type Host = { check:(r:Request)=>Promise<Decision>, mount:(r:Request,s:Scope)=>Stop,
  onExit:(result?:unknown)=>void }
```

Scope is internal. Expose only signal, own, guard and close to an Applet. Widgets receive signal and own plus declared services. A dual presentation may request dismissal of its own placement through a host callback. Reuse the same tests for a second fake host with different routing. Set zero network access outside request mocks.

Recommended sequence is registration first, then runtime. H1–H4 have no registry dependency. If runtime ships first, translate existing registry metadata at H5 and H6 and remove that fallback when R10 lands. If registration ships first, bind directly to generated fields. A host checks the current presentation's declared modes and passes validated parameters to its mount adapter. The stack preserves the previous caller on push, hides its input until return, and uses the new frame's onExit to deliver a result to its original caller. The slot handles replacement within an active frame. The React binding must survive effect replay by creating a fresh lifetime per mount. Use existing test mocks from the listed test files and deferred promise helpers compatible with the repo Node version.

When the [StationApp shell](2026-12-28-station-shell.md) is present, attach scoped input to its existing delivery stream, inherit its resolved settings, and report through its existing activity parent. Never reacquire device leases or start a second publisher. Use synthetic adapters when testing without a shell.

Each task lists input and output contracts. Test snippets are assertions to place in the named Vitest file with the imports and fixtures described. For each failing run confirm the named assertion or missing new export fails. An unrelated failure requires diagnosis. Every passing run must exit zero with all named cases collected.

### Task 1: Resolve prerequisites before mount

**Files:**
- Create: `__capabilities/screen-host/portable/runtime/admission.mjs`
- Test: `__capabilities/screen-host/portable/runtime/admission.test.mjs`

**Interfaces:**
- Consumes: Needs, Checks, available capability names and selected bindings.
- Produces: decide(needs:Needs,checks:Checks,available:string[]) → Decision and select(needs:Needs,bindings:object) → frozen declared subset.

- [ ] **Step 1: Write the failing test**

```js
it('waits for room admission and allows optional hardware loss', () => {
  const needs = { requires:['workout'],optional:['camera'] }
  const ok = {valid:true,access:true,supervised:true,enabled:true,room:true}
  expect(decide(needs,{...ok,room:null},['workout'])).toBe('pending')
  expect(decide(needs,{...ok,access:false},['workout'])).toBe('denied')
  expect(decide(needs,ok,[])).toBe('unavailable')
  expect(decide(needs,ok,['workout'])).toBe('ready')
  expect(select(needs,{workout:1,secret:2})).toEqual({workout:1})
})
```

- [ ] **Step 2: Verify failure** — Run `node_modules/.bin/vitest run --config tests/_infrastructure/config/vitest.config.mjs __capabilities/screen-host/portable/runtime/admission.test.mjs` and verify the failure above.
- [ ] **Step 3: Implement the listed outputs** — Reject invalid params first, explicit denial or disabled feature next, then wait for outstanding checks. Match own properties only. Exclude absent optional bindings. No capability can override room, feature or supervision policy.
- [ ] **Step 4: Verify success** — Rerun `node_modules/.bin/vitest run --config tests/_infrastructure/config/vitest.config.mjs __capabilities/screen-host/portable/runtime/admission.test.mjs`. Expect PASS.
- [ ] **Commit**

```bash
git add -- __capabilities/screen-host/portable/runtime/admission.mjs __capabilities/screen-host/portable/runtime/admission.test.mjs
git commit -m "Resolve host admission and narrow capability grants"
```

### Task 2: Own instance cleanup and close guards

**Files:**
- Create: `__capabilities/screen-host/portable/runtime/scope.mjs`
- Test: `__capabilities/screen-host/portable/runtime/scope.test.mjs`

**Interfaces:**
- Consumes: onExit callback, AbortController, Guard and Stop.
- Produces: createScope(onExit:(result?:unknown)=>void) → Scope. guard returns unregister, own returns idempotent disposal.

- [ ] **Step 1: Write the failing test**

```js
it('ignores obsolete guards and disposes once', async () => {
  const exit=vi.fn(), stop=vi.fn(), old=createScope(exit)
  const pending=Promise.withResolvers()
  old.own(stop)
  old.guard(()=>pending.promise)
  const first=old.close(), second=old.close()
  old.revoke()
  const next=createScope(exit)
  pending.resolve({allow:true})
  expect(await Promise.all([first,second])).toEqual(['stale','stale'])
  expect(stop).toHaveBeenCalledTimes(1)
  expect(exit).not.toHaveBeenCalled()
  expect(next.signal.aborted).toBe(false)
})
```

- [ ] **Step 2: Verify failure** — Run `node_modules/.bin/vitest run --config tests/_infrastructure/config/vitest.config.mjs __capabilities/screen-host/portable/runtime/scope.test.mjs` and verify the failure above.
- [ ] **Step 3: Implement the listed outputs** — Identify by scope instance and guard revision. Coalesce concurrent requests. A veto or rejection returns blocked and permits retry. Ignore an unregistered or superseded guard. Revoke immediately, abort, then drain disposers once in reverse order even if one throws. Dispose late acquisitions immediately. Only normal success calls onExit once. Add tests for all these outcomes including guard replacement.
- [ ] **Step 4: Verify success** — Rerun `node_modules/.bin/vitest run --config tests/_infrastructure/config/vitest.config.mjs __capabilities/screen-host/portable/runtime/scope.test.mjs`. Expect PASS.
- [ ] **Commit**

```bash
git add -- __capabilities/screen-host/portable/runtime/scope.mjs __capabilities/screen-host/portable/runtime/scope.test.mjs
git commit -m "Make guarded exits and instance cleanup idempotent"
```

### Task 3: Guard replacement and recheck admission

**Files:**
- Create: `__capabilities/screen-host/portable/runtime/transition.mjs`
- Test: `__capabilities/screen-host/portable/runtime/transition.test.mjs`

**Interfaces:**
- Consumes: Host, Request and createScope(onExit).
- Produces: createSlot(host:Host) → {replace(r:Request):Promise<Decision|'blocked'|'busy'|'stale'>,current():Scope|null,revoke():void}.

- [ ] **Step 1: Write the failing test**

```js
it('keeps the current instance until a save permits replacement', async () => {
  const host={check:vi.fn(async ()=>'ready'),mount:vi.fn(()=>vi.fn()),onExit:vi.fn()}
  const slot=createSlot(host), r={id:'game',mode:'fitness',params:{}}
  await slot.replace(r)
  const save=Promise.withResolvers()
  slot.current().guard(()=>save.promise)
  const change=slot.replace(r)
  expect(await slot.replace(r)).toBe('busy')
  save.resolve({allow:false})
  expect(await change).toBe('blocked')
  expect(host.mount).toHaveBeenCalledTimes(1)
})
```

- [ ] **Step 2: Verify failure** — Run `node_modules/.bin/vitest run --config tests/_infrastructure/config/vitest.config.mjs __capabilities/screen-host/portable/runtime/transition.test.mjs` and verify the failure above.
- [ ] **Step 3: Implement the listed outputs** — Serialize from the first check through mount. Preflight before closing, suppress outer exit while replacing, recheck after close and return safely to host if eligibility changed. A failed mount revokes partial registrations. Invalidate pending checks on forced revoke. Test each failure, remote replacement and a successful retry. Never count stale results as a save.
- [ ] **Step 4: Verify success** — Rerun `node_modules/.bin/vitest run --config tests/_infrastructure/config/vitest.config.mjs __capabilities/screen-host/portable/runtime/transition.test.mjs`. Expect PASS.
- [ ] **Commit**

```bash
git add -- __capabilities/screen-host/portable/runtime/transition.mjs __capabilities/screen-host/portable/runtime/transition.test.mjs
git commit -m "Serialize replacement without losing guarded work"
```

### Task 4: Manage nested exits and scoped input

**Files:**
- Create: `__capabilities/screen-host/portable/runtime/stack.mjs`
- Create: `__capabilities/screen-host/browser/runtime/input.js`
- Test: `__capabilities/screen-host/browser/runtime/input.test.jsx`

**Interfaces:**
- Consumes: createScope, Host, action routing from ActionBus and useScopedRemoteControls(rootRef,options).
- Produces: createStack(home:Stop) → {push(host:Host,r:Request,restore:Stop):Promise<Decision>,recheck():Promise<void>,active():Scope|null,dispose():void}. bindInput(scope:Scope,active:()=>Scope|null,subscribe:(fn:Function)=>Stop,handle:Function) → Stop.

- [ ] **Step 1: Write the failing test**

```js
it('skips revoked callers and drops their results', async () => {
  const home=vi.fn(), result=vi.fn(), restore=vi.fn(), stack=createStack(home)
  const parent={check:vi.fn(async ()=>'ready'),mount:()=>()=>{},onExit:vi.fn()}
  await stack.push(parent,{id:'parent',mode:'agenda',params:{}},restore)
  await stack.push({...parent,check:async ()=>'ready',onExit:result},{id:'child',mode:'agenda',params:{}},vi.fn())
  parent.check.mockResolvedValue('denied')
  await stack.recheck()
  await stack.active().close('done')
  await vi.waitFor(()=>expect(home).toHaveBeenCalledOnce())
  expect(result).not.toHaveBeenCalled()
  expect(restore).not.toHaveBeenCalled()
})
```

- [ ] **Step 2: Verify failure** — Run `node_modules/.bin/vitest run --config tests/_infrastructure/config/vitest.config.mjs __capabilities/screen-host/browser/runtime/input.test.jsx` and verify the failure above.
- [ ] **Step 3: Implement the listed outputs** — Bind results to the original caller instance. On denial revoke that frame and recheck descendants independently. Suspend input during pending checks. Restore only the nearest authorized frame, otherwise home. Add tests for authorized result delivery, lost dependencies, abort during push, one handled action per key and listener removal. Use the current input infrastructure.
- [ ] **Step 4: Verify success** — Rerun `node_modules/.bin/vitest run --config tests/_infrastructure/config/vitest.config.mjs __capabilities/screen-host/browser/runtime/input.test.jsx`. Expect PASS.
- [ ] **Commit**

```bash
git add -- __capabilities/screen-host/portable/runtime/stack.mjs __capabilities/screen-host/browser/runtime/input.js __capabilities/screen-host/browser/runtime/input.test.jsx
git commit -m "Route nested results and input only to eligible instances"
```

### Task 5: Bind launch and standalone paths

**Files:**
- Create: `__capabilities/screen-host/browser/runtime/Presentation.jsx`
- Create: `__capabilities/screen-host/browser/runtime.mjs`
- Modify: `frontend/src/modules/AppContainer/AppContainer.jsx`
- Modify: `frontend/src/composition/screens/actions/ScreenActionHandler.jsx`
- Modify: `frontend/src/main.jsx`
- Test: `frontend/src/modules/AppContainer/AppContainer.test.jsx`

**Interfaces:**
- Consumes: H1–H4, getApp(id), useRoomApp(id), current feature, participant, parameter and supervision checks.
- Produces: Presentation({scope,needs,bindings,mode,children}) provides usePresentation() → restricted capabilities and lifecycle. ScreenActionHandler owns its stack. The standalone adapter owns its root exit callback.

- [ ] **Step 1: Write the failing test**

```js
it('denies a remote launch before loading the child', async () => {
  const run=await renderEntry({mode:'remote',room:null})
  expect(run.load).not.toHaveBeenCalled()
  await run.setRoom(false)
  expect(run.load).not.toHaveBeenCalled()
  expect(run.startMedia).not.toHaveBeenCalled()
})
```

- [ ] **Step 2: Verify failure** — Run `node_modules/.bin/vitest run --config tests/_infrastructure/config/vitest.config.mjs frontend/src/modules/AppContainer/AppContainer.test.jsx` and verify the failure above.
- [ ] **Step 3: Implement the listed outputs** — Build renderEntry in this test file using mocked registry loader, room hook and a child that reports media setup. Test valid and malformed params, standalone history fallback, menu omission versus explicit denial, remote calls, participant and preview behavior. Wire existing overlays through stack.push. Route Back, Escape, child clear and remote requests through one close request. Preserve nested UI consumption before container dismissal. Normalize legacy props once at each mount. Check authorization before invoking the loader. Recheck on policy changes, revoke on unmount and cancel obsolete loads. Before R6 use getApp metadata with empty requirements for unchanged children, then consume R6 fields. Provide lifecycle as usePresentation().lifecycle, a restricted Scope excluding revoke. Navigation exposes launch(request:Request) → Promise<Decision> via the stack. Register scope.own for each binding. Add a nested host test where the child requests a launch without knowing its parent.
- [ ] **Step 4: Verify success** — Rerun `node_modules/.bin/vitest run --config tests/_infrastructure/config/vitest.config.mjs frontend/src/modules/AppContainer/AppContainer.test.jsx`. Expect PASS.
- [ ] **Commit**

```bash
git add -- __capabilities/screen-host/browser/runtime/Presentation.jsx __capabilities/screen-host/browser/runtime.mjs frontend/src/modules/AppContainer/AppContainer.jsx frontend/src/composition/screens/actions/ScreenActionHandler.jsx frontend/src/main.jsx frontend/src/modules/AppContainer/AppContainer.test.jsx
git commit -m "Bind AppContainer and screen launches to scoped runtime contracts"
```

### Task 6: Enforce layout lifetime and feature changes

**Files:**
- Create: `__capabilities/screen-host/browser/runtime/Placement.jsx`
- Modify: `__capabilities/screen-host/browser/panels/PanelRenderer.jsx`
- Modify: `__capabilities/screen-host/browser/widgets/WidgetWrapper.jsx`
- Modify: `frontend/src/composition/screens/ScreenRenderer.jsx`
- Modify: `frontend/src/modules/Features/FeatureOff.jsx`
- Test: `__capabilities/screen-host/browser/panels/PanelRenderer.test.jsx`

**Interfaces:**
- Consumes: H5 Presentation, existing registry.getMeta(key), ScreenDataProvider and current FeatureOff recovery behavior.
- Produces: Placement({identity,needs,decision,bindings,children}) creates one layout scope per instance. usePresentation().data.read(name:string) → current value and data.subscribe(name:string,listener:Function) → Stop for declared sources.

- [ ] **Step 1: Write the failing test**

```js
it('keeps a sibling alive when a feature turns off', async () => {
  const layout=renderPanels(['weekly-review','clock'])
  await layout.disable('weekly-review')
  expect(layout.slot('weekly-review')).toHaveTextContent(/unavailable/i)
  expect(layout.release('weekly-review')).toHaveBeenCalledTimes(1)
  expect(layout.release('clock')).not.toHaveBeenCalled()
  await layout.enable('weekly-review')
  expect(layout.starts('weekly-review')).toBe(2)
})
```

- [ ] **Step 2: Verify failure** — Run `node_modules/.bin/vitest run --config tests/_infrastructure/config/vitest.config.mjs __capabilities/screen-host/browser/panels/PanelRenderer.test.jsx` and verify the failure above.
- [ ] **Step 3: Implement the listed outputs** — Create renderPanels with fake registry components, provider updates and counters. Gate both direct WidgetNode rendering and WidgetWrapper subscriptions before child acquisition. Supply shell checks by injection. Resolve requirements through widget metadata and existing feature mappings until R7. Distinguish sole screen from full-width layout panel. Test disabled sole School screen uses the existing recovery view, optional source loss, partial errors and repeated keys. Never edit stored layouts. Bind current source subscriptions with scoped cleanup. Provide lifecycle.close for dismissible placements only, mapped to their existing local dismissal. Widget metadata supplies declared data source names. Test direct mounts via WidgetNode with mocked registry.get and a separate wrapper test with loader mocks.
- [ ] **Step 4: Verify success** — Rerun `node_modules/.bin/vitest run --config tests/_infrastructure/config/vitest.config.mjs __capabilities/screen-host/browser/panels/PanelRenderer.test.jsx`. Expect PASS.
- [ ] **Commit**

```bash
git add -- __capabilities/screen-host/browser/runtime/Placement.jsx __capabilities/screen-host/browser/panels/PanelRenderer.jsx __capabilities/screen-host/browser/widgets/WidgetWrapper.jsx frontend/src/composition/screens/ScreenRenderer.jsx frontend/src/modules/Features/FeatureOff.jsx __capabilities/screen-host/browser/panels/PanelRenderer.test.jsx
git commit -m "Respect feature and resource lifetimes for placed widgets"
```

### Task 7: Migrate Weekly Review and preserve recoverable drafts

**Files:**
- Modify: `__app_modules/personal/weekly-review/browser/WeeklyReview.jsx`
- Modify: `__app_modules/personal/weekly-review/browser/widget.mjs`
- Create: `__app_modules/personal/weekly-review/browser/recordingExit.js`
- Modify: `__app_modules/personal/weekly-review/browser/WeeklyReview.paging.test.jsx`
- Test: `__app_modules/personal/weekly-review/browser/recordingExit.test.jsx`

**Interfaces:**
- Consumes: H5 usePresentation lifecycle, H6 placement dismissal and existing recorder, timeout, uploader and local draft store.
- Produces: recordingGuard({stop,flush,finalize,removeDraft}) → Guard in recordingExit.js. Host adapters return to agenda, dismiss placement or clear standalone.

- [ ] **Step 1: Write the failing test**

```js
it.each(['agenda','layout','standalone'])('keeps a timed-out draft in %s', async mode => {
  vi.useFakeTimers()
  const final=Promise.withResolvers()
  const view=renderRecording(mode,()=>final.promise)
  const closing=view.exit()
  await vi.advanceTimersByTimeAsync(8000)
  await closing
  final.resolve({ok:true})
  await Promise.resolve()
  expect(view.removeDraft).not.toHaveBeenCalled()
  expect(view.returnToCaller).toHaveBeenCalledTimes(1)
  vi.useRealTimers()
})
```

- [ ] **Step 2: Verify failure** — Run `node_modules/.bin/vitest run --config tests/_infrastructure/config/vitest.config.mjs __app_modules/personal/weekly-review/browser/recordingExit.test.jsx` and verify the failure above.
- [ ] **Step 3: Implement the listed outputs** — Use synthetic recorder and draft fixtures in renderRecording. Move the current 8000 ms finalization policy into the guard. Stop, flush and finalize once. Delete the matching draft only after confirmed success. Return allow true and persisted false on error or timeout. Test success, rejection, concurrent Back and Save, and forced removal. Keep modal progress. Replace child dispatch/dismiss/clear branching with one scoped request. Preserve the existing widget export and tests using a host fixture.
- [ ] **Step 4: Verify success** — Rerun `node_modules/.bin/vitest run --config tests/_infrastructure/config/vitest.config.mjs __app_modules/personal/weekly-review/browser/recordingExit.test.jsx`. Expect PASS.
- [ ] **Commit**

```bash
git add -- __app_modules/personal/weekly-review/browser/WeeklyReview.jsx __app_modules/personal/weekly-review/browser/widget.mjs __app_modules/personal/weekly-review/browser/recordingExit.js __app_modules/personal/weekly-review/browser/WeeklyReview.paging.test.jsx __app_modules/personal/weekly-review/browser/recordingExit.test.jsx
git commit -m "Give Weekly Review one recoverable exit across hosts"
```

### Task 8: Protect Fitness saves and scope workout services

**Files:**
- Modify: `__app_modules/wellness/fitness/browser/FitnessApp.jsx`
- Modify: `__app_modules/wellness/fitness/browser/player/FitnessModuleContainer.jsx`
- Create: `__app_modules/wellness/fitness/browser/fitnessRuntime.js`
- Modify: `__app_modules/wellness/fitness/browser/FitnessScreenProvider.jsx`
- Modify: `__app_modules/wellness/fitness/browser/widgets/FitnessUpNextWidget/FitnessUpNextWidget.jsx`
- Test: `__app_modules/wellness/fitness/browser/player/FitnessModuleContainer.test.jsx`

**Interfaces:**
- Consumes: H3 createSlot, H5 Presentation, H6 data, existing FitnessGameGate, SupervisedActivity, registerCloseGuard and onPlay.
- Produces: adaptFitnessGuard(fn:()=>Promise<{status:string}>) → Guard and fitnessBindings({onPlay,workout}) → {playback:{request(item):void},workout} in fitnessRuntime.js. Workout is a scoped domain adapter.

- [ ] **Step 1: Write the failing test**

```js
it('requires a confirmed Fitness save', async () => {
  const guard=adaptFitnessGuard(async()=>({status:'failed'}))
  expect(await guard()).toMatchObject({allow:false})
  expect(await adaptFitnessGuard(async()=>({status:'ok'}))()).toMatchObject({allow:true})
})
it('rejects cycle-game without workout support', () => {
  expect(decide({requires:['workout'],optional:[]},
    {valid:true,access:true,room:true,supervised:true,enabled:true},[])).toBe('unavailable')
})
```

- [ ] **Step 2: Verify failure** — Run `node_modules/.bin/vitest run --config tests/_infrastructure/config/vitest.config.mjs __app_modules/wellness/fitness/browser/player/FitnessModuleContainer.test.jsx` and verify the failure above.
- [ ] **Step 3: Implement the listed outputs** — Route every module selection, remote replacement and normal exit in FitnessApp through the slot before updating activeModule. Reuse existing guarded-close semantics and error boundary. Prove a real synthetic CycleGame request fails before loading when workout is absent. Keep Fitness context private to its owner. Bind Up Next playback requests to existing onPlay, preserve queue ownership and release only owned listeners. Test deferred final save, guard rejection, changed module, unmount during save, weight panel removal, optional sensor loss and one queue action. Preserve supervision and game restrictions. Use workout as a presence requirement for internal games. Keep sensor access within their existing Fitness owner. Declare playback and dashboard data on the Up Next placement.
- [ ] **Step 4: Verify success** — Rerun `node_modules/.bin/vitest run --config tests/_infrastructure/config/vitest.config.mjs __app_modules/wellness/fitness/browser/player/FitnessModuleContainer.test.jsx`. Expect PASS.
- [ ] **Commit**

```bash
git add -- __app_modules/wellness/fitness/browser/FitnessApp.jsx __app_modules/wellness/fitness/browser/player/FitnessModuleContainer.jsx __app_modules/wellness/fitness/browser/fitnessRuntime.js __app_modules/wellness/fitness/browser/FitnessScreenProvider.jsx __app_modules/wellness/fitness/browser/widgets/FitnessUpNextWidget/FitnessUpNextWidget.jsx __app_modules/wellness/fitness/browser/player/FitnessModuleContainer.test.jsx
git commit -m "Protect Fitness transitions and isolate workout and playback services"
```

### Task 9: Verify cross-host handoff and cleanup

**Files:**
- Create: `tests/unit/registration/hostHarness.jsx`
- Modify: `__docs/reference/core/project-layout.md`
- Modify: `frontend/src/modules/AppContainer/AppContainer.jsx`
- Modify: `__capabilities/screen-host/browser/runtime/Placement.jsx`
- Test: `tests/unit/registration/handoff.test.jsx`

**Interfaces:**
- Consumes: H1–H8 public adapter contracts. Use the same child and fake devices for every host.
- Produces: mountHost(kind:'standalone'|'agenda'|'fitness') → {open(id:string):Promise<Decision>,dismiss():Promise<void>,activeTracks():number,queue():string[],revoke():void} in hostHarness.jsx.

- [ ] **Step 1: Write the failing test**

```js
it.each(['standalone','agenda','fitness'])('releases only child resources in %s', async kind => {
  const host=mountHost(kind)
  expect(await host.open('test-call')).toBe('ready')
  expect(host.activeTracks()).toBe(1)
  await host.dismiss()
  expect(host.activeTracks()).toBe(0)
  expect(host.queue()).toEqual(['host-item'])
})
```

- [ ] **Step 2: Verify failure** — Run `node_modules/.bin/vitest run --config tests/_infrastructure/config/vitest.config.mjs tests/unit/registration/handoff.test.jsx` and verify the failure above.
- [ ] **Step 3: Implement the listed outputs** — Mount actual host adapters around one synthetic child with mocked camera and a host-owned queue. Repeat with access revoked, a missing required capability and a second independently configured station. Assert no input or data delivery after teardown. Verify optional devices, browser Back and overlay dismissal via existing integration tests. Document adding a capability, ordinary versus forced close, scoped disposal and retirement of each transitional callback. Remove temporary metadata fallbacks once both plans ship.
- [ ] **Step 4: Verify success** — Rerun `node_modules/.bin/vitest run --config tests/_infrastructure/config/vitest.config.mjs tests/unit/registration/handoff.test.jsx`. Expect PASS.
- [ ] Run `node_modules/.bin/vitest run --config tests/_infrastructure/config/vitest.config.mjs __capabilities/screen-host frontend/src/modules/AppContainer frontend/src/composition/screens __app_modules/wellness/fitness/browser __app_modules/personal/weekly-review/browser __app_modules/household/homeline/browser tests/unit/registration` and `npm run build --prefix frontend && node_modules/.bin/playwright test -c tests/_infrastructure/config/playwright.station.config.mjs`. Expect all suites and the production build to pass.
- [ ] **Commit**

```bash
git add -- tests/unit/registration/hostHarness.jsx __docs/reference/core/project-layout.md frontend/src/modules/AppContainer/AppContainer.jsx __capabilities/screen-host/browser/runtime/Placement.jsx tests/unit/registration/handoff.test.jsx
git commit -m "Verify the same child across hosts and document runtime ownership"
```
