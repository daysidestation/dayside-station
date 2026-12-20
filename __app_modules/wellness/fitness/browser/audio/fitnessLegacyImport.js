/**
 * The fitness app's legacy import (audio mix), version 4.
 *
 * Before the mix, the fitness browser kept levels in
 * `volume:fitness:<grandparent>:<parent>:<track>` keys and looked them up
 * with fallbacks: the exact key, else the newest other entry of the same
 * grandparent and parent (the season), else the newest other entry of the
 * same grandparent (the show), else a constant 0.6 (`volume:global` was never
 * stored). The import asks those same lookups what each sound was heard at,
 * and writes the trims that make the mix play it at that loudness:
 *
 *   Video channel  → level 90: what a show with no level of its own was heard
 *                    at (0.6 on the element × 0.6 on the amplifier = 0.36)
 *                    through the plex:* trim. No stored key is a "global"
 *                    video level: `fitness:global:video` is only the level of
 *                    a video with no show id, and `fitness-video:global:video`
 *                    has not been read since 2025-12.
 *   plex:<episode> → heard at level² × boost (the level on the element and
 *                    again on the amplifier's gain node). The level is looked
 *                    up by content id (`plex:<id>`), the boost by the bare id
 *                    (the amplifier's own lookup), each with the fallbacks
 *                    above. Muted or level 0 → the quietest trim (−60 dB).
 *   plex:show:<show> → what an episode of that show with no entry of its own
 *                    was heard at: the show's newest entry.
 *   playlist:<id>  → the fitness music player looked up `<id>:playlist`, else
 *                    the playlist's newest per-track entry (per-track keys
 *                    from before 2026-10-20 still answered as siblings).
 *                    Played on the element alone (level, not squared).
 *                    Dance (`fitness-dance:<id>:playlist`) the same, unless the
 *                    music player had that playlist.
 *   playlist:*     → (version 3) a playlist with no trim of its own: the newest
 *                    music entry of any kind, so a playlist never played here
 *                    starts at the music level last set (the music player binds
 *                    `playlist:<id>` then this selector).
 *   ambience_video:<id>, game:<id> → as version 1.
 *
 * Every trim is relative to what the mix plays with no trim: the imported
 * Video level × the plex:* trim, Music 90 × the playlist:* trim, and so on.
 * Trims are rounded to 0.1 dB and clamped to the trim range (+20 dB at most,
 * the old 10x Boost: a show louder than Video 90 + 20 dB plays at that cap).
 * Versions 1-3 clamped at +12 dB, so a show boosted 5x or 10x came in quieter.
 *
 * Versions. Version 1 (see fitnessLegacyImportV1.js) wrote wrong values and
 * marked nothing. The result carries `version` and `replaces`: every value
 * version 1 could have written from this same storage. The server replaces a
 * stored value only when it still equals one of those (nobody changed it
 * since) and only over an older import; anything else is kept.
 *
 * Version 3 adds the `playlist:*` trim. Over a version 2 mix (`previousVersion`
 * 2, from the mix) it carries no channels and nothing replaceable: it only adds
 * selectors not yet present, and every value version 2 wrote is the same.
 * Over a version 1 mix (or a first import) it repairs as version 2 did.
 *
 * Version 4 is the wider trim range (+20 dB). Over a version 2 or 3 mix it
 * carries no channels and replaces only the trims those versions clamped: a
 * selector whose trim is now above +12 dB may replace a stored +12 (what the
 * older version wrote for it), and nothing else. Version 1's values are
 * computed with its own +12 cap, so a repair over version 1 is unchanged.
 */
import { dbFromGain, clampTrimDb, TRIM_MIN_DB, levelFromGain, gainFromLevel, gainFromTrimDb } from '../../../../../shared/contracts/audio-mix/levels.mjs';
import { FITNESS_MIX_DECLARATION, FITNESS_MIX_DEFAULTS, UNSEEN_PLAYLIST_SELECTOR } from './fitnessMixDeclaration.js';
import { fitnessLegacyImportV1Candidates } from './fitnessLegacyImportV1.js';
import { logVolumeFromLevel } from '../../../../../__capabilities/playback/browser/volume/touchVolumeModel.js';

export const FITNESS_LEGACY_IMPORT_VERSION = 4;

/** The trim cap of versions 1-3 (what they wrote for a louder sound). */
const OLD_TRIM_MAX_DB = 12;

/**
 * The Video level a person set by hand (from the phone, 2026-12-17) while
 * version 1's Video level was live, as a stopgap until this repair. It is
 * replaceable only over a version 1 import, like version 1's own value.
 */
const V1_STOPGAP_VIDEO_LEVELS = [70];

const KEY = /^volume:fitness:([^:]+):([^:]+):(.+)$/;
const OLD_DEFAULT = { level: 0.6, muted: false, boost: 1, updatedAt: 0 };
const OLD_GAME_DEFAULT_LEVEL = 60;
const PLEX_ID = /^\d+$/;

const assetTrimDb = (id) => FITNESS_MIX_DECLARATION.assets[id]?.trim ?? 0;
/** What the old video default (0.36) needs on the Video dial, through the plex:* trim. */
const VIDEO_LEVEL = levelFromGain(OLD_DEFAULT.level ** 2 / gainFromTrimDb(assetTrimDb('plex:*')));

const defaultStorage = () => {
  try { return globalThis.localStorage ?? null; } catch { return null; }
};

/** A trim (dB) that turns `base` into `gain`. */
function trimFor(gain, base) {
  const g = Number(gain);
  if (!Number.isFinite(g) || g <= 0 || !(base > 0)) return TRIM_MIN_DB;
  const db = clampTrimDb(dbFromGain(g / base));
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
      if (parsed === null || typeof parsed !== 'object') continue;
      // As the old store sanitised it: level clamped to 0..1, boost any number.
      const raw = typeof parsed.level === 'number' && !Number.isNaN(parsed.level) ? parsed.level : OLD_DEFAULT.level;
      const level = Math.min(1, Math.max(0, raw));
      const boost = typeof parsed.boost === 'number' ? parsed.boost : OLD_DEFAULT.boost;
      out.push({
        grandparent: m[1], parent: m[2], track: m[3], level, boost,
        muted: typeof parsed.muted === 'boolean' ? parsed.muted : false,
        updatedAt: typeof parsed.updatedAt === 'number' ? parsed.updatedAt : 0,
      });
    } catch { /* not ours */ }
  }
  return out;
}

const newest = (list) => list.reduce((best, e) => (!best || e.updatedAt > best.updatedAt ? e : best), null);

/** The old store's lookup: exact, else newest season sibling, else newest show sibling, else 0.6. */
function lookup(entries, grandparent, parent, track) {
  const exact = entries.find((e) => e.grandparent === grandparent && e.parent === parent && e.track === track);
  if (exact) return exact;
  return newest(entries.filter((e) => e.grandparent === grandparent && e.parent === parent && e.track !== track))
    ?? newest(entries.filter((e) => e.grandparent === grandparent && e.track !== track))
    ?? OLD_DEFAULT;
}

const heardVideo = (level, boost) => (level.muted ? 0 : level.level * level.level * boost.boost);
const heardElement = (e) => (e.muted ? 0 : e.level);

/** Every value version 1 could have written, as the server's `replaces`. */
function replacesOf(storage) {
  const v1 = fitnessLegacyImportV1Candidates(storage);
  const video = [...(v1.channels.video ?? [])];
  for (const level of V1_STOPGAP_VIDEO_LEVELS) if (!video.some((s) => s.level === level && !s.muted)) video.push({ level });
  return { channels: { video }, contentTrims: v1.contentTrims };
}

/**
 * @param {Storage|null} [storage] defaults to localStorage
 * @param {{previousVersion?: number|null}} [opts] the version the mix was imported at (none: never)
 * @returns {{version: number, channels: Record<string, {level: number, muted?: boolean}>, contentTrims: Record<string, number>,
 *   replaces: {channels: Record<string, Array<{level: number, muted?: boolean}>>, contentTrims: Record<string, number[]>}}}
 */
export function fitnessLegacyImport(storage = defaultStorage(), { previousVersion = null } = {}) {
  const empty = { version: FITNESS_LEGACY_IMPORT_VERSION, channels: {}, contentTrims: {}, replaces: { channels: {}, contentTrims: {} } };
  if (!storage || typeof storage.getItem !== 'function') return empty;
  const entries = readEntries(storage);
  const channels = { video: { level: VIDEO_LEVEL } };
  const contentTrims = {};

  const videoBase = gainFromLevel(VIDEO_LEVEL) * gainFromTrimDb(assetTrimDb('plex:*'));
  const musicBase = gainFromLevel(FITNESS_MIX_DEFAULTS.music) * gainFromTrimDb(assetTrimDb('playlist:*'));
  const ambienceBase = gainFromLevel(VIDEO_LEVEL) * gainFromTrimDb(assetTrimDb('ambience_video:*'));
  const gameBase = logVolumeFromLevel(OLD_GAME_DEFAULT_LEVEL);

  // Episodes: every Plex id with an entry, in the season/show it was stored under
  // (if several, the one written last).
  const episodes = new Map();
  const shows = new Map();
  for (const e of entries) {
    // A video with no show id was stored under the player's `fitness` fallback
    // (its own entry only: there is no show to trim).
    const noShow = e.grandparent === 'fitness' && e.parent === 'global';
    if (!noShow && !PLEX_ID.test(e.grandparent)) continue;
    const id = e.track.replace(/^plex:/, '');
    if (!PLEX_ID.test(id)) continue;
    const seen = episodes.get(id);
    if (!seen || e.updatedAt > seen.updatedAt) episodes.set(id, e);
    if (noShow) continue;
    const show = shows.get(e.grandparent) ?? [];
    show.push(e);
    shows.set(e.grandparent, show);
  }
  for (const [id, e] of episodes) {
    const level = lookup(entries, e.grandparent, e.parent, `plex:${id}`);
    const boost = lookup(entries, e.grandparent, e.parent, id);
    contentTrims[`plex:${id}`] = trimFor(heardVideo(level, boost), videoBase);
  }
  for (const [show, list] of shows) {
    const latest = newest(list);
    contentTrims[`plex:show:${show}`] = trimFor(heardVideo(latest, latest), videoBase);
  }

  // Music player playlists (and their old per-track entries).
  const playlists = new Set(entries.filter((e) => e.grandparent === 'fitness-music' && e.parent !== 'global').map((e) => e.parent));
  for (const pl of playlists) {
    contentTrims[`playlist:${pl}`] = trimFor(heardElement(lookup(entries, 'fitness-music', pl, 'playlist')), musicBase);
  }
  for (const e of entries) {
    if (e.grandparent === 'fitness-dance' && e.track === 'playlist' && e.parent !== 'global' && !playlists.has(e.parent)) {
      contentTrims[`playlist:${e.parent}`] = trimFor(heardElement(e), musicBase);
      continue;
    }
    const ambience = e.grandparent === 'fitness-ambience-video' && e.track === 'video' ? e.parent.match(/^video-(.+)$/) : null;
    if (ambience) { contentTrims[`ambience_video:${ambience[1]}`] = trimFor(heardElement(e), ambienceBase); continue; }
    const game = e.grandparent.match(/^fitness-game-(.+)$/);
    if (game && e.track === 'game') contentTrims[`game:${game[1]}`] = trimFor(heardElement(e), gameBase);
  }

  // A playlist with no trim of its own: the music level last set (version 3).
  const lastMusic = newest(entries.filter((e) => e.grandparent === 'fitness-music'));
  if (lastMusic) contentTrims[UNSEEN_PLAYLIST_SELECTOR] = trimFor(heardElement(lastMusic), musicBase);

  if (Number.isInteger(previousVersion) && previousVersion >= 2) {
    // Over version 2 or 3: only the trims they clamped at +12 are replaced (version 4 only).
    const clamped = previousVersion < 4
      ? Object.fromEntries(Object.entries(contentTrims).filter(([, db]) => db > OLD_TRIM_MAX_DB).map(([sel]) => [sel, [OLD_TRIM_MAX_DB]]))
      : {};
    return { version: FITNESS_LEGACY_IMPORT_VERSION, channels: {}, contentTrims, replaces: { channels: {}, contentTrims: clamped } };
  }
  return { version: FITNESS_LEGACY_IMPORT_VERSION, channels, contentTrims, replaces: replacesOf(storage) };
}

/** Read by the mix runtime to decide whether a mix imported by an older version is re-imported. */
fitnessLegacyImport.version = FITNESS_LEGACY_IMPORT_VERSION;

/**
 * The import as the mix runtime calls it (MixProvider `legacyImport`): this
 * screen's localStorage, told the version the mix was imported at.
 * @param {{previousVersion?: number|null}} [context]
 */
export function fitnessMixLegacyImport({ previousVersion = null } = {}) {
  return fitnessLegacyImport(defaultStorage(), { previousVersion });
}
fitnessMixLegacyImport.version = FITNESS_LEGACY_IMPORT_VERSION;

export default fitnessLegacyImport;
