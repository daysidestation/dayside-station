# Goal tracking and In focus

## Set up a goal

In **Direction → Goals**, choose **Add goal** or open **Tracking** beside an existing goal. Choose how to measure it and which days matter. Then choose whether **In focus** should show it on Now, either on every scheduled day or until it is met. The default keeps it off Now. The **In focus on Now** preference under **Customize Life** hides the whole section on this browser without changing the plan.

For example, name a goal “Exercise before breakfast”, choose exercise minutes, enter 30 and select Monday, Wednesday and Friday. With **Show until met on scheduled days**, Health reporting 18 minutes leaves the goal in view. At 30 minutes it drops out for the day. The reading measures total exercise today. It cannot establish that the exercise happened before breakfast. Use a manual check-in when the timing is the important part.

Now shows only explicitly selected goals on their scheduled weekdays. A paused or closed goal stays off the front page. A missing reading remains visible as missing. No reading completes or transitions the goal automatically.

## Where a reading comes from

| Choice | Authority | Meaning of met |
|---|---|---|
| Goal progress | Life’s existing plan metrics and milestones | Plan progress reaches 100% |
| Manual check-in | The person marks today done in Life. Undo is available in Goals. | A dated check-in exists for today. Consecutive scheduled days count toward the streak. |
| Exercise minutes | Health’s workout timeline, after matching the Health account | Today’s reported minutes meet the goal’s daily target |
| Existing reminder | The selected item from the personal Entropy report | The source reports green with a known reading. Entropy owns the thresholds and count or recency rules. |
| School material | The signed-in learner’s current-period report card | The material’s completed units reach its known total. Grades are ignored. |

The personal Entropy route is `/api/v1/entropy`. Home’s panel uses `/api/v1/home/entropy` for the signed-in member. The Home route does not accept a shared screen as a member. Both use the same service. A shared household display does not establish whose reading to put against a goal.

## Extending the contract

The [source catalog](../../../__app_modules/personal/life/portable/goalSources.mjs) defines stable keys and settings shared by plan authoring and the browser. A goal keeps its tracking settings and manual history on the existing plan. The server validates settings on creation and on the `goalTracking` section of the Life plan PATCH route. Sending one goal ID and a date with a boolean mark makes retries safe. Updating settings preserves earlier check-ins. Neither operation copies automatic readings into the plan.

A source adapter in [useTrackingSources](../../../__app_modules/personal/life/browser/hooks/useTrackingSources.js) reads an existing authorized projection on demand. Confirm the account and selected member, validate the source owner, discard stale responses and return only what the goal needs. A **target** supplies a dated value in the catalog unit. A **reference** supplies selectable records with stable ID, display name, label, a met flag and optional progress from zero to one. Missing or refused reads cannot count as success. The [shared presentation](../../../__app_modules/personal/life/browser/views/plan/goalTracking.js) adapts those results for Goals, goal detail and Now.

When adding a source, update the catalog, the Life API contract, the source adapter and its account and missing-data tests together. Prefer an existing completion measure. For instance, a watchlist needs an owner and a stable list identity, plus a clear distinction between completing a finite program and emptying a rotating queue. A learner’s grade, a calendar appointment or an account balance should never imply that an unrelated goal was achieved.
