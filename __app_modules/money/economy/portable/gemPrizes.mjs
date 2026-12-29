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
export function validDraw(d) {
  const map = v => v && typeof v === 'object' && !Array.isArray(v);
  const known = name => Object.hasOwn(defaultDraw.gold, name);
  return typeof d?.rotate === 'boolean' && validGold(d.pearlGold)
    && map(d.gold) && stones.every(s => validGold(d.gold[s.name]))
    && Object.keys(d.gold).every(known)
    && Array.isArray(d.cycle) && d.cycle.length > 0
    && d.cycle.every(n => known(n) && n !== 'Diamond')
    && map(d.weights) && Object.entries(d.weights).every(([id, weights]) =>
      /^(ring-contest|activity-contest:[a-z0-9-]+)$/.test(id) && map(weights)
      && Object.entries(weights).every(([name, w]) => known(name) && validGold(w)));
}

// Draw without replacement. Resolve Diamond first so its weights apply
// across the full field. Each remaining contest receives exactly one stone.
export function gemPrizes(week, ids, draw = defaultDraw) {
  const keys = [...new Set(ids)].sort();
  const prizes = new Map();
  const seed = draw.rotate ? Math.floor(Date.parse(week) / 86400000) : 1;
  let state = seed;
  function random() {
    state = (Math.imul(state, 1664525) + 1013904223) >>> 0;
    return state / 4294967296;
  }
  // Discard initial draws to avoid similar first picks on adjacent Mondays.
  for (let i = 0; i < 4; i++) random();
  while (keys.length) {
    const name = prizes.size ? draw.cycle[(prizes.size - 1) % draw.cycle.length] : 'Diamond';
    const weights = keys.map(id => draw.weights[id]?.[name] ?? 1);
    let ticket = random() * weights.reduce((a, b) => a + b, 0);
    const index = weights.findIndex(w => (ticket -= w) < 0);
    const [id] = keys.splice(index, 1);
    prizes.set(id, { ...stones.find(s => s.name === name), gold: draw.gold[name] });
  }
  return prizes;
}
