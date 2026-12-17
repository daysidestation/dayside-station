/**
 * The fitness app's sound declaration (audio mix, spec §6d).
 *
 * This is the code default. The fitness config's `audio.mix` block overrides
 * it key by key (planning ruling 9: top-level `channels` / `defaultChannel`
 * replace, `assets` and `safety` entries replace per id), so the app has a
 * working mix before any config is written and config can retune any sound.
 *
 * Trims reproduce today's loudness at the fitness device defaults (master
 * 100, video 90, music 90, background 25, effects 100, games 60). Every
 * asset sits on a declared channel (normalizeMixDeclaration drops one that
 * does not).
 */
import { normalizeMixDeclaration } from '../../../../../shared/contracts/audio-mix/assetMap.mjs';

/** Off-channel safety sounds: they ignore Master and every channel (owner-confirmed list). */
export const FITNESS_SAFETY_IDS = Object.freeze(['governance.challenge_warning', 'emergency.powerdown']);

export const FITNESS_MIX_DECLARATION = Object.freeze({
  channels: ['video', 'music', 'background', 'effects', 'games'],
  defaultChannel: 'effects',
  assets: {
    'plex:*': { channel: 'video' },
    'playlist:*': { channel: 'music' },
    'game:*': { channel: 'games' },
    menu_music: { channel: 'background' },
    'governance.challenge_start': { channel: 'effects', duck: 0.2 },
    'governance.challenge_hurry': { channel: 'effects', trim: -8, duck: 0.3 },
    'governance.challenge_complete': { channel: 'effects', trim: -4.4, duck: 0.2 },
    'governance.cycle_start': { channel: 'effects', duck: 0.2 },
    'governance.cycle_end': { channel: 'effects', duck: 0.2 },
    'governance.cycle_fail': { channel: 'effects', duck: 0.15 },
    'governance.cycle_hurry': { channel: 'effects', trim: -3.1, duck: 0.1 },
    ring_celebration: { channel: 'effects', trim: -22.5 },
    unlock: { channel: 'effects', trim: -16.5 },
    coin: { channel: 'effects', trim: -1.9 },
    ui_feedback: { channel: 'effects', trim: -6 },
    rest_timer: { channel: 'effects' },
    'dance_soundboard:*': { channel: 'effects', duck: 0.35 },
    'game:cycle': { channel: 'games', trim: -5.2 },
    // Code-only sounds the importer had no config row for (config can still
    // retune them by id): the governance lock-screen bed (0.85 today) and the
    // fire toast (0.8 today, the coin's level).
    'governance.lock_music': { channel: 'effects', trim: -1.4 },
    fire_celebration: { channel: 'effects', trim: -1.9 },
  },
  safety: {
    'governance.challenge_warning': { level: 80, duck: 0.15 },
    'emergency.powerdown': { level: 100, duck: 0.15 },
  },
});

/**
 * The normalized declaration for a fitness config (the API's root object, or
 * one wrapped under `fitness`). Errors and warnings ride along for logging.
 * @param {object|null} config
 */
export function fitnessMixDeclaration(config) {
  const root = config?.fitness ?? config ?? {};
  return normalizeMixDeclaration(root?.audio?.mix ?? null, FITNESS_MIX_DECLARATION);
}

export default fitnessMixDeclaration;
