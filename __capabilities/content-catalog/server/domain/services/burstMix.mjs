/**
 * Keep shots of one sequence apart in a slideshow.
 *
 * Phones take several near-identical pictures in a row. Played in capture order
 * they sit side by side; a plain shuffle still leaves some together. Shots taken
 * within BURST_GAP_MS of the one before are one burst, and a mix spreads every
 * burst evenly over its stretch of the show.
 */
import { avoidNeighbourRepeats } from './surroundSegments.mjs';

const BURST_GAP_MS = 15 * 60 * 1000;

/**
 * The period a date falls in. A season runs July to June, so one winter's
 * holidays stay together: early January belongs with the December before it.
 */
const PERIOD_OF = {
  month: date => date.slice(0, 7),
  year: date => date.slice(0, 4),
  season: date => String(Number(date.slice(0, 4)) - (date.slice(5, 7) < '07' ? 1 : 0)),
};

function burstsOf(items, dateOf) {
  const dated = items.map(item => ({ item, at: Date.parse(dateOf(item)) }))
    .sort((a, b) => (a.at || 0) - (b.at || 0));
  const bursts = [];
  let previous = NaN;
  for (const { item, at } of dated) {
    // An undated shot is a burst of its own.
    if (at - previous <= BURST_GAP_MS) bursts.at(-1).push(item);
    else bursts.push([item]);
    previous = at;
  }
  return bursts;
}

function mix(items, dateOf, random) {
  const burstOf = new Map();
  const placed = burstsOf(items, dateOf).flatMap((burst, id) => burst.map((item, k) => {
    burstOf.set(item, id);
    return { item, at: (k + random()) / burst.length };
  }));
  const spread = placed.sort((a, b) => a.at - b.at).map(({ item }) => item);
  return avoidNeighbourRepeats(spread, (a, b) => burstOf.get(a) === burstOf.get(b));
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
