import { selectContests } from '../../../portable/gemRegistry.mjs';
import { defaultDraw, gemPrizes, stones, validGold } from '../../../portable/gemPrizes.mjs';
import { gemContestOf, isAwardWeek } from './ruleset.mjs';

export function weeklyDraw({ week, rules, draw: saved, selection }, seed) {
  if (!isAwardWeek(rules, week)) return [];
  const draw = rules.gemLimits?.filter(p => p.from <= week).at(-1)?.draw ?? defaultDraw;
  const end = new Date(Date.parse(week) + 6 * 86400000).toISOString().slice(0, 10);
  const candidates = new Map();
  for (const rule of rules.rules) {
    if (rule.effective?.from > end || rule.effective?.to < week) continue;
    const id = gemContestOf(rules, rule);
    if (id) candidates.set(id, rule.id);
  }
  const priced = Boolean(rules.weeklyGoldFrom && week >= rules.weeklyGoldFrom);
  // An approved snapshot includes its exact pricing state. Standalone
  // selection predates approval and may cross the weeklyGoldFrom boundary.
  const published = selection ?? saved;
  if (published !== undefined) {
    if (!Array.isArray(published)) throw new Error('Invalid stored weekly draw');
    const wasPriced = selection ? published[0]?.prize !== undefined : priced;
    const seen = new Set();
    const bound = published.map(event => {
      const { id, prize } = event ?? {};
      const stone = stones.find(s => s.name === prize?.name);
      if (!candidates.has(id) || seen.has(id) || (wasPriced
        ? !stone || prize.color !== stone.color || !validGold(prize.gold)
        : prize !== undefined)) throw new Error('Invalid stored weekly draw');
      seen.add(id);
      // Contest identities survive a household rule rename.
      return { ...event, ruleId: candidates.get(id) };
    });
    if (wasPriced === priced) return bound;
    return assignPrizes([...seen]);
  }
  return assignPrizes(selectContests(week, candidates.keys(), draw, seed));

  function assignPrizes(ids) {
    const prizes = priced && gemPrizes(week, ids, draw, seed);
    return ids.map(id => ({ id, ruleId: candidates.get(id), ...(priced ? { prize: prizes.get(id) } : {}) }));
  }
}

function leaders(rows, breakTie) {
  const best = Math.max(...rows.map(row => row.score));
  let tied = rows.filter(row => row.score === best);
  if (breakTie && tied.length > 1 && tied.every(row => Number.isFinite(row.tieBreak))) {
    const top = Math.max(...tied.map(row => row.tieBreak));
    tied = tied.filter(row => row.tieBreak === top);
  }
  return [...new Set(tied.map(row => row.learnerId))];
}

// Scores are keyed by contest id. History contains holders from the configured
// lookback. Recorded results reserve capacity before any new awards.
export function awardContests(draw, scores, history = new Map(), eligibility = {}) {
  const { maxPerUser, requireTwo, cooldownWeeks, eligible, decided, pending } = eligibility;
  const wins = new Map();
  function count(ids) {
    for (const id of new Set(ids)) wins.set(id, (wins.get(id) ?? 0) + 1);
  }
  for (const result of Object.values(decided ?? {})) if (result.contest) count(result.winners);
  return draw.map(({ id, ruleId }) => {
    const rows = (scores[id] ?? []).filter(row => Number.isFinite(row.score) && row.score > 0);
    const leaderIds = leaders(rows, false);
    const allowed = rows.filter(({ learnerId }) =>
      (!cooldownWeeks || !history.get(id)?.has(learnerId))
      && (!maxPerUser || (wins.get(learnerId) ?? 0) < maxPerUser)
      && (!eligible || eligible(ruleId, learnerId)));
    const recorded = decided?.[ruleId]?.winners;
    const enough = !requireTwo || new Set(allowed.map(row => row.learnerId)).size >= 2;
    const contenders = enough ? leaders(allowed, true) : [];
    const open = pending?.has(id);
    const holderIds = open ? [] : recorded ?? contenders;
    if (!recorded) count(holderIds);
    return { contestId: id, leaderIds, holderIds, contenders, eligibleIds: [...new Set(allowed.map(row => row.learnerId))],
      status: open ? 'pending' : holderIds.length ? 'won' : 'unclaimed' };
  });
}
