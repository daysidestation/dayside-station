// frontend/src/modules/Media/household/householdModel.js
// Pure presentation rules for the household's shared media memory (tech doc
// §2.4–2.9): screen names, "where they stopped", per-screen spots and the
// play plan they imply (RQ-PLAY-08/09), and the mapping from a household
// entry / suggestion to the item shape every verb already understands.
// No React, no fetch.
import { containerName, ownTitle } from "../../../../../shared/contracts/media/itemName.mjs";
import { resumePlaces } from "../../../../../shared/contracts/media/resumePlaces.mjs";
import { kindLabel, untitled } from "../../../../../__capabilities/content-catalog/browser/kind-labels.mjs";
import { itemKind } from "../habits/mediaHabits.js";
import { deviceName, displayDeviceName } from "../fleet/deviceDisplay.js";

/** `fleet:livingroom-tv` → `livingroom-tv` (the fleet/peek device key). */
export function bareScreenId(id) {
  if (typeof id !== 'string') return id ?? null;
  return id.startsWith('fleet:') ? id.slice('fleet:'.length) : id;
}

/**
 * A name lookup over `GET /api/v1/media/screens`. Accepts screen ids, bare
 * devices.yml keys and merged duplicates (aliases). A raw id never reaches
 * the UI: this device is "this device", an unregistered or unnamed browser
 * "a browser" (displayDeviceName), an unknown fleet key is humanized.
 */
export function createScreenNamer(screensResponse, { selfId = null } = {}) {
  const byId = new Map();
  const lists = [screensResponse?.screens, screensResponse?.notSeenLately, screensResponse?.retired];
  for (const list of lists) {
    for (const screen of Array.isArray(list) ? list : []) {
      if (!screen?.id || !screen.name) continue;
      const name = displayDeviceName(screen.name);
      byId.set(screen.id, name);
      if (screen.screenId) byId.set(screen.screenId, name);
      for (const alias of Array.isArray(screen.aliases) ? screen.aliases : []) byId.set(alias, name);
    }
  }
  return function nameFor(id) {
    if (typeof id !== 'string' || !id) return null;
    // The shared playhead kept from before per-screen spots existed.
    if (id === 'legacy') return EARLIER;
    if (selfId && id === selfId) return 'this device';
    if (byId.has(id)) return byId.get(id);
    if (id.startsWith('browser:') || id.startsWith('ephemeral:')) return displayDeviceName(null);
    const bare = id.replace(/^(fleet|screen):/, '');
    if (byId.has(bare)) return byId.get(bare);
    return deviceName(null, bare);
  };
}

/** What a spot with no screen (written before per-screen spots) is called. */
export const EARLIER = 'earlier';

/** "1 h 20 m on Living Room TV", or "12 m, saved earlier" for a spot with no screen. */
export function spotLine(spot, nameFor, formatPosition = formatDuration) {
  const at = formatPosition(spot?.playhead);
  const id = spot?.deviceId ?? null;
  const where = id && id !== 'legacy' && spot?.kind !== 'unknown' ? (nameFor?.(id) ?? null) : EARLIER;
  return !where || where === EARLIER ? `${at}, saved ${EARLIER}` : `${at} on ${where}`;
}

/** 4800 → "1 h 20 m"; 720 → "12 m". */
export function formatDuration(seconds) {
  if (!Number.isFinite(seconds) || seconds < 0) return null;
  const minutes = Math.floor(seconds / 60);
  if (minutes < 1) return 'under a minute';
  const h = Math.floor(minutes / 60);
  const m = minutes % 60;
  if (h === 0) return `${m} m`;
  return m === 0 ? `${h} h` : `${h} h ${m} m`;
}

/** Where an unfinished item stopped, as time left: "34 min left". */
export function formatLeft(playhead, duration) {
  if (!Number.isFinite(duration) || duration <= 0) return null;
  const left = Math.max(0, duration - (Number.isFinite(playhead) ? playhead : 0));
  const minutes = Math.round(left / 60);
  // A short clip can have under a minute left and most of itself to go.
  if (minutes < 1) return left > duration * 0.1 ? 'under a minute left' : 'almost done';
  const h = Math.floor(minutes / 60);
  const m = minutes % 60;
  if (h === 0) return `${m} min left`;
  return m === 0 ? `${h} h left` : `${h} h ${m} min left`;
}

// Two spots this close are the same place for a person choosing.
const SAME_SPOT_SECONDS = 30;

function spotTime(spot) {
  const t = Date.parse(String(spot?.lastPlayed ?? '').replace(' ', 'T'));
  return Number.isFinite(t) ? t : 0;
}

/** `entry.lastPlace`: a row of Carry on that stands for places from before a finish; anywhere else those are over. */
function openSpots(entry, { over = Boolean(entry?.lastPlace) } = {}) {
  return (Array.isArray(entry?.spots) ? entry.spots : [])
    .filter(spot => spot && Boolean(spot.beforeFinish) === over && spot.open !== false && Number.isFinite(spot.playhead) && spot.playhead > 0)
    .sort((a, b) => spotTime(b) - spotTime(a));
}

/** Those that differ from each other; the first of each. */
function apart(spots) {
  const out = [];
  for (const spot of spots) {
    if (out.some(kept => Math.abs(kept.playhead - spot.playhead) < SAME_SPOT_SECONDS)) continue;
    out.push(spot);
  }
  return out;
}

/** Open spots that differ from each other, newest first. */
export const differingSpots = (entry) => apart(openSpots(entry));

/** The newest place left open from before the item was finished: a second choice, never where a play goes by itself. */
export const earlierPlace = (entry) => entry?.earlierSpots?.[0] ?? openSpots(entry, { over: true })[0] ?? null;

/** Where a play starts whatever places are known: a next episode at its beginning. Empty: the places decide. */
export const fixedStart = (entry) => (entry?.reason === 'next-episode' ? { startAt: 0 } : {});

/** Find an item in priority order, waiting for a higher-priority cold read. It comes back as it stands, not as its row does. */
export function resolveHouseholdEntry(contentId, ...resources) {
  if (contentId) {
    for (const { data, loading = false } of resources) {
      const items = data?.items;
      const entry = Array.isArray(items) ? items.find(item => item?.contentId === contentId) : null;
      if (entry?.lastPlace) return { entry: { ...entry, ...entry.lastPlace, lastPlace: undefined }, pending: false };
      if (entry || loading) return { entry: entry ?? null, pending: !entry };
    }
  }
  return { entry: null, pending: false };
}

/**
 * How a Play should start (PLAY.4a), by the rule the server plays by (shared/contracts/media/resumePlaces.mjs):
 * continue from the one place, ask when devices hold different ones, start from the beginning when none.
 * A game has no place here: it goes on from its own save.
 * @param {object|null} entry a household entry; one with `chosen` goes on from that spot
 * @param {object} [item] what it is, when the entry does not say: listening counts from 30 s in
 */
export function resumePlan(entry, item = entry) {
  const kind = itemKind(item) ?? itemKind(entry);
  if (!entry || kind === 'game') return { kind: 'start' };
  if (entry.chosen) return { kind: 'continue', spot: entry.chosen };
  const { playedOn, playhead, duration, lastPlayed, finished = false, watchTime } = entry;
  const last = { deviceId: (typeof playedOn === 'string' ? playedOn : playedOn?.deviceId) ?? null, playhead, duration, lastPlayed };
  const places = apart(resumePlaces({ last, others: openSpots(entry), finished, watchTime }, kind));
  if (places.length > 1) return { kind: 'choose', spots: places };
  return places.length ? { kind: 'continue', spot: places[0] } : { kind: 'start' };
}

/** Whether a play of this entry goes on from a place, so its button says Resume and not Play. */
export const goesOn = (entry, item = entry) => !('startAt' in fixedStart(entry)) && resumePlan(entry, item).kind !== 'start';

/** "1 h 20 m on Living Room TV · 12 m on Kid's tablet" — only when they differ. */
export function spotsSummary(entry, nameFor) {
  const spots = differingSpots(entry);
  if (spots.length < 2) return null;
  return spots.map(spot => spotLine(spot, nameFor)).join(' · ');
}

/** Household entry / suggestion / ledger row → the item every verb takes. */
export function toItem(entry) {
  if (!entry) return null;
  const id = entry.contentId ?? entry.id;
  if (!id) return null;
  const item = { id, title: entry.title ?? null, thumbnail: entry.thumbnail ?? null, type: entry.type ?? null };
  // The shape of its picture, as the server said it (browse/artShape.js).
  if (entry.art) item.art = entry.art;
  // A chapter: the part of its recording that it is.
  if (entry.segment) item.segment = entry.segment;
  // What it is, where the server or its library says so (shared/itemVerbs.js).
  if (entry.terms) item.terms = entry.terms;
  if (entry.libraryKind) item.libraryKind = entry.libraryKind;
  if (entry.librarySectionTitle) item.librarySectionTitle = entry.librarySectionTitle;
  if (entry.kind === 'collection') item.itemType = 'container';
  else if (entry.kind === 'item') item.itemType = 'leaf';
  return item;
}

export const FILE_VIDEO = /\.(mp4|mov|m4v|mkv|webm|avi)$/i;
export const FILE_AUDIO = /\.(mp3|m4a|flac|ogg|wav)$/i;
const FILE_STAMP = /^(\d{4})-?(\d\d)-?(\d\d)(?:[ _T-]+(\d\d)[.:-]?(\d\d)(?:[.:-]?\d\d)?)?(?=$|[ _-])[ _-]*/;

/** A file name that starts with its date ("2020-12-18 15.57.16.mp4") as words: "Dec 18, 2020, 3:57 PM". */
function fileDate(match) {
  const [, y, mo, d, h, mi] = match.map((part) => (part === undefined ? undefined : Number(part)));
  if (y < 1900 || y > 2200 || mo < 1 || mo > 12 || d < 1 || d > 31) return null;
  const date = new Date(Date.UTC(y, mo - 1, d, h ?? 12, mi ?? 0));
  const options = { month: 'short', day: 'numeric', year: 'numeric', timeZone: 'UTC' };
  if (h !== undefined) Object.assign(options, { hour: 'numeric', minute: '2-digit' });
  return date.toLocaleString([], options);
}

/**
 * A recording the catalog knows only by its file name: `name` is what the file name says beside its date
 * ("2022-12-24 Christmas Message.mp4" is "Christmas Message"), `date` is set where the date is all it says.
 */
function fromFileName(title) {
  const bare = title.replace(FILE_VIDEO, '').replace(FILE_AUDIO, '').trim() || title;
  const stamp = FILE_STAMP.exec(bare);
  if (!stamp) return { name: bare };
  const rest = bare.slice(stamp[0].length).trim();
  if (rest) return { name: rest };
  const date = fileDate(stamp);
  return date ? { date } : { name: bare };
}

/**
 * A history row's title as a person reads it, never an id. A row whose title
 * is missing, or is only its own id ("349220#11", "plex:6944#21": an older
 * ledger row for a surround clip), reads as its show or album, else
 * "Untitled <kind>", else "Untitled". One named only for its date ("20261222")
 * reads as its programme or its kind, and the date: "Teded, Dec 22, 2026".
 * @param {{ saidParent?: boolean }} [options] the programme is said beside the title: the date is enough
 */
export function readableTitle(row, { saidParent = false } = {}) {
  const title = ownTitle(row);
  if (!title) return containerName(row) ?? untitled(row);
  const { name, date } = fromFileName(title);
  if (!date) return name;
  const of = containerName(row) ?? kindLabel(row);
  return saidParent || !of ? date : `${of}, ${date}`;
}

/** The screen an entry last played on, by name. */
export function whereLine(entry, nameFor) {
  const playedOn = entry?.playedOn;
  const id = typeof playedOn === 'string' ? playedOn : playedOn?.deviceId ?? entry?.plays?.[0]?.deviceId ?? null;
  return id ? (nameFor?.(id) ?? null) : null;
}

/** A stored time as a Date: the progress store's local "YYYY-MM-DD HH:mm:ss" or the ledger's ISO one. */
export function parseWhen(value) {
  if (!value) return null;
  const text = String(value);
  const t = Date.parse(/Z|[+-]\d\d:?\d\d$/.test(text) ? text : text.replace(' ', 'T'));
  return Number.isFinite(t) ? new Date(t) : null;
}

function clock(date) {
  return date.toLocaleTimeString([], { hour: 'numeric', minute: '2-digit' });
}

/** "Today 9:05 AM", "Yesterday 9:30 PM", "Mon 7:02 PM", "Sep 28". */
export function playedAtLabel(value, now = new Date()) {
  const date = parseWhen(value);
  if (!date) return null;
  const days = Math.round((startOfDay(now) - startOfDay(date)) / 86_400_000);
  if (days <= 0) return `Today ${clock(date)}`;
  if (days === 1) return `Yesterday ${clock(date)}`;
  if (days < 7) return `${date.toLocaleDateString([], { weekday: 'short' })} ${clock(date)}`;
  const dateOptions = { month: 'short', day: 'numeric' };
  if (date.getFullYear() !== now.getFullYear()) dateOptions.year = 'numeric';
  return date.toLocaleDateString([], dateOptions);
}

const startOfDay = (d) => new Date(d.getFullYear(), d.getMonth(), d.getDate()).getTime();

/** When something was last on, as people say it: "today", "last night", "yesterday", "Saturday", "Sep 28". */
export function playedWhen(value, now = new Date()) {
  const date = parseWhen(value);
  if (!date) return null;
  const days = Math.round((startOfDay(now) - startOfDay(date)) / 86_400_000);
  // Evening until bed, also past midnight.
  if (days === 1 && date.getHours() >= 17) return 'last night';
  if (days <= 0) return date.getHours() < 4 && now.getHours() >= 4 ? 'last night' : 'today';
  if (days === 1) return 'yesterday';
  if (days < 7) return date.toLocaleDateString([], { weekday: 'long' });
  return playedAtLabel(value, now);
}

/** contentId → screen ids it is playing on right now (carry-on `nowOn`). */
export function nowOnScreenIds(nowOn) {
  const map = new Map();
  for (const entry of Array.isArray(nowOn) ? nowOn : []) {
    const id = entry?.contentId;
    if (!id || !entry.deviceId) continue;
    map.set(id, [...(map.get(id) ?? []), entry.deviceId]);
  }
  return map;
}
