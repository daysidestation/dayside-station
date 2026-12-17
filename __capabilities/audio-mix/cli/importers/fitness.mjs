/**
 * Fitness config → proposed device defaults and app `audio.mix` (spec §6d, §7).
 *
 * Every converted level is a trim chosen so channel × trim reproduces
 * today's gain at the proposed device defaults (planning ruling 1):
 *
 *   device defaults  master 100, video 90 (today 0.6 linear), music 90 (0.6),
 *                    background 25 (menu music 0.03 ≈ −30 dB), effects 100
 *                    (cues played raw), games 60 (today's game default, −16 dB)
 *   governance cues  `volume` → Effects trim dbFromGain(volume); `duck_to`
 *                    → duck (the engine's default 0.1 when absent)
 *   safety           cues whose trigger is a safety trigger (default: the
 *                    impending-lock warning) and the emergency power-down
 *                    become off-channel safety sounds at levelFromGain(volume)
 *   code constants   coin 0.8, UI feedback 0.5, rest timer 1.0, dance
 *                    soundboard duck 0.35 (constants the fitness adoption
 *                    deletes; their loudness moves here)
 *
 * Proposals only: the owner reviews and applies them.
 */
import { dbFromGain, levelFromGain } from '../../../../shared/contracts/audio-mix/levels.mjs';

export const FITNESS_DEVICE_DEFAULTS = Object.freeze({ master: 100, video: 90, music: 90, background: 25, effects: 100, games: 60 });
export const FITNESS_CHANNELS = Object.freeze(['video', 'music', 'background', 'effects', 'games']);
export const DEFAULT_SAFETY_TRIGGERS = Object.freeze(['governance_warning']);

const ENGINE_DEFAULT_DUCK = 0.1;
const SAFETY_DUCK = 0.15;
// Today's code constants (spec §7): gains the fitness code plays at.
const CODE_ASSETS = Object.freeze({
  coin: 0.8,
  ui_feedback: 0.5,
  rest_timer: 1.0,
});
const DANCE_SOUNDBOARD_DUCK = 0.35;

const round1 = (n) => Math.round(n * 10) / 10;
const unitOr = (v, fallback) => {
  const n = Number(v);
  return Number.isFinite(n) ? Math.max(0, Math.min(1, n)) : fallback;
};
const trimFor = (gain) => (gain > 0 ? round1(Math.max(-60, dbFromGain(gain))) : -60);
const withTrim = (channel, gain, extra = {}) => {
  const trim = trimFor(gain);
  return { channel, ...(trim !== 0 ? { trim } : {}), ...extra };
};

/**
 * @param {object} config the parsed fitness config
 * @param {{safetyTriggers?: string[]}} [opts]
 * @returns {{device: {defaults: Record<string, number>}, app: {channels: string[], defaultChannel: string, assets: object, safety: object}, notes: string[]}}
 */
export function proposeFitnessMix(config = {}, { safetyTriggers = DEFAULT_SAFETY_TRIGGERS } = {}) {
  const cfg = config ?? {};
  const notes = [];
  const assets = {
    'plex:*': { channel: 'video' },
    'playlist:*': { channel: 'music' },
    'game:*': { channel: 'games' },
    menu_music: { channel: 'background' },
  };
  const safety = {};

  for (const cue of Array.isArray(cfg.governance?.audio_cues) ? cfg.governance.audio_cues : []) {
    if (!cue?.id) continue;
    const id = `governance.${cue.id}`;
    const volume = unitOr(cue.volume, 1);
    const duckRaw = unitOr(cue.duck_to ?? cue.duckTo, ENGINE_DEFAULT_DUCK);
    const duck = duckRaw > 0 ? duckRaw : null;
    if (duck == null) notes.push(`${id}: duck_to 0 has no mix equivalent (a duck is a factor in (0,1]); proposed without a duck`);
    if (safetyTriggers.includes(cue.trigger)) {
      safety[id] = { level: levelFromGain(volume), ...(duck != null ? { duck } : {}) };
      notes.push(`${id}: proposed SAFETY sound (trigger ${cue.trigger}); plays at level ${safety[id].level} even with master down. Owner confirms.`);
    } else {
      assets[id] = withTrim('effects', volume, duck != null ? { duck } : {});
    }
  }

  if (cfg.ring_celebrations) assets.ring_celebration = withTrim('effects', unitOr(cfg.ring_celebrations.volume, 1));
  if (cfg.unlock) assets.unlock = withTrim('effects', unitOr(cfg.unlock.volume, 1));
  for (const [id, gain] of Object.entries(CODE_ASSETS)) assets[id] = withTrim('effects', gain);
  assets['dance_soundboard:*'] = { channel: 'effects', duck: DANCE_SOUNDBOARD_DUCK };

  if (cfg.cycle_game?.music_volume !== undefined) {
    assets['game:cycle'] = withTrim('games', unitOr(cfg.cycle_game.music_volume, 1));
  }
  if (cfg.menu_music?.volume !== undefined) {
    const db = dbFromGain(unitOr(cfg.menu_music.volume, 0));
    notes.push(`menu_music.volume ${cfg.menu_music.volume} (${round1(db)} dB) is carried by the Background default 25 (-30 dB); the setting can be removed`);
  }

  if (cfg.emergency?.audio) {
    safety['emergency.powerdown'] = { level: levelFromGain(unitOr(cfg.emergency.volume, 1)), duck: SAFETY_DUCK };
    notes.push(`emergency.powerdown: proposed SAFETY sound at level ${safety['emergency.powerdown'].level} (today it plays at full gain); duck ${SAFETY_DUCK} is new (spec §6d). Owner confirms.`);
  }
  if (Object.keys(safety).length > 5) notes.push('more than 5 safety sounds: keep the list short (spec §5d rule 4)');
  notes.push('device defaults reproduce today: video/music 0.6 -> 90, games level 60 (-16 dB) -> 60, menu music -> background 25');

  return {
    device: { defaults: { ...FITNESS_DEVICE_DEFAULTS } },
    app: { channels: [...FITNESS_CHANNELS], defaultChannel: 'effects', assets, safety },
    notes,
  };
}

export default proposeFitnessMix;
