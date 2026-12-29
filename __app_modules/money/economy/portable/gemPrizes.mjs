// One Diamond, then apportion the remaining stones. This version is kept
// stable so a week can be reconstructed before its results are recorded.
export const stones = [
  { name: 'Diamond', color: '#19dff5', gold: 6 },
  { name: 'Ruby', color: '#ee183e', gold: 5 },
  { name: 'Sapphire', color: '#214bdf', gold: 4 },
  { name: 'Emerald', color: '#17be6c', gold: 3 },
  { name: 'Amethyst', color: '#9b43dc', gold: 2 },
  { name: 'Amber', color: '#ffcc12', gold: 1 },
];

export const defaultDraw = {
  rotate: true,
  pearlGold: 1,
  gold: Object.fromEntries(stones.map(s => [s.name, s.gold])),
  cycle: ['Amber', 'Amethyst', 'Emerald', 'Sapphire', 'Ruby', 'Amber',
    'Amethyst', 'Emerald', 'Amber', 'Sapphire', 'Amethyst', 'Amber'],
  weights: {},
};

export const validGold = n => Number.isSafeInteger(n) && n > 0 && n <= 1000000;
const contestId = id => typeof id === 'string' && /^(ring-contest|activity-contest:[a-z0-9-]+)$/.test(id);

export function validDraw(d) {
  const map = v => v && typeof v === 'object' && !Array.isArray(v);
  const known = name => Object.hasOwn(defaultDraw.gold, name);
  return typeof d?.rotate === 'boolean' && validGold(d.pearlGold)
    && map(d.gold) && stones.every(s => validGold(d.gold[s.name]))
    && Object.keys(d.gold).every(known)
    && Array.isArray(d.cycle) && d.cycle.length > 0
    && d.cycle.every(n => known(n) && n !== 'Diamond')
    && (d.slots === undefined || (Number.isSafeInteger(d.slots) && d.slots >= 0))
    && (d.activityWeights === undefined || (map(d.activityWeights) &&
      Object.entries(d.activityWeights).every(([id, w]) => contestId(id) && (w === 0 || validGold(w)))))
    && (d.guaranteed === undefined || (Array.isArray(d.guaranteed)
      && d.guaranteed.length <= (d.slots ?? Infinity)
      && new Set(d.guaranteed).size === d.guaranteed.length
      && d.guaranteed.every(id => contestId(id) && d.activityWeights?.[id] !== 0)))
    && map(d.weights) && Object.entries(d.weights).every(([id, weights]) =>
      contestId(id) && map(weights)
      && Object.entries(weights).every(([name, w]) => known(name) && validGold(w)));
}

export function drawSeed(week, draw) {
  return draw.rotate ? Math.floor(Date.parse(week) / 86400000) : 1;
}

export function seededRandom(seed, salt = 0) {
  let state = typeof seed === 'string'
    ? [...seed].reduce((n, char) => Math.imul(n, 31) + char.codePointAt(0), 0)
    : seed;
  state ^= salt;
  function random() {
    state = (Math.imul(state, 1664525) + 1013904223) >>> 0;
    return state / 4294967296;
  }
  // Discard initial draws to avoid similar first picks on adjacent Mondays.
  for (let i = 0; i < 4; i++) random();
  return random;
}

export function weightedIndex(weights, random) {
  let ticket = random() * weights.reduce((a, b) => a + b, 0);
  return weights.findIndex(w => (ticket -= w) < 0);
}

// Resolve Diamond first across the selected field, using a separate random stream.
export function gemPrizes(week, ids, draw = defaultDraw, seed = drawSeed(week, draw)) {
  const keys = [...new Set(ids)].sort();
  const prizes = new Map();
  const random = seededRandom(seed);
  while (keys.length) {
    const name = prizes.size ? draw.cycle[(prizes.size - 1) % draw.cycle.length] : 'Diamond';
    const weights = keys.map(id => draw.weights[id]?.[name] ?? 1);
    const index = weightedIndex(weights, random);
    const [id] = keys.splice(index, 1);
    prizes.set(id, { ...stones.find(s => s.name === name), gold: draw.gold[name] });
  }
  return prizes;
}
