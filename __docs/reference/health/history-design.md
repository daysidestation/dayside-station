# Health history layout decision

Use **A**, with the week (up to 36rem), measured weight and signed balance side by side on desktop. Keep both trend summaries beside each other below the week on phones. Each opens the same inspection surface. Leave the ruler and meal grid the full content width. At narrow widths let a long food name wrap above its controls. Keep all seven date targets within the available width.

## Synthetic prototype measurements

Chromium, 844 CSS px tall, 8 and 40 entries distributed evenly among four meals. Cells give fully visible rows (ordinary/dense), available first name width in px and whether scrolling was required to see the entire dense breakfast input (0 for no, 1 for yes). The ordinary input was fully visible at every width. This is a layout baseline for checking the routed UI.

| Width | A compact overview | B aligned timeline | C side context |
| --- | --- | --- | --- |
| 320 | 3/4 · 278 · 1 | 2/2 · 278 · 1 | 3/4 · 278 · 1 |
| 390 | 4/5 · 348 · 1 | 2/3 · 348 · 1 | 4/5 · 348 · 1 |
| 768 | 5/10 · 403 · 0 | 4/7 · 403 · 1 | 5/10 · 403 · 0 |
| 1024 | 8/24 · 147 · 0 | 8/20 · 147 · 1 | 8/17 · 248 · 0 |
| 1280 | 8/26 · 275 · 0 | 8/20 · 275 · 0 | 8/17 · 401 · 0 |
| 1440 | 8/26 · 323 · 0 | 8/20 · 323 · 0 | 8/17 · 459 · 0 |

All 18 cases showed both allowances and progress together. No measured horizontal overflow or clipped row text remained. Returning from inspection restored the draft and trigger focus. B supports scrubbing without opening history but pushes entries lower. C stacks on small screens. Its desktop rail leaves room for wider names by reducing the diary to one column, costing 7–9 visible entries. A retains the two-column diary and avoids the extra scroll at 768 and 1024.

All variants took zero taps to read the allowances, compare signed week and recent averages, or check weight direction. With text entry excluded, adding food takes two taps (focus and Add), previewing and undoing a portion takes two, and comparing the two previous Decembers and returning takes four (inspect, previous year, compare and back). Selecting a date takes one tap. These are control counts, not user ratings.

The study used synthetic records, a simplified ruler and simulated capture. Firefox verified the three local views by title. Actual component geometry, classic scrollbars and zoom still need separate browser acceptance.

## Reading diary history

`GET /api/v1/health/budget/range?view=timeline` uses the same personal identity and `nutrition.history` permission as a budget range. The server chooses the inclusive local date `through`. Supplying `from`, `to` or `through` with this view returns 400. Missing goals return 409. Ordinary ranges still require both bounds and allow up to 62 days.

The private response contains `through` and ascending `days`. Each recorded day contains `date`, `food`, `exercise`, `maintenance`, `range`, `complete`, `declared`, `fastedMeals`, `loggingStatus`, `goalBasis` and `stale`. Estimates use current goals. A missing usable weight yields only `date` and `error: "NO_WEIGHT_DATA"`. A confirmed fast can have zero food. Missing calendar dates have no entry.

Food includes active and archived entries. The first dated food, closure or weight bounds the workout lookup. Weight-only dates stay in the independently authorized `/api/v1/health/weight` response. The browser aligns both histories by date.
