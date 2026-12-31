/**
 * What a query can be made of, by name. Sources are the fourth register; they read, so
 * they live outside the domain (application/queries, adapters/queries).
 *
 * A word nobody knows changes no more than its own entry: the condition does not hold, the
 * source gives nothing, the filter keeps nothing, the order leaves things as they are, the
 * card has its surface's usual look. `problemsIn` names each.
 *
 * @module content-catalog/domain/queries/registers
 */
import { CARD_ROLES } from './nodes.mjs';
import { conditions } from './conditions.mjs';
import { titles } from './titleRules.mjs';

export { conditions, titles };

export const REGISTERS = Object.freeze({ conditions, titles });

/** Surface → role → what is drawn of a card; `usual` for every role without its own. */
const LOOKS = {
  player: { usual: (card) => card.play ?? null },
  // To come: a cover, a divider, a bookend.
  shelf: { usual: () => null },
};

export const cardLooks = Object.freeze({
  /** What a surface draws of a card, or null for nothing. */
  of(surface, card) {
    const looks = Object.hasOwn(LOOKS, surface) ? LOOKS[surface] : null;
    if (!looks) return null;
    return (Object.hasOwn(looks, card.role) ? looks[card.role] : looks.usual)(card);
  },
});

const PERIODS = ['ask', 'day', 'week', 'month'];
const HOLDERS = ['query', 'group'];

/**
 * What is wrong with a query's words, for the log and the editor.
 * @param {Object} query
 * @param {string[]} kinds - of the sources there are
 * @returns {Array<{entry: string, what: string, message: string}>}
 */
export function problemsIn(query, kinds) {
  return query.entries.flatMap((entry) => {
    const found = [];
    const say = (what, message) => found.push({ entry: entry.id, what, message });
    if (!HOLDERS.includes(entry.kind) && !kinds.includes(entry.kind)) say('source', `no source is called "${entry.kind}"`);
    for (const condition of entry.when ?? []) {
      const problem = conditions.problemOf(condition);
      if (problem) say('condition', problem);
    }
    const { keep = [], order, per } = entry.rule ?? {};
    for (const filter of keep) if (!titles.knows({ filter })) say('filter', `no filter is called "${filter?.type ?? filter}"`);
    if (order && !titles.knows({ order })) say('order', `no order is called "${order.type ?? order}"`);
    if (per != null && !PERIODS.includes(per)) say('per', `"${per}" is not ask, day, week or month`);
    if (entry.role && !CARD_ROLES.includes(entry.role)) say('role', `"${entry.role}" is not opening, divider or closing`);
    return entry.kind === 'group' ? [...found, ...problemsIn(entry, kinds)] : found;
  });
}
