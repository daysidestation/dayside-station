/**
 * Which moments a review shows on one load.
 *
 * The period is cut into 12 equal slices and at most one moment is shown per
 * slice. Three slices, chosen at random, are filled by a spread draw: a random
 * candidate, preferring a source not shown yet. The other nine take the
 * candidate the model ranked highest. With no ranks every slice is a spread
 * draw. Every function takes its random function as an argument.
 */
import { daysBetween, refKey } from "./reviewRules.mjs";

export const SELECTION = Object.freeze({ slices: 12, perSlice: 10, spreadSlices: 3, chunk: 20, timeoutMs: 5000 });

/** Up to `count` items of `items`, without repeats, in random order. */
export function sample(items, count, random) {
  const pool = [...items];
  const drawn = [];
  while (pool.length && drawn.length < count) {
    const index = Math.min(pool.length - 1, Math.floor(random() * pool.length));
    drawn.push(pool.splice(index, 1)[0]);
  }
  return drawn;
}

/** The slice (0 to 11) a date falls in, or -1 when it is outside the period. */
export function sliceIndex(date, period) {
  const total = daysBetween(period.start, period.end);
  const offset = daysBetween(period.start, date);
  if (total < 1 || offset < 0 || offset >= total) return -1;
  return Math.min(SELECTION.slices - 1, Math.floor((offset * SELECTION.slices) / total));
}

/** Twelve lists of candidates, one per slice. */
export function bySlice(candidates, period) {
  const slices = Array.from({ length: SELECTION.slices }, () => []);
  for (const candidate of candidates ?? []) {
    const index = sliceIndex(candidate.date, period);
    if (index >= 0) slices[index].push(candidate);
  }
  return slices;
}

/** The candidates to ask a model about: a random draw of up to 10 ranked ones per slice. */
export function rankedPool(slices, random) {
  return slices.flatMap((slice) => sample(slice.filter((candidate) => candidate.ranked), SELECTION.perSlice, random));
}

function spreadDraw(slice, shownSources, random) {
  const fresh = slice.filter((candidate) => !shownSources.has(candidate.source));
  return sample(fresh.length ? fresh : slice, 1, random)[0];
}

function topRanked(slice, ranks) {
  let best = null;
  let bestScore = -Infinity;
  for (const candidate of slice) {
    const score = ranks.get(refKey(candidate.ref));
    if (typeof score === 'number' && score > bestScore) {
      best = candidate;
      bestScore = score;
    }
  }
  return best;
}

/**
 * @param {Object} input
 * @param {Object[][]} input.slices - from bySlice
 * @param {Map<string, number>|null} input.ranks - refKey to probability, or null for a fallback load
 * @param {Set<string>} input.shownSources - sources the review has already shown; not changed
 * @param {() => number} input.random
 * @returns {Array<{ candidate: Object, pickedBy: 'model'|'spread' }>} in date order, at most 12
 */
export function pickMoments({ slices, ranks, shownSources, random }) {
  const filled = slices.map((_, index) => index).filter((index) => slices[index].length > 0);
  const spread = new Set(ranks ? sample(filled, SELECTION.spreadSlices, random) : filled);
  const seen = new Set(shownSources ?? []);
  const picked = [];
  for (const index of filled) {
    const slice = slices[index];
    const ranked = spread.has(index) ? null : topRanked(slice, ranks);
    const candidate = ranked ?? spreadDraw(slice, seen, random);
    seen.add(candidate.source);
    picked.push({ candidate, pickedBy: ranked ? 'model' : 'spread' });
  }
  return picked;
}
