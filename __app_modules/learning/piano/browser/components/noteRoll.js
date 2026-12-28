/**
 * Where a note of this age is on a roll that keeps `capMs` of playing: 0 at the keyboard, 1 at the far edge.
 * Time is on a log scale. Up to about KNEE_MS it passes evenly, then ever more slowly, so old notes draw together
 * and none leaves before the cap.
 */
export const KNEE_MS = 8000;
export const rollPlace = (ageMs, capMs) => Math.min(1, Math.log1p(Math.max(0, ageMs) / KNEE_MS) / Math.log1p(capMs / KNEE_MS));

const FADE_FROM = 0.92;

/** One note as drawn: `from` is its end nearest the keyboard. Null once all of it is past the cap. */
export function rollNote({ startTime, endTime }, now, capMs) {
  const from = endTime ? rollPlace(now - endTime, capMs) : 0;
  if (from >= 1) return null;
  const to = rollPlace(now - startTime, capMs);
  // It goes out over the last stretch, so nothing vanishes at once.
  return { from, to, alpha: from <= FADE_FROM ? 1 : (1 - from) / (1 - FADE_FROM) };
}

/** The whole keyboard. A view is the part of its width that is shown, as fractions. */
export const WHOLE = Object.freeze({ from: 0, to: 1 });
/** Notes this recent say where the playing is; with none for so long, the view goes back to all that is on the roll. */
export const RECENT_MS = 10_000;
const CLOSEST = 21 / 52; // three octaves of the white keys
const MARGIN = 2.5 / 52;

/** The view that holds `lanes` (each `{ x, width }`, fractions of the keyboard): a margin at both sides, never too close. */
export function viewOf(lanes) {
  if (!lanes.length) return WHOLE;
  let from = Math.min(...lanes.map(({ x, width }) => x - width / 2)) - MARGIN;
  let to = Math.max(...lanes.map(({ x, width }) => x + width / 2)) + MARGIN;
  const short = CLOSEST - (to - from);
  if (short > 0) { from -= short / 2; to += short / 2; }
  // At an end of the keyboard it moves inward and keeps its size.
  if (from < 0) { to -= from; from = 0; }
  if (to > 1) { from -= to - 1; to = 1; }
  return { from: Math.max(0, from), to: Math.min(1, to) };
}

const WIDEN_MS = 220;
const NARROW_MS = 2500;

/** One step of `ms` toward `target`. An edge moves out fast, so a new note is not out of sight, and in slowly. */
export function easeView(view, target, ms) {
  const step = (is, goal, out) => {
    const next = is + (goal - is) * (1 - Math.exp(-ms / (out ? WIDEN_MS : NARROW_MS)));
    return Math.abs(goal - next) < 0.0005 ? goal : next;
  };
  return { from: step(view.from, target.from, target.from < view.from), to: step(view.to, target.to, target.to > view.to) };
}
