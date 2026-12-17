/**
 * The fitness app's one-time legacy import (audio mix, plan Task 12).
 *
 * Before the mix, the fitness browser learned a level per content item in
 * `volume:fitness:<grandparent>:<parent>:<track>` keys (the stored `level` is
 * the output gain). They become household content trims, chosen so that the
 * channel default × trim reproduces the gain that was stored:
 *
 *   fitness-music:<playlistId>:playlist  → playlist:<playlistId>  against 0.6
 *   fitness-game-<id>:global:game        → game:<id>              against the old game default (level 60, log curve)
 *   fitness:global:video                 → the Video channel level: heard at level² × boost,
 *                                          through the plex:* trim, so a show with no level of
 *                                          its own keeps today's loudness (0.6 → Video 90)
 *   fitness-dance:<playlistId>:playlist  → playlist:<playlistId>  against 0.6 (a fitness-music
 *                                          level for the same playlist wins)
 *   fitness-ambience-video:video-<id>:video → ambience_video:<id> against 0.6 (it played on the
 *                                          element alone; the ambience_video:* trim puts Video 90
 *                                          at 0.6)
 *   <show>:<season>:<episode> (Plex ids) → plex:<episode>         heard at level² × boost (the old
 *                                          amplifier carried the level on the element AND on its
 *                                          gain node) against 0.36 (0.6²), and plex:show:<show>
 *                                          from that show's newest entry. The plex:* asset trim
 *                                          (−4.9 dB) puts Video 90 at that old 0.36. When a global
 *                                          video level is stored, episodes are trimmed against what
 *                                          the imported Video level plays instead (Video gain × the
 *                                          plex:* trim), so every episode keeps its own loudness.
 *
 * Trims are rounded to 0.1 dB and clamped to the trim range; a stored 0 is
 * the quietest trim (−60 dB), never silence. The only channel level imported
 * is Video (from the global video level); the rest are the device's config
 * defaults (the importer proposal). The emulator's own `emulator:volume-level`
 * key has no exact asset to trim (emulator games share the game:emulator:*
 * prefix and content trims match exactly) and is not imported.
 */
import { dbFromGain, clampTrimDb, TRIM_MIN_DB, levelFromGain, gainFromLevel, gainFromTrimDb } from '../../../../../shared/contracts/audio-mix/levels.mjs';
import { FITNESS_MIX_DECLARATION } from './fitnessMixDeclaration.js';
import { logVolumeFromLevel } from '../../../../../__capabilities/playback/browser/volume/touchVolumeModel.js';

const KEY = /^volume:fitness:([^:]+):([^:]+):(.+)$/;
const OLD_DEFAULT_GAIN = 0.6;
const OLD_VIDEO_DEFAULT_GAIN = OLD_DEFAULT_GAIN ** 2;
const OLD_GAME_DEFAULT_LEVEL = 60;
const PLEX_ID = /^\d+$/;
const PLEX_ASSET_TRIM_DB = FITNESS_MIX_DECLARATION.assets['plex:*'].trim;

const defaultStorage = () => {
  try { return globalThis.localStorage ?? null; } catch { return null; }
};

/** A trim (dB) for a stored gain against the gain it used to be measured from. */
function trimFor(gain, against) {
  const g = Number(gain);
  if (!Number.isFinite(g) || g <= 0) return TRIM_MIN_DB;
  const db = clampTrimDb(dbFromGain(g / against));
  return Math.round(db * 10) / 10 || 0; // no -0
}

function readEntries(storage) {
  const out = [];
  if (!storage || typeof storage.getItem !== 'function') return out;
  const count = Number(storage.length) || 0;
  for (let i = 0; i < count; i += 1) {
    const key = typeof storage.key === 'function' ? storage.key(i) : null;
    const m = typeof key === 'string' ? key.match(KEY) : null;
    if (!m) continue;
    try {
      const parsed = JSON.parse(storage.getItem(key));
      const level = Number(parsed?.level);
      if (!Number.isFinite(level)) continue;
      const boost = Number(parsed?.boost);
      out.push({ grandparent: m[1], parent: m[2], track: m[3], level, muted: parsed?.muted === true, boost: Number.isFinite(boost) && boost > 0 ? boost : 1, updatedAt: Number(parsed?.updatedAt) || 0 });
    } catch { /* not ours */ }
  }
  return out;
}

/**
 * @param {Storage|null} [storage] defaults to localStorage
 * @returns {{channels: Record<string, {level: number, muted?: boolean}>, contentTrims: Record<string, number>}}
 */
export function fitnessLegacyImport(storage = defaultStorage()) {
  const channels = {};
  const contentTrims = {};
  const dancePlaylists = {};
  const newestPerShow = new Map();
  const gameDefault = logVolumeFromLevel(OLD_GAME_DEFAULT_LEVEL);
  const entries = readEntries(storage);
  // What an episode with no trim of its own will be heard at: the Video level
  // imported from the global entry through the plex:* trim, else the old
  // default (the device's config default reproduces 0.36).
  let episodeBase = OLD_VIDEO_DEFAULT_GAIN;
  for (const e of entries) {
    if (e.grandparent === 'fitness' && e.parent === 'global' && e.track === 'video') {
      const heard = e.level * e.level * e.boost;
      const level = heard > 0 ? levelFromGain(heard / gainFromTrimDb(PLEX_ASSET_TRIM_DB)) : 0;
      channels.video = e.muted ? { level, muted: true } : { level };
      const base = gainFromLevel(level) * gainFromTrimDb(PLEX_ASSET_TRIM_DB);
      if (base > 0) episodeBase = base;
    }
  }
  for (const e of entries) {
    if (e.grandparent === 'fitness' && e.parent === 'global' && e.track === 'video') continue;
    if (e.grandparent === 'fitness-music' && e.track === 'playlist') {
      if (e.parent !== 'global') contentTrims[`playlist:${e.parent}`] = trimFor(e.level, OLD_DEFAULT_GAIN);
      continue;
    }
    if (e.grandparent === 'fitness-dance' && e.track === 'playlist') {
      if (e.parent !== 'global') dancePlaylists[`playlist:${e.parent}`] = trimFor(e.level, OLD_DEFAULT_GAIN);
      continue;
    }
    const ambience = e.grandparent === 'fitness-ambience-video' && e.track === 'video' ? e.parent.match(/^video-(.+)$/) : null;
    if (ambience) {
      contentTrims[`ambience_video:${ambience[1]}`] = trimFor(e.level, OLD_DEFAULT_GAIN);
      continue;
    }
    const game = e.grandparent.match(/^fitness-game-(.+)$/);
    if (game && e.track === 'game') {
      contentTrims[`game:${game[1]}`] = trimFor(e.level, gameDefault);
      continue;
    }
    // Episodes: Plex ids only (the app's own players use `fitness*` grandparents).
    // The player keyed the track by content id (`plex:<id>`), older builds by the bare id.
    const track = e.track.replace(/^plex:/, '');
    if (!PLEX_ID.test(e.grandparent) || !PLEX_ID.test(track)) continue;
    const trim = trimFor(e.level * e.level * e.boost, episodeBase);
    contentTrims[`plex:${track}`] = trim;
    const newest = newestPerShow.get(e.grandparent);
    if (!newest || e.updatedAt > newest.updatedAt) newestPerShow.set(e.grandparent, { updatedAt: e.updatedAt, trim });
  }
  for (const [show, { trim }] of newestPerShow) contentTrims[`plex:show:${show}`] = trim;
  for (const [id, trim] of Object.entries(dancePlaylists)) if (!(id in contentTrims)) contentTrims[id] = trim;
  return { channels, contentTrims };
}

export default fitnessLegacyImport;
