# Weekly rewards

A learner can win the weekly chess contest, meet a personal piano goal and certify a passage in the same week. Those events earn a Gem, a Pearl and a Medallion respectively. Each has its own evidence.

| Reward | Evidence | Value |
| --- | --- | --- |
| Silver | School activities, bonuses, fitness and other earning rules | Whole coins. Use the wallet for available Silver. Weekly earnings are separate. |
| Gold | Award settlement, configured week-close conversion and other bank transactions | The current wallet balance, even when viewing an earlier week. Eligible balances can buy a USD certificate. |
| Gem | One competition, one prize for the week | A sole winner gets one whole Gem. An unresolved tie records one shared win. A live lead pays nothing. |
| Pearl | A learner meets an individual goal | A goal may pay a fraction of a Pearl. The default is one white Pearl worth one Gold. |
| Medallion | A piano passage certification | Bronze, Silver or Gold tier. These are counts, separate from the coin balances. |
| Trophy | A recorded milestone, such as a personal best | Recorded only. Trophies have not been introduced to the children, so no screen or pop-up shows them. No wallet value. |

## When a payment arrives

- School work pays a few seconds after it is graded.
- A workout pays when it is final: at once when somebody ends it, otherwise when Fitness's resume window passes. It pays into the week it started in, so a Sunday workout that turns final on Monday still counts for Sunday's week.
- Until then the screens show it as on the way (`learners[].onTheWay { amount, at }`): the Silver the finished workouts would add, and when the last of them becomes final.
- A check shortly after the server starts, and then hourly, pays anything an event missed, for this week and, until Wednesday, for last week.
- A lower correction never takes coins back by itself.

## The School rewards window

One learner's week (`layout="paged"`) never scrolls. Overview shows Silver, the
week's totals, the four Pearl goals nearest to done and six contests, the
learner's own leads first (`portable/rewardHighlights.mjs`). Pearls and Gems show
the whole lists in a band for each area (School, Piano, Fitness), from the first of
a rule's `contexts`. A list longer than one screen turns pages. The type scales with
the window, so each page always fits.

Every rewards view leaves zeros out: a balance, total, Medallion tier or progress
count of zero is not drawn. The week's Silver is left out while it equals the
balance beside it. An amount the server could not read still says
"Unavailable".

## Where to edit prices

| Admin → Economy | Mounted household file | Setting |
| --- | --- | --- |
| Gems | `data/household/economy/earn-rules.yml` | Competitions, draw, weekly limits and eligibility starting on the Monday shown |
| Settings → Earning | Same file | Silver per activity, goal amounts, thresholds, overrides and effective dates |
| Settings → Game time | `data/household/economy/config.yml` | `market.metered.silver_per_15_minutes`, keyed by learner ID |
| Settings → Rates and Money movement | Same file | `market.price_sources` and `market.cash_out.rate.source` in USD per Gold |

The versioned defaults live in `__app_modules/money/economy/portable/` under
`gemRegistry.mjs`, `gemPrizes.mjs` and `schoolRewards.mjs`. A household's saved
revision takes precedence. Earning edits use a base revision and archive the
previous document. Market settings use the Admin draft and publish workflow.

## Competitions and settlement

The initial roster includes most rings, most improved rings, cycle race, Skyline Glider,
Skyline Invaders, Reflex Ball, Chess, Checkers, Connect Four, 2048, Tetris and three
Medallion contests, one for each tier. The number of available Gems follows
the enabled contests. Winners use the contest's own scoring and tie breakers.

A game needs a saved, comparable result to qualify for a contest. In **Admin →
Economy → Gems**, a parent can schedule Tetris for the next Monday. Earlier
household rules stay intact. A finished game contributes its score, while a game
interrupted by the time limit does not. Pausing a contest removes sign-off from
the inactive rule. Enabling it again restores the last active rule’s sign-off
setting, falling back to the contest default when no earlier award exists.

| Stone | Color | Default Gold | Count with 14 contests |
| --- | --- | ---: | ---: |
| Diamond | Cyan | 6 | 1 |
| Ruby | Red | 5 | 1 |
| Sapphire | Blue | 4 | 2 |
| Emerald | Green | 3 | 2 |
| Amethyst | Purple | 2 | 3 |
| Amber | Yellow | 1 | 5 |

The most recent `gemLimits` entry effective on the study Monday controls that week.
This example gives Chess three times the Diamond weight of a normal contest.
All weights default to one. The example changes the odds only.

```yaml
weeklyGoldFrom: '2026-12-28'
gemLimits:
  - from: '2026-12-28'
    maxPerUser: null
    cooldownWeeks: 1
    requireTwo: false
    draw:
      rotate: true
      pearlGold: 1
      gold: { Diamond: 6, Ruby: 5, Sapphire: 4, Emerald: 3, Amethyst: 2, Amber: 1 }
      cycle: [Amber, Amethyst, Emerald, Sapphire, Ruby, Amber, Amethyst, Emerald, Amber, Sapphire, Amethyst, Amber]
      weights:
        'activity-contest:chess-level': { Diamond: 3 }
```

For a nonempty field, draw one Diamond first, then repeat the configured
cycle until each contest has one stone. Pick without replacement from sorted
contest identities. The Monday seed makes the outcome repeatable. Disabling
rotation fixes the seed. A weight affects which contest receives a stone.
It cannot change a player's score. With 14 contests and the example weights,
Chess has 3 chances in 16 for Diamond. Each other contest has 1 in 16.

The default one-week cooldown skips the previous week's winners of the same
contest. Zero disables it. The optional cap counts each joint holder once.
Recorded wins count first, then simultaneous contests in rule order. A
two-competitor rule can require two eligible learners with positive scores.
A contest with no eligible winner remains unclaimed. Most Rings Silver uses
the raw result independently.

Most improved rings compares each rider with their own previous award week, as a
percentage. Only a rider with rings last week has a baseline. The largest gain
wins, and nobody wins when nobody beat their baseline.

The server logs `economy.contest.standings` whenever a contest's scores or
leaders change, with the reason when nobody leads (`no-scores`, `nobody-gained`,
`not-eligible`, `unreadable`). Screens log `economy.rewards.read` when the
outcome of reading changes, and `economy.rewards.page-opened` and
`economy.rewards.page-closed`.

At the market week close, the journal sweep converts priced solo Gems and
Pearls using the value **recorded at issue**. Half a Pearl at one Gold per
Pearl pays 0.5 Gold. A shared Ruby pays 2.5 Gold to each of two holders.
The shared settlement posts the entire pool together, distributing remaining
millionths by learner ID. It creates no fractional Gem. Stable references
prevent a retry from paying again. Late awards use the original week.
Historical balances have no new draw value. Silver week close has its own
policy in [the market reference](market.md).

## School Silver

| Evidence | Default Silver |
| --- | ---: |
| Completed program instance on a study day, including a single Scripture activity | 1 |
| Language program instance | 2 |
| Completed worksheet, once per unit per week | 1 |
| Completed debrief | 3 |
| Substantive on-time debrief and teachable debrief | +1 each |
| Green day | +3 |
| Complete Scripture week | +5 |
| Complete debrief week | +5 and a Pearl |
| Green week | +10 and a Pearl |

Count unique completed program keys including instance IDs within each subject
and day, even when another program is still pending. A served subject with no
program, worksheet or debrief evidence can count once. Worksheet and debrief
rules handle their own work. The household makeup penalty applies to eligible
made-up days. See [earning rules](economy.md) for detailed criteria.

## Game time and cash

Admin shows mean Silver earnings for the four completed study weeks, including
weeks with no earnings. For a target of 90–120 minutes, divide average weekly
Silver by seven to estimate a price for 15 minutes. For example, 49 Silver at
7 per block buys 105 minutes. The estimate precedes rounding, limits and
cooperative play adjustments. A blank rate restores the household price.
A personal rate replaces the Silver package discount or premium on metered
arcade offers. Gold prices are independent.

The ATM uses the selected fixed, scheduled or formula price source. At $0.10
per Gold, 35 eligible Gold buys a $3.50 certificate. Issuance records the
exchange rate and USD amount. The thermal note carries a one-time internal
redemption token. The parent checks it before paying cash. See
[printer calibration](../../runbooks/school/hardware-troubleshooting.md#2-thermal-receipt-printers).

## Shipped settings and previews

The built-in defaults have 14 contests, 10 goals, a one-week
cooldown, unlimited wins and no second-competitor requirement. Nine active
contests, a cap of two, a Pearl for five certifications and freezing terms on
Monday are optional and off until the household sets them.

Admin can inspect `GET /api/v1/admin/economy/weekly-draw?week=2026-12-28`
and `GET /api/v1/admin/economy/settlement/preview?week=2026-12-28`. The draw
reports maximum Gem and Pearl exposure. Settlement lists individual postings
with beneficiary, week, source, debit and integer `creditMicros`. A proposed
draw uses POST with a complete candidate `doc`, its `baseRevision` and
`effectiveFrom` equal to the returned next Monday. This preview writes nothing.
Activity weights select contests when slots are limited. Stone weights assign
prizes among selected contests. Guarantees reserve enabled activities.

## Shared response

School, Fitness, Piano and Arcade use the public Economy browser exports.
Use `useRewards({learnerId: 'ari', context: 'fitness'})` for a personal view.
The hook requests `GET /api/v1/earnings/rewards?context=fitness&learnerId=ari`.
Omit context for the full authorized view. Pass `period: 'previous'` to read
the preceding server study week. The API accepts a study day in `week` and
`fresh=1` to bypass the cache. A self response can include these fields.

```json
{
  "week": "2026-12-28", "learnerId": "ari", "actions": ["earnings.history"],
  "wallet": {"available": 24},
  "period": {"earned": 37, "spent": null, "pending": 2},
  "goals": [], "contests": [], "settlement": null
}
```

For a roster, read each authorized `learners[].available`. A peer may have
only an ID. Unknown amounts remain null. The wallet is current even when
the selected period changes. Goals, contest results and achievements belong
to that period. Only a privileged selected view includes Gold, spending and
settlement. `projected` and `posted` are Gold amounts. Treat a provisional
projection as an estimate. There is no nested `rewards` response. See
[access checks](../iam/api-contracts.md#weekly-rewards) and
[server cache behavior](economy.md#rewards-board).

In [Off or Warn](../iam/access-mode.md), a paired display can show roster
Silver, standings and the selected learner's goal progress in the areas
granted to that screen. The station cookie is verified on each read.
A device name alone cannot prove pairing. The trusted home network keeps
its ordinary household access. A display with a valid key is at home
whichever way it came in, so an area it was not granted, and the Bank,
are answered as for any other page at home. Outside that network a page
with no key, or one that is no longer valid, is refused. Enforce
continues to use the registered projections.

### Result sign-off

In **Admin → Economy → Earning**, turn on **Require sign-off** for a Gem
contest or Pearl goal. The rule field is `requiresApproval: true`.
New default rules enable it for Reflex Ball. Existing household rules and
frozen weeks keep their saved settings. When retiring the award, clear the
setting too.

A device can keep counting Reflex Ball hits or jump rope rotations while
sign-off is on. The count still appears as progress. Sign-off determines
whether that exact score can earn a reward. A changed score needs a new
decision.

Children use **Bank → Check scores**. A fingerprint opens the list for the
selected child. A second scan confirms the specific result and decision.
The Bank accepts one choice from that list, on the same terminal, before
the original prompt expires. A competing prompt invalidates the list.
Choosing an avatar alone cannot sign a result. The child can vouch on
trust, even if they didn't see the attempt.

In this week's rewards, a signed-in adult household member can choose
**Vouch** or **Ask a parent** beside the learner, activity and score.
Shared rewards displays offer neither action. Asking a parent marks the result as disputed and
closes peer review. In Enforce mode, reviewers need explicit grants for
`economy.reviews.read` and `economy.reviews.write` to see and act on results.

**Admin → Economy → Waiting** shows the learner, activity, score, week and
who raised a dispute. A signed-in household parent with Admin access can
approve or decline someone else's result. For a disputed Gem, **Declare
deadlock** asks the parent to confirm both names. Confirmation excludes
both people from that contest for that week, including replacement scores.
Other awards and weeks remain unaffected.

At Sunday close, pending, disputed and declined results take no place in
the standings and consume no Gem slot. The challenger remains eligible
unless a parent confirmed a deadlock. Rank the remaining verified scores
under the existing caps and cooldowns. A verified tie can share one Gem.
An unresolved Pearl earns nothing. The selected learner's `review` can be
`pending`, `approved`, `disputed`, `declined`, `disqualified` or `expired`.

The market stores disputes and final decisions in `state/reward-reviews.yml` with the
week, evidence key, learner, reviewer, account subject, time and optional
note. The decision changes eligibility. Only regular settlement issues
currency.

A ring goal lists `days`: each day with rings, the count, and `met` when the
day counted toward the goal.

`RewardCollection` takes `loading` and `learner`. While loading it draws the
same panels with blank values, using the row counts of the last answer, so
nothing moves when the real ones arrive. Pass those two props instead of
replacing the collection with a loading message.

Goal and contest icons come from `frontend/src/lib/icons/ActivityIcon.jsx`,
which reuses the School, Piano, ring and medal art. Add a new activity there.

In School, open your chest and choose **Bank log** to see the Sunday deposit.
The bank verifies `economy.history` separately for the signed-in learner.
`GET /api/v1/economy/users/:userId/bank` includes the same current-week
settlement estimate when available. Shared displays read Silver through the rewards endpoint. They cannot open the bank.
Piano requests `GET /api/v1/economy/users/:userId/bank?pass=piano.games`
for its early game lock. In Off or Warn this needs Piano access and a roster
learner on a paired screen. The response contains only that privilege's
pass and offers. It excludes the statement, balances and other privileges.

Filtered standings keep the original tie when a holder is visible. If the
whole result is hidden, the badge reads **Unavailable**.

Use `RewardCollection` for details and `RewardCeremonies` for presentation.
Hosts own input, interruption and focus. The notification on `economy-rewards`
contains only `{"type":"changed"}`. The shared client refreshes the view and
recovers events with `GET /api/v1/economy/events?context=fitness&learnerId=ari`
and an opaque `after` cursor. The first read establishes a silent baseline.
An expired cursor or server restart can also reset the baseline. Deduplicate by
event ID and transaction reference. Discard the cursor on identity changes
or denial. A reconnect never grants access.

A workout under way changes its saved record and the riders' ring gates every few
seconds. Those two are told at once and then at most every 30 seconds, because each
telling makes every screen compute the board again. Payments, purchases, finished
lessons and the end of a workout are told at once. Kept boards are dropped on every
change, so a screen that reads in between gets the current board.

## Sample close reconciliation

Run `npm run test:file -- __app_modules/money/economy/server/application/rewardJourney.test.mjs`.
The synthetic household uses UTC and the study week of 2026-12-28. A completed
820-ring ride pays 82 Silver at one coin per ten rings. It earns one Pearl,
wins the Diamond and records an 800-ring Trophy. The Trophy has no coin value.

| Source | Debit | Gold credit in millionths |
| --- | ---: | ---: |
| Spendable Silver at 0.1 | 82 | 8,200,000 |
| Diamond | 1 | 6,000,000 |
| White Pearl | 1 | 1,000,000 |
| Total | | 15,200,000 |

The preview and journal agree at Sunday 23:30. Restart and retry add no
transactions. Monday's wallet holds zero Silver and 15.2 Gold. The previous
week retains the winner, Trophy and posted credit. This is sample evidence.
Record any authorized release and first real close separately. Before owner
sign-off, compare each beneficiary's preview against net journal credits by
week and source, including reversals, late increments and shared remainders.
Check integrity, opening and closing balances, and investigate every mismatch.

## Device checks and rollback

1. On a sample Portal, open the chest with Enter and touch. Compare available
   Silver with Fitness, Piano and Arcade. Change periods and open a long goal.
   Close with Escape and check focus. Repeat with reduced motion.
2. On a large display, use directional controls, select and Back. Interrupt
   with video or play, then resume. Verify each confirmed award appears once.
   Swap learners during a slow read, revoke the display and reconnect. Check
   that the previous wallet and unauthorized events never appear.
3. Verify the shared display has no private history. On a personal device,
   identify the learner and enter Bank. Use a simulated printer to check a
   failed issue, a failed reprint and single redemption of the original ID.
4. To undo a scheduled edit, republish the chosen historical rules with the
   current base revision for next Monday. Cancel a pending weekly rate in
   Rates. Preserve all posted entries, contest records, draws and week terms.
   If application rollback is needed, restore a compatible server and clients
   together, clear old browser bundles and verify the read contracts before
   resuming writes. Never reset the journal or reprice a closed week.
