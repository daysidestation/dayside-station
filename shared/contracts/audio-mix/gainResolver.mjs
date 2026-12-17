/**
 * The gain equation (spec §5d), pure and shared so the browser runtime, the
 * server and tests compute identical numbers.
 *
 *   on-channel: gain(master) × gain(channel) × trim(asset) × duck × fade
 *   safety:     gain(safety.level)   — ignores master, channel, mute, duck and fade
 *
 * Loudness leveling is applied by playback before this and is not part of it.
 * The result may exceed 1 (positive trim); each sink clamps as it can.
 */
import { DEFAULT_RANGE_DB, gainFromLevel, gainFromTrimDb } from './levels.mjs';

const rangeOf = (mix) => {
  const r = Number(mix?.curve?.rangeDb);
  return Number.isFinite(r) && r > 0 ? r : DEFAULT_RANGE_DB;
};

/**
 * Gain of one channel's dial: 0 when muted or at level 0. A channel the mix
 * does not report (not declared on this screen) is unity, so an undeclared
 * channel never silences a source by accident.
 * @param {{channels: Record<string,{level:number,muted:boolean}>, curve?: {rangeDb:number}}} mix
 */
export function channelGain(mix, channel) {
  const setting = mix?.channels?.[channel];
  if (!setting) return 1;
  if (setting.muted) return 0;
  return gainFromLevel(setting.level, rangeOf(mix));
}

/**
 * @param {object} args
 * @param {object} args.mix the Device Mix view
 * @param {{kind:'channel', channel:string, trimDb:number}|{kind:'safety', level:number}} args.asset a ResolvedAsset
 * @param {number} [args.duck] the channel's duck factor (1 = none)
 * @param {number} [args.fade] the output fade (1 = none)
 */
export function resolveGain({ mix, asset, duck = 1, fade = 1 }) {
  if (asset?.kind === 'safety') return gainFromLevel(asset.level, rangeOf(mix));
  const channel = asset?.channel;
  const base = channelGain(mix, 'master') * (channel === 'master' ? 1 : channelGain(mix, channel));
  if (base === 0) return 0;
  return base * gainFromTrimDb(asset?.trimDb ?? 0) * duck * fade;
}
