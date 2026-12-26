/**
 * The loudness of what is playing, as one level on the household curve, and
 * how a control moves it (spec: 2026-12-18 in-player volume controls content).
 *
 *   effective dB = channel dB + clamp(fixed trim + content trim)
 *
 * where the fixed trim is everything the control does not move (the asset's
 * declared trim, a binding's own trim) and the content trim is the one the
 * control writes. Master is not part of it: it is the screen's own dial.
 *
 * A move asks for a target level. The content trim takes it first; when the
 * trim would pass its range the channel moves too, snapped toward the target
 * (up never lands quieter, down never louder), and the trim fills the rest.
 * So every press up is louder until the channel is at 100 and the trim at
 * its maximum: never a dead control.
 */
import { DEFAULT_RANGE_DB, DEFAULT_STEP, TRIM_MIN_DB, TRIM_MAX_DB, clampTrimDb, dbFromLevel, levelAtDb } from './levels.mjs';

const clamp = (v, lo, hi) => Math.min(hi, Math.max(lo, v));
const num = (v, d = 0) => (Number.isFinite(Number(v)) ? Number(v) : d);
const round1 = (v) => Math.round(v * 10) / 10;

// `rangeDb` here is a curve: a number (a `db` range) or `{kind, rangeDb}` (levels.mjs curveOf).
const channelDb = (level, rangeDb) => dbFromLevel(level, rangeDb);

/**
 * The effective level (0..100, not snapped) of a source: 0 when its channel
 * is muted or at 0; otherwise the level at that dB on the curve, clamped, and never below
 * a hair above 0 while audible (`audible: true` tells a quiet one from off).
 */
export function effectiveContentLevel({ channelLevel, muted = false, fixedTrimDb = 0, contentTrimDb = 0, rangeDb = DEFAULT_RANGE_DB }) {
  const level = num(channelLevel);
  if (muted || level <= 0) return { level: 0, db: -Infinity, audible: false };
  const db = channelDb(level, rangeDb) + clampTrimDb(num(fixedTrimDb) + clampTrimDb(num(contentTrimDb)));
  return { level: clamp(levelAtDb(db, rangeDb), 0, 100), db, audible: true };
}

/**
 * The content trim range that keeps the summed trim inside the trim range
 * too (the gain equation clamps the sum).
 */
function trimBounds(fixedTrimDb) {
  return { lo: Math.max(TRIM_MIN_DB, TRIM_MIN_DB - fixedTrimDb), hi: Math.min(TRIM_MAX_DB, TRIM_MAX_DB - fixedTrimDb) };
}

/**
 * Plan a move of the effective level to `target` (1..100).
 * @returns {{contentTrimDb: number, channelLevel: number}} the trim to write (0.1 dB) and the channel level (on the step grid)
 */
export function planContentLevel({ target, channelLevel, fixedTrimDb = 0, rangeDb = DEFAULT_RANGE_DB, step = DEFAULT_STEP }) {
  const fixed = num(fixedTrimDb);
  const want = channelDb(clamp(num(target), 0, 100), rangeDb);
  const { lo, hi } = trimBounds(fixed);
  let level = clamp(num(channelLevel), 0, 100);
  // A muted or zeroed channel has nothing to trim against: start it at one step.
  if (level <= 0) level = step;
  let trim = want - channelDb(level, rangeDb) - fixed;
  if (trim > hi) {
    const needed = levelAtDb(want - fixed - hi, rangeDb);
    level = clamp(Math.ceil(needed / step - 1e-9) * step, step, 100);
  } else if (trim < lo) {
    const needed = levelAtDb(want - fixed - lo, rangeDb);
    level = clamp(Math.floor(needed / step + 1e-9) * step, step, 100);
  }
  trim = clamp(want - channelDb(level, rangeDb) - fixed, lo, hi);
  return { contentTrimDb: round1(trim) || 0, channelLevel: level };
}

/**
 * Which content trim a control writes for a source: the one in effect when
 * it is more specific than the source's own trim selector (an episode's trim
 * over its show's — writing the show's would change nothing), else the
 * source's trim selector. Null when the source names none.
 */
export function contentTrimTarget(contentTrims, contentSelectors = [], trimSelector = null) {
  if (!trimSelector) return null;
  const trims = contentTrims && typeof contentTrims === 'object' ? contentTrims : {};
  const at = contentSelectors.indexOf(trimSelector);
  for (let i = 0; i < contentSelectors.length; i += 1) {
    const sel = contentSelectors[i];
    if (!Object.prototype.hasOwnProperty.call(trims, sel) || !Number.isFinite(Number(trims[sel]))) continue;
    if (at < 0 || i < at) return sel;
    break;
  }
  return trimSelector;
}

export { TRIM_MIN_DB, TRIM_MAX_DB };
