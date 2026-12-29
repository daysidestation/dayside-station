# Study Dashboard Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** Turn Study into a configurable, multi-watchlist dashboard for scheduled reading, independent audio and video courses, and continuous learning.

**Architecture:** Keep a single vertical release with independently tested changes to catalog access, layout persistence, the dashboard and playback. Project authorized lists through content catalog and bind each tile to a list by name. Mount one shared Media session above all tabs and use a focused Study window for detached playback.

**Tech Stack:** React, Mantine, the shared Dayside dashboard and UI libraries, Express, DataService, Vitest, Playwright and Deslopify.

**Spec:** [Study dashboard and watchlist experiences](../specs/2026-12-28-study-dashboard.md)

## Global Constraints

- Admin owns source lists, dates, ordering, translation policies and progress namespaces. Study owns personal presentation and consumption.
- Reuse AppChrome, DashboardGrid, LayoutEditor, shared UI tokens, Media playback and the existing read-along renderer.
- Keep progress shared within the configured list namespace and separate across namespaces. Layouts belong to a person in a household.
- Preserve existing Study links, reading positions, audio resume, explicit completion and undo. Opening a view never completes a lesson.
- Support keyboard and touch, light and dark themes, desktop and phone. Run Deslopify on every new view and disclose unchecked rules.
- Use synthetic data for automated writes and screenshots. Keep household identifiers, media and credentials out of Git.

## Review Focus

1. A deleted list or revoked membership must never reveal a cached title or rebind the tile to a different source. Tasks 3 and 5.
2. The same chapter in two tiles must refresh once per source while preserving unrelated namespace progress. Tasks 3 and 6.
3. A cyclic mixed collection or a failed provider must leave other lessons available. Task 2.
4. A stale layout write or a user change during a save must never replace another person's dashboard. Tasks 4 and 5.
5. Blocked popups, repeated taps and failed casts must leave at most one active player and a recoverable next action. Tasks 7 and 8.

---

## File map and execution conventions

Use Bash or Zsh. Paths in file lists expand from the repository root. In commands run the following once per shell. Each task stages only its own files. The plan assumes a clean execution workspace and preserves any unrelated files.

```bash
S=__app_modules/learning/study
B=$S/browser
C=__capabilities/content-catalog
A=$C/server/application/services
M=__app_modules/media/media/browser
D=frontend/src/lib/ui/dashboard/editor
V=node_modules/.bin/vitest
VC=tests/_infrastructure/config/vitest.config.mjs
PW=tests/_infrastructure/config/playwright.study.config.mjs
```

- `shared/contracts/studyDashboard.mjs` declares layout data and validation. `$B/dashboard/` owns editor options, preference loading and grid composition.
- `$A/StudyCatalog.mjs` owns selection for ordinary lists and delegates scripture to `WatchlistSchedule.mjs`. `$C/server/api/study.mjs` owns HTTP. `$C/server/composition/api-context.mjs` exposes the new wiring to `__backend/src/app.mjs`. Keep cross-owner imports on published boundaries.
- `$B/Watchlist.jsx`, `ReadingDialog.jsx` and `schedule.js` retain scripture behavior. New tile and detail components consume the same data. `$B/Listening.jsx` currently hosts the player. `$M/embedded.mjs` is the public playback boundary.
- Reuse `frontend/src/lib/dashboard/DashboardGrid.jsx`, `$D/LayoutEditor.jsx`, `shared/contracts/dashboard.mjs`, Health's `browser/dashboard/editor/adapter.js` and Finance's `browser/dashboard/FinanceLayoutEditor.jsx` as references. Avoid imports from sibling apps' private editors.
- API tasks include `$C/api.contract.yml`, `$C/api.contract.test.mjs`, `tests/_lib/api-contract/contentAgendaFixture.mjs` and `scripts/access/api-contract-baseline/content.json` (collectively `$API` below). Follow `__docs/runbooks/api-contract-playbook.md`. Mount under `/api/v1/content/study`, preserve existing contracts, check GET and HEAD plus writes, and review just the added operations. Use the installed Linux inventory check before release. Never relax grants or bypass hooks.

```bash
API=("$C/api.contract.yml" "$C/api.contract.test.mjs" tests/_lib/api-contract/contentAgendaFixture.mjs scripts/access/api-contract-baseline/content.json)
```

## Delivery sequence

Tasks 1–4 are tested contracts with the current UI still available. Task 5 activates the board. Tasks 6–8 complete consumption and Task 9 verifies the combined experience. Before changing the screens, capture the original Study dashboard, reading dialog and cast selector with a synthetic account. Lock the Deslopify rubrics and references before implementation. For each UI task include keyboard and touch exercises, measure the rendered view, and have a fresh reviewer check it before proceeding. Run each red command from the repository root, then repeat it for green. Names in assertions are local synthetic fixtures defined in the indicated test file.

### Shared test data

Use synthetic labels Family, Personal, Audio course, Video course and Mixed. Name the lists family, personal, audio, video and mixed. The first two share a canonical chapter and have separate test namespaces. Keep fixtures next to the tests, using the existing StudyApp and WatchlistSchedule tests for response shape. For ordinary lessons use 312 seconds duration, 78 seconds played and a second completed lesson. In the HTTP fixture start from 129 observed content operations, add four in Task 3 and three in Task 4 if the base has not moved. Verify method and path sets as well as counts.

### Task 1: Declare repeatable Watchlist tiles

**Files:** Create `shared/contracts/studyDashboard.mjs`, `$B/dashboard/defaultLayout.js` and `$B/dashboard/defaultLayout.test.js`.

**Interfaces:** Consume `createDashboardRules(tileTypes, extensions)`. Export `tileTypes`, `validateDashboard(layout) → {ok,layout?,issues?}`, `canSwap(tab,row)`, `makeTile(list) → Tile` and `defaultLayout(names: string[], previous?: string) → Layout | null`.

- [ ] **1. Write the failing tests** with these assertions.

```js
it('uses the previous selection once and admits repeated tiles', () => {
  const layout = defaultLayout(['a','b','c','d'], 'c')
  const tab = layout.tabs[0]
  expect(Object.values(tab.tiles).map(t => t.list)).toEqual(['c','a','b'])
  Object.values(tab.tiles)[1].list = 'c'
  expect(validateDashboard(layout).ok).toBe(true)
  Object.values(tab.tiles)[1].list = '../a'
  expect(validateDashboard(layout).ok).toBe(false)
  expect(defaultLayout([], 'missing')).toBeNull()
})
```

- [ ] **2. Run** `$V run --config $VC $B/dashboard/defaultLayout.test.js`. Expect failure because the Study layout contract is missing.
- [ ] **3.** Define `Tile = {type:"watchlist", list:string, format:"compact"|"detailed"|"progress", pacing:"auto"|"continuous", action:"auto"|"read"|"listen"|"watch", target:"local"|"popup"|"cast", showProgress:boolean, showUpcoming:boolean, showCatchUp:boolean, collapsible:boolean, collapsed:boolean}`. Default to compact, auto, auto, local, all flags true except collapsed. Use widths `[2,3,4,6]`, `minWidth:288`, `phoneHalf:false`, no singletons. Validate every field and list names against the existing Study route. Reject unexpected options.
- [ ] **4.** Build version 1, home `overview`, tab label `Overview`, keys `w1` through `w3`, one desktop row and separate single-column phone rows. Select distinct authorized names only. Read the existing `study:list:` browser preference only for the initial default. Never save defaults implicitly.
- [ ] **5. Verify** by repeating step 2. Expect all named tests to pass with zero failures.
- [ ] **6. Commit** after checking the staged diff.

```bash
git add -- shared/contracts/studyDashboard.mjs $B/dashboard/defaultLayout{.js,.test.js}
git diff --cached --check && git commit -m "Define repeatable Study watchlist tiles and defaults"
```


### Task 2: Project ordinary courses and mixed collections

**Files:** Create `$A/StudyCatalog.mjs` and `$A/StudyCatalog.test.mjs`. Read `$C/server/adapters/providers/list/ListAdapter.mjs`, `$C/server/domain/services/ListPlaybackPolicy.mjs` and `$C/server/adapters/RegistryContentCatalogGateway.mjs`.

**Interfaces:** `new StudyCatalog({lists,contentCatalog,memory,now,timeZone})` consumes ListManagementService, the authorized catalog gateway, progress memory and household clock. `index(household,access) → Promise<Source[]>`, `page(name,household,access,{cursor,medium}) → Promise<Page>`. `Source={name,title,kind:"scripture"|"media",paced:boolean}` where paced means dated. `Page={source,items:Lesson[],next:Lesson|null,cursor:string|null,total:number|null}`. `Lesson={uid,title,contentId,actions:string[],percent,seconds,duration,lastPlayed,complete,available,waitUntil?,skipAfter?,hold?,listId}`. Time values are seconds.

- [ ] **1. Write the failing tests** with these assertions.

```js
it('survives a cycle and an unavailable sibling', async () => {
  const page = await catalog.page('mixed', 'home', member, {})
  expect(page.items.filter(x => x.available).map(x => x.actions)).toEqual([['listen'],['watch']])
  expect(page.next).toMatchObject({uid:'audio',seconds:78})
  expect(page.items.some(x => x.contentId === 'private')).toBe(false)
})
it('keeps calendar restrictions independent of media', async () => {
  const page = await catalog.page('dated-video', 'home', member, {})
  expect(page.next.uid).toBe('due')
  expect(page.next.actions).toEqual(['watch'])
})
```

- [ ] **2. Run** `$V run --config $VC $A/StudyCatalog.test.mjs`. Expect failure because ordinary lists have no Study projection.
- [ ] **3.** Build fixtures for a root with a self-reference, a failed child, a forbidden item, an unfinished audio lesson at 78 seconds and a video. Add a legacy `action: List` container and a dated video fixture with held, future and due leaves. Compare capabilities with a read-only authorized lookup of actual course and talk samples when available. Record only media kinds and counts.
- [ ] **4.** Implement `index` using normalized watchlist summaries and existing scripture eligibility. Enforce membership and source visibility before returning titles. Exclude explicit Study opt-outs. Resolve containers through the catalog under request access, honoring visibility, configured order, pool and queue semantics. Use a path-local visited set, depth 4, 50 leaves per page and at most four concurrent lookups. Bind cursors to source and revision. Never expose forbidden IDs or rely on untrusted URLs.
- [ ] **5.** Implement `page` using canonical leaf metadata and media progress. Offer read for supported text, listen for playable audio, watch for video. Respect the existing completion policy and list namespace with canonical media fallback. Use the first eligible in-progress lesson then the first eligible unfinished lesson for undated courses. Use household dates and existing list policy for dated media. Keep a next candidate across pages, using a bounded continuation when a page is exhausted. Return null totals for open collections. Leave scripture scheduling in its existing service.
- [ ] **6. Verify** by repeating step 2. Expect all named tests to pass with zero failures.
- [ ] **7. Commit** after checking the staged diff.

```bash
git add -- $A/StudyCatalog{.mjs,.test.mjs}
git diff --cached --check && git commit -m "Project authorized dated and self-paced media for Study"
```


### Task 3: Expose an additive Study catalog and synchronize tile data

**Files:** Create `$B/dashboard/useStudySource.js` and `$B/dashboard/useStudySource.test.jsx`. Modify `$C/server/api/study.mjs`, `$C/server/composition/api-context.mjs`, `__backend/src/app.mjs` and `$API`. Test `$C/server/api/study.test.mjs`. Add the HTTP assertion to `$C/api.contract.test.mjs` inside its authorized fixture.

**Interfaces:** Consume Task 2. Add `GET /catalog → {sources:Source[]}` and `GET /catalog/:name?cursor=… → Page` for media. Keep `GET /watchlists/:name?medium=read|listen` and `POST /watchlists/:name/progress` for scripture. Export `useStudySource(scope,source,medium) → {data,error,reload,loadMore}` and `refreshStudySource(scope,name)`. `scope={owner,household}`. Data is the existing scripture schedule or Page, selected by source.kind.

- [ ] **1. Write the failing tests** with these assertions.

```js
it('denies foreign access before catalog lookup', async () => {
  await auth(call.get('/api/v1/content/study/catalog?household=foreign')).expect(403)
  await call.get('/api/v1/content/study/catalog').expect(401)
})
it('deduplicates tiles and clears revoked data', async () => {
  render(<Pair source={family} />)
  await screen.findAllByText('Matthew 1')
  expect(loadFamily).toHaveBeenCalledTimes(1)
  await revokeAndRefresh()
  expect(screen.queryByText('Matthew 1')).toBeNull()
  expect(loadPersonal).toHaveBeenCalledTimes(1)
})
```

- [ ] **2. Run** `$V run --config $VC $C/api.contract.test.mjs $C/server/api/study.test.mjs $B/dashboard/useStudySource.test.jsx`. Expect failure because the new routes and source hook are absent.
- [ ] **3.** Wire `contentServices.contentCatalog`, list management and memory through the existing composition entry. Register the two GET routes and their implicit HEAD methods as four read operations. Validate the current household, reject invalid cursors and use private no-store responses. Exercise allowed, denied and unsupported names in the contract fixture. Keep legacy responses compatible.
- [ ] **4.** Use a provider keyed by household and owner with a single `useApiResource` subscription per source and medium. Invalidate matching path entries on identity changes because its cache uses paths. Keep one visible refresh subscription per key, refresh on focus, date change, successful progress and playback events. In the hook test mount two family subscribers and one personal subscriber, then return 403 for family on refresh. Abort on account change, clear denied data immediately, and never cache an error as successful data.
- [ ] **5. Verify** by repeating step 2. Expect all named tests to pass with zero failures.
- [ ] **6. Commit** after checking the staged diff.

```bash
git add -- $B/dashboard/useStudySource{.js,.test.jsx} $C/server/api/study{.mjs,.test.mjs} $C/server/composition/api-context.mjs __backend/src/app.mjs "${API[@]}"
git diff --cached --check && git commit -m "Serve and refresh authorized Study source data"
```


### Task 4: Persist layouts by account and household

**Files:** Create `$A/StudyLayoutService.mjs`, `$A/StudyLayoutService.test.mjs`, `$C/server/adapters/persistence/DataServiceStudyLayoutRepository.mjs` and `$B/dashboard/useStudyLayout.js`. Modify `$C/server/api/study.mjs`, `$C/server/composition/api-context.mjs`, `__backend/src/app.mjs` and `$API`.

**Interfaces:** Consume Task 1 validation injected from composition. `new StudyLayoutService(repository,validateDashboard)` exposes `read(scope) → Server`, `save(scope,request) → {status,body}`. Server scope adds private `storageKey`. `Server={owner,household,revision,status:"default"|"custom"|"invalid",layout:Layout|null}`. `useStudyLayout(scope) → {server,error,save,reload}` maps editor drafts to `PUT /dashboard-layout` and reads `GET /dashboard-layout`.

- [ ] **1. Write the failing tests** with these assertions.

```js
it('rejects stale and cross-account saves', () => {
  const {revision} = service.read(alice)
  expect(service.save(alice,{revision,layout}).status).toBe(200)
  expect(service.save(alice,{revision,layout}).status).toBe(409)
  expect(service.save(bob,{revision,layout}).status).toBe(409)
  expect(service.read(bob).layout).toBeNull()
})
it('rejects malformed options', () => {
  expect(service.save(alice,{revision:service.read(alice).revision,layout:{}}).status).toBe(422)
})
```

- [ ] **2. Run** `$V run --config $VC $A/StudyLayoutService.test.mjs $C/api.contract.test.mjs`. Expect failure because Study has no layout repository or endpoints.
- [ ] **3.** Use the Finance layout service behavior for revision fingerprints, synchronous compare and atomic save. Use `dataService.user.readStrictEntry` and `writeAtomic` at `study/<household>/dashboard` scoped to membership storage key. Return 503 on storage failure. Support `{revision,layout}` or `{revision,useDefault:true}`. Explicit reset alone can replace invalid data.
- [ ] **4.** Register GET, HEAD and PUT with account-session checks, no client-supplied owner, grants scoped to content.read and content.write. Deny device-only layout writes. Do not allow a layout to grant source access. Reconcile the combined fixture counts and baseline with Task 3.
- [ ] **5.** Map `{baseRevision,present:{layout,reset:false}}` and `{baseRevision,present:{reset:true}}` to the two requests. Validate owner, household, revision and layout on response. Ignore superseded requests and keep the editor mounted on conflict.
- [ ] **6. Verify** by repeating step 2. Expect all named tests to pass with zero failures.
- [ ] **7. Commit** after checking the staged diff.

```bash
git add -- $A/StudyLayoutService{.mjs,.test.mjs} $C/server/adapters/persistence/DataServiceStudyLayoutRepository.mjs $B/dashboard/useStudyLayout.js $C/server/api/study.mjs $C/server/composition/api-context.mjs __backend/src/app.mjs "${API[@]}"
git diff --cached --check && git commit -m "Save revisioned personal Study dashboards"
```


### Task 5: Mount the shared board and settings editor

**Files:** Create `$B/dashboard/StudyDashboard.jsx`, `$B/dashboard/StudyLayoutEditor.jsx`, `$B/dashboard/StudyDashboard.test.jsx` in that folder. Modify `$B/StudyApp.jsx`, `$B/StudyApp.test.jsx`, `$B/Watchlist.jsx`, `$B/study.scss` and `$B/chrome.yml`.

**Interfaces:** `StudyDashboard({scope,sources,server,save,reload})` consumes Tasks 1–4. `StudyLayoutEditor({sources,server,onSave,onDone,onReload,onDirtyChange})` supplies the shared adapter. `Watchlist({tileId,tile,source,scope})` reads Task 3 data. Each instance is keyed by tab and tile ID.

- [ ] **1. Write the failing tests** with these assertions.

```js
it('binds two copies independently and survives reload', async () => {
  await board.add('Family','compact')
  await board.add('Family','progress')
  await board.saveAndReload()
  expect(board.formats('Family')).toEqual(['compact','progress'])
  expect(screen.queryByRole('combobox',{name:'Watchlist'})).toBeNull()
})
it('does not silently replace a deleted list', async () => {
  await board.removeSource('Family')
  expect(screen.getByText('Watchlist unavailable')).toBeVisible()
  expect(board.boundName()).toBe('family')
})
it('drops late saves after switching accounts', async () => {
  await board.switchWhileSaving('bob')
  expect(screen.queryByText('Alice course')).toBeNull()
})
```

- [ ] **2. Run** `$V run --config $VC $B/dashboard/StudyDashboard.test.jsx $B/StudyApp.test.jsx frontend/src/lib/dashboard/DashboardGrid.test.jsx`. Expect failure because Study still renders a global list selector.
- [ ] **3.** Build a Testing Library board fixture against the real editor with stubbed layout and catalog HTTP. Use an initial unrelated course for the add test and a single family tile for deletion. Mirror Health tab navigation and Finance settings dirty guards in AppChrome. Load the catalog once, preserve appearance and account reset. Mount one `MediaPlaybackProvider embedded` outside the board, one local player host and one `EmbeddedPlaybackStatus`. Never remount them on tab or source changes.
- [ ] **4.** Build the adapter with `namespace:"study"`, `initialType:"watchlist"`, `manualSave:true`, `uniquePerTab:false`, `galleryTile`, `tileLabel`, `summary`, `configure`, `TileOptions`, defaults and Task 1 exports. Add uses the first authorized source with an immediately visible selector. Expose all options from Task 1, disable invalid actions and hide irrelevant calendar settings. Route placement, widths, phone ordering, undo, discard, removal, reset and conflict reload through shared controls. Give an empty catalog an explanation and refresh. Preserve the shared last-tile rule and offer replacement.
- [ ] **5.** Supply `DashboardGrid` with namespace, owner, catalog, active tab, classes and `renderTile(id,tile,{wide,visible,compact})`. Keep collapsed sources idle. Retain the existing reader and actions, moving selection into each instance. Show the next media lesson with local play through the shared queue. Remove the always-visible list chooser.
- [ ] **6. Verify** by repeating step 2. Expect all named tests to pass with zero failures.
- [ ] **7. Commit** after checking the staged diff.

```bash
git add -- $B/dashboard/StudyDashboard{.jsx,.test.jsx} $B/dashboard/StudyLayoutEditor.jsx $B/{StudyApp.jsx,StudyApp.test.jsx,Watchlist.jsx,study.scss,chrome.yml}
git diff --cached --check && git commit -m "Compose Study with shared layout settings and independent tiles"
```


### Task 6: Make progress and drill-down specific to each list

**Files:** Create `$B/dashboard/tileModel.js`, `WatchlistDetails.jsx`, `WatchlistDetails.test.jsx` in that folder. Modify `$B/Watchlist.jsx`, `$B/schedule.js`, `$B/ReadingDialog.jsx`, `$B/study.scss` and `$B/StudyApp.test.jsx`.

**Interfaces:** `tileModel(tile,source,data) → {primary,progressText,groups}` uses `studyGroups`, `readingFor`, `audioFor` or Page. `primary` is a selected chapter or Lesson or null. Derive continuous display from tile.pacing only when source.paced is false. For recent rows sort by lastPlayed descending and omit never-played rows. `groups` is an array of `{id,label,count,rows}`. `WatchlistDetails({group,onSelect,onClose,onLoadMore})` renders a shared Sheet.

- [ ] **1. Write the failing tests** with these assertions.

```js
it('separates weekly occurrences and distinct chapters', () => {
  expect(studyGroups(repeated).due).toHaveLength(1)
  expect(studyGroups(repeated).current).toHaveLength(2)
})
it('uses the right progress language', () => {
  expect(course.progressText).toBe('2 of 8 lessons')
  expect(stream.progressText).not.toMatch(/of|%/)
  expect(stream.groups.map(g => g.id)).toContain('recent')
})
it('undo refreshes both copies and leaves the personal list alone', async () => {
  await completeFamilyThenUndo()
  expect(familyCopies().map(row => row.complete)).toEqual([false,false])
  expect(personalWrites()).toEqual([])
})
```

- [ ] **2. Run** `$V run --config $VC $B/dashboard/WatchlistDetails.test.jsx $B/StudyApp.test.jsx`. Expect failure because progress and history still use a single scripture presentation.
- [ ] **3.** Use two current occurrences of the same verse ID, eight ordered lectures with two completed, a continuous pool, and two family plus one personal tile. Drive completion through the existing POST and undo token. Use the same revision and namespace for family copies and a different namespace for personal.
- [ ] **4.** Render compact as title, saved place, primary action and one progress line. Detailed adds current week or next lessons. Progress leads with counts and `ProportionBar` for finite totals. Keep Read, Listen, Watch and Cast conditional on the chosen leaf. Render missing-edition guidance, translation switching, deliberate catch-up, due count, weekly pacing and completed review. Preserve list-scoped manual completion, undo and verse resume. Ordinary media uses playback progress, never the scripture POST.
- [ ] **5.** Replace inline backlog dumps with labeled group buttons and one Sheet using shared typography, menu, focus restoration and dismissal. Use calendar dates for scheduled lists, position and duration for courses, and recent playback order for continuous history. Hide zero groups and disabled sections. Include pagination and a per-group retry without blanking the dashboard. Restore scroll and focus on Back, Escape and close.
- [ ] **6. Verify** by repeating step 2. Expect all named tests to pass with zero failures.
- [ ] **7. Commit** after checking the staged diff.

```bash
git add -- $B/dashboard/{tileModel.js,WatchlistDetails.jsx,WatchlistDetails.test.jsx} $B/{Watchlist.jsx,schedule.js,ReadingDialog.jsx,study.scss,StudyApp.test.jsx}
git diff --cached --check && git commit -m "Make progress and review fit the learning source"
```


### Task 7: Unify local playback and casting

**Files:** Create `$B/playback/StudyPlayback.jsx` and `$B/playback/StudyPlayback.test.jsx`. Modify `$B/Listening.jsx`, `$B/StudyApp.jsx`, `$B/Watchlist.jsx`, `$B/study.scss`, `$M/cast/Cast.scss` and `$M/cast/CastButton.test.jsx`.

**Interfaces:** `playInput(name,lesson,edition?) → {listId,contentId,title,format?,mediaType?,duration,seconds,resume:false}` delegates scripture to `playbackInput`. `StudyPlayback({children})` owns status and host. `useStudyPlayback() → {playLocal,stop,active,acceptCast}` takes queue inputs and Media dispatch results.

- [ ] **1. Write the failing tests** with these assertions.

```js
it('retains the list, edition and resume point', () => {
  expect(playInput('family',chapter,edition)).toMatchObject({
    listId:'family', contentId:edition.storageKey, seconds:78, resume:false
  })
})
it('keeps local playback until a confirmed transfer', async () => {
  await castAndFail()
  expect(transport.stop).not.toHaveBeenCalled()
  await retryAndAcknowledgeTransfer()
  expect(transport.stop).toHaveBeenCalledTimes(1)
  expect(screen.getAllByRole('button',{name:'Stop'})).toHaveLength(1)
})
```

- [ ] **2. Run** `$V run --config $VC $B/playback/StudyPlayback.test.jsx $M/cast/ $M/session/playContext.queue.test.js`. Expect failure because tile-level controls cannot coordinate a shared transfer.
- [ ] **3.** Feed the real Media provider a synthetic 78-second resume position, a video leaf and an audio leaf. Mock destination acknowledgement at the dispatch boundary. Preserve `listId` and canonical IDs through local, remote and resumed playback. Select automatic action in read, watch, listen order among supported actions. Offer alternatives before changing an unavailable explicit preference.
- [ ] **4.** Use `CastButton` from `embedded.mjs` with item, contentId, title and onAction. Leave transfer and explicit fork ownership with `useDispatchTargetPicker.js`. Map acknowledged targets to one shared status. Exercise retry, cancel, no devices and stop. Move picker contrast and tap-size overrides from Study to token-based shared Cast styles. Keep one visible timeline and accessible seek, pause, resume and stop for local sessions.
- [ ] **5. Verify** by repeating step 2. Expect all named tests to pass with zero failures.
- [ ] **6. Commit** after checking the staged diff.

```bash
git add -- $B/playback/StudyPlayback{.jsx,.test.jsx} $B/{Listening.jsx,StudyApp.jsx,Watchlist.jsx,study.scss} $M/cast/{Cast.scss,CastButton.test.jsx}
git diff --cached --check && git commit -m "Share one Study player and use Media cast controls"
```


### Task 8: Open focused playback in a minimal window

**Files:** Create `$B/playback/studyWindow.js`, `$B/playback/StudyPlayerWindow.jsx` and `$B/playback/studyWindow.test.js`. Modify `$B/StudyApp.jsx`, `$B/playback/StudyPlayback.jsx` and `$B/study.scss`.

**Interfaces:** `openStudyWindow(input,scope) → Promise<"ready"|"blocked"|"failed">` opens `/study?mode=player` synchronously before its first await. `StudyPlayerWindow()` mounts the existing Media provider and player host only. `input` extends Task 7 input with the selected occurrence UID, requested medium and optional version. Use `listId` for the requested list name.

- [ ] **1. Write the failing tests** with these assertions.

```js
it('recovers from a blocked popup', async () => {
  vi.spyOn(window,'open').mockReturnValue(null)
  expect(await openStudyWindow(input,scope)).toBe('blocked')
  expect(playLocal).not.toHaveBeenCalled()
})
it('ignores a foreign window and launches once on double tap', async () => {
  await simulateDoubleTapWithForeignThenValidReady()
  expect(open).toHaveBeenCalledTimes(1)
  expect(validLaunches).toHaveLength(1)
  expect(foreignLaunches).toEqual([])
})
```

- [ ] **2. Run** `$V run --config $VC $B/playback/studyWindow.test.js $B/playback/StudyPlayback.test.jsx`. Expect failure because no detached Study player exists.
- [ ] **3.** Model the named-window request on `SharePage.jsx` in `$M/share/`. Request `popup,width=780,height=760` and reuse one named window. Start a same-origin ready handshake, verify `event.source`, origin, active account and a one-use request ID. Send only list name, UID, edition and requested medium. Re-resolve the authorized selection inside the popup. Disable duplicate launches while pending. Remove listeners and timers on teardown, sign-out or timeout after five seconds.
- [ ] **4.** Render only the owning read-along, audio or video renderer and accessible controls. Acknowledge readiness before transferring transport ownership. Pause the previous player before starting the new one, restore it on failure. On blocking, timeout or autoplay denial show explicit local play or a user-gesture Play button. Refresh source data on popup completion or close. Never assume the browser hides its address bar.
- [ ] **5. Verify** by repeating step 2. Expect all named tests to pass with zero failures.
- [ ] **6. Commit** after checking the staged diff.

```bash
git add -- $B/playback/{studyWindow.js,StudyPlayerWindow.jsx,studyWindow.test.js,StudyPlayback.jsx} $B/{StudyApp.jsx,study.scss}
git diff --cached --check && git commit -m "Launch focused Study playback with a safe local fallback"
```


### Task 9: Verify the combined experience and review every view

**Files:** Create `$PW`, `tests/live/flow/study/dashboard.runtime.test.mjs`, `tests/live/flow/study/fixtures.mjs` and `__docs/reference/study-dashboard.md`. Use `tests/_infrastructure/config/playwright.finance.config.mjs` as the isolated preview pattern.

**Interfaces:** `installStudyFixtures(context) → Promise<void>` intercepts only the synthetic browser context, including popups. Use demo accounts, independent progress stores, ordered audio and video leaves, dated scripture, mixed sources, a replenishing pool and the existing silent WAV fixture. `page` is the Playwright test page.

- [ ] **1. Write the failing tests** with these assertions.

```js
test('reopens the same tile and lesson after persistence', async ({page,context}) => {
  await installStudyFixtures(context)
  await editAndReload(page)
  await page.getByRole('button',{name:'Curriculum'}).click()
  await page.goBack()
  await expect(page.getByRole('button',{name:'Curriculum'})).toBeFocused()
  await expect(page.getByRole('heading',{name:'Video course'})).toBeVisible()
})
test('detached playback owns the only playing element', async ({page,context}) => {
  await installStudyFixtures(context)
  await page.goto('/study')
  const opened = page.waitForEvent('popup')
  await page.getByRole('button',{name:'Listen',exact:true}).click()
  const popup = await opened
  await expect(popup.locator('.content-scroller')).toBeVisible()
  await expect.poll(() => playingElements(context)).toBe(1)
})
```

- [ ] **2. Run** `npm run build --prefix frontend && node_modules/.bin/playwright test -c $PW`. Expect failure because the isolated Study fixture and window scenarios have not been wired.
- [ ] **3.** Use testDir `../../live/flow/study`, testMatch `dashboard.runtime.test.mjs`, port 4181, one worker and a temporary output directory. First run with a minimal empty fixture to prove the assertions fail. Implement `editAndReload(page)` by adding Video course from Settings, choosing detailed, moving it above the initial audio tile, changing phone order, saving and reloading. `playingElements(context)` sums unpaused audio and video elements across open pages. Stub network data only. Verify HTML media time actually advances.
- [ ] **4.** Repeat at 390×844 and 1440×900 in light and dark themes. Cover reading and verse restore, pause and resume at 78 seconds, changing tabs while playing, closing the popup, failed transfer and retry, offline storage failure, conflict reload, and empty catalog. Record an actual authorized device handoff separately when available. Keep household mutations out of the automated run.
- [ ] **5.** Run the Deslopify skill on the original Study screen and each final dashboard format, editor, options, details sheet, reader, popup, local controls and cast picker. Include empty and error states. Use the skill’s control check, locked rubrics, three-run visual scores, keyboard, touch and timing measurements, and fresh independent reviews. Capture before/after measurements and any unverified states in the reference document. Retest failed views after fixing them in their owning components. No sign-off on a failing or unchecked gate.
- [ ] **6.** Run `$V run --config $VC $B/ $C/server/ $C/api.contract.test.mjs $M/cast/ $M/session/ frontend/src/lib/dashboard/ __app_modules/money/finance/browser/dashboard/ __app_modules/wellness/health/browser/dashboard/editor/`. Require zero failures. Run `npm run api:contracts:baseline -- --ref HEAD --base origin/main` and require the reviewed permission baseline to pass. Record installed inventory results separately.
- [ ] **7. Verify** by repeating step 2. Expect all named tests to pass with zero failures.
- [ ] **8. Commit** after checking the staged diff.

```bash
git add -- $PW tests/live/flow/study/{dashboard.runtime.test.mjs,fixtures.mjs} __docs/reference/study-dashboard.md
git diff --cached --check && git commit -m "Verify Study dashboard, playback and visual review across devices"
```
