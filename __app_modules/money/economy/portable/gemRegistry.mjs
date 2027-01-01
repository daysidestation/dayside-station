import { drawSeed, seededRandom, weightedIndex } from './gemPrizes.mjs';

export function selectContests(week, ids, draw, seed = drawSeed(week, draw)) {
  const candidates = [...new Set(ids)];
  // Legacy policies retain household rule order, including cap priority.
  if (draw.slots === undefined && !draw.activityWeights && !draw.guaranteed) return candidates;
  const slots = draw.slots ?? candidates.length;
  const weight = id => draw.activityWeights?.[id] ?? 1;
  const selected = (draw.guaranteed ?? []).filter(id => candidates.includes(id));
  const pool = candidates.filter(id => !selected.includes(id) && weight(id) > 0).sort();
  const random = seededRandom(seed, 0x9e3779b9);
  while (pool.length && selected.length < slots) {
    const index = weightedIndex(pool.map(weight), random);
    selected.push(...pool.splice(index, 1));
  }
  return selected;
}

// Seed the first award week. The household rules remain authoritative thereafter.
const contests = [
  ['most-rings', 'Most rings', null, 'fitness'],
  ['most-improved', 'Most improved rings', 'ring-improved', 'fitness'],
  ['cycle-race', 'Cycle race', 'race', 'fitness'],
  ['skyline-glider', 'Skyline Glider', 'glider-score', 'games'],
  ['skyline-invaders', 'Skyline Invaders', 'invaders-score', 'games'],
  ['reflex-ball', 'Reflex Ball', 'reflex-streak', 'games'],
  ['chess', 'Chess', 'chess-level', 'games'],
  ['checkers', 'Checkers', 'checkers-level', 'games'],
  ['connect-four', 'Connect Four', 'connect-four-level', 'games'],
  ['tiles-2048', '2048', 'tiles-2048-score', 'games'],
  ['tetris', 'Tetris', 'tetris-score', 'games'],
  ...['bronze', 'silver', 'gold'].map(m => ['most-' + m, 'Most ' + m + ' medallions', 'medallions-' + m, 'music']),
];

export function defaultGemRules(from) {
  const rules = [];
  for (const [category, label, activity, group] of contests) {
    rules.push({
      id: 'gem-' + (category === 'tiles-2048' ? '2048' : category), label,
      kind: activity ? 'activity-contest' : 'ring-contest', match: activity ? { activity } : {},
      ...(activity === 'reflex-streak' && { requiresApproval: true }),
      award: { category, label, group }, effective: { from },
      tie: { silver: 'all', gems: 'split' }, reward: { silver: activity ? 0 : 5, gems: 1 },
    });
  }
  return rules;
}

export const gemSection = key => {
  if (key.startsWith('medallions-')) return 'Sheet music';
  if (key.endsWith('-level') || ['tiles-2048-score', 'tetris-score'].includes(key)) return 'Piano games';
  return 'Fitness';
};

const source = rule => rule.kind === 'ring-contest' ? 'rings' : rule.match.activity;
const applies = (rule, date) => (!rule.effective?.from || rule.effective.from <= date)
  && (!rule.effective?.to || rule.effective.to >= date);

export function gemRegistry(doc, date) {
  const templates = defaultGemRules(date);
  return templates.map(template => {
    const key = source(template);
    const matches = doc.rules.filter(r => ['ring-contest', 'activity-contest'].includes(r.kind)
      && source(r) === key && applies(r, date));
    const rule = matches.find(r => r.reward.gems) ?? matches[0];
    const locked = matches.length > 1 || (rule && (rule.effective?.to ||
      Object.values(doc.users ?? {}).some(user => user.rules?.[rule.id])))
      || doc.rules.some(r => r.effective?.from > date && ['ring-contest', 'activity-contest'].includes(r.kind) && source(r) === key);
    return { key, template, rule, enabled: Boolean(rule?.reward.gems), locked: Boolean(locked) };
  });
}

// Version only changed contests. Disabling the gem preserves any silver prize.
export function scheduleGems(doc, date, changes, policy) {
  if (!doc.awardsFrom || date < doc.awardsFrom) throw Error('Activate weekly awards first.');
  const to = new Date(Date.parse(date) - 86400000).toISOString().slice(0, 10);
  const rules = [...doc.rules];
  for (const { key, template, rule, enabled, locked } of gemRegistry(doc, date)) {
    if (!Object.hasOwn(changes, key) || enabled === changes[key]) continue;
    if (locked) throw Error('Review scheduled rules and learner overrides in Earning.');
    const base = rule ?? template;
    const pending = rule?.effective?.from === date;
    const next = {
      ...base, effective: { from: date },
      id: pending ? rule.id : template.id + '-' + date,
      award: { ...template.award, ...base.award },
      tie: { silver: typeof base.tie === 'string' ? base.tie : base.tie?.silver ?? 'all', gems: 'split' },
      reward: { ...base.reward, gems: changes[key] ? 1 : 0 },
    };
    // A disabled prize cannot carry approval. Restore the parent's last
    // enabled rule, including an explicit choice to allow unsigned scores.
    if (!changes[key]) delete next.requiresApproval;
    else {
      const prior = doc.rules.filter(r => r.kind === template.kind && source(r) === key
        && r.reward.gems && r.effective?.to < date)
        .sort((a, b) => b.effective.to.localeCompare(a.effective.to))[0];
      if ((prior ?? template).requiresApproval) next.requiresApproval = true;
      else delete next.requiresApproval;
    }
    const index = rules.indexOf(rule);
    if (rule) {
      rules[index] = pending ? next : { ...rule, effective: { ...rule.effective, to } };
    }
    // Keep contest priority stable across disabled weeks.
    if (!pending) rules.splice(rule ? index + 1 : rules.length, 0, next);
  }
  const patch = { rules, baseRevision: doc.revision };
  if (policy) {
    const entries = (doc.gemLimits ?? []).filter(x => x.from !== date);
    patch.gemLimits = [...entries, { ...policy, from: date }].sort((a, b) => a.from.localeCompare(b.from));
  }
  return patch;
}
