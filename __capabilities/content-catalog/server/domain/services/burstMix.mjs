/**
 * Keep shots of one sequence apart in a slideshow.
 *
 * Phones take several near-identical pictures in a row. Played in capture order
 * they sit side by side; a plain shuffle still leaves some together. Shots taken
 * within BURST_GAP_MS of the one before are one burst, and a mix spreads every
 * burst evenly over its stretch of the show.
 *
 * Shots within OUTING_GAP_MS are one outing: the same room and clothes, or the same
 * minute on two cameras whose clocks differ by a time zone. Neighbours from one
 * outing are avoided too, but a burst matters more when both cannot be.
 */
import { avoidNeighbourRepeats } from './surroundSegments.mjs';

const BURST_GAP_MS = 15 * 60 * 1000;
const OUTING_GAP_MS = 4 * 60 * 60 * 1000;

/**
 * The period a date falls in. A season runs July to June, so one winter's
 * holidays stay together: early January belongs with the December before it.
 */
const PERIOD_OF = {
  month: date => date.slice(0, 7),
  year: date => date.slice(0, 4),
  season: date => String(Number(date.slice(0, 4)) - (date.slice(5, 7) < '07' ? 1 : 0)),
};

function groupsOf(items, dateOf, gapMs) {
  const dated = items.map(item => ({ item, at: Date.parse(dateOf(item)) }))
    .sort((a, b) => (a.at || 0) - (b.at || 0));
  const bursts = [];
  let previous = NaN;
  for (const { item, at } of dated) {
    // An undated shot is a burst of its own.
    if (at - previous <= gapMs) bursts.at(-1).push(item);
    else bursts.push([item]);
    previous = at;
  }
  return bursts;
}

/** Swap items while that leaves fewer bad neighbours. */
function separate(list, cost) {
  const at = i => (i > 0 && i < list.length ? cost(list[i - 1], list[i]) : 0);
  // Every distinct pair of neighbours a swap of i and j touches.
  const around = (i, j) => [...new Set([i, i + 1, j, j + 1])].reduce((sum, k) => sum + at(k), 0);
  const swap = (i, j) => { [list[i], list[j]] = [list[j], list[i]]; };
  for (let improved = true; improved;) {
    improved = false;
    for (let i = 1; i < list.length; i += 1) {
      if (!at(i)) continue;
      let best = { gain: 0, j: -1 };
      for (let j = 0; j < list.length; j += 1) {
        if (j === i) continue;
        const before = around(i, j);
        swap(i, j);
        const gain = before - around(i, j);
        swap(i, j);
        if (gain > best.gain) best = { gain, j };
      }
      // Each swap lowers the total, so this ends.
      if (best.j !== -1) { swap(i, best.j); improved = true; }
    }
  }
  return list;
}

function mix(items, dateOf, random) {
  const groupIds = gapMs => new Map(groupsOf(items, dateOf, gapMs).flatMap((group, id) => group.map(item => [item, id])));
  const burst = groupIds(BURST_GAP_MS);
  const outing = groupIds(OUTING_GAP_MS);
  const spread = groupsOf(items, dateOf, BURST_GAP_MS)
    .flatMap(group => group.map((item, k) => ({ item, at: (k + random()) / group.length })))
    .sort((a, b) => a.at - b.at)
    .map(({ item }) => item);
  const cost = (a, b) => (burst.get(a) === burst.get(b) ? 10 : Number(outing.get(a) === outing.get(b)));
  const total = list => list.reduce((sum, item, i) => sum + (i ? cost(list[i - 1], item) : 0), 0);
  // Keeping outings apart may be impossible where keeping bursts apart is not: try both.
  const [byOuting, byBurst] = [outing, burst].map(ids => separate(
    avoidNeighbourRepeats(spread, (a, b) => ids.get(a) === ids.get(b)), cost));
  return total(byOuting) <= total(byBurst) ? byOuting : byBurst;
}

/**
 * @param {Object[]} items - Already in show order
 * @param {Object} options
 * @param {(item: Object) => string} options.dateOf - Capture time, ISO text
 * @param {'month'|'year'|'season'} [options.within] - Shuffle inside each period and keep
 *   the periods in order; absent, the whole list is one mix
 * @param {() => number} options.random - Uniform [0, 1)
 * @returns {Object[]}
 */
export function mixBursts(items, { dateOf, within, random }) {
  const periodOf = PERIOD_OF[within];
  if (!periodOf) return mix(items, dateOf, random);
  const periods = new Map();
  for (const item of items) {
    const key = periodOf(dateOf(item));
    if (!periods.has(key)) periods.set(key, []);
    periods.get(key).push(item);
  }
  return [...periods.values()].flatMap(group => mix(group, dateOf, random));
}
