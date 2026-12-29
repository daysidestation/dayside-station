# Weekly rewards

A learner can win the weekly chess contest, meet a personal piano goal and certify a passage in the same week. Those events earn a Gem, a Pearl and a Medallion respectively. Each has its own evidence.

| Reward | Evidence | Value |
| --- | --- | --- |
| Silver | School activities, bonuses, fitness and other earning rules | Whole coins. The board shows this week's earnings. The bank shows available funds. |
| Gold | Award settlement, configured week-close conversion and other bank transactions | The current wallet balance, even when viewing an earlier week. Eligible balances can buy a USD certificate. |
| Gem | One competition, one prize for the week | A sole winner gets one whole Gem. An unresolved tie records one shared win. A live lead pays nothing. |
| Pearl | A learner meets an individual goal | A goal may pay a fraction of a Pearl. The default is one white Pearl worth one Gold. |
| Medallion | A piano passage certification | Bronze, Silver or Gold tier. These are counts, separate from the coin balances. |
| Trophy | A recorded milestone, such as a personal best | Distinct achievements. No wallet value. |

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
Skyline Invaders, Reflex Ball, Chess, Checkers, Connect Four, 2048 and three
Medallion contests, one for each tier. The number of available Gems follows
the enabled contests. Winners use the contest's own scoring and tie breakers.

| Stone | Color | Default Gold | Count with 13 contests |
| --- | --- | ---: | ---: |
| Diamond | Cyan | 6 | 1 |
| Ruby | Red | 5 | 1 |
| Sapphire | Blue | 4 | 2 |
| Emerald | Green | 3 | 2 |
| Amethyst | Purple | 2 | 3 |
| Amber | Yellow | 1 | 4 |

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
It cannot change a player's score. With 13 contests and the example weights,
Chess has 3 chances in 15 for Diamond. Each other contest has 1 in 15.

The default one-week cooldown skips the previous week's winners of the same
contest. Zero disables it. The optional cap counts each joint holder once.
Recorded wins count first, then simultaneous contests in rule order. A
two-competitor rule can require two eligible learners with positive scores.
A contest with no eligible winner remains unclaimed. Most Rings Silver uses
the raw result independently.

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
[printer calibration](../school/hardware-troubleshooting.md#2-thermal-receipt-printers).

## Shared response

School, Fitness and Piano read `GET /api/v1/earnings/rewards`. Optional `week`
selects a study date and `fresh=1` requests fresh evidence. The response has
`mode`, `week`, `learners` and `rewards`. The protected endpoint uses the
approved shared-screen or household permissions.

- `rewards.gems` contains each contest once with standings, holders, state and assigned prize.
- `rewards.personal[learnerId]` contains Silver, Gold, won contest IDs, Pearl totals and goals, Medallion counts and Trophies.
- `rewards.legacy` identifies a week before the award transition. Earlier personal goals have no Pearl payout.
- School stores only the selected learner's portion in each snapshot. Fitness uses the shared roster for comparison. Piano checks the remaining whole-piece goal and observes newly earned rewards.

The board reads priced evidence. Payouts always evaluate independently.
See [the earnings service](economy.md#rewards-board) for cache behavior.
