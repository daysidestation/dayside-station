/**
 * The register of filters and orders, over the titles of a query. The rules themselves are
 * ItemSelectionService's, the one chooser for queries, menus and programs: here a title
 * is put in the words it reads (`watched`, `lastPlayed`, `date`), out of what is known of it.
 *
 *   filter: { type, ...options }    order: its name, or { type, ...options }
 * `hold`, `skipAfter`, `waitUntil` and `days` are ItemSelectionService's too, but of the lines
 * of a list: no title carries them, so a query refuses them. A filter that is refused keeps nothing.
 *
 *   `by`: whose plays count, `household` (as menus and programs do) unless it says `person`
 *
 * @module content-catalog/domain/queries/titleRules
 */
import { seededRandom } from '#shared/random/seededRandom.mjs';
import { ItemSelectionService } from '../services/ItemSelectionService.mjs';

const wordOf = (rule) => (typeof rule === 'string' ? { type: rule } : rule ?? {});
const FILTERS = {
  watched: () => null,
  leftOut: () => null,
  notPlayedFor: ({ days }) => (Number.isFinite(days) && days > 0 ? null : 'notPlayedFor: needs `days`, a number above 0'),
};
const whose = ({ by }) => (by === 'person' ? 'person' : 'household');

function itemsOf(titles, rule, { factOf }) {
  const knowsPlays = ItemSelectionService.factsFor(rule.type).includes('played');
  return titles.map((title) => {
    const item = { id: title.id, title: title.title, date: title.facts?.date, duration: title.facts?.duration, of: title };
    if (!knowsPlays) return item;
    const { known, done, at } = factOf('played', title, whose(rule));
    return { ...item, playsKnown: known === true, watched: done === true, lastPlayed: at instanceof Date ? at.toISOString() : at };
  });
}
const titlesOf = (items) => items.map((item) => item.of);

export const titles = Object.freeze({
  knows: ({ filter, order }) => titles.problemOf({ filter, order }) === null,

  /** What is wrong with a filter or an order, for whoever wrote it, or null. */
  problemOf({ filter, order }) {
    const { type } = wordOf(filter ?? order);
    if (!filter) return ItemSelectionService.knowsSort(type) ? null : `no order is called "${type}"`;
    if (Object.hasOwn(FILTERS, type ?? '')) return FILTERS[type](wordOf(filter));
    return ItemSelectionService.knowsFilter(type) ? `"${type}" is for the lines of a list, not for titles` : `no filter is called "${type}"`;
  },

  /** Whether an order, asked again, may be another at the same moment of a day. */
  drawsByChance: (order) => ItemSelectionService.drawsByChance(wordOf(order).type),

  needs({ keep = [], order }) {
    const rules = [...keep.filter((filter) => titles.knows({ filter })), ...(order && titles.knows({ order }) ? [order] : [])].map(wordOf);
    const asks = rules.flatMap((rule) => ItemSelectionService.factsFor(rule.type).map((fact) => ({ fact, subject: 'title', by: whose(rule) })));
    return asks.filter((ask, i) => asks.findIndex(({ fact, by }) => fact === ask.fact && by === ask.by) === i);
  },

  keep(held, filter, context) {
    const rule = wordOf(filter);
    return titlesOf(ItemSelectionService.applyFilter(itemsOf(held, rule, context), rule.type, { now: context.now, options: rule }));
  },

  order(held, order, context) {
    const rule = wordOf(order);
    return titlesOf(ItemSelectionService.applySort(itemsOf(held, rule, context), rule.type, seededRandom(context.seed), { seed: context.seed }));
  },
});
