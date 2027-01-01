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

/**
 * The fitness device's channel levels before the server's mix arrives (and
 * on a screen with no device id): the importer's approved defaults
 * (cli/importers/fitness.mjs FITNESS_DEVICE_DEFAULTS).
 */
export const FITNESS_MIX_DEFAULTS = Object.freeze({ master: 100, video: 90, music: 90, background: 25, effects: 100, games: 60 });

/**
 * The content trim a playlist with no trim of its own takes (selector order:
 * `playlist:<id>` first). The legacy import sets it to the newest music level
 * the screen had stored, so a playlist never played here starts where music
 * was last set, as the old player did.
 */
export const UNSEEN_PLAYLIST_SELECTOR = 'playlist:*';

/** Off-channel safety sounds: they ignore Master and every channel (owner-confirmed list). */
export const FITNESS_SAFETY_IDS = Object.freeze(['governance.challenge_warning', 'emergency.powerdown']);

export const FITNESS_MIX_DECLARATION = Object.freeze({
  channels: ['video', 'music', 'background', 'effects', 'games'],
  defaultChannel: 'effects',
  assets: {
    // Video was heard at level² (element volume and the amplifier's gain
    // both carried the level): the old default 0.6 → 0.36 (−8.9 dB). Video
    // 90 is −4 dB, so the asset trims −4.9 to land there.
    'plex:*': { channel: 'video', trim: -4.9 },
    // An ambience video's own soundtrack played on the element at its level
    // alone (default 0.6, no amplifier): Video 90 (−4 dB) less 0.4 dB is 0.6.
    // Its own id, so it never takes an episode's plex:* trim.
    'ambience_video:*': { channel: 'video', trim: -0.4 },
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
    // The cycle game's own files (beep, go), as loud as the game plays them:
    // Games 60 is -16 dB, Effects 100 is 0.
    rest_timer: { channel: 'effects', trim: -16 },
    'dance_soundboard:*': { channel: 'effects', duck: 0.35 },
    'game:cycle': { channel: 'games', trim: -5.2 },
    // Emulator games defaulted to level 70 on the log curve (−12 dB), not 60.
    'game:emulator:*': { channel: 'games', trim: 4 },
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
