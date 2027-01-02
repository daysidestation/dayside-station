// History (job 6): pure presentation rules for GET /media/household/history.
// Days ("Today", "Yesterday", then dates) and clock times are the household's
// (the response's `tz`, and each sitting's `localTime` date), not this
// browser's. A sitting's name, its times ("8:28 AM" over "to 9:08"), its
// support line ("<screen> · 7 songs") and what Play again replays. No React, no fetch. Every string is words: a row from before
// play contexts (no kind, no title) never shows an id or "undefined".
// Spec: __docs/reference/media/media-app.md, "History (job 6)".
import { kindNouns, kindWord } from "../../../../../__capabilities/content-catalog/browser/kind-labels.mjs";
import { FILE_AUDIO, FILE_VIDEO, formatLeft, readableTitle } from "../household/householdModel.js";

/** Kinds whose row carries ▶: an app's or a routine's plays are its own to start. */
const PLAYABLE_KINDS = new Set(['media', 'occasion', 'ambient']);

const MAX_REPLAYED = 50;
const LOCAL_DATE = /^(\d{4})-(\d\d)-(\d\d)/;

function parseInstant(value) {
  if (typeof value !== 'string' || !value) return null;
  const t = Date.parse(value);
  return Number.isFinite(t) ? new Date(t) : null;
}

/** The zone if this browser knows it, else undefined (the browser's own). */
function zone(tz) {
  if (typeof tz !== 'string' || !tz) return undefined;
  try {
    new Intl.DateTimeFormat([], { timeZone: tz });
    return tz;
  } catch {
    return undefined;
  }
}

/** "YYYY-MM-DD" of an instant in the zone. */
function dateIn(date, tz) {
  return new Intl.DateTimeFormat('en-CA', { timeZone: zone(tz), year: 'numeric', month: '2-digit', day: '2-digit' }).format(date);
}

function dayNumber(key) {
  const m = LOCAL_DATE.exec(key);
  return m ? Date.UTC(Number(m[1]), Number(m[2]) - 1, Number(m[3])) / 86_400_000 : null;
}

/**
 * The household date a sitting started on: its `localTime` date (written in
 * the household's zone), else its start read in `tz`.
 */
export function sittingDate(sitting, tz) {
  const local = typeof sitting?.localTime === 'string' ? LOCAL_DATE.exec(sitting.localTime) : null;
  if (local) return local[0];
  const date = parseInstant(sitting?.startedAt);
  return date ? dateIn(date, tz) : null;
}

/** "Today", "Yesterday", "Mon, Nov 30" (with the year when it is not this one), for a household date. */
export function dayLabel(key, { tz, now = new Date() } = {}) {
  const today = dateIn(now, tz);
  const days = dayNumber(today) - dayNumber(key);
  if (days <= 0) return 'Today';
  if (days === 1) return 'Yesterday';
  const m = LOCAL_DATE.exec(key);
  const noon = new Date(Date.UTC(Number(m[1]), Number(m[2]) - 1, Number(m[3]), 12));
  const options = { weekday: 'short', month: 'short', day: 'numeric', timeZone: 'UTC' };
  if (m[1] !== today.slice(0, 4)) options.year = 'numeric';
  return noon.toLocaleDateString([], options);
}

/** "Friday, December 25" for a household date: what "Today" and "Yesterday" stand for. */
export function dayDate(key, { tz, now = new Date() } = {}) {
  const m = LOCAL_DATE.exec(key ?? '');
  if (!m) return null;
  const noon = new Date(Date.UTC(Number(m[1]), Number(m[2]) - 1, Number(m[3]), 12));
  const options = { weekday: 'long', month: 'long', day: 'numeric', timeZone: 'UTC' };
  if (m[1] !== dateIn(now, tz).slice(0, 4)) options.year = 'numeric';
  return noon.toLocaleDateString([], options);
}

const startOf = (sitting) => Date.parse(sitting?.startedAt) || 0;

/**
 * Sittings grouped by the household date they started on.
 * Days are newest first, and so are a day's sittings by the time they
 * started: the row shows that time, so the list reads down the clock. Today
 * and Yesterday also carry the date they stand for (`date`).
 * A sitting whose start cannot be read goes under "Earlier".
 * @returns {Array<{key: string, label: string, date: string|null, sittings: Object[]}>}
 */
export function groupByDay(sittings, { tz, now = new Date() } = {}) {
  const days = [];
  const byKey = new Map();
  for (const sitting of Array.isArray(sittings) ? sittings : []) {
    if (!sitting || typeof sitting !== 'object') continue;
    const key = sittingDate(sitting, tz) ?? 'earlier';
    let day = byKey.get(key);
    if (!day) {
      const label = key === 'earlier' ? 'Earlier' : dayLabel(key, { tz, now });
      const date = label === 'Today' || label === 'Yesterday' ? dayDate(key, { tz, now }) : null;
      day = { key, label, date, sittings: [] };
      byKey.set(key, day);
      days.push(day);
    }
    day.sittings.push(sitting);
  }
  for (const day of days) day.sittings.sort((a, b) => startOf(b) - startOf(a));
  return days;
}

/** The hour (0-23) an instant falls in, in the household's zone; null when it has no time. */
function hourIn(value, tz) {
  const date = parseInstant(value);
  if (!date) return null;
  const hour = Number(new Intl.DateTimeFormat('en-US', { hour: 'numeric', hourCycle: 'h23', timeZone: zone(tz) }).format(date));
  return Number.isFinite(hour) ? hour % 24 : null;
}

// Newest first, as a day's sittings are listed.
const PARTS = [
  { key: 'night', label: 'Night', from: 21 },
  { key: 'evening', label: 'Evening', from: 17 },
  { key: 'afternoon', label: 'Afternoon', from: 12 },
  { key: 'morning', label: 'Morning', from: 5 },
  { key: 'early', label: 'Early morning', from: 0 },
];

/** The part of the day a sitting started in: { key, label }; null when it has no start time. */
export function partOfDay(sitting, tz) {
  const hour = hourIn(sitting?.startedAt, tz);
  if (hour == null) return null;
  const { key, label } = PARTS.find((part) => hour >= part.from);
  return { key, label };
}

/**
 * One day's sittings (already newest first) as runs by part of the day:
 * [{ key, label, sittings }]. A sitting with no start time joins the run before it.
 */
export function groupByPart(sittings, tz) {
  const parts = [];
  for (const sitting of Array.isArray(sittings) ? sittings : []) {
    const part = partOfDay(sitting, tz);
    const last = parts[parts.length - 1];
    if (last && (!part || part.key === last.key)) last.sittings.push(sitting);
    else parts.push({ key: part?.key ?? 'unknown', label: part?.label ?? null, sittings: [sitting] });
  }
  return parts;
}

function clockParts(date, tz) {
  const parts = new Intl.DateTimeFormat([], { hour: 'numeric', minute: '2-digit', timeZone: zone(tz) }).formatToParts(date);
  const period = parts.find((p) => p.type === 'dayPeriod')?.value ?? '';
  const time = parts.filter((p) => p.type !== 'dayPeriod').map((p) => p.value).join('').trim();
  return { time, period };
}

/** "8:28 AM" in the household's zone; one time. */
export function clockLabel(value, tz) {
  const date = parseInstant(value);
  if (!date) return null;
  const { time, period } = clockParts(date, tz);
  return period ? `${time} ${period}` : time;
}

/**
 * "8:28 to 9:08 AM", "11:40 AM to 12:10 PM", or one time when both are the
 * same minute. The end is the last play's START: the ledger records starts only.
 */
export function spanLabel(from, to, tz) {
  const a = parseInstant(from);
  const b = parseInstant(to);
  if (!a) return b ? clockLabel(to, tz) : null;
  if (!b) return clockLabel(from, tz);
  const start = clockParts(a, tz);
  const end = clockParts(b, tz);
  if (start.time === end.time && start.period === end.period) return clockLabel(from, tz);
  const tail = end.period ? `${end.time} ${end.period}` : end.time;
  if (start.period === end.period) return `${start.time} to ${tail}`;
  return `${start.period ? `${start.time} ${start.period}` : start.time} to ${tail}`;
}

/**
 * The row's time column: when the sitting started, and for a longer one the
 * start of its last play as "to 9:08" (with its half of the day only when
 * that differs from the start's).
 * @returns {{start: string, end: string|null}|null}
 */
export function sittingTimes(sitting, tz) {
  const a = parseInstant(sitting?.startedAt);
  if (!a) return null;
  const start = clockLabel(sitting.startedAt, tz);
  const b = parseInstant(sitting?.lastStartedAt);
  if (!b) return { start, end: null };
  const from = clockParts(a, tz);
  const to = clockParts(b, tz);
  if (from.time === to.time && from.period === to.period) return { start, end: null };
  return { start, end: `to ${from.period === to.period || !to.period ? to.time : `${to.time} ${to.period}`}` };
}

/** The kind of an item: its own, else what its file name says it is. */
function itemType(item) {
  if (item?.type) return item.type;
  const title = typeof item?.title === 'string' ? item.title : '';
  if (FILE_VIDEO.test(title)) return 'video';
  if (FILE_AUDIO.test(title)) return 'track';
  return null;
}

/** An item's name in History, which says its show or album on a line of its own: a file named for its date alone is that date. */
export const itemTitle = (row) => readableTitle(row, { saidParent: true });

/**
 * A played item with what a catalog read (GET /api/v1/info/…) says about it:
 * its full name, picture, kind and the album or show it is from. What the
 * history read already gave wins, except the name: the catalog's is the whole
 * one where a player reported it cut short. No read, or a read of another
 * item: the row as it was.
 */
export function describedRow(row, info) {
  if (!row || !info || typeof info !== 'object') return row;
  const id = info.contentId ?? info.id;
  if (id && row.contentId && id !== row.contentId) return row;
  const text = (value) => (typeof value === 'string' && value.trim() ? value.trim() : null);
  const meta = info.metadata && typeof info.metadata === 'object' ? info.metadata : {};
  return {
    ...row,
    title: text(info.title) ?? row.title ?? null,
    thumbnail: row.thumbnail ?? text(info.thumbnail) ?? text(info.image),
    art: row.thumbnail ? row.art : info.art ?? row.art,
    type: row.type ?? text(info.type),
    grandparentTitle: row.grandparentTitle ?? text(meta.grandparentTitle) ?? undefined,
    parentTitle: row.parentTitle ?? text(meta.parentTitle) ?? undefined,
    parentIndex: row.parentIndex ?? meta.parentIndex,
    itemIndex: row.itemIndex ?? meta.itemIndex,
  };
}

/**
 * A sitting whose first item the history read could not describe (no picture
 * anywhere in it), with that item as a catalog read describes it. A label that
 * was only that item's stored name or id becomes its real name.
 */
export function describedSitting(sitting, info) {
  const items = Array.isArray(sitting?.items) ? sitting.items : [];
  const at = items.findIndex((item) => item?.contentId);
  if (at < 0 || !info) return sitting;
  const stored = items[at];
  const row = describedRow(stored, info);
  if (row === stored) return sitting;
  const label = typeof sitting.label === 'string' ? sitting.label.trim() : '';
  const wasItsName = label && (label === stored.title?.trim?.() || label === localId(stored.contentId));
  return {
    ...sitting,
    items: items.map((item, index) => (index === at ? row : item)),
    label: wasItsName && row.title ? row.title : sitting.label,
  };
}

/** The content id a sitting's row should look up, or null: its first item, when no item of it has a picture. */
export function sittingLookupId(sitting) {
  const items = Array.isArray(sitting?.items) ? sitting.items : [];
  if (items.some((item) => item?.thumbnail)) return null;
  const first = items.find((item) => typeof item?.contentId === 'string' && item.contentId);
  return first ? first.contentId : null;
}

function localId(contentId) {
  const id = typeof contentId === 'string' ? contentId : '';
  return id.includes(':') ? id.slice(id.indexOf(':') + 1) : id;
}

/** "7 songs", "2 episodes"; "3 plays" when the kinds are mixed or unknown. */
export function countLabel(sitting) {
  const count = Number.isFinite(sitting?.count) ? sitting.count : (sitting?.items?.length ?? 0);
  const known = (Array.isArray(sitting?.items) ? sitting.items : []).map(itemType).filter(Boolean);
  const types = new Set(known);
  const noun = types.size === 1 ? kindNouns({ type: [...types][0] }) : null;
  const [one, many] = noun ?? ['play', 'plays'];
  return `${count} ${count === 1 ? one : many}`;
}

const NOTHING_NAMED = 'Something played';
/** What the server calls a sitting it has no better name for. */
const GENERIC_MUSIC = 'Music';
const GENERIC_LIST = 'A household list';
const LIST_SLUG = /^[a-z]+:([a-z][a-z0-9]*(?:-[a-z0-9]+)*)$/;

/** Background music named by its first song rather than "Music" (every such row said the same). */
function firstSong(sitting) {
  if (sitting?.kind !== 'ambient') return null;
  const first = (Array.isArray(sitting.items) ? sitting.items : []).find((item) => item?.contentId);
  if (!first) return null;
  const title = itemTitle(first);
  return title.startsWith('Untitled') ? null : title;
}

/** A saved list the server could not name, by the words of its own key ("query:christmas-lookback" → "Christmas lookback"). */
function listWords(sitting) {
  const slug = LIST_SLUG.exec(typeof sitting?.launchedFrom?.id === 'string' ? sitting.launchedFrom.id : '')?.[1];
  if (!slug || !/[a-z]{3}/.test(slug)) return null;
  const words = slug.replace(/-/g, ' ');
  return words[0].toUpperCase() + words.slice(1);
}

/**
 * The sitting's name; never empty, never an id. The server's label, except
 * where that label is the same for every row of its kind: background music
 * reads as its first song, and a list with no name of its own as the words
 * of its key.
 */
export function sittingTitle(sitting) {
  const label = typeof sitting?.label === 'string' ? sitting.label.trim() : '';
  if (label === GENERIC_MUSIC) return firstSong(sitting) ?? label;
  if (label === GENERIC_LIST) return listWords(sitting) ?? label;
  // A label that is only the played item's id (the catalog could not name it) reads as that item does.
  const first = (Array.isArray(sitting?.items) ? sitting.items : []).find((item) => item?.contentId);
  if (label && first && (label === first.contentId || label === localId(first.contentId))) return itemTitle(first);
  return label || NOTHING_NAMED;
}

/** How many more items a sitting named by its first song holds ("+4"), else 0. */
export function sittingMore(sitting) {
  const label = typeof sitting?.label === 'string' ? sitting.label.trim() : '';
  if (label !== GENERIC_MUSIC || !firstSong(sitting)) return 0;
  const count = Number.isFinite(sitting?.count) ? sitting.count : (sitting?.items?.length ?? 0);
  return Math.max(0, count - 1);
}

/** Sittings of one song or a run of songs on a speaker: the list's small rows. */
export function isMinorSitting(sitting) {
  return sitting?.kind === 'ambient';
}

const capital = (name) => (name ? name[0].toUpperCase() + name.slice(1) : null);

/** The household's names for devices, with this one by what it is: "This browser" (fleet/thisPage.js). */
export const playedOn = (nameFor, here) => (id) => {
  const name = nameFor?.(id) ?? null;
  return name === 'this device' ? here : capital(name);
};

/** The device a sitting played on, by name; "A browser" for one nobody named. */
export function sittingScreen(sitting, nameFor) {
  return sitting?.deviceId ? capital(nameFor?.(sitting.deviceId) ?? null) : null;
}

/** Device ids by name, each name once, in the alphabet; browsers nobody named come last, as one. */
export function sittingDevices(deviceIds, nameFor) {
  const unnamed = capital(nameFor?.('browser:~') ?? null);
  return [...new Set(deviceIds.map((deviceId) => sittingScreen({ deviceId }, nameFor)).filter(Boolean))]
    .sort((a, b) => (a === unnamed) - (b === unnamed) || a.localeCompare(b));
}

const NOW_WORDS = { playing: 'Playing now', paused: 'Paused now' };

/** One chapter of a longer recording (`plex:778418#20`, a song of a concert). */
const isChapter = (row) => /#\d+$/.test(String(row?.contentId ?? ''));

/** How far an item got: "Playing now", "Finished", "Stopped 10 min before the end"; null when nobody knows, or it had not begun. A place on another device says which.
 * Nothing for what ran beside a workout (`surface`: the app of its sitting), nor for a chapter: the place is in the whole video, whose end nobody was on the way to. */
export function placeWords(row, nameFor, surface = null) {
  if (NOW_WORDS[row?.now]) return NOW_WORDS[row.now];
  if (surface === 'fitness' || isChapter(row)) return null;
  const place = row?.place;
  if (!place) return null;
  const there = place.deviceId ? nameFor?.(place.deviceId) ?? null : null;
  // Mid-sentence, a name that is only a kind is lower case: "on this browser".
  const on = there ? ` on ${there.replace(/^(This|A)(?= (browser|phone|tablet|device|app|computer)\b)/, (word) => word.toLowerCase())}` : '';
  if (place.finished) return `Finished${on}`;
  if (!(place.playhead > 0) || !(place.duration > 0)) return null;
  const left = Math.max(0, place.duration - place.playhead);
  return `Stopped ${left < 30 ? 'under a minute' : formatLeft(place.playhead, place.duration).replace(/ left$/, '')} before the end${on}`;
}

/** Where a play from History starts: the place the server's rule gives, the one the row tells; else the beginning.
 * A chapter's place is in its whole recording: it starts at its own beginning (`segment`). */
export function playStart(row) {
  const place = row?.place;
  return { startAt: place && !place.finished && !isChapter(row) ? place.playhead : 0 };
}

/**
 * The row's support line; the times have their own column. Several items:
 * "<screen> · 7 songs". One item: its place in its series ("S2 E4"), its title, or when the row's
 * name is already that title, who or what it is from, else its kind; then how far it got
 * ("Den TV · Film · Stopped 10 min before the end").
 */
export function sittingWhereLine(sitting, nameFor) {
  const screen = sittingScreen(sitting, nameFor);
  const items = Array.isArray(sitting?.items) ? sitting.items : [];
  if ((sitting?.count ?? items.length) > 1) return [screen, countLabel(sitting)].filter(Boolean).join(' · ');
  const only = items[0];
  const title = only ? itemTitle(only) : null;
  const name0 = sittingTitle(sitting);
  const named = title && !title.startsWith('Untitled') && !name0.startsWith(title) ? title : null;
  const from = named ? null : [only?.grandparentTitle, only?.parentTitle]
    .find((t) => typeof t === 'string' && t.trim() && !name0.startsWith(t.trim()));
  const about = named ?? (from ? from.trim() : null);
  const word = only ? kindWord({ ...only, type: itemType(only) }) : null;
  return [screen, about && !/^S\d/.test(word ?? '') ? null : word, about, placeWords(only, nameFor, sitting.surface)].filter(Boolean).join(' · ');
}

/** An item's artist, show or album: the first of them it has that is not its own name. */
export function itemFrom(row, title = itemTitle(row)) {
  const from = [row?.grandparentTitle, row?.parentTitle].find((t) => typeof t === 'string' && t.trim() && t.trim() !== title);
  return from ? from.trim() : null;
}

/**
 * The one picture every item of a sitting shares (an album's cover), or null:
 * two or more items, and every picture the read gave is the same one. Such a
 * sitting opens as a numbered track list with the cover shown once, on the
 * sitting, not on every row.
 */
export function sharedCover(sitting) {
  const items = (Array.isArray(sitting?.items) ? sitting.items : []).filter((item) => item?.contentId);
  if (items.length < 2) return null;
  const covers = new Set(items.map((item) => item.thumbnail).filter(Boolean));
  return covers.size === 1 ? [...covers][0] : null;
}

/** Who or what a shared-cover sitting's items are all from ("Nintendo"), or null when they differ or none says. */
export function sharedFrom(sitting) {
  if (!sharedCover(sitting)) return null;
  const all = new Set(sitting.items.filter((item) => item?.contentId && item.thumbnail).map((item) => itemFrom(item)));
  return all.size === 1 ? [...all][0] : null;
}

/** An opened sitting lists this many items at a time. */
export const SHOWN_ITEMS = 8;

/**
 * A long sitting's items, eight at a time: the rows of the window that starts
 * at `start`, and what the lines under them say and lead to ("9–16 of 35
 * songs" forward, "1–8" back). A sitting of up to ten is one window with no
 * lines: one that hid a row or two would save nothing.
 * @returns {{rows: Array, start: number, next: {start: number, label: string}|null, back: {start: number, label: string}|null}}
 */
export function itemWindow(sitting, rows, start = 0) {
  const list = Array.isArray(rows) ? rows : [];
  if (list.length <= SHOWN_ITEMS + 2) return { rows: list, start: 0, next: null, back: null };
  const last = Math.floor((list.length - 1) / SHOWN_ITEMS) * SHOWN_ITEMS;
  const at = Math.min(Math.max(0, Math.floor((Number(start) || 0) / SHOWN_ITEMS) * SHOWN_ITEMS), last);
  const range = (from) => {
    const to = Math.min(from + SHOWN_ITEMS, list.length);
    return to - from === 1 ? `${to}` : `${from + 1}–${to}`;
  };
  const noun = countLabel({ ...sitting, count: list.length });
  return {
    rows: list.slice(at, at + SHOWN_ITEMS),
    start: at,
    next: at < last ? { start: at + SHOWN_ITEMS, label: `${range(at + SHOWN_ITEMS)} of ${noun}` } : null,
    back: at > 0 ? { start: at - SHOWN_ITEMS, label: range(at - SHOWN_ITEMS) } : null,
  };
}

/** "to 10:04 PM": when a sitting's last play started, for the line under a long sitting's window of items. */
export function sittingEnd(sitting, tz) {
  const end = clockLabel(sitting?.lastStartedAt, tz);
  return end && end !== clockLabel(sitting?.startedAt, tz) ? `to ${end}` : null;
}

/** "Today, 4:48 to 5:31 PM": when a sitting happened, for the opened sitting's heading. */
export function sittingWhen(sitting, { tz, now = new Date() } = {}) {
  const key = sittingDate(sitting, tz);
  const span = spanLabel(sitting?.startedAt, sitting?.lastStartedAt, tz);
  return [key ? dayLabel(key, { tz, now }) : null, span].filter(Boolean).join(', ');
}

/** Whether the sitting can be played again (an app's or a routine's plays cannot). */
export function isPlayableSitting(sitting) {
  return PLAYABLE_KINDS.has(sitting?.kind) && Array.isArray(sitting?.items) && sitting.items.some((item) => item?.contentId);
}

function asLeaf(row) {
  return { id: row.contentId, title: itemTitle(row), thumbnail: row.thumbnail ?? null, type: row.type ?? null, itemType: 'leaf', ...(row.segment ? { segment: row.segment } : {}) };
}

/** A media sitting whose items are all episodes of one show (or one season). */
function oneSeries(items) {
  if (!items.every((item) => item.type === 'episode')) return false;
  const keys = new Set(items.map((item) => item.grandparentId ?? item.parentId ?? null));
  return keys.size === 1 && !keys.has(null);
}

/**
 * What the row's ▶ does. It replays what the sitting played, nothing else:
 * - a single item, or a show or season (a media sitting of episodes of one series) whose last
 *   episode was left open: `continue` that item, from where it was left or from its start (playStart);
 * - anything else (a show watched to the end, an occasion, ambient listening, an album, a playlist, a
 *   mix): `queue` the sitting's own items, in played order (`played`: one that came round
 *   again plays again), at most 50, the first from its start.
 * Never a list id: what a list holds now is not what was played.
 * @returns {{mode: 'continue', item: Object, start: Object}|{mode: 'queue', items: Object[], start: Object}|null}
 */
export function sittingPlayTarget(sitting) {
  if (!isPlayableSitting(sitting)) return null;
  const items = sitting.items.filter((item) => item?.contentId);
  const byId = new Map(items.map((item) => [item.contentId, item]));
  const order = Array.isArray(sitting.played) ? sitting.played.map((id) => byId.get(id)).filter(Boolean) : [];
  const played = order.length ? order : items;
  if (items.length === 1 || (sitting.kind === 'media' && oneSeries(items))) {
    const newest = order.length ? order.at(-1) : items.reduce((best, item) => ((Date.parse(item.startedAt) || 0) >= (Date.parse(best.startedAt) || 0) ? item : best));
    const start = playStart(newest);
    if (items.length === 1 || start.startAt > 0) return { mode: 'continue', item: asLeaf(newest), start };
  }
  return { mode: 'queue', items: played.slice(0, MAX_REPLAYED).map(asLeaf), start: { startAt: 0 } };
}
