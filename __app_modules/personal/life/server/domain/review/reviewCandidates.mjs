/**
 * Review candidates: the dated moments a review can show.
 *
 * A candidate is { ref, date, source, caption, ranked }. The caption is the
 * only text of a moment that leaves this module: it is what the person reads
 * as the label and, when `ranked` is true, what a model is asked about. A
 * caption is built from titles, subjects and counts. A journal message body
 * and a comment body are never part of one.
 */
import { LIMITS, isLocalDate, localDateIn } from "./reviewRules.mjs";

const list = (value) => (Array.isArray(value) ? value : []);
const words = (value) => (typeof value === 'string' || typeof value === 'number' ? String(value) : '');
const idOf = (value) => (typeof value === 'string' || typeof value === 'number' ? String(value) : '');

/** One line of at most 120 characters. */
export function caption(text) {
  return words(text).replace(/\s+/g, ' ').trim().slice(0, LIMITS.label);
}

const joined = (parts) => caption(parts.map(caption).filter(Boolean).join('; '));

function clockTime(timestamp) {
  const match = typeof timestamp === 'string' ? /[T ](\d{2}:\d{2})/.exec(timestamp) : null;
  return match ? match[1] : null;
}

const actions = (data, field) => ['created', 'completed'].flatMap((bucket) => list(data?.[bucket]).map((record) => ({
  key: idOf(record?.id) ? `${idOf(record.id)}:${words(record.action) || bucket}` : '',
  text: record?.[field],
})));

/** Sources with one candidate per record: data to [{ key, text, ranked? }]. */
const RECORDS = {
  gmail: (data) => [...list(data?.sent), ...list(data?.received)].map((record) => ({ key: idOf(record?.id), text: record?.subject })),
  todoist: (data) => actions(data, 'content'),
  clickup: (data) => actions(data, 'name'),
  shopping: (data) => list(data?.receipts).map((record) => ({
    key: idOf(record?.orderId),
    text: [words(record?.merchant), Number.isFinite(record?.itemCount) ? `${record.itemCount} items` : ''].filter(Boolean).join(', '),
  })),
  github: (data) => list(data).map((record) => ({ key: idOf(record?.sha), text: record?.message })),
  work: (data) => list(data?.events).map((record) => {
    const { provider, accountId, kind, id } = record?.ref ?? {};
    return {
      key: idOf(id) ? `${JSON.stringify([provider ?? null, accountId ?? null, kind ?? null, idOf(id)])}:${words(record?.type)}` : '',
      text: [words(record?.type), words(record?.title)].filter(Boolean).join(': '),
    };
  }),
  // A journal message is captioned by source and time of day and is never ranked.
  journalist: (data) => list(data?.messages).map((record) => {
    const time = clockTime(record?.timestamp);
    return { key: idOf(record?.id), text: time ? `journalist, ${time}` : 'journalist', ranked: false };
  }),
};

/** Sources with one candidate per day: data to caption text. */
const DAYS = {
  strava: (data) => joined(list(data).map((item) => item?.title || item?.type)),
  calendar: (data) => joined(list(data).map((item) => item?.summary)),
  checkins: (data) => joined(list(data).map((item) => (typeof item?.venue === 'string' ? item.venue : item?.venue?.name))),
  lastfm: (data) => {
    const tracks = list(data);
    if (!tracks.length) return '';
    const artists = [...new Set(tracks.map((track) => caption(track?.artist)).filter(Boolean))].slice(0, 3);
    return caption(`${tracks.length} tracks${artists.length ? `: ${artists.join(', ')}` : ''}`);
  },
  reddit: (data) => joined(list(data).map((item) => item?.linkTitle || (item?.subreddit ? `r/${item.subreddit}` : ''))),
  nutrition: (data) => {
    const foods = Array.isArray(data?.foodItems) ? data.foodItems.length : null;
    return joined([
      Number.isFinite(data?.calories) ? `${Math.round(data.calories)} calories` : '',
      foods ? `${foods} foods` : '',
    ]).replace('; ', ', ');
  },
  weight: (data) => (Number.isFinite(data?.lbs) ? `${data.lbs} lbs` : ''),
  fitness: (data) => joined([
    Number.isFinite(data?.steps) ? `${data.steps} steps` : '',
    ...list(data?.activities).map((activity) => activity?.title),
  ]),
};

function isEmpty(data) {
  if (data == null) return true;
  if (Array.isArray(data)) return data.length === 0;
  if (typeof data === 'object') return Object.keys(data).length === 0;
  return false;
}

function candidate(source, date, key, text, ranked) {
  const label = caption(text);
  const ref = { context: 'lifelog', source, date, ...(key ? { key } : {}) };
  return { ref, date, source, caption: label || source, ranked: Boolean(label) && ranked };
}

function fromSource(source, date, data) {
  if (isEmpty(data)) return [];
  if (Object.hasOwn(RECORDS, source)) {
    const records = RECORDS[source](data);
    const keyed = records.filter((record) => record.key);
    const loose = records.filter((record) => !record.key);
    const found = keyed.map((record) => candidate(source, date, record.key, record.text, record.ranked !== false));
    if (loose.length) {
      const ranked = loose.every((record) => record.ranked !== false);
      found.push(candidate(source, date, null, ranked ? joined(loose.map((record) => record.text)) : source, ranked));
    }
    return found;
  }
  if (Object.hasOwn(DAYS, source)) return [candidate(source, date, null, DAYS[source](data), true)];
  return [candidate(source, date, null, '', false)];
}

/**
 * Every candidate in a set of aggregated days.
 * @param {Object<string, { sources: Object }>} days date to the day the aggregator returned
 */
export function candidatesFromDays(days) {
  const found = [];
  for (const date of Object.keys(days ?? {}).sort()) {
    if (!isLocalDate(date)) continue;
    const sources = days[date]?.sources;
    if (!sources || typeof sources !== 'object') continue;
    for (const source of Object.keys(sources)) {
      if (Object.hasOwn(sources, source)) found.push(...fromSource(source, date, sources[source]));
    }
  }
  return found;
}

/**
 * Candidates from resonance notes. A note is dated by its created time in the
 * period's zone, and is kept when that date is inside the period (the end date
 * is not part of it).
 * @param {Array<{ id: string, title: string, createdTime: number }>} notes
 * @param {{ start: string, end: string, zone: string }} period
 */
export function noteCandidates(notes, period) {
  const found = [];
  for (const note of notes ?? []) {
    if (typeof note?.id !== 'string' || !note.id || !Number.isFinite(note.createdTime)) continue;
    const date = localDateIn(period.zone, note.createdTime);
    if (date < period.start || date >= period.end) continue;
    const label = caption(note.title);
    found.push({
      ref: { context: 'notes', date, key: note.id }, date, source: 'notes',
      caption: label || 'notes', ranked: Boolean(label),
    });
  }
  return found;
}

/**
 * One row per source: the first and last date it has a candidate in the
 * period, or neither when it has none.
 * @param {string[]} sources every source that was read
 * @param {Array<{ source: string, date: string }>} candidates
 * @returns {Array<{ source: string, from?: string, to?: string }>}
 */
export function coverageOf(sources, candidates) {
  const spans = new Map([...(sources ?? [])].map((source) => [source, null]));
  for (const { source, date } of candidates ?? []) {
    const span = spans.get(source);
    if (!span) spans.set(source, { from: date, to: date });
    else {
      if (date < span.from) span.from = date;
      if (date > span.to) span.to = date;
    }
  }
  return [...spans.keys()].sort().map((source) => ({ source, ...(spans.get(source) ?? {}) }));
}
