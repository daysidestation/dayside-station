/**
 * MixPolicy — the effective settings of one screen's mix:
 *
 *   household code defaults → household `audio/mix.yml` → the device's
 *   `mix:` block in devices.yml
 *
 * The code defaults govern until the household writes `audio/mix.yml`.
 * Existing devices get importer-proposed `mix.defaults` that reproduce
 * today's loudness (planning ruling 1). `phoneVolume` is `output` when the
 * device has an Output `volume:` provider (hardware is the real volume),
 * else `master` (spec §5h, decision 12).
 */
import { MIX_CHANNELS, isMixChannel, DEFAULT_CHANNEL_LEVELS } from '#shared/contracts/audio-mix/channels.mjs';
import { DEFAULT_RANGE_DB, DEFAULT_STEP, curveKindOf, snapLevel } from '#shared/contracts/audio-mix/levels.mjs';

/** The household code defaults: the shared contract's, so server and browser seed alike. */
export const CODE_DEFAULTS = DEFAULT_CHANNEL_LEVELS;

const isObj = (v) => v !== null && typeof v === 'object' && !Array.isArray(v);
const isLevel = (v) => typeof v === 'number' && Number.isFinite(v) && v >= 0 && v <= 100;

function validStep(v) {
  return Number.isInteger(v) && v >= 1 && v <= 50 && 100 % v === 0 ? v : DEFAULT_STEP;
}

function validRange(v) {
  return typeof v === 'number' && Number.isFinite(v) && v > 0 && v <= 120 ? v : DEFAULT_RANGE_DB;
}

/** Overlay one config `defaults:` map (levels, or `{level, muted}`) onto `into`. */
function overlay(into, defaults, step) {
  if (!isObj(defaults)) return;
  for (const [channel, raw] of Object.entries(defaults)) {
    if (!isMixChannel(channel)) continue;
    const level = isObj(raw) ? raw.level : raw;
    if (!isLevel(level)) continue;
    into[channel] = { level: snapLevel(level, step), muted: isObj(raw) && typeof raw.muted === 'boolean' ? raw.muted : false };
  }
}

/**
 * @param {{household: object|null, device: object|null}} args
 *   household = the `audio-mix` household config; device = the device's devices.yml entry
 * @returns {{defaults: Record<string,{level:number,muted:boolean}>, locks: string[], curveKind: 'db'|'linear', rangeDb: number, step: number, phoneVolume: 'master'|'output'}}
 *   curveKind: the household's `curve.kind` (`db`, also written `log` or `logarithmic`, is the default; `linear`)
 */
export function effectiveMixSettings({ household = null, device = null } = {}) {
  const hh = isObj(household) ? household : {};
  const dev = isObj(device) ? device : {};
  const step = validStep(hh.step);
  const rangeDb = validRange(hh.curve?.rangeDb);
  const curveKind = curveKindOf(hh.curve?.kind);

  const defaults = Object.fromEntries(MIX_CHANNELS.map((c) => [c, { level: snapLevel(CODE_DEFAULTS[c], step), muted: false }]));
  overlay(defaults, hh.defaults, step);
  overlay(defaults, dev.mix?.defaults, step);

  const rawLocks = Array.isArray(dev.mix?.locks) ? dev.mix.locks : [];
  const locks = [...new Set(rawLocks.filter(isMixChannel))];
  const phoneVolume = isObj(dev.volume) ? 'output' : 'master';
  return { defaults, locks, curveKind, rangeDb, step, phoneVolume };
}

export default { CODE_DEFAULTS, effectiveMixSettings };
