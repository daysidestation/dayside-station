/**
 * What the first fitness legacy import (version 1, shipped 2026-12-16) wrote,
 * recomputed from the same browser storage. Frozen: never change these rules.
 *
 * Version 1 wrote server state without marking it: the Video channel level
 * and household content trims. The corrected import (version 2) may replace
 * only what version 1 wrote and nobody has changed since, so it needs to know
 * what version 1 wrote. The fitness app stopped writing `volume:fitness:*`
 * keys when the mix shipped, so the storage that version 1 read is still the
 * same storage, and running its rules again gives what it wrote.
 *
 * Storage key order is up to the browser and version 1 let the last of two
 * entries win (an episode stored under both its bare id and `plex:<id>`, or two
 * equally new entries of a show). This module returns EVERY value version 1
 * could have written for a selector, so the repair matches whatever order the
 * browser gave it then.
 *
 * Version 1's faults (fixed in version 2): it read the stray
 * `fitness:global:video` entry (the level of a video with no show id) as the
 * Video level for everything, and measured every episode against that.
 */
import { dbFromGain, TRIM_MIN_DB, levelFromGain, gainFromLevel, gainFromTrimDb } from '../../../../../shared/contracts/audio-mix/levels.mjs';
import { logVolumeFromLevel } from '../../../../../__capabilities/playback/browser/volume/touchVolumeModel.js';

const KEY = /^volume:fitness:([^:]+):([^:]+):(.+)$/;
const OLD_DEFAULT_GAIN = 0.6;
const OLD_VIDEO_DEFAULT_GAIN = OLD_DEFAULT_GAIN ** 2;
const OLD_GAME_DEFAULT_LEVEL = 60;
const PLEX_ID = /^\d+$/;
// The code plex:* trim when version 1 shipped (frozen with it).
const V1_PLEX_ASSET_TRIM_DB = -4.9;
// The trim range when version 1 shipped (frozen with it; the range is wider since).
const V1_TRIM_MAX_DB = 12;
const v1ClampTrimDb = (db) => Math.min(V1_TRIM_MAX_DB, Math.max(TRIM_MIN_DB, db));

function trimFor(gain, against) {
  const g = Number(gain);
  if (!Number.isFinite(g) || g <= 0) return TRIM_MIN_DB;
  const db = v1ClampTrimDb(dbFromGain(g / against));
  return Math.round(db * 10) / 10 || 0;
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

const add = (map, key, value) => {
  const list = map[key] ?? (map[key] = []);
  if (!list.includes(value)) list.push(value);
};

/**
 * @param {Storage|null} storage
 * @returns {{channels: Record<string, Array<{level: number, muted?: boolean}>>, contentTrims: Record<string, number[]>}}
 *   every value version 1 could have written, per channel and per selector
 */
export function fitnessLegacyImportV1Candidates(storage) {
  const channels = {};
  const contentTrims = {};
  const dance = {};
  const music = new Set();
  const newestPerShow = new Map();
  const gameDefault = logVolumeFromLevel(OLD_GAME_DEFAULT_LEVEL);
  const entries = readEntries(storage);
  let episodeBase = OLD_VIDEO_DEFAULT_GAIN;
  for (const e of entries) {
    if (e.grandparent === 'fitness' && e.parent === 'global' && e.track === 'video') {
      const heard = e.level * e.level * e.boost;
      const level = heard > 0 ? levelFromGain(heard / gainFromTrimDb(V1_PLEX_ASSET_TRIM_DB)) : 0;
      channels.video = [e.muted ? { level, muted: true } : { level }];
      const base = gainFromLevel(level) * gainFromTrimDb(V1_PLEX_ASSET_TRIM_DB);
      if (base > 0) episodeBase = base;
    }
  }
  for (const e of entries) {
    if (e.grandparent === 'fitness' && e.parent === 'global' && e.track === 'video') continue;
    if (e.grandparent === 'fitness-music' && e.track === 'playlist') {
      if (e.parent !== 'global') { add(contentTrims, `playlist:${e.parent}`, trimFor(e.level, OLD_DEFAULT_GAIN)); music.add(`playlist:${e.parent}`); }
      continue;
    }
    if (e.grandparent === 'fitness-dance' && e.track === 'playlist') {
      if (e.parent !== 'global') add(dance, `playlist:${e.parent}`, trimFor(e.level, OLD_DEFAULT_GAIN));
      continue;
    }
    const ambience = e.grandparent === 'fitness-ambience-video' && e.track === 'video' ? e.parent.match(/^video-(.+)$/) : null;
    if (ambience) { add(contentTrims, `ambience_video:${ambience[1]}`, trimFor(e.level, OLD_DEFAULT_GAIN)); continue; }
    const game = e.grandparent.match(/^fitness-game-(.+)$/);
    if (game && e.track === 'game') { add(contentTrims, `game:${game[1]}`, trimFor(e.level, gameDefault)); continue; }
    const track = e.track.replace(/^plex:/, '');
    if (!PLEX_ID.test(e.grandparent) || !PLEX_ID.test(track)) continue;
    const trim = trimFor(e.level * e.level * e.boost, episodeBase);
    add(contentTrims, `plex:${track}`, trim);
    const newest = newestPerShow.get(e.grandparent);
    if (!newest || e.updatedAt > newest.updatedAt) newestPerShow.set(e.grandparent, { updatedAt: e.updatedAt, trims: [trim] });
    else if (e.updatedAt === newest.updatedAt && !newest.trims.includes(trim)) newest.trims.push(trim);
  }
  for (const [show, { trims }] of newestPerShow) for (const t of trims) add(contentTrims, `plex:show:${show}`, t);
  for (const [id, trims] of Object.entries(dance)) if (!music.has(id)) for (const t of trims) add(contentTrims, id, t);
  return { channels, contentTrims };
}

export default fitnessLegacyImportV1Candidates;
