# Dayside Finance Dashboard Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** Keep the one-screen budget overview while adding a branded, customizable Finance dashboard with personal layouts and content defaults.

**Architecture:** Extract Health's structural rules and browser controls incrementally with app adapters. Finance owns its catalog, settings persistence, data and calculations. A common Highcharts host manages rendering across Finance surfaces.

**Tech Stack:** React, Mantine, AppChrome, SCSS, Highcharts, Express, DataService, Vitest, Playwright.

**Spec:** [Approved design](../specs/2026-12-27-finance-dashboard-design.md)

## Global Constraints

- Preserve both authenticated routes /budget and /finances and the Finance pack. Keep Health layouts, session keys, coach, medical and diary behavior compatible.
- Above 1200 CSS pixels use three equal columns and two equal rows. From 1001 through 1200 use two columns and three rows in reading order where height permits. At 1000 or below allow vertical scrolling with one column by default.
- At 1440×900 and 1280×720 all six default panels must fit without page or main scrolling.
- Personal layouts span budget years and devices within one household. Financial data stays household-scoped. No changes to calculations, providers or ingestion.
- Use synthetic data only. Run commands from repo root. Follow CLAUDE.md, the API contract playbook and path-scoped commits to main. Check for concurrent edits before staging.

## Review Focus

1. A late response from another account must never repopulate the current dashboard.
2. A selected budget year disappears on refresh. Recover a valid selection or show an empty budget state.
3. A January previous-month preference must respect year boundaries and missing data.
4. A hidden chart revealed after a resize must measure its new container.
5. An unusually long tab label at increased zoom must leave Settings reachable.

---

## File map and conventions

Paths below use F = __app_modules/money/finance, H = __app_modules/wellness/health, U = frontend/src/lib/ui. Expand these prefixes in file lists. Each task lists its production files first, then its tests. Assertions use local synthetic fixtures and Testing Library helpers. Run each command twice as indicated. Commit only the listed changes with the task title, including any generated contract metadata explicitly reviewed in task 2.

### Task 1. Share layout rules and ship the Finance catalog

**Files** — shared/contracts/dashboard.mjs, H/portable/contracts/health/dashboard.mjs, F/portable/contracts/finance/dashboard.mjs, F/browser/dashboard/defaultLayout.js

**Test** — F/portable/contracts/finance/dashboard.test.mjs

**Interfaces**
- Consumes Health v1 rules and canSwap(tab,row).
- Produces createDashboardRules(catalog,extensions) returning {validateDashboard,canSwap}. Finance exports tileTypes, validateDashboard(layout) → {ok,layout} or {ok:false,issues}, and defaultLayout from the browser module.

- [ ] Write the failing test “validates the overview and rejects unsafe drafts” with these assertions.

```js
expect(validateDashboard(defaultLayout).ok).toBe(true)
expect(defaultLayout.tabs[0].rows.map(r=>r.tiles)).toEqual([['cashFlow','savings','dayToDay'],['spending','mortgage','transfers']])
for (const draft of [duplicateType,missingHome,emptyTab,badMonth,unknownKey,unsafeId]) expect(validateDashboard(draft).ok).toBe(false)
expect(validateDashboard(sameTypeOnDifferentTabs).ok).toBe(true)
```

- [ ] Run `npx vitest run --config tests/_infrastructure/config/vitest.config.mjs __app_modules/money/finance/portable/contracts/finance/dashboard.test.mjs __app_modules/wellness/health/portable/contracts/health __app_modules/wellness/health/browser/dashboard`. Expect failure on the new behavior.
- [ ] Extract structural checks and six-unit width rules. Preserve Health domain checks via extensions. Define version 1, home overview, Overview with fit:true, other new tabs fit:false. Accept collapsible/collapsed, dayToDay.month as current, previous or 01–12, mortgage.planId as null or bounded nonempty string. Reject financial payloads. Validate defaults at import.
- [ ] Repeat the command and require all tests to pass.
- [ ] Check `git diff --check` and commit the reviewed paths as “Share layout rules and ship the Finance catalog”.

### Task 2. Persist personal Finance preferences

**Files** — F/server/application/FinanceLayoutService.mjs, F/server/adapters/persistence/DataServiceFinanceLayoutRepository.mjs, F/server/api/finance.mjs, F/server/composition/financeApi.mjs, F/api.contract.yml, tests/_lib/api-contract/financeFixture.mjs

**Test** — F/api.contract.test.mjs

**Interfaces**
- Consumes Finance validateDashboard(layout), signed-in principal and authorized household.
- Produces GET and PUT /api/v1/finance/dashboard-layout returning {owner,household,status,layout,revision}. PUT accepts {revision,layout} or {revision,useDefault:true}.

- [ ] Write the failing test “isolates writes and rejects stale drafts” with these assertions.

```js
expect((await read(alice)).status).toBe('default')
expect((await save(alice,'absent',custom)).status).toBe(200)
expect((await save(alice,'absent',custom)).status).toBe(409)
expect((await read(bob)).layout).toBeNull()
expect((await read(otherHousehold)).layout).toBeNull()
expect((await reset(alice,currentRevision)).status).toBe(200)
```

- [ ] Run `npx vitest run --config tests/_infrastructure/config/vitest.config.mjs __app_modules/money/finance/api.contract.test.mjs`. Expect failure on the new behavior.
- [ ] Inject read(scope) and save(scope,request) through the Finance composition root. Follow Health dashboardConfig revision semantics, serialize compare-and-write per owner and household, and allow explicit reset of invalid data with matching raw revision. Return 401 unsigned, 403 unauthorized, 422 malformed and 503 unavailable. Test these and persisted reads after repository recreation. Register scoped permissions and operation schemas. Follow __docs/runbooks/api-contract-playbook.md for isolated Linux capture before and after, reviewed snapshot, permission delta and mounted checks. Require npm run api:contracts:ci -- --inventory "$work/inventory.json" to pass against the completed capture.
- [ ] Repeat the command and require all tests to pass.
- [ ] Check `git diff --check` and commit the reviewed paths as “Persist personal Finance preferences”.

### Task 3. Share responsive rendering and layout editing

**Files** — U/dashboard/{DashboardGrid.jsx,geometry.js,dashboard.scss,editor/}, H/browser/dashboard/{DashboardGrid.jsx,geometry.js,dashboard.scss,editor/}, F/browser/dashboard/FinanceLayoutEditor.jsx

**Test** — F/browser/dashboard/FinanceLayoutEditor.test.jsx

**Interfaces**
- Consumes Task 1 catalog, rules and defaults, Health LayoutEditor callback contract.
- Produces DashboardGrid({namespace,owner,tab,renderTile,catalog,...props}) and LayoutEditor({adapter,server,onSave,onReload,onDone,onDirtyChange}) with adapter supplying catalog, rules, defaults and inspector extensions.

- [ ] Write the failing test “edits Finance without importing Health settings” with these assertions.

```js
expect(saved.home).toBe('planning')
expect(saved.tabs[1].fit).toBe(false)
expect(saved.tabs[1].tiles.daily.month).toBe('previous')
expect(saved.tabs[1].tiles.loan.planId).toBe('accelerated')
expect(saved.tabs[1].phone[0].tiles).toEqual(['daily'])
```

- [ ] Run `npx vitest run --config tests/_infrastructure/config/vitest.config.mjs __app_modules/money/finance/browser/dashboard/FinanceLayoutEditor.test.jsx __app_modules/wellness/health/browser/dashboard __app_modules/wellness/health/browser/cleanup`. Expect failure on the new behavior.
- [ ] Move common grid, geometry, draft, drag, keyboard placement, dividers and inspector controls. Keep Health wrappers, selectors and useLayoutSave local. Inject app-specific inspectors and namespaces. Exercise tab add/rename/reorder/delete, home selection, tile add/remove, width swaps, phone rows, collapse and invalid drafts. Redistribute remaining widths and remove empty rows. Hide Health-only controls in Finance.
- [ ] Repeat the command and require all tests to pass.
- [ ] Check `git diff --check` and commit the reviewed paths as “Share responsive rendering and layout editing”.

### Task 4. Apply saved content to live panels

**Files** — F/browser/dashboard/{tilePreferences.mjs,FinanceTile.jsx}, F/browser/blocks/{daytoday.jsx,mortgage.jsx}, F/browser/DrawerHost.jsx, F/browser/dashboard/FinanceLayoutEditor.jsx

**Test** — F/browser/dashboard/FinanceTile.test.jsx

**Interfaces**
- Consumes Task 1 tile options and existing Finance drawer descriptors.
- Produces resolveMonth(choice,keys,todayISO) → YYYY-MM or null, resolvePlan(planId,plans) → ID or null, FinanceTile({tile,budget,mortgage,setDrawerContent,onSettings}).

- [ ] Write the failing test “handles January and disappearing plans” with these assertions.

```js
expect(resolveMonth('previous',['2025-12','2026-01'],'2026-01-10')).toBe('2025-12')
expect(resolveMonth('06',['2026-01','2026-06'],'2026-01-10')).toBe('2026-01')
expect(resolveMonth('current',[],'2026-01-10')).toBeNull()
expect(resolvePlan('gone',plans)).toBe(plans[0].info.id)
expect(screen.getByText('No mortgage configured')).toBeVisible()
```

- [ ] Run `npx vitest run --config tests/_infrastructure/config/vitest.config.mjs __app_modules/money/finance/browser/dashboard/FinanceTile.test.jsx __app_modules/money/finance/browser/DrawerHost.test.jsx __app_modules/money/finance/browser/blocks.render.test.jsx`. Expect failure on the new behavior.
- [ ] Map six types to existing blocks with individual boundaries. Resolve named months within the budget, latest nonfuture then earliest fallback. Preserve valid temporary choices across refreshes, reset on year or preference change. Guard null mortgage before accountId, link to settings, distinguish pending data. Emphasize preferred projection and pass planId to amortization without changing totals. Test two independent tabs, missing plan warning in editor and no preference writes on exploration.
- [ ] Repeat the command and require all tests to pass.
- [ ] Check `git diff --check` and commit the reviewed paths as “Apply saved content to live panels”.

### Task 5. Consolidate Finance chart rendering

**Files** — U/charts/ThemedHighchart.jsx, F/browser/{widgets/FinanceChart.jsx,blocks/daytoday.jsx,blocks/shortterm.jsx,blocks/mortgage.jsx,drawer.jsx}

**Test** — U/charts/ThemedHighchart.test.jsx

**Interfaces**
- Consumes useChartThemeTokens(hostRef), existing Highcharts options and refs.
- Produces ThemedHighchart({options,label,onReady,modules}) accepting Highcharts options, accessible string, optional chart callback and optional module list.

- [ ] Write the failing test “reflows once visible and cleans up observers” with these assertions.

```js
expect(chart.reflow).toHaveBeenCalled()
expect(host.getAttribute('aria-label')).toBe('Spending')
expect(input.series).toEqual(originalSeries)
unmount()
expect(observer.disconnect).toHaveBeenCalled()
```

- [ ] Run `npx vitest run --config tests/_infrastructure/config/vitest.config.mjs frontend/src/lib/ui/charts/ThemedHighchart.test.jsx __app_modules/money/finance/browser`. Expect failure on the new behavior.
- [ ] Wrap HighchartsReact with local theme options, module initialization once per library instance, nonzero ResizeObserver measurements and cleanup. Preserve refs, event callbacks and data colors. Test zero-width mount followed by reveal, two themes, embedded widget, tooltip formatting, treemap and drill-down callbacks. Reuse Finance formatting and drawer option helpers.
- [ ] Repeat the command and require all tests to pass.
- [ ] Check `git diff --check` and commit the reviewed paths as “Consolidate Finance chart rendering”.

### Task 6. Mount the branded dashboard and settings

**Files** — F/browser/{FinanceApp.jsx,FinanceApp.scss,hooks/useFinanceLayout.js,hooks/useFinanceData.mjs,dashboard/FinanceSettings.jsx}, F/browser/dashboard/FinanceLayoutEditor.jsx

**Test** — F/browser/FinanceApp.test.jsx (run each assertion against its corresponding scenario)

**Interfaces**
- Consumes Tasks 1–5, current authenticated session, AppChrome and AppView.
- Produces useFinanceLayout(scope) → {server,save,reload,error}, FinanceSettings({server,save,reload,onDone,onDirtyChange,plans}), query keys tab and settings=1.

- [ ] Write the failing test “drops stale responses and recovers from removed years” with these assertions.

```js
expect(screen.queryByText('Alice layout')).toBeNull()
expect(screen.getByText('2026 Budget')).toBeVisible()
expect(screen.getByRole('button',{name:'Finance settings'})).toBeEnabled()
expect(screen.getByText('No budgets available')).toBeVisible()
```

- [ ] Run `npx vitest run --config tests/_infrastructure/config/vitest.config.mjs __app_modules/money/finance/browser/FinanceApp.test.jsx frontend/src/mainFinanceRoutes.test.mjs __app_modules/money/finance/browser/dashboard __app_modules/wellness/health/browser/dashboard`. Expect failure on the new behavior.
- [ ] Use separate fixtures for late Alice responses after switching to Bob, a removed selected year and no budgets. Key all requests by authenticated scope and ignore obsolete results. Use current year then first available fallback. Keep year and last successful refresh data, close stale drawers. Wire Dayside Finance wordmark, year, refresh, payroll, appearance and account actions through themed chrome even on errors. Use AppView and dismiss stack for navigation and detail overlays. Test both aliases, missing tab fallback and Back to origin. Bind draft save, cancel, dirty guard, reset confirmation, read-only retry, invalid reset, reload confirmation and conflict preservation. Preserve unrelated query keys.
- [ ] Repeat the command and require all tests to pass.
- [ ] Check `git diff --check` and commit the reviewed paths as “Mount the branded dashboard and settings”.

### Task 7. Verify the six-panel fit and complete user journeys

**Files** — F/browser/FinanceApp.scss, U/dashboard/dashboard.scss, F/browser/FinanceApp.jsx, tests/_infrastructure/config/playwright.finance.config.mjs

**Test** — tests/live/flow/finance/dashboard.runtime.test.mjs

**Interfaces**
- Consumes Task 6 mounted application, static preview pattern in playwright.health-review.config.mjs.
- Produces Finance-scoped fit styles and a repeatable synthetic Playwright suite.

- [ ] Write the failing test “keeps the entire overview reachable” with these assertions.

```js
for (const [width,height] of [[1440,900],[1280,720],[1100,900]]) {
  await page.setViewportSize({width,height})
  await expect(tiles).toHaveCount(6)
  expect(await main.evaluate(el=>el.scrollHeight-el.clientHeight)).toBeLessThanOrEqual(1)
  expect(await page.evaluate(()=>document.documentElement.scrollHeight-innerHeight)).toBeLessThanOrEqual(1)
}
await expect(page.getByRole('button',{name:'Finance settings'})).toBeInViewport()
```

- [ ] Run `npm run build --prefix frontend && npx playwright test --config tests/_infrastructure/config/playwright.finance.config.mjs`. Expect failure on the new behavior after adding the static preview config.
- [ ] Start static preview on 4180 and intercept APIs with synthetic fixtures. Assert panel coordinates, bounds, unclipped controls and nonoverlapping charts. Size rows from remaining AppChrome space using minmax tracks and internal list overflow. Apply breakpoints in Global Constraints, single-tab nav suppression, compact menu, natural height and short-window fallback. Test 390×844, 1000/1001 and 1200/1201 boundaries, long labels at 200% equivalent CSS viewport, theme changes, hidden chart reveal, payroll, drawers, missing mortgage, loading, failed refresh and saved preferences in another browser context followed by reset. Run Health review separately with its existing config.
- [ ] Repeat the command and require all tests to pass. Run `npx playwright test --config tests/_infrastructure/config/playwright.health-review.config.mjs` and repeat task 6’s Vitest command. Verify no Health regressions.
- [ ] Check `git diff --check` and commit the reviewed paths as “Verify the six-panel fit and complete user journeys”.
