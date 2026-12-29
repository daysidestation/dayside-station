import { defaultDraw } from '../../../portable/gemPrizes.mjs';
import { resolveRules } from '../../domain/earnings/ruleset.mjs';
import { buildRewardsBoard, rewardDetails } from '../../domain/earnings/rewards.mjs';
import { weeklyDraw } from '../weeklyDraw.mjs';
import { settlementPlan, weeklySilver } from '../settlementPlan.mjs';

const fail = (code, message) => Object.assign(new Error(message), { code });

// This port has only read dependencies. Even a live household must never
// publish terms, reap sessions or run payout just to inspect a close.
export function weeklyPreview({ terms, earnings, economy, learners, earnRules, nextMonday, legacyRate }) {
  async function resolve(week) {
    const calendar = terms();
    week ??= calendar.currentWeek();
    const saved = await calendar.forWeek(week);
    if (saved) return saved;
    const { rules, draw } = await calendar.earningsFor(week);
    const policy = rules.gemLimits?.filter(p => p.from <= week).at(-1)?.draw ?? defaultDraw;
    const prices = rules.weeklyGoldFrom && week >= rules.weeklyGoldFrom
      ? { ...policy.gold, Pearl: policy.pearlGold } : null;
    return { week, rules, revision: rules.revision, draw, prices };
  }

  async function draw({ week, doc }) {
    const candidate = doc ? await earnRules().preview({ doc, nextMonday }) : null;
    const view = candidate ? { week: doc.effectiveFrom, rules: candidate, revision: candidate.revision } : await resolve(week);
    const { rules, revision } = view;
    week = view.week;
    const contests = weeklyDraw(view);
    const policy = rules.gemLimits?.filter(p => p.from <= week).at(-1)?.draw ?? defaultDraw;
    const price = rules.weeklyGoldFrom && week >= rules.weeklyGoldFrom ? policy.pearlGold : 0;
    let pearlMicros = 0;
    for (const id of await learners()) {
      for (const rule of resolveRules(rules, id)) {
        if (rule.disabled || rule.effective?.from > week || rule.effective?.to < week) continue;
        pearlMicros += Math.round((rule.reward?.pearls ?? 0) * 1e6) * price;
      }
    }
    // Upper bound before eligibility, cooldowns and unclaimed awards.
    return { week, revision, contests, exposure: {
      gemGold: contests.reduce((total, row) => total + (row.prize?.gold ?? 0), 0),
      pearlGold: pearlMicros / 1e6,
    } };
  }

  async function settlement({ week }) {
    const calendar = terms();
    const view = await resolve(week);
    week = view.week;
    const { rules, revision } = view;
    const current = calendar.currentWeek();
    if (week > current) throw fail('BAD_REQUEST', 'Choose a current or past study week.');
    if (!view.silverToGold && week === current) view.silverToGold = legacyRate();
    if (!Number.isFinite(view.silverToGold) || !(view.silverToGold > 0)) throw fail('PRECONDITION', 'No Silver conversion is available for this week.');
    const roster = await earnings().roster({ week, fresh: true });
    if (roster.rulesRevision !== revision) throw fail('STALE_PREVIEW', 'Rules changed. Preview again.');
    const board = buildRewardsBoard({ ruleset: rules, week: roster });
    const { goals, contests } = rewardDetails(board, roster, rules, view);
    const personal = [];
    const balances = Object.create(null);
    for (const [learnerId, rows] of goals) {
      if (!economy().hasUser(learnerId)) continue;
      personal.push(...rows.map(row => ({ ...row, learnerId })));
      if (week === current) balances[learnerId] = (await economy().peekBalance(learnerId)).silver;
      else {
        const history = await economy().getHistory(learnerId, { appendOrder: true });
        balances[learnerId] = weeklySilver(history, view, calendar.closeMs(week), 'close:' + learnerId + ':' + week).projectedSilver;
      }
    }
    return { week, revision, postings: settlementPlan(view, contests, personal, balances) };
  }

  return { draw, settlement };
}
