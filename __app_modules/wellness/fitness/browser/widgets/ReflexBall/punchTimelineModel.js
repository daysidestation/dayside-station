// The punch timeline's geometry: a round's marks (shared/reflexBall.mjs) as
// dots on a line, in percent of its width. Pure.

/** The live line starts this long and steps up as the round outgrows it, so the dots hold still in between. */
const LIVE_SPANS_MS = Object.freeze([30_000, 60_000, 90_000, 120_000, 180_000, 240_000, 360_000, 480_000, 600_000]);
/** The ball's raw force at the smallest and the largest dot (most punches are 280-700, the hardest about 1040). */
const FORCE_MIN = 200;
const FORCE_MAX = 1000;
/** Dot diameters, in the screen's `--u`, on a line of the first span or shorter. */
const DOT_MIN = 1.8;
const DOT_MAX = 6;
/** How far dots shrink on a long round, so they stay apart. */
const MIN_DENSITY = 0.4;
/** Streaks take these colors in turn, so neighbors always differ. Red is for misses only. */
export const STREAK_TONES = 4;

const clamp = (x, lo, hi) => Math.min(hi, Math.max(lo, x));

/** The live line's length once `elapsedMs` has passed. */
export function liveSpan(elapsedMs) {
  return LIVE_SPANS_MS.find((ms) => elapsedMs <= ms) ?? Math.ceil(elapsedMs / 300_000) * 300_000;
}

/** A dot's diameter for a punch of `force`, on a line `spanMs` long. */
export function dotSize(force, spanMs) {
  const share = clamp((force - FORCE_MIN) / (FORCE_MAX - FORCE_MIN), 0, 1);
  const density = clamp(Math.sqrt(LIVE_SPANS_MS[0] / spanMs), MIN_DENSITY, 1);
  return Math.round((DOT_MIN + share * (DOT_MAX - DOT_MIN)) * density * 100) / 100;
}

/**
 * `{ dots, misses, best }` for a round's marks on a line `spanMs` long from
 * the first punch.
 * - A dot is one punch. A hit whose frame the radio lost is a `lost` dot: the
 *   ball counted it, but when and how hard is unknown, so they are spread
 *   evenly over the gap. Inside a streak it takes the streak's color; across
 *   a break it belongs to neither (tone null).
 * - A miss sits in the middle of the gap that broke the streak.
 * - `best` spans the longest streak (the first of equals), from two hits up.
 */
export function timelineView(marks, spanMs) {
  const empty = { dots: [], misses: [], best: null };
  if (!marks?.length || !(spanMs > 0)) return empty;
  const start = marks[0].at;
  const left = (at) => Math.round(clamp((at - start) / spanMs, 0, 1) * 10_000) / 100;
  const dots = [];
  const misses = [];
  const streaks = new Map();
  marks.forEach((mark, i) => {
    const prev = marks[i - 1];
    const same = prev?.streak === mark.streak;
    const tone = (mark.streak - 1) % STREAK_TONES;
    if (prev && !same) misses.push({ key: `miss-${i}`, left: left(prev.at + (mark.at - prev.at) / (2 * (mark.unseen + 1))) });
    for (let n = 1; prev && n <= mark.unseen; n += 1) {
      dots.push({ key: `${i}-${n}`, left: left(prev.at + ((mark.at - prev.at) * n) / (mark.unseen + 1)), size: dotSize(FORCE_MIN, spanMs), tone: same ? tone : null, lost: true });
    }
    dots.push({ key: String(i), left: left(mark.at), size: dotSize(mark.force, spanMs), tone, lost: false });
    const run = streaks.get(mark.streak) || { count: 0, from: mark.at };
    streaks.set(mark.streak, { count: run.count + 1 + (same ? mark.unseen : 0), from: run.from, to: mark.at, tone });
  });
  let top = null;
  for (const run of streaks.values()) if (run.count > (top?.count ?? 1)) top = run;
  return { dots, misses, best: top ? { left: left(top.from), right: left(top.to), count: top.count, tone: top.tone } : null };
}
