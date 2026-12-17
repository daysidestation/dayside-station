/**
 * Audio mix vocabulary: the closed set of channels, their labels, which
 * channels a cue may duck, and who may change a level.
 *
 * New channel ids are a code change here (with a label), never config:
 * the phone and the toast must always have a word for a channel.
 * Spec: ops docs/superpowers/specs/2026-12-17-audio-mix-capability-design.md §5b.
 */

/** Every channel, in display order. Master is always first and always present. */
export const MIX_CHANNELS = Object.freeze([
  'master', 'video', 'music', 'background', 'effects', 'games', 'instrument', 'voice',
]);

export const CHANNEL_LABELS = Object.freeze({
  master: 'Master',
  video: 'Video',
  music: 'Music',
  background: 'Background',
  effects: 'Effects',
  games: 'Games',
  instrument: 'Instrument',
  voice: 'Voice',
});

export const isMixChannel = (v) => typeof v === 'string' && MIX_CHANNELS.includes(v);

/** Channels an Effects cue dips while it plays: every channel but Master and Effects. */
export const DUCKABLE_CHANNELS = Object.freeze(['video', 'music', 'background', 'games', 'instrument', 'voice']);

/** Who made a change. */
export const MIX_ORIGINS = Object.freeze(['local-touch', 'local-key', 'remote', 'system', 'migration']);
export const isMixOrigin = (v) => typeof v === 'string' && MIX_ORIGINS.includes(v);

/** Origins the volume toast shows: the phone and a physical remote/key. */
export const TOAST_ORIGINS = Object.freeze(['remote', 'local-key']);

/**
 * Household code defaults: used only when neither the household's mix
 * settings, the device's `mix.defaults` nor stored state say otherwise.
 * The browser seeds a mix it has never read from the server (local-only
 * mode, first boot offline) with these too.
 */
export const DEFAULT_CHANNEL_LEVELS = Object.freeze({
  master: 70, video: 80, music: 60, background: 30, effects: 70, games: 70, instrument: 80, voice: 80,
});
