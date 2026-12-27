# Dayside Finance dashboard

## Intent and decisions

Finance should still open as a single screen for checking a budget at a glance. The requested default keeps all six panels in their current order with no vertical page scroll on desktop. Users can tailor it as fully as in Health, including custom tabs, a home tab, rows, widths and tile options. Use the shared design system and branding and consolidate chart work.

## Approaches

- Extract Health first. A single migration establishes the shared API early but risks encoding Health assumptions before Finance exercises it.
- **Extract incrementally (chosen B).** Move each common behavior into shared infrastructure as Finance adopts it. Exercise both consumers at each step. This requires compatibility tests throughout and keeps domain behavior local.
- Adapt a separate copy. Faster initially, with two layout engines and editors to maintain.

## Opening Finance

Illustrative desktop arrangement

    [icon] Dayside Finance      [2026 Budget ▾]      Refresh  Payroll  Appearance  Account
    Monthly Cash Flow     | Short Term Savings | Day-to-day Spending
    Spending              | Mortgage           | Transfers

Use the Finance theme pack, AppChrome, AppView, shared icons, controls, loading, retry, empty and overlay conventions from frontend/src/lib/ui. Keep the wordmark and settings accessible through loading and errors. Keep a single header rail and omit redundant navigation for a single tab. Center the year selector when space allows. Compact secondary actions into an accessible menu on narrow screens. Use the Health account/settings affordance. Preserve current-year selection, manual switching, refresh, payroll sync and all existing panel interactions, account links and detail drawers. Keep the selected year across tabs and settings. A failed refresh preserves the last successful data with retry. Isolate panel and drawer failures.

## Fit and customization

The following details are proposed implementation decisions.

- Ship a validated single Overview tab. Keep all six even without mortgage configuration. Show a compact “No mortgage configured” state with a shortcut to layout settings. Guard absent data before reading accountId and distinguish a configured account awaiting data. Never require mortgage setup to view the budget. Removing Mortgage redistributes the row without a blank slot.
- Size the grid inside the actual available chrome body. Replace the fixed viewport subtraction in FinanceApp.scss. Above 1200 CSS pixels use three equal columns and two equal rows. From 1001 through 1200 use two columns and three rows in reading order where height permits. At 1000 or below allow vertical scrolling with one column by default. Keep summaries and controls legible, resize plots to their containers and let long lists scroll inside panels. Never hide inaccessible content to simulate a fit. For very short windows or zoom where minima cannot fit, allow scrolling.
- Offer fit-to-screen per tab, enabled on Overview. New tabs default to natural height. Fit divides remaining height between resolved rows when feasible. Honor minimum sizes and use scrolling for overflow. Phone layouts follow Health’s responsive row rules. Keep Health's own sizing unchanged.
- Settings → Dashboard layout opens the shared visual editor. Add, rename, reorder and remove tabs, select home, arrange rows, add/remove/reorder tiles, adjust widths and phone layouts, and set collapse behavior. Offer the six existing panels in the catalog. Allow reuse across tabs, once per type per tab. Keep one populated tab and a valid home. Show validation before saving. Support cancel, unsaved-change protection and reset to the bundled default. Confirm reset before persistent replacement.
- Keep both authenticated entry paths /budget and /finances and their preload behavior. Use query parameters for tab and settings within the current alias, integrate browser history and return to the originating tab if it survives, otherwise home. Unknown tab links resolve to home. Close stale details on budget changes.

## Saved tile content

Users chose both layout and content preferences. The proposed first controls follow the existing panel interactions. Expose them in each tile's editor and validate them on both client and server. Store options per tile instance so tabs can show different defaults.

- Day-to-day Spending can start on the current month (default), previous month or a named calendar month within the selected budget. Resolve relative months against today. If unavailable, use the latest available nonfuture month, then the earliest available month, then the empty state.
- Mortgage can start on Automatic (existing behavior) or a named payment plan. Save the plan ID. Emphasize the preferred projection while keeping the other lines available for comparison and open amortization on that plan. Keep the historical summary calculation unchanged. If the plan disappears, use Automatic and indicate the unavailable preference in Settings.
- Only explicit editor saves change defaults. Month and plan changes during exploration are temporary. Reapply defaults on budget changes or edits to that preference. Keep valid temporary choices across refreshes. Never save calculator amounts, account records or transactions as preferences.
- Verify both controls across save, reload, budget switching, unavailable options and two tabs with different defaults. Other panels retain existing content until they have meaningful options.

## Shared boundaries

Extract Health's DashboardGrid, geometry, common editor operations and controls into shared browser UI as Finance consumes them. Parameterize catalog, renderer, options, layout defaults, namespace and save callbacks. Share structural validation through a portable module usable by client and server within repository dependency rules. Each app supplies versioned domain validation. Keep Health's existing saved layouts, routes, session preferences, coach, diary and medical behavior compatible. Keep Finance-specific controllers, data and detail descriptors in Finance. Do not embed the Health host in Finance.

Proposed scope is one personal Finance layout per authenticated user within the active household across budget years and devices. Budget data stays household-scoped. Follow Health's dashboard read, conditional save and reset semantics in the registered Finance API. Resolve identity and authorized household server-side. Persist only validated layout metadata in user preferences, separate from budget compilation. Keep preferences and collapse state isolated by app, owner and household. Clear stale state on identity changes. Missing preferences use defaults. Invalid preferences show defaults with explicit reset. Unavailable preferences show defaults with retry and disable writes. Preserve drafts on failed saves and conflicts. Offer reload with discard confirmation. Follow the API contract playbook and test cross-user isolation.

## Charts and design system

Keep Highcharts. Consolidate repeated host setup, theme mapping via useChartThemeTokens, container resizing, visibility changes, cleanup and accessible descriptions into shared browser chart components. Load specialized modules once when needed. Avoid global theme mutation. Migrate Finance day-to-day, short-term, mortgage, drawer and widget consumers where behavior overlaps. Keep financial series, calculations, currency formatting and interactions in Finance, reusing lib/format.mjs and drawerCharts.js. Respect widget embedding and portal themes. Use design tokens for surfaces, typography, spacing, focus and chart chrome. Preserve meaningful data colors with readable labels in both schemes. Scope styles to avoid leaking into other apps.

No changes to financial math, providers, ingestion, or Health features. No new financial metrics or repository-wide chart rewrite. Component names, portable module location, exact minimum dimensions, API wire details and extraction order remain builder decisions.

## Verification

- Browser checks at 1440×900 and 1280×720 require six visible desktop panels in order with no page or main vertical scroll, clipped controls or overlapping plots. Check 1100×900, phone, zoom, theme switching and resizing. Include missing mortgage, long lists, loading, refresh failure and open drawers.
- Exercise editing, saving, reloading on another session, reset, conflicts, invalid layouts, back navigation, both entry routes, year changes, payroll and drill-downs. Test validation, identity isolation and API contracts.
- Compare chart values, tooltips and interactions before and after migration, including hidden then revealed charts. Run Finance and Health layout, editor, route and rendering regression suites and check unchanged Health saved layouts.
