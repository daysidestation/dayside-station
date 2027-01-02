# Health App Frontend

## Purpose

This page covers how the Health screens behave while a person works in them: the row preview, saving several foods at once, and the events the browser logs. Three other pages own the rest:

- [Health](README.md): what each part of Today does, capture, budget rules and the API.
- [Health history layout](history-design.md): dashboard tabs and tiles, charts, sizes, keys and the dashboard editor.
- [Health system architecture](health-system-architecture.md): shared terms such as daily summary and food catalog.

The app opens at `/health` on a dashboard of tiles. Tabs, tiles and their order come from each person's layout; the default has Today and Medical. Balance history opens inside Today, and the coach opens in a dialog over any tab.

---

## Row preview

A food row's picture is 24px, too small to read a product photo. Hovering the picture or the name shows one preview card for the whole page (`today/RowPreview.jsx`). Its placement and touch behavior are in [Health](README.md#capture-funnels). The card shows:

- the full capture or product photo when the row has one, else the food icon, else the neutral placeholder;
- the name, portion, calories, labelled protein, carbs and fat, and the density in kcal/g when mass and calories are known;
- for a dish: its total and its ingredient count.

Keyboard focus opens the card only when it came from Tab (`lib/ui/keyboardModality.js`), so a sheet handing focus back to the name does not reopen it. Escape, a scroll or a tap elsewhere closes it. It never opens while a portion or number is being dragged. Each open logs `row.preview.open` (sampled).

---

## Where it lives

- `__app_modules/wellness/health/browser/HealthApp.jsx`: app entry and routes.
- `__app_modules/wellness/health/browser/dashboard/`: the tile dashboard, its default layout, and the editor.
- `__app_modules/wellness/health/browser/today/`: the day log. Each meal ends in a `MealAddRow` (the inline `AddCombobox` plus photo, barcode and saved-meal buttons for that meal).
- `__app_modules/wellness/health/browser/history/`: balance history and the charts on Today.
- `__app_modules/wellness/health/browser/operations/`: submitted work that outlives a tab or date change.
- `__app_modules/wellness/health/browser/CoachChat/` and `ChatOverlay/`: the coach dialog.
- `__app_modules/wellness/health/browser/Weight.jsx`: the weight widget for screens that show panels.
- `__app_modules/wellness/health/browser/health.scss` and `_healthDesign.scss`: page layout and the app's design tokens.

The routes the app calls are listed in [Health, API surface](README.md#api-surface).

## Observability — artwork and day data quality

Food artwork falls back to the bowl glyph, and unknown nutrients render as "—".
Both cases are logged, and the add/paint/prefetch paths report their
timing. Frontend events ship to the log store only at info and above:

| Event | Level | Emitted by | When |
|---|---|---|---|
| `artwork.icon-failed` | warn | `today/FoodIcon.jsx` via `today/artworkLog.js` | an icon slug fails to load or decode (e.g. a slug the manifest does not carry → 404). Once per slug per page session. |
| `artwork.photo-failed` | warn | `today/EntryRow.jsx` via `today/artworkLog.js` | a row's `photoRef` thumbnail fails. Once per photoRef per page session. |
| `add-row.focus` | debug | `today/AddCombobox.jsx` (inline mode) | a meal's add row takes focus. `{bucket}` |
| `quickadd.done` / `sentence.committed` | info | `today/AddCombobox.jsx` | a food logged from the add surface. `{bucket, surface: 'inline' \| 'sheet'}` |
| `day.rows.committed` | info | `__app_modules/wellness/health/browser/healthResources.js` (from `AddCombobox` pick) | a quick-added row put straight onto its day from the response. `{date, rows, shown}`; `shown: false` means the day was not loaded here (or already held the row) and the row waits for the refetch. |
| `row.preview.open` | info (sampled, ≤20/min) | `today/RowPreview.jsx` | the row magnifier opened. `{uuid, hasPhoto}` |
| `ui.layout-shift` | info (sampled, ≤20/min) | `__app_modules/wellness/health/browser/useLayoutShiftLog.js` (mounted in `HealthApp.jsx`) | one per 1 s burst of layout shifts not caused by input (`hadRecentInput`). `{value (summed CLS), count, sources (≤3 short selectors, tag.class.class), route, tab}`. Chromium only; browsers without the Layout Instability API log nothing. |
| `add.flow` | info | `today/addFlow.js` (from `AddCombobox`, completed by `useHealthDay`) | an add from an add row, once its rows are on the day. `{bucket, surface, kind: 'pick' \| 'sentence', submitToCommittedMs, committedToVisibleMs, rows}`; `committedToVisibleMs: null` when the response carried no row ids, plus `timedOut: true` after 30 s unseen. |
| `day.view` | info | `today/useHealthDay.js` | once per viewed date. `{date, fromCache (the day was in the swr cache — prefetch or earlier visit), paintMs (date change → data available)}` |
| `prefetch.summary` | info (sampled, ≤6/min) | `today/useHealthDayPrefetch.js` (counters in `lib/hooks/useApiResource.js`) | when a prefetch pass drains. Cumulative since load: `{date, queued, completed, failed}`; `queued − completed − failed` is work replaced by a later move. |
| `day.quality` | info | `today/useHealthDay.js` (`today/dayQuality.js`) | once per date + ledger revision, only when the day has gaps: `noArtwork`, `unknownCalories`, `noGrams`, `allCaps`, `duplicates`, each `{count, samples}`. |

All carry `context.app: health`.


## Concurrent food entry and saving

The Health shell owns a user-scoped operation session in
`__app_modules/wellness/health/browser/operations/`. Each operation has its own
request ID, immutable submitted input, affected food IDs, progress and recovery.
Changing the viewed day or switching tabs does not abandon submitted work.
Changing the confirmed user disposes the old session and prevents its responses
from patching the new user's cache.

A submitted sentence clears the add field immediately. Further sentences can be
submitted through the same field while earlier analysis continues. Each sentence
keeps its own progress entry until its resulting foods are available; failure
keeps the submitted text with Retry and Dismiss, without changing newer input.
Clarifications and no-food outcomes remain attached to their submission.

Only affected foods lock while saving. Group commands reserve their dependent
members atomically; unrelated foods and capture controls remain available.
Affected row content is greyed and a small SVG spinner replaces the dots icon
inside its existing action button. Saving inserts no grid cell, adds no row
height, and moves no columns or neighboring rows. An accessible saving status
stays out of layout; reduced motion stops spinner rotation. Recovery controls
remain fully readable.
Already-open editors recheck reservations before sending. Pending catalog rows
are visible but cannot be edited before the server assigns their real IDs.

A server acknowledgment and a refreshed day snapshot are separate states.
Authoritative returned rows release the save lock immediately. Responses carrying
only IDs or incomplete group values keep those affected foods reconciling until a
fresh read supplies the values. Retry refresh never resends an acknowledged write.
Version floors, move/delete tombstones, and completed-read provenance prevent
older polls from reverting saved values or resurrecting removed foods. Numeric
previews compose independently and adjust counted food totals without counting
group headers twice. Failed numeric drafts keep their intended values and local
Retry/Discard controls.

An authorized food log stays visible during refresh and after a 503. A 401 or
403 on the dated day read removes its saved and provisional rows, closes row
editors and delete confirmations, and retires older reconciliation reads for
that date. Retry and date re-entry wait for a fresh snapshot. A read made to
finish a partially acknowledged save follows the same rule. The diary measures
the shared day request once as `DiarySession/foodLog`, even when several meal
headers show a subtotal placeholder.

Explicit retries reuse the same request ID and bytes. Intentional identical
submissions get different IDs. Local reservations coordinate this browser
session; server version checks protect writes from other clients. There is no
queue of edits to a saving item and no automatic conflict rebase.


Revision analysis and its application are one resumable operation. Retry repeats
failed analysis with the same request, or resumes the recorded proposal and exact
versioned write when analysis already succeeded. Child writes share the parent
reservation; dismissing a failed workflow releases its retained children too.

Read provenance comes from a side channel on actual network response objects in
`useApiResource`; optimistic patches and restored disk snapshots never establish
authoritative absence. The payload and shared cache behavior are unchanged.
Reconciliation retains removal evidence for every prior date when a food moves
repeatedly or is edited after a move.
