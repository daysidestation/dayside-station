import { sumCoins } from '../coins.mjs';

// The piano provider already deduplicated these and applied the study-day boundary.
// A missing row is unreadable evidence, whereas a score of zero is a real result.
export function weeklyMedallions(contests, learnerId) {
  return Object.fromEntries(['bronze', 'silver', 'gold'].map(metal => {
    const entry = contests?.[`medallions-${metal}`]?.standings?.find(row => row.learnerId === learnerId);
    return [metal, Number.isInteger(entry?.score) && entry.score >= 0 ? entry.score : null];
  }));
}

export function awardType(line) {
  if (line.kind === 'ring-contest' || line.kind === 'activity-contest') return 'gem';
  if (line.priced?.reward?.pearls > 0) return 'pearl';
  if (line.kind === 'milestone') return 'trophy';
  if (['ring-days', 'activity-days', 'week-met', 'section-week', 'debrief-week', 'activity-variety'].includes(line.kind)) return 'pearl';
  return null;
}

export const REWARD_AREAS = Object.freeze({
  move: Object.freeze({ label: 'Move', color: '#1e88e5', icon: 'move' }),       // sapphire
  school: Object.freeze({ label: 'School', color: '#f2c94c', icon: 'school' }), // citrine
  games: Object.freeze({ label: 'Games', color: '#2e9e5b', icon: 'games' }),    // emerald
});
export const AREA_ORDER = Object.freeze(['move', 'school', 'games']);

function contestEntry(line) {
  if (line.kind === 'ring-contest') {
    return line.status !== 'indeterminate' && Number.isFinite(line.count)
      ? { raw: line.count, value: line.count, unit: 'rings', course: null }
      : null;
  }
  if (line.kind !== 'activity-contest') return null;
  const e = (line.evidence ?? []).find((x) => Number.isFinite(x.score));
  if (!e) return null;
  if (Number.isFinite(e.value) && e.unit) return { raw: e.score, value: e.value, unit: e.unit, course: e.course ?? null };
  if (line.match?.activity === 'ring-improved') return { raw: e.score, value: Math.round(e.score), unit: 'rings-vs-usual', course: null };
  return { raw: e.score, value: e.score, unit: 'points', course: null };
}

// Progress is expressed in work units. Only the priced, earned line can
// contribute currency, including explicit fractional Pearl overrides.
export function goalFromLine(line, rule) {
  const milestone = line.kind === 'milestone';
  const variety = line.kind === 'activity-variety';
  const unit = milestone ? 'milestones' : variety
    ? (line.match.activity === 'piano-certifications' ? 'certifications' : 'games') : 'days';
  const target = line.progress?.need ?? rule?.days ?? rule?.count ?? (milestone ? 1 : null);
  const progress = line.progress?.have ?? (milestone && line.status !== 'indeterminate' ? line.count : null);
  const evidenceRefs = (line.evidence ?? []).filter(item => item.day && item.state !== 'over-cap')
    .map(item => JSON.stringify([line.ref, item.key ?? item.game ?? item.day]));
  return {
    ruleId: line.ruleId, contexts: [rule?.award?.group ?? (line.kind === 'ring-days' ? 'fitness' : 'school')],
    progress, target, unit, evidenceRefs,
    awardedAmount: line.status === 'earned' ? line.amount?.pearls ?? 0 : 0,
  };
}

export function weeklyRewards({ roster, ruleset, wallets }) {
  const contests = new Map();
  const personal = {};
  const rules = new Map(ruleset.rules.map(r => [r.id, r]));
  for (const learner of roster.learners ?? []) {
    const id = learner.learnerId;
    const goals = [];
    const trophies = [];
    const seen = new Set();
    let trophyUnavailable = false;
    for (const line of learner.lines ?? []) {
      if (line.status === 'disabled') continue;
      const rule = rules.get(line.ruleId);
      const group = rule?.award?.group;
      const activity = line.match?.activity ?? rule?.match?.activity;
      const area = ['move', 'fitness'].includes(group) || line.kind.startsWith('ring-') ? 'move'
        : group === 'games' ? 'games' : 'school';
      const source = { area, activity, categoryId: rule?.award?.category ?? line.ruleId };
      const reward = line.priced?.reward;
      const type = awardType(line);
      if (!type || (!reward?.gems && !reward?.pearls && type !== 'trophy')) continue;
      const label = rule?.award?.label || line.label || rule?.label || line.ruleId;
      if (type === 'gem') {
        const contest = contests.get(line.ruleId) ?? {
          ...source, id: line.ruleId, label, color: line.prize?.color ?? REWARD_AREAS[area].color, ...(line.prize ? { prize: line.prize } : {}), state: 'open', holders: [], standings: [],
        };
        const score = contestEntry(line);
        if (score) {
          contest.standings.push({ learnerId: id, value: score.value, raw: score.raw });
          contest.unit = score.unit;
        }
        if (line.status === 'indeterminate' || contest.state === 'unknown') {
          contest.state = 'unknown';
          contest.holders = [];
          contest.standings = [];
        } else {
          contest.holders = [...new Set(line.winners ?? [])];
          const closed = line.status !== 'pending';
          contest.state = contest.holders.length ? (closed ? 'won' : 'leading') : (closed ? 'unclaimed' : 'open');
        }
        contests.set(line.ruleId, contest);
      } else if (type === 'pearl') {
        const goal = goalFromLine(line, rule);
        goals.push({ ...source, id: line.ruleId, label, state: line.status,
          progress: goal.progress == null ? null : { have: goal.progress, need: goal.target },
          // Legacy clients compare target and amount in Pearls.
          amount: goal.awardedAmount, target: reward.pearls ?? 0, note: line.note ?? null });
      } else {
        if (line.status === 'indeterminate') trophyUnavailable = true;
        if (line.status !== 'earned') continue;
        for (const item of line.evidence ?? []) {
          if (item.state !== 'paid' || item.key == null) continue;
          const key = JSON.stringify([line.match?.activity ?? line.ruleId, item.key]);
          if (seen.has(key)) continue;
          seen.add(key);
          trophies.push({ ...source, ruleId: line.ruleId, label: item.label || label, category: label, day: item.day });
        }
      }
    }
    personal[id] = {
      silver: learner.lines?.length && learner.lines.every(l => l.status === 'indeterminate') ? null : learner.totals?.silver ?? null,
      gold: wallets[id]?.gold ?? null,
      ...(learner.lines?.find(line => line.pearlGold) ? { pearlGold: learner.lines.find(line => line.pearlGold).pearlGold } : {}),
      pearls: sumCoins('pearls', goals.map(g => g.amount)), goals,
      medallions: learner.work?.medallions ?? null, trophies, trophyUnavailable,
    };
  }
  const gems = [...contests.values()];
  for (const contest of gems) {
    contest.standings.sort((a, b) => b.raw - a.raw);
    contest.standings = contest.standings.map(({ learnerId, value }) => ({ learnerId, value }));
  }
  for (const [id, profile] of Object.entries(personal)) {
    profile.gems = gems.filter(g => g.state === 'won' && g.holders.includes(id)).map(g => g.id);
  }
  return { gems, personal, legacy: !roster.learners?.some(l => l.awardWeek) };
}

export function buildRewardsBoard({ ruleset, week, wallets = {}, mode = 'live' }) {
  return {
    mode, week: week.windows?.school?.from ?? null,
    learners: week.learners.map(({ learnerId, learnerName }) => ({ learnerId, name: learnerName ?? learnerId })),
    rewards: weeklyRewards({ roster: week, ruleset, wallets }),
  };
}
