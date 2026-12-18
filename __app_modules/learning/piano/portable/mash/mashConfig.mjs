/**
 * parseMashConfig — the `mashing:` block of piano/config.yml, validated.
 * Missing, malformed or disabled = null (off). Numbers below a floor are raised
 * to it (reported in `issues`), so a typo can never make ordinary chords trip
 * the detector. A learner's entry under `learners:` may switch it off or
 * override `detect`, `escalation` and `on`.
 */
import { MASH_DEFAULTS } from './mashDetector.mjs';

export const MASH_FLOORS = Object.freeze({
  clusterKeys: 3, clusterWithinMs: 30, notesPerSecond: 5, windowMs: 500, rearmMs: 1000,
  escalationMinutes: 1, muteSeconds: 1, muteMaxSeconds: 120, cooldownMinutes: 1,
});

const isObj = (v) => v && typeof v === 'object' && !Array.isArray(v);

function num(value, fallback, floor, path, issues, ceil = Infinity) {
  if (value === undefined || value === null) return fallback;
  if (typeof value !== 'number' || !Number.isFinite(value)) { issues.push(`${path}: not a number, using ${fallback}`); return fallback; }
  if (value < floor) { issues.push(`${path}: ${value} below floor, using ${floor}`); return floor; }
  if (value > ceil) { issues.push(`${path}: ${value} above ceiling, using ${ceil}`); return ceil; }
  return value;
}

function parseActions(list, issues) {
  if (list === undefined || list === null) return [{ do: 'log', after: 1 }];
  if (!Array.isArray(list)) { issues.push('on: not a list, using log only'); return [{ do: 'log', after: 1 }]; }
  const out = [];
  list.forEach((raw, i) => {
    if (!isObj(raw) || typeof raw.do !== 'string' || !raw.do) { issues.push(`on[${i}]: needs a "do", skipped`); return; }
    const a = { ...raw, do: raw.do, after: 1 };
    a.after = Math.floor(num(raw.after, 1, 1, `on[${i}].after`, issues));
    if (raw.do === 'mute') a.seconds = num(raw.seconds, 15, MASH_FLOORS.muteSeconds, `on[${i}].seconds`, issues, MASH_FLOORS.muteMaxSeconds);
    if (raw.do === 'notify') a.cooldownMinutes = num(raw.cooldownMinutes, 30, MASH_FLOORS.cooldownMinutes, `on[${i}].cooldownMinutes`, issues);
    if (raw.do === 'toast') a.message = typeof raw.message === 'string' && raw.message.trim() ? raw.message.trim().slice(0, 140) : 'Gentle hands on the piano, please.';
    out.push(a);
  });
  return out;
}

/**
 * @param {object|null} raw      the `mashing` block as served
 * @param {{learnerId?: string}} [ctx]
 * @returns {{detect, escalation, on, issues}|null}
 */
export function parseMashConfig(raw, { learnerId = null } = {}) {
  if (!isObj(raw) || raw.enabled !== true) return null;
  const issues = [];
  const override = learnerId != null && isObj(raw.learners) ? raw.learners[String(learnerId)] : null;
  if (isObj(override) && override.enabled === false) return null;
  const pick = (key) => (isObj(override) && override[key] !== undefined ? { ...(isObj(raw[key]) ? raw[key] : {}), ...(isObj(override[key]) ? override[key] : {}) } : raw[key]);
  const detect = pick('detect') ?? {};
  const d = isObj(detect) ? detect : {};
  const D = MASH_DEFAULTS;
  const cfg = {
    detect: {
      cluster: {
        keys: Math.floor(num(d.cluster?.keys, D.cluster.keys, MASH_FLOORS.clusterKeys, 'detect.cluster.keys', issues)),
        withinMs: num(d.cluster?.withinMs, D.cluster.withinMs, MASH_FLOORS.clusterWithinMs, 'detect.cluster.withinMs', issues),
      },
      rate: {
        notesPerSecond: num(d.rate?.notesPerSecond, D.rate.notesPerSecond, MASH_FLOORS.notesPerSecond, 'detect.rate.notesPerSecond', issues),
        windowMs: num(d.rate?.windowMs, D.rate.windowMs, MASH_FLOORS.windowMs, 'detect.rate.windowMs', issues),
      },
      rearmMs: num(d.rearmMs, D.rearmMs, MASH_FLOORS.rearmMs, 'detect.rearmMs', issues),
    },
    escalation: { windowMinutes: num(pick('escalation')?.windowMinutes, D.escalation.windowMinutes, MASH_FLOORS.escalationMinutes, 'escalation.windowMinutes', issues) },
    on: parseActions(isObj(override) && override.on !== undefined ? override.on : raw.on, issues),
    issues,
  };
  return cfg;
}

export default parseMashConfig;
