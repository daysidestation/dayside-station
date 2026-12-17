/**
 * Screen YAML → proposed device `mix:` (spec §7, planning ruling 1).
 *
 * A screen's master keeps today's loudness: `volume.defaultMaster` through
 * the screen's own legacy curve and ceiling becomes `mix.defaults.master`.
 * Every other channel is proposed at 100, because before the mix nothing
 * below master attenuated a screen's sources. `volume.fixed` becomes a
 * master lock at 100. The step size and curve move to the household (one
 * grid, one curve) and are retired. Proposals only: the owner applies them.
 */
import { MIX_CHANNELS } from '../../../../shared/contracts/audio-mix/channels.mjs';
import { legacyMasterLevel } from '../../../../shared/contracts/audio-mix/legacyCurves.mjs';

const RETIRED = ['stepSize', 'rangeDb', 'curve', 'curveExponent', 'outputCeiling'];

/**
 * @param {object} screenYaml a parsed `household/screens/<screen>.yml`
 * @returns {{deviceId: string|null, mix: {defaults: Record<string, number>, locks: string[]}, notes: string[]}}
 */
export function proposeScreenMix(screenYaml) {
  const notes = [];
  const deviceId = screenYaml?.websocket?.guardrails?.device ?? null;
  if (!deviceId) notes.push('no device id (websocket.guardrails.device): nothing to apply until the screen has one');

  const volume = screenYaml?.volume && typeof screenYaml.volume === 'object' ? screenYaml.volume : null;
  if (!volume) notes.push('no `volume:` block: today\'s default is master 0.5 on a linear dial');
  const fixed = Boolean(volume?.fixed);
  const { level } = legacyMasterLevel({ master: volume?.defaultMaster ?? 0.5 }, volume ?? {});

  const defaults = Object.fromEntries(MIX_CHANNELS.map((c) => [c, c === 'master' ? level : 100]));
  const locks = fixed ? ['master'] : [];
  if (fixed) notes.push('volume.fixed: master locked at 100 (the Output layer owns loudness)');
  const retired = volume ? RETIRED.filter((k) => volume[k] !== undefined) : [];
  if (retired.length) notes.push(`retired with the household grid and curve: ${retired.map((k) => `volume.${k}`).join(', ')}`);
  if (volume && !fixed) {
    notes.push('a browser that stored its own master (screen-volume-<screen>) imports that at first boot instead of this default');
  }
  if (volume) notes.push('after the mix is live the screen YAML `volume:` block can be removed');
  return { deviceId, mix: { defaults, locks }, notes };
}

export default proposeScreenMix;
