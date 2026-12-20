/**
 * The one level scale: integer 0–100 on a log curve with snapped steps.
 *
 *   gain = 0 if level = 0 else 10^(−(1 − level/100)·rangeDb/20)
 *
 * With the default 40 dB range and step 5, every press is 2 dB and the
 * quietest audible step is −38 dB. Levels are what people see; gains are
 * never shown. Trims are signed dB offsets of an asset against its channel.
 * Spec §5c, §5e.
 */

export const DEFAULT_RANGE_DB = 40;
export const DEFAULT_STEP = 5;
export const TRIM_MIN_DB = -60;
// +20 dB is 10x: the old fitness Boost's largest step (2x / 5x / 10x).
export const TRIM_MAX_DB = 20;

const clamp = (v, lo, hi) => Math.min(hi, Math.max(lo, v));

/** Gain (amplitude, 0..1) of a level on the curve. */
export function gainFromLevel(level, rangeDb = DEFAULT_RANGE_DB) {
  const l = Number(level);
  if (!Number.isFinite(l) || l <= 0) return 0;
  if (l >= 100) return 1;
  return 10 ** (-(1 - l / 100) * rangeDb / 20);
}

/** Decibels of a gain; −Infinity for silence. */
export function dbFromGain(gain) {
  const g = Number(gain);
  if (!Number.isFinite(g) || g <= 0) return -Infinity;
  return 20 * Math.log10(g);
}

/** Nearest grid level, clamped to 0..100. */
export function snapLevel(level, step = DEFAULT_STEP) {
  const l = Number(level);
  if (!Number.isFinite(l)) return 0;
  return clamp(Math.round(l / step) * step, 0, 100);
}

/** One press up (+1) or down (−1) from a level, snapped first. */
export function stepLevel(level, direction, step = DEFAULT_STEP) {
  const dir = direction > 0 ? 1 : -1;
  return clamp(snapLevel(level, step) + dir * step, 0, 100);
}

/**
 * Level for a loudness in dB: `100·(1 + dB/rangeDb)`, snapped and clamped.
 * An audible (finite) loudness never lands on 0: it floors at one step, so
 * a legacy level quieter than the range imports as the quietest step.
 */
export function levelFromDb(db, { rangeDb = DEFAULT_RANGE_DB, step = DEFAULT_STEP } = {}) {
  const d = Number(db);
  if (Number.isNaN(d) || d === -Infinity) return 0;
  const level = snapLevel(clamp(100 * (1 + d / rangeDb), 0, 100), step);
  return level < step ? step : level;
}

/** Level for a gain (see levelFromDb); 0 only for silence. */
export function levelFromGain(gain, opts = {}) {
  return levelFromDb(dbFromGain(gain), opts);
}

export function clampTrimDb(db) {
  const d = Number(db);
  if (!Number.isFinite(d)) return 0;
  return clamp(d, TRIM_MIN_DB, TRIM_MAX_DB);
}

/** Gain multiplier of a trim (clamped to the trim range). May exceed 1. */
export function gainFromTrimDb(db) {
  return 10 ** (clampTrimDb(db) / 20);
}
