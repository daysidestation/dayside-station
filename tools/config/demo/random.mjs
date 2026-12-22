/** Small repeatable helpers shared by the demo household's writers. */
function hashSeed(value) {
  let hash = 2166136261;
  for (const char of value) hash = Math.imul(hash ^ char.charCodeAt(0), 16777619);
  return hash >>> 0;
}

export function makeRandom(seed) {
  let state = hashSeed(seed) || 1;
  return () => {
    state += 0x6D2B79F5;
    let value = Math.imul(state ^ (state >>> 15), state | 1);
    value ^= value + Math.imul(value ^ (value >>> 7), value | 61);
    return ((value ^ (value >>> 14)) >>> 0) / 4294967296;
  };
}

export const pick = (random, choices) => choices[Math.floor(random() * choices.length)];
export const between = (random, low, high) => low + random() * (high - low);

/** Whole-day arithmetic on YYYY-MM-DD dates. */
export function shiftDate(date, days) {
  const next = new Date(date + 'T00:00:00.000Z');
  next.setUTCDate(next.getUTCDate() + days);
  return next.toISOString().slice(0, 10);
}
