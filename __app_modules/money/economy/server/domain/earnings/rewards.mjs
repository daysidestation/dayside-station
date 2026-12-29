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

// One result per contest, regardless of the number of tied leaders. Recorded winners
// outrank live scores. Keep personal goals separate even in a merged legacy board row.
export function weeklyRewards({ roster, board, lifetime }) {
  const contests = new Map();
  const personal = {};
  const rows = new Map(board.categories.flatMap(row => row.parts.map(part => [part.ruleId, row])));
  for (const learner of roster.learners ?? []) {
    const id = learner.learnerId;
    const goals = [];
    const trophies = [];
    const seen = new Set();
    let trophyUnavailable = false;
    for (const line of learner.lines ?? []) {
      if (line.status === 'disabled') continue;
      const row = rows.get(line.ruleId);
      const reward = line.priced?.reward;
      const type = awardType(line);
      if (!type || (!reward?.gems && !reward?.pearls && type !== 'trophy')) continue;
      const label = line.label || row?.label || line.ruleId;
      if (type === 'gem') {
        const contest = contests.get(line.ruleId) ?? {
          id: line.ruleId, label, color: row?.color, state: 'open', holders: [], standings: [],
        };
        const score = board.cells[row?.id]?.[id]?.parts?.find(p => p.ruleId === line.ruleId)?.score;
        if (score) {
          contest.standings = score.standings.map(({ learnerId, value }) => ({ learnerId, value }));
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
        goals.push({ id: line.ruleId, label, state: line.status, progress: line.progress ?? null,
          amount: line.status === 'earned' ? line.amount?.pearls ?? 0 : 0,
          target: reward.pearls ?? 0, note: line.note ?? null });
      } else {
        if (line.status === 'indeterminate') trophyUnavailable = true;
        if (line.status !== 'earned') continue;
        for (const item of line.evidence ?? []) {
          if (item.state !== 'paid' || item.key == null) continue;
          const key = JSON.stringify([line.match?.activity ?? line.ruleId, item.key]);
          if (seen.has(key)) continue;
          seen.add(key);
          trophies.push({ ruleId: line.ruleId, label: item.label || label, category: label, day: item.day });
        }
      }
    }
    personal[id] = {
      silver: learner.lines?.length && learner.lines.every(l => l.status === 'indeterminate') ? null : learner.totals?.silver ?? null,
      gold: lifetime[id]?.gold ?? null,
      pearls: sumCoins('pearls', goals.map(g => g.amount)), goals,
      medallions: learner.work?.medallions ?? null, trophies, trophyUnavailable,
    };
  }
  const gems = [...contests.values()];
  for (const [id, profile] of Object.entries(personal)) {
    profile.gems = gems.filter(g => g.state === 'won' && g.holders.includes(id)).map(g => g.id);
  }
  return { gems, personal, legacy: !roster.learners?.some(l => l.awardWeek) };
}
