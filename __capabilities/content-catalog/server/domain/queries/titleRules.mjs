/**
 * The register of filters and orders, over the titles of a query. The rules themselves are
 * ItemSelectionService's, the one chooser for queries, menus and programs: here a title
 * is put in the words it reads (`watched`, `lastPlayed`, `date`), out of what is known of it.
 *
 *   filter: { type, ...options }    order: its name, or { type, ...options }
 *   `by`: whose plays count, `household` (as menus and programs do) unless it says `person`
 *
 * @module content-catalog/domain/queries/titleRules
 */
import { seededRandom } from '#shared/random/seededRandom.mjs';
import { ItemSelectionService } from '../services/ItemSelectionService.mjs';

const wordOf = (rule) => (typeof rule === 'string' ? { type: rule } : rule ?? {});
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
  knows: ({ filter, order }) => (filter
    ? ItemSelectionService.knowsFilter(wordOf(filter).type)
    : ItemSelectionService.knowsSort(wordOf(order).type)),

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
