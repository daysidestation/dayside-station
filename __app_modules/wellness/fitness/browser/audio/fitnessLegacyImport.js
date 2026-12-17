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
 *   fitness:global:video                 → nothing (the Video channel default)
 *   <show>:<season>:<episode> (Plex ids) → plex:<episode>         against 0.6,
 *                                          and plex:show:<show> from that show's newest entry
 *
 * Trims are rounded to 0.1 dB and clamped to the trim range; a stored 0 is
 * the quietest trim (−60 dB), never silence. Channel levels are left to the
 * device's config defaults (the importer proposal), so `channels` is empty.
 * Other keys (dance and ambience players, the global default) are not content
 * and import nothing.
 */
import { dbFromGain, clampTrimDb, TRIM_MIN_DB } from '../../../../../shared/contracts/audio-mix/levels.mjs';
import { logVolumeFromLevel } from '../../../../../__capabilities/playback/browser/volume/touchVolumeModel.js';

const KEY = /^volume:fitness:([^:]+):([^:]+):(.+)$/;
const OLD_DEFAULT_GAIN = 0.6;
const OLD_GAME_DEFAULT_LEVEL = 60;
const PLEX_ID = /^\d+$/;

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
      out.push({ grandparent: m[1], parent: m[2], track: m[3], level, updatedAt: Number(parsed?.updatedAt) || 0 });
    } catch { /* not ours */ }
  }
  return out;
}

/**
 * @param {Storage|null} [storage] defaults to localStorage
 * @returns {{channels: {}, contentTrims: Record<string, number>}}
 */
export function fitnessLegacyImport(storage = defaultStorage()) {
  const contentTrims = {};
  const newestPerShow = new Map();
  const gameDefault = logVolumeFromLevel(OLD_GAME_DEFAULT_LEVEL);
  for (const e of readEntries(storage)) {
    if (e.grandparent === 'fitness-music' && e.track === 'playlist') {
      if (e.parent !== 'global') contentTrims[`playlist:${e.parent}`] = trimFor(e.level, OLD_DEFAULT_GAIN);
      continue;
    }
    const game = e.grandparent.match(/^fitness-game-(.+)$/);
    if (game && e.track === 'game') {
      contentTrims[`game:${game[1]}`] = trimFor(e.level, gameDefault);
      continue;
    }
    // Episodes: Plex ids only (the app's own players use `fitness*` grandparents).
    if (!PLEX_ID.test(e.grandparent) || !PLEX_ID.test(e.track)) continue;
    const trim = trimFor(e.level, OLD_DEFAULT_GAIN);
    contentTrims[`plex:${e.track}`] = trim;
    const newest = newestPerShow.get(e.grandparent);
    if (!newest || e.updatedAt > newest.updatedAt) newestPerShow.set(e.grandparent, { updatedAt: e.updatedAt, trim });
  }
  for (const [show, { trim }] of newestPerShow) contentTrims[`plex:show:${show}`] = trim;
  return { channels: {}, contentTrims };
}

export default fitnessLegacyImport;
