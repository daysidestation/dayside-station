# Health history layout decision

At 960px and up, Today has three equal columns for deficit, week and nutrition. The week aligns protein and exercise with each date. Its protein average includes food days with protein data. A separate row keeps Weight on the left and Exercise on the right. The divider switches their widths between two thirds and one third. Weight starts wide. The wider chart shows compressed history and the day's workouts stay above the exercise chart. On phones, both trend summaries sit beside each other below the week. Keep all seven date targets visible.

## Weight history on Today

Request `GET /api/v1/health/weight?view=timeline&through=YYYY-MM-DD` with an optional inclusive `from`. The ordinary weight request still reads only the processed snapshot. The timeline also reads the user's Withings and weight-history lifelogs. Timestamps identify duplicate imports. Each day contributes the lowest measured weight, with the processed measurement taking precedence when available. Stored values are in pounds.

The right half covers 90 calendar days ending on the selected date. Show measured diamonds and the available adjusted and water-adjusted curves. With no earlier readings this uses the full width. The left half assigns equal space per calendar period, weekly back to one year, monthly to three, quarterly to ten and yearly beyond. Clip partial periods at each boundary. A dot shows the mean of measured days and a line spans their minimum and maximum. A dashed line and lighter fill bridge gaps of up to 90 calendar days between recorded means. Longer gaps and gaps without observations on both sides stay blank. Compare levels across the divider, since the horizontal time scale changes.

When the first daily adjusted weight and final historical period are available, the wide view centers both vertical scales at that adjusted weight. Historical marks read against the left axis. Recent days and projections read against the right axis. The daily heading gives the vertical magnification. Use one scale when the recent series would gain no detail. Horizontal gridlines represent different weights on each side except at the center.

The wide chart appends a 30-day projection at the daily scale. The dashed line starts at the selected day's adjusted average and repeats its change since 30 days earlier. Both averages must exist, with a weigh-in in the last seven days and another 15–30 days back. Projected points never enter the history or the budget.

## Exercise history on Today

Only selecting Exercise requests `GET /api/v1/health/workouts?view=timeline&through=YYYY-MM-DD`. The leading activity feed supplies logged minutes. Prefer ISO dates when deduplicating repeated activity IDs. Older bars show minutes logged divided by calendar days in the period. Empty periods stay blank. The latest 90 bars show daily minutes. A blank day means there is no recorded duration. The 30-day summary under workouts in Weight mode continues to use the daily budget feed.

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

Today shows 30 days of exercise ending on the selected date. Ordinary range rows include `exerciseMinutes` from the same merged workout ledger as the calorie credit. A zero marks a rest day. A missing or null duration leaves a gap and is excluded from active days and total time. The selected day uses the current diary sessions so new workouts appear immediately. The timeline payload stays unchanged.

The private response contains `through` and ascending `days`. Each recorded day contains `date`, `food`, `exercise`, `maintenance`, `range`, `complete`, `declared`, `fastedMeals`, `loggingStatus`, `goalBasis` and `stale`. Estimates use current goals. A missing usable weight yields only `date` and `error: "NO_WEIGHT_DATA"`. A confirmed fast can have zero food. Missing calendar dates have no entry.

Food includes active and archived entries. The first dated food, closure or weight bounds the workout lookup. Weight-only dates stay in the independently authorized `/api/v1/health/weight` response. The browser aligns both histories by date.

## Routed browser acceptance

The routed Health app uses the same synthetic 8- and 40-food diaries as the prototype. The test adapter supplies 15 years of weight and budget history and a failed food submission without contacting a server. The tracked Chromium test bundles HealthApp in memory and uses a shorter, deterministic history. Run it with the EquationStrip geometry suite and a 90-second hook timeout.

| CSS width | Week width | First food name width | Fully visible food rows, ordinary / dense |
| --- | --- | --- | --- |
| 320 | 273 | 199 | 0 / 0 |
| 390 | 343 | 269 | 0 / 0 |
| 768 | 385 | 330 | 2 / 7 |
| 1024 | 576 | 433 | 4 / 9 |
| 1280 | 576 | 217 | 7 / 17 |
| 1440 | 576 | 281 | 8 / 18 |

These Chromium results use a classic scrollbar and 844px height. Both Firefox and Chromium kept all seven dates, the allowances and the whole-day input above the tabs at 390px. Scroll to reach breakfast entry on phones. The real app includes the date stepper, accounting details, meal actions and fixed tabs omitted from the simplified prototype. Allowing the full name to wrap costs one visible row at 1280px. The previous 390px name slot was only 45px wide.

Neither theme showed page or week overflow, clipped food names or overlapping ruler labels. The additional 640 × 450 test at double device scale approximates 200% zoom on a 1280 × 900 display. It does not test the browser zoom command or a software keyboard. Live appearance switching changed the chart color and the menu appeared inside the themed portal. A failed sentence closed the suggestion popup without blurring the input. Retry remained reachable. Returning from a dated log restored the draft, comparison and focused period.

Six alternating Chromium trials per version at 390px measured median navigation to diary focus at 331ms before and 343ms after. The initial fixture API request count rose from 33 to 35 for recent balances and weights. Both versions made four further requests on entry to Progress, where the median time to the goals control rose from 227ms to 278ms. Inline inspection added one archive request. Its median time to the slider across the Chromium matrix was 142ms. These are local fixture observations with concurrent test activity. They do not estimate production latency.

## Health design contract

The Health pack in `frontend/src/lib/theme/packs.mjs` owns the palette. The shared control mixin in `frontend/src/lib/ui/_controls.scss` aligns form fields and actions. Health-specific page geometry and role mappings live in `browser/_healthDesign.scss`.

| Decision | Implementation | Check |
| --- | --- | --- |
| Keep Today and Progress aligned | One centered 1360px column and a stable scrollbar gutter | Check both edges at 390 and 1680px with classic scrollbars |
| Separate numbers, labels and context | High emphasis for results, medium for labels, low for metadata. Soft separators differ from input edges. | Check both themes and the contrast between text roles |
| Pair calories with exercise | At 960px and above, put the 30-day deficit and week selector over the wide weight chart on the left. Stack the calorie ruler and exercise in the right third. Below 960px stack the budget below the overview. Below 768px keep whole-day entry ahead of exercise. | Check the split, rest days and the 390px tab bar clearance |
| Preserve the weight chart | Use the shared Highcharts weight options for 12 weeks through the selected date. Show adjusted average as an area, measured weights as diamonds, and weight less recorded water as a hairline. | Test units, calendar ticks, missing measurements and missing water independently. Inspect the rendered chart alongside Weight.jsx |
| Read Today as a deficit | The week, month picker and deficit chart show deficits above zero and surpluses below. The weight tile estimates daily kcal from the one-day change in adjusted weight. The deficit chart averages usable logged days. | Verify the two estimates separately in pounds and kilograms |
| Lead with daily balance in Progress | A signed kcal/day value, coverage and net, followed by aligned Food, Exercise and Weight rows. Keep status counts in the disclosure. | Check a day, a partially logged week and a surplus |
| Make comparison local | Compare opens the previous equal-length period in one step. A and B share metric rows and a difference column. | Check previous, last year, custom ranges and missing values |
| Hold the diary in place | Keep the week and plots sized before their data arrives. Reserve the budget and keep submission controls stationary. | Delay range and weight independently of the diary. Measure input positions before and after data arrives |

Use `history/History.geometry.test.jsx`, `history/Appearance.geometry.test.jsx`, `today/EquationStrip.geometry.test.js` and `frontend/src/lib/theme/tokens.test.mjs` for regression checks. Review real rendered screens at phone and desktop widths before acceptance. A passing geometry test alone cannot establish visual quality.

## Weight inspection

Opening Weight on Today requests `GET /api/v1/health/weight?view=history&through=YYYY-MM-DD` on demand. This returns one measurement per measured day using the same precedence as the timeline. The explorer works from these measurements alone. Daily rows compare with the prior weigh-in. Grouped rows show the mean, measured days, range and first-to-last change. Missing days stay empty. The comparison reference stays fixed as the selection changes.

## Page surfaces

Center Health content and header controls on the same 1360px maximum width. Keep the header background full bleed. Use one shared panel tone and thin internal rules across the overview, with separate outer margins and a quieter log surface. Resolve all surfaces from the active theme.
