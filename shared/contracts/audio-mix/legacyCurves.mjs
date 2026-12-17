/**
 * The screen framework's legacy master curves, kept only for migration.
 *
 * Before the audio mix a screen's master was a value in [0,1] shaped by its
 * own curve (`volume.rangeDb`, else `volume.curve`, else
 * `master ** curveExponent`) and scaled by `volume.outputCeiling`. The
 * importer CLI and the screen shim convert those to levels on the one
 * household curve with the same loudness. `volumeCurve` and `decibelGain` are
 * copies of the screen framework's pure functions, so neither side imports
 * the other's owner; the original goes when the shim does.
 */
import { levelFromGain } from './levels.mjs';

const clampUnit = (n) => Math.max(0, Math.min(1, n));

/** Piecewise-linear `{in, out}` control points, clamped at the ends. */
export function volumeCurve(master, curve) {
  const m = clampUnit(Number(master));
  if (!Array.isArray(curve) || curve.length === 0) return m;
  const pts = curve
    .map((p) => ({ in: Number(p.in), out: Number(p.out) }))
    .filter((p) => Number.isFinite(p.in) && Number.isFinite(p.out))
    .sort((a, b) => a.in - b.in);
  if (pts.length === 0) return m;
  if (m <= pts[0].in) return clampUnit(pts[0].out);
  const last = pts[pts.length - 1];
  if (m >= last.in) return clampUnit(last.out);
  for (let i = 0; i < pts.length - 1; i++) {
    const a = pts[i];
    const b = pts[i + 1];
    if (m >= a.in && m <= b.in) {
      const span = b.in - a.in;
      const t = span === 0 ? 0 : (m - a.in) / span;
      return clampUnit(a.out + t * (b.out - a.out));
    }
  }
  return clampUnit(last.out);
}

/** A decibel dial: gain = 10^(−(1 − master)·rangeDb/20); linear without a range. */
export function decibelGain(master, rangeDb) {
  const n = Number(master);
  const m = Number.isFinite(n) ? clampUnit(n) : 0;
  const range = Number(rangeDb);
  if (m <= 0) return 0;
  if (!Number.isFinite(range) || range <= 0) return m;
  return clampUnit(10 ** (-(1 - m) * range / 20));
}

/** A legacy master shaped by a screen's own `volume:` settings (no ceiling). */
export function legacyShapedGain(master, volumeConfig = {}) {
  const v = volumeConfig ?? {};
  const m = clampUnit(Number(master));
  if (Number(v.rangeDb) > 0) return decibelGain(m, v.rangeDb);
  if (Array.isArray(v.curve) && v.curve.length) return volumeCurve(m, v.curve);
  const exp = Number(v.curveExponent);
  return m ** (Number.isFinite(exp) && exp > 0 ? exp : 1);
}

const LEGACY_DEFAULT_MASTER = 0.5;

/**
 * A browser's stored `screen-volume-<id>` value (or a screen's
 * `defaultMaster`) as a level with the same loudness. Audible values never
 * import as 0 (levelFromGain floors them at one step); a stored 0 stays 0.
 * A `fixed` screen is master 100 (its loudness lives in the Output layer).
 * @param {{master?: number, muted?: boolean}|null} stored
 * @param {object} [volumeConfig] the screen's legacy `volume:` block
 * @returns {{level: number, muted: boolean}}
 */
export function legacyMasterLevel(stored, volumeConfig = {}) {
  const v = volumeConfig ?? {};
  if (v.fixed) return { level: 100, muted: false };
  const raw = Number(stored?.master);
  const master = Number.isFinite(raw) ? clampUnit(raw) : LEGACY_DEFAULT_MASTER;
  const ceilingRaw = Number(v.outputCeiling);
  const ceiling = Number.isFinite(ceilingRaw) ? clampUnit(ceilingRaw) : 1;
  return { level: levelFromGain(legacyShapedGain(master, v) * ceiling), muted: Boolean(stored?.muted) };
}
