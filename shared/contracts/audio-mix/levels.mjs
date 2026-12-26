/**
 * The one level scale: integer 0–100 with snapped steps, on the household's
 * curve. Two curves:
 *
 *   db (logarithmic, the default):  gain = 10^(−(1 − level/100)·rangeDb/20)
 *   linear:                         gain = level/100
 *
 * Level 0 is silent on both. On `db` with the default 40 dB range and step 5,
 * every press is 2 dB and the quietest audible step is −38 dB: equal presses
 * sound like equal changes. On `linear` the top half of the dial is only 6 dB
 * and the bottom steps are far apart. Levels are what people see; gains are
 * never shown. Trims are signed dB offsets of an asset against its channel.
 * Spec §5c, §5e.
 */

export const DEFAULT_RANGE_DB = 40;
export const DEFAULT_STEP = 5;
export const TRIM_MIN_DB = -60;
// +20 dB is 10x: the old fitness Boost's largest step (2x / 5x / 10x).
export const TRIM_MAX_DB = 20;

export const CURVE_KINDS = Object.freeze(['db', 'linear']);
export const DEFAULT_CURVE_KIND = 'db';

const clamp = (v, lo, hi) => Math.min(hi, Math.max(lo, v));

/** The curve kind a config value names: `log` and `logarithmic` mean `db`; anything unknown is the default. */
export function curveKindOf(value) {
  const v = typeof value === 'string' ? value.trim().toLowerCase() : '';
  if (v === 'log' || v === 'logarithmic') return 'db';
  return CURVE_KINDS.includes(v) ? v : DEFAULT_CURVE_KIND;
}

/**
 * A curve as the functions here take it: `{kind, rangeDb}`. A bare number is
 * a `db` curve of that range (how callers named it before there were two).
 */
export function curveOf(curve) {
  if (typeof curve === 'number') return { kind: 'db', rangeDb: curve > 0 ? curve : DEFAULT_RANGE_DB };
  const r = Number(curve?.rangeDb);
  return { kind: curveKindOf(curve?.kind), rangeDb: Number.isFinite(r) && r > 0 ? r : DEFAULT_RANGE_DB };
}

/** dB of a level on a curve (0 at 100; −Infinity at 0). */
export function dbFromLevel(level, curve = DEFAULT_RANGE_DB) {
  const l = clamp(Number(level) || 0, 0, 100);
  if (l <= 0) return -Infinity;
  const c = curveOf(curve);
  return c.kind === 'linear' ? 20 * Math.log10(l / 100) : -(1 - l / 100) * c.rangeDb;
}

/** The level (not snapped, may leave 0..100) that sits at `db` on a curve. */
export function levelAtDb(db, curve = DEFAULT_RANGE_DB) {
  const c = curveOf(curve);
  return c.kind === 'linear' ? 100 * 10 ** (Number(db) / 20) : 100 * (1 + Number(db) / c.rangeDb);
}

/** Gain (amplitude, 0..1) of a level on a curve (a number is a `db` range). */
export function gainFromLevel(level, curve = DEFAULT_RANGE_DB) {
  const l = Number(level);
  if (!Number.isFinite(l) || l <= 0) return 0;
  if (l >= 100) return 1;
  const c = curveOf(curve);
  return c.kind === 'linear' ? l / 100 : 10 ** (-(1 - l / 100) * c.rangeDb / 20);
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
