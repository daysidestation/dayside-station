/**
 * Whether the query model answers as the two readers it is to replace do: a query's
 * queue as QueryAdapter makes it, and a display's titles as QueryTitlesService and the
 * rules of On display make them. Reads only. Used by the proof with invented files
 * (tests/isolated/content-queries) and by compare-queries.cli.mjs with a household's own.
 *
 * It goes when the old readers go.
 */
import { isDeepStrictEqual } from 'node:util';
import { TITLE_LINE_TYPES, cardLooks, flat, isCard, lineTypeOf, titlesIn } from '../../../../__capabilities/content-catalog/server/queries.mjs';
import { pinsToDescribe, shelfOrder, upPeriod } from '../server/domain/displays.mjs';

/** What a player is given of a Result today: groups laid flat, and no title that is only looked at. */
export function queueOf(result) {
  const items = flat(result.nodes).flatMap((node) => {
    const played = isCard(node) ? cardLooks.of('player', node) : node.play;
    return played ? [{ id: node.id, part: node.part, item: played }] : [];
  });
  return { items, audio: result.audio ?? null, ordered: result.ordered };
}

const firstUnlike = (a, b, same) => {
  const at = Array.from({ length: Math.max(a.length, b.length) }, (_, i) => i).find((i) => !same(a[i], b[i]));
  return at === undefined ? null : at;
};

/** Differences between a query's queue today and through the model; empty when there are none. */
export async function compareQueue({ name, adapter, answers, moment }) {
  const old = await adapter.resolvePlayables(`query:${name}`);
  const result = await answers.answer(name, moment);
  const now = queueOf(result);
  const differences = [];
  if (result.failed.length) differences.push({ what: 'failed', failed: result.failed });
  const place = firstUnlike([...old], now.items, (a, b) => a?.id === b?.id);
  if (place !== null) differences.push({ what: 'ids', place, today: old[place]?.id ?? null, model: now.items[place]?.id ?? null, counts: [old.length, now.items.length] });
  else {
    const part = firstUnlike([...old], now.items, (a, b) => isDeepStrictEqual(a.segment, b.part));
    if (part !== null) differences.push({ what: 'part', id: old[part].id, today: old[part].segment, model: now.items[part].part });
    const item = firstUnlike([...old], now.items, (a, b) => isDeepStrictEqual(a, b.item));
    if (item !== null) differences.push({ what: 'item', id: old[item].id });
  }
  if (!isDeepStrictEqual(old.audio ?? null, now.audio)) differences.push({ what: 'audio', today: old.audio ?? null, model: now.audio });
  if (Boolean(old.preserveOrder) !== now.ordered) differences.push({ what: 'ordered', today: Boolean(old.preserveOrder), model: now.ordered });
  return { count: old.length, cards: now.items.filter(({ id }) => id.startsWith('titlecard:')).length, differences };
}

/** Whether a query has only titles to look at, so a shelf can show all of it today. */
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
