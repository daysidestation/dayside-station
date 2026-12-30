/**
 * Per-screen spots — pure policy for where each screen stopped in an item.
 *
 * One progress record per content id keeps its legacy single playhead (every
 * current reader — fitness, piano, school, Player resume — reads that) and,
 * beside it, a `spots` map keyed by stable device id:
 *
 *   spots:
 *     'fleet:livingroom-tv': { playhead, duration, percent, lastPlayed }
 *     'browser:c74fee96a6134c13': { ... }
 *   lastDevice: 'browser:c74fee96a6134c13'
 *
 * Device ids are the `X-Dayside-Device` values minted by
 * `frontend/src/lib/deviceIdentity.js`: `fleet:<devices.yml key>` for a
 * rendered screen, `browser:<token>` for any other browser. The prefix is
 * required. `ephemeral:` ids die with the page, so a spot keyed by one could
 * never be continued and is refused; so is a User-Agent fallback, which is not
 * an identity.
 *
 * One reserved key, `legacy`, holds the single playhead a record had before
 * its first spot-aware write (see seedLegacySpot). No client can write it.
 *
 * Thresholds are the RQ-FIND-12 defaults (requirements NF-DEF):
 *   - unfinished once 5 minutes OR 5% has been played;
 *   - finished "once the credits start" — read as the default completion rule,
 *     90% played (shared/contracts/media/watchCompletion.mjs, also behind
 *     MediaProgress.isWatched), unless the record carries its library's own rule
 *     (`completionRule`, from the household's `watch_completion`).
 *
 * @module domains/content/services/mediaSpots
 */

import { isWatchComplete, DEFAULT_RULE } from "#shared/contracts/media/watchCompletion.mjs";
import { resumePlaces } from "#shared/contracts/media/resumePlaces.mjs";

export const SPOT_DEFAULTS = Object.freeze({
  unfinishedMinSeconds: 300,
  unfinishedMinPercent: 5,
  finishedPercent: 90,
});

const DEVICE_ID_PATTERN = /^(fleet|browser):[A-Za-z0-9._-]{1,96}$/;

/** Reserved spot key for a pre-spots single playhead. */
export const LEGACY_SPOT_KEY = 'legacy';

/**
 * Accept a device id that can key a spot, or null. The `fleet:` / `browser:`
 * prefix is required — a bare name is not promoted.
 * @param {unknown} raw
 * @returns {string|null}
 */
export function normalizeSpotDeviceId(raw) {
  if (typeof raw !== 'string') return null;
  const value = raw.trim();
  return DEVICE_ID_PATTERN.test(value) ? value : null;
}

/**
 * @param {string|null} deviceId
 * @returns {'screen'|'browser'|'unknown'}
 */
export function spotDeviceKind(deviceId) {
  if (typeof deviceId !== 'string') return 'unknown';
  if (deviceId.startsWith('fleet:')) return 'screen';
  if (deviceId.startsWith('browser:')) return 'browser';
  return 'unknown';
}

/**
 * The fleet (devices.yml) id of a spot device, or null for a browser.
 * @param {string|null} deviceId
 * @returns {string|null}
 */
export function fleetIdOf(deviceId) {
  return typeof deviceId === 'string' && deviceId.startsWith('fleet:') ? deviceId.slice(6) : null;
}

/**
 * @param {{playhead?:number, duration?:number, percent?:number|null}} spot
 * @returns {number} 0-100
 */
export function spotPercent(spot) {
  const playhead = Number(spot?.playhead) || 0;
  const duration = Number(spot?.duration) || 0;
  if (duration > 0) return Math.round((playhead / duration) * 100);
  const stored = Number(spot?.percent);
  return Number.isFinite(stored) ? stored : 0;
}

/** The thresholds a record is judged by: its library's own rule for "finished" where it carries one. */
const policyOf = (record) => (record?.completionRule ? { ...SPOT_DEFAULTS, rule: record.completionRule } : SPOT_DEFAULTS);

export function isSpotFinished(spot, policy = policyOf(spot)) {
  return isWatchComplete(
    { percent: spotPercent(spot), playhead: Number(spot?.playhead) || 0, duration: Number(spot?.duration) || 0 },
    policy.rule ?? { ...DEFAULT_RULE, minPercent: policy.finishedPercent },
  );
}

export function isSpotOpen(spot, policy = SPOT_DEFAULTS) {
  if (!spot || isSpotFinished(spot, policy)) return false;
  const playhead = Number(spot.playhead) || 0;
  return playhead >= policy.unfinishedMinSeconds || spotPercent(spot) >= policy.unfinishedMinPercent;
}

/**
 * Return a new spots map with `deviceId`'s spot set. Never mutates.
 * @param {Object|null|undefined} spots
 * @param {string} deviceId
 * @param {{playhead:number, duration:number, at:string}} sample
 */
export function recordSpot(spots, deviceId, { playhead, duration, at }) {
  const next = { ...(spots || {}) };
  next[deviceId] = {
    playhead,
    duration,
    percent: spotPercent({ playhead, duration }),
    lastPlayed: at,
  };
  return next;
}

/**
 * Whether a record's spots speak for it: a NON-EMPTY spots map. A record whose
 * spots were cleared (marked watched/unwatched) is judged by its single
 * playhead again, so later playback without a device id still shows.
 */
export function hasSpotHistory(record) {
  return Boolean(record?.spots && Object.keys(record.spots).length > 0);
}

/**
 * On the first spot-aware write to a record without spot history, its open
 * single playhead becomes a `legacy` spot so the place someone stopped before
 * spots existed is not lost. Returns the spots to start from.
 */
export function seedLegacySpot(record, policy = SPOT_DEFAULTS) {
  if (!record || hasSpotHistory(record) || !isSpotOpen(record, policy)) return { ...(record?.spots || {}) };
  return {
    [LEGACY_SPOT_KEY]: {
      playhead: Number(record.playhead) || 0,
      duration: Number(record.duration) || 0,
      percent: spotPercent(record),
      lastPlayed: record.lastPlayed ?? null,
    },
  };
}

/**
 * Drop the legacy spot once any screen has played past it — that viewing has
 * evidently been carried on.
 */
export function retireLegacySpot(spots, playhead) {
  const legacy = spots?.[LEGACY_SPOT_KEY];
  if (!legacy || !(Number(playhead) >= (Number(legacy.playhead) || 0))) return spots;
  const next = { ...spots };
  delete next[LEGACY_SPOT_KEY];
  return next;
}

/**
 * Open (unfinished) spots of a progress record, newest first.
 * A legacy record without spot history contributes its single playhead as one
 * anonymous spot (`deviceId: null`) so carry-on keeps working across the
 * change.
 * @param {Object} record
 * @returns {Array<{deviceId:string|null, playhead:number, duration:number, percent:number, lastPlayed:string|null}>}
 */
export function openSpotsOf(record, policy = policyOf(record)) {
  if (!record) return [];
  if (!hasSpotHistory(record)) {
    const legacy = {
      deviceId: null,
      playhead: Number(record.playhead) || 0,
      duration: Number(record.duration) || 0,
      percent: spotPercent(record),
      lastPlayed: record.lastPlayed ?? null,
    };
    return isSpotOpen(legacy, policy) ? [legacy] : [];
  }
  return Object.entries(record.spots || {})
    .map(([deviceId, spot]) => ({
      deviceId,
      playhead: Number(spot?.playhead) || 0,
      duration: Number(spot?.duration) || 0,
      percent: spotPercent(spot),
      lastPlayed: spot?.lastPlayed ?? null,
    }))
    .filter((spot) => isSpotOpen(spot, policy))
    .sort((a, b) => compareTimestamps(b.lastPlayed, a.lastPlayed));
}

/**
 * When an item was last finished, as epoch ms, or NaN. `lastCompletedAt` says it; a record from before that was
 * stamped has only its first finish (`completedAt`) and the places that stand at the end.
 */
function finishedAt(record) {
  const ends = [record, ...Object.values(record.spots || {})].filter((place) => isSpotFinished(place, policyOf(record)));
  const known = [record.lastCompletedAt, record.completedAt, ...ends.map(({ lastPlayed }) => lastPlayed)]
    .map(timestampEpoch).filter(Number.isFinite);
  return known.length ? Math.max(...known) : NaN;
}

/** Whether a spot was left before the item was finished (on any device). */
export function isFromBeforeFinish(record, spot) {
  const end = finishedAt(record);
  return Number.isFinite(end) && !(timestampEpoch(spot?.lastPlayed) > end);
}

/**
 * The places a play can go on from, the one it takes first. The rule, in words, is at the top of
 * shared/contracts/media/resumePlaces.mjs; the Media pages offer the same.
 * @param {Object} record
 * @param {string|null} [mediaType] what plays: listening counts from 30 s in
 */
export function placesOf(record, mediaType = null) {
  const last = {
    deviceId: record.lastDevice ?? null,
    playhead: Number(record.playhead) || 0,
    duration: Number(record.duration) || 0,
    percent: spotPercent(record),
    lastPlayed: record.lastPlayed ?? null,
  };
  const others = hasSpotHistory(record) ? openSpotsOf(record).filter((spot) => !isFromBeforeFinish(record, spot)) : [];
  return resumePlaces({ last, others, finished: isSpotFinished(record), watchTime: record.watchTime }, mediaType);
}

/** A record standing at one of its places. */
export function atPlace(record, { deviceId, playhead, duration, percent, lastPlayed }) {
  return { ...record, playhead, duration, percent, lastPlayed, lastDevice: deviceId };
}

/**
 * The record at the place a play goes on from: itself, or a copy at another device's place.
 * @template {Object|null} T
 * @param {T} record
 * @param {string|null} [mediaType]
 * @returns {T|Object}
 */
export function placeToResume(record, mediaType = null) {
  const first = record ? placesOf(record, mediaType)[0] : null;
  return !first || first.deviceId === (record.lastDevice ?? null) ? record : atPlace(record, first);
}

// Reading a local time is slow (the zone's rules), and a household list reads the
// same few thousand stamps several times over on every build.
const PARSED_STAMPS_KEPT = 50_000;
const parsedStamps = new Map();

/**
 * Epoch ms for the timestamp shapes progress records carry: the local
 * `YYYY-MM-DD HH:mm:ss` written by play/log, and ISO strings written by sync.
 * @param {string|null|undefined} value
 * @returns {number} NaN when absent/unparseable
 */
export function timestampEpoch(value) {
  if (typeof value !== 'string' || !value) return NaN;
  const known = parsedStamps.get(value);
  if (known !== undefined) return known;
  const normalized = /^\d{4}-\d{2}-\d{2} \d{2}:\d{2}/.test(value) ? value.replace(' ', 'T') : value;
  const epoch = Date.parse(normalized);
  if (parsedStamps.size >= PARSED_STAMPS_KEPT) parsedStamps.clear();
  parsedStamps.set(value, epoch);
  return epoch;
}

/** Comparator helper: missing timestamps sort last. */
export function compareTimestamps(a, b) {
  const ea = timestampEpoch(a);
  const eb = timestampEpoch(b);
  const va = Number.isFinite(ea) ? ea : -Infinity;
  const vb = Number.isFinite(eb) ? eb : -Infinity;
  if (va === vb) return 0;
  return va < vb ? -1 : 1;
}

/**
 * A new list, newest stamp first (missing stamps last, ties keep their order).
 * Each stamp is read once: a comparator that parses both sides on every
 * comparison took most of the time of a household list over thousands of records.
 * @template T
 * @param {T[]} items
 * @param {(item: T) => string|null|undefined} [stampOf]
 * @returns {T[]}
 */
export function newestFirst(items, stampOf = (item) => item.lastPlayed) {
  return items
    .map((item) => {
      const at = timestampEpoch(stampOf(item));
      return { item, at: Number.isFinite(at) ? at : -Infinity };
    })
    .sort((a, b) => (a.at === b.at ? 0 : (a.at < b.at ? 1 : -1)))
    .map(({ item }) => item);
}

/**
 * Fold a merged duplicate screen's spot onto the screen it was merged into.
 * Newest spot wins the target key; nothing is dropped — when both screens
 * hold a spot, the older one stays under the duplicate's key (the registry
 * lists that id as an alias), so an unmerge can swap them back.
 *
 * @param {{spots?:Object, lastDevice?:string|null}} record
 * @param {string} fromId - the duplicate (merged away)
 * @param {string} intoId - the screen it was merged into
 * @returns {{spots:Object, lastDevice:string|null, move:'moved'|'swapped'}|null} null = nothing to fold
 */
export function foldSpot(record, fromId, intoId) {
  const spots = record?.spots || {};
  const mine = spots[fromId];
  if (!mine) return null;
  const theirs = spots[intoId];
  if (theirs && compareTimestamps(mine.lastPlayed, theirs.lastPlayed) <= 0) return null;
  const next = { ...spots, [intoId]: mine };
  if (theirs) next[fromId] = theirs;
  else delete next[fromId];
  const lastDevice = record?.lastDevice === fromId ? intoId : (record?.lastDevice ?? null);
  return { spots: next, lastDevice, move: theirs ? 'swapped' : 'moved' };
}

/**
 * Undo foldSpot after an unmerge. Only when the target's spot is still the
 * one that was folded (`lastPlayed` unchanged) — a spot the target has played
 * on since belongs to the target now and is left alone.
 *
 * @param {{spots?:Object, lastDevice?:string|null}} record
 * @param {string} fromId
 * @param {string} intoId
 * @param {{move:'moved'|'swapped', lastPlayed:string, lastDevice?:string|null}} fold - what foldSpot did
 * @returns {{spots:Object, lastDevice:string|null}|null}
 */
export function unfoldSpot(record, fromId, intoId, fold) {
  const spots = record?.spots || {};
  const folded = spots[intoId];
  if (!folded || folded.lastPlayed !== fold?.lastPlayed) return null;
  const next = { ...spots, [fromId]: folded };
  if (fold.move === 'swapped' && spots[fromId]) next[intoId] = spots[fromId];
  else delete next[intoId];
  const lastDevice = fold.lastDevice !== undefined && record?.lastDevice === intoId ? fold.lastDevice : (record?.lastDevice ?? null);
  return { spots: next, lastDevice };
}
