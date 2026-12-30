/**
 * Whether saved queries answer as they did. For a display: the query model against the reader it
 * is to replace, QueryTitlesService with the rules of On display. For a player and a menu, which
 * ask the model already: its answer against one kept in a file by an earlier version. Reads only.
 * Used by the proof with invented files (tests/isolated/content-queries) and by
 * compare-queries.cli.mjs with a household's own.
 *
 * What concerns displays goes when their old reader goes.
 */
import { createHash } from 'node:crypto';
import { isDeepStrictEqual } from 'node:util';
import { TITLE_LINE_TYPES, lineTypeOf, titlesIn } from '../../../../__capabilities/content-catalog/server/queries.mjs';
import { pinsToDescribe, shelfOrder, upPeriod } from '../server/domain/displays.mjs';

const firstUnlike = (a, b, same) => {
  const at = Array.from({ length: Math.max(a.length, b.length) }, (_, i) => i).find((i) => !same(a[i], b[i]));
  return at === undefined ? null : at;
};

/** What `work` answers, and how many milliseconds it took. */
async function timed(work) {
  const from = performance.now();
  return [await work(), Math.round(performance.now() - from)];
}

const plain = (value) => JSON.parse(JSON.stringify(value ?? null));
const sorted = (value) => {
  if (Array.isArray(value)) return value.map(sorted);
  if (value && typeof value === 'object') return Object.fromEntries(Object.keys(value).sort().map((key) => [key, sorted(value[key])]));
  return value;
};
/** A mark of a whole item: another when anything in it is. */
export const markOf = (item) => createHash('sha256').update(JSON.stringify(sorted(plain(item)))).digest('hex').slice(0, 12);

/** What a menu tile shows of a query: its title, its picture, and what it says of what is in it. */
export async function tileOf(adapter, id, options) {
  const tile = await adapter.getItem(id, options);
  return plain(tile && { id: tile.id, title: tile.title, thumbnail: tile.thumbnail, itemType: tile.itemType, metadata: tile.metadata });
}

/** All that a query answers for a player and a menu, short enough to keep in a file. */
export async function answerOf(adapter, name) {
  const id = `query:${name}`;
  const [queue, ms] = await timed(() => adapter.resolvePlayables(id));
  return {
    queue: { items: queue.map((item) => [item.id, markOf(item)]), audio: plain(queue.audio), ordered: Boolean(queue.preserveOrder), picture: queue.thumbnail ?? null },
    tile: await tileOf(adapter, id, { contents: false }),
    opened: await tileOf(adapter, id),
    ms,
  };
}

/** Differences between two such answers; empty when there are none. */
export function unlikeAnswers(before, now) {
  const place = firstUnlike(before.queue.items, now.queue.items, isDeepStrictEqual);
  return [
    ...(place === null ? [] : [{ what: 'items', place, before: before.queue.items[place] ?? null, now: now.queue.items[place] ?? null, counts: [before.queue.items.length, now.queue.items.length] }]),
    ...['audio', 'ordered', 'picture'].filter((key) => !isDeepStrictEqual(before.queue[key], now.queue[key])).map((key) => ({ what: key, before: before.queue[key], now: now.queue[key] })),
    ...['tile', 'opened'].filter((key) => !isDeepStrictEqual(before[key], now[key])).map((key) => ({ what: key, before: before[key], now: now[key] })),
  ];
}

/** Whether a query has only titles to look at, so a shelf can show all of it. */
export const isShelfQuery = (query) => query.items.length > 0 && query.items.every((line) => TITLE_LINE_TYPES.includes(lineTypeOf(line)));

/** A display as a query: its pins stand first; the rest turns, without what is left out. */
export function displayQuery(display) {
  const when = display.up ? [{ type: 'season', from: display.up.from, to: display.up.to }] : undefined;
  const per = { daily: 'day', weekly: 'week' }[display.turn];
  const pins = display.pins ?? [];
  return {
    id: display.id,
    title: display.name,
    choose: 'all',
    once: true,
    entries: [
      ...(pins.length ? [{ id: `${display.id}:pins`, kind: 'titles', when, line: { type: 'titles', ids: pins } }] : []),
      {
        id: `${display.id}:rest`, kind: 'query', query: display.query, when, line: {},
        rule: { keep: [{ type: 'leftOut', ids: display.leaveOut ?? [] }], ...(per && { order: 'turn', per }) },
      },
    ],
  };
}

const words = ({ id, title, type, parentTitle, art }) => ({ id, title, type, parentTitle, art });

/** The titles of a display today, in their order; `up`: whether it is up at all. */
export async function displayToday({ display, queryTitles, date }) {
  if (!upPeriod(display, date).up) return { up: false, titles: [], failed: [], missing: [] };
  const found = await queryTitles.titlesOf(display.query);
  const pins = pinsToDescribe(display, found.titles);
  const pinned = pins.length ? await queryTitles.describe(pins) : { titles: [], failed: [], missing: [] };
  return {
    up: true,
    titles: shelfOrder({ display, titles: found.titles, pinned: pinned.titles, date }),
    failed: [...found.failed, ...pinned.failed],
    missing: [...found.missing, ...pinned.missing],
  };
}

export async function displayByModel({ display, answers, moment }) {
  const result = await answers.answer(displayQuery(display), moment);
  return { titles: titlesIn(result.nodes), result };
}

/** Differences between a display's shelf today and through the model. `words`: the same title, said otherwise. */
export async function compareDisplay({ display, queryTitles, answers, moment, date }) {
  const old = await displayToday({ display, queryTitles, date });
  const now = await displayByModel({ display, answers, moment });
  const differences = [];
  if (old.failed.length || now.result.failed.length) differences.push({ what: 'failed', today: old.failed, model: now.result.failed });
  const place = firstUnlike(old.titles, now.titles, (a, b) => a?.id === b?.id);
  if (place !== null) differences.push({ what: 'ids', place, today: old.titles[place]?.id ?? null, model: now.titles[place]?.id ?? null, counts: [old.titles.length, now.titles.length] });
  const missing = [old.missing, now.result.missing].map((ids) => [...new Set(ids)].sort());
  if (!isDeepStrictEqual(...missing)) differences.push({ what: 'missing', today: missing[0], model: missing[1] });
  const byId = new Map(now.titles.map((title) => [title.id, title]));
  for (const title of old.titles) {
    const its = byId.get(title.id);
    if (its && !isDeepStrictEqual(words(title), words(its))) differences.push({ what: 'words', id: title.id, today: words(title), model: words(its) });
  }
  return { up: old.up, count: old.titles.length, differences };
}
