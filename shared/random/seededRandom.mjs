/** Chance that anybody can repeat: the same seed gives the same numbers on every machine. */

/** FNV-1a: a stable 32-bit hash of the seed text. */
function hash(text) {
  let h = 0x811c9dc5;
  for (let i = 0; i < text.length; i += 1) {
    h ^= text.charCodeAt(i);
    h = Math.imul(h, 0x01000193);
  }
  return h >>> 0;
}

/** mulberry32: a small seeded generator; the same seed gives the same sequence. */
export function seededRandom(seedText) {
  let a = hash(String(seedText ?? ''));
  return () => {
    a = (a + 0x6d2b79f5) >>> 0;
    let t = a;
    t = Math.imul(t ^ (t >>> 15), t | 1);
    t ^= t + Math.imul(t ^ (t >>> 7), t | 61);
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

/**
 * The titles in the order of one turn. Each has its own place in it, by its id, so
 * one that comes or goes during the turn moves no other.
 * @param {Array<{id: string}>} titles
 * @param {string} seed - names the list and the turn
 */
export function inTurn(titles, seed) {
  return titles
    .map((title) => ({ title, place: seededRandom(`${seed}|${title.id}`)() }))
    .sort((a, b) => a.place - b.place || (a.title.id < b.title.id ? -1 : 1))
    .map(({ title }) => title);
}
