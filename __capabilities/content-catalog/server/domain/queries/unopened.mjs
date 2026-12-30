/**
 * A title in a play queue that is opened when its turn comes. What it is by then (a film, or
 * the next part of a series) is said by the rule of whoever opens it: a play's or a slot's.
 *
 * It has no media address, so a program that plays addresses alone cannot use it. `metadata`
 * holds what a content limit reads of the title, as any item does.
 *
 * @module content-catalog/domain/queries/unopened
 */
export function unopened({ id, title, type, parentTitle, art, facts = {} }) {
  const at = id.indexOf(':');
  const { metadata, ...own } = facts;
  return {
    id,
    localId: id.slice(at + 1),
    source: id.slice(0, at),
    title,
    thumbnail: art?.url ?? null,
    unopened: true,
    metadata: { ...own, ...metadata, type, parentTitle },
  };
}

export const isUnopened = (item) => item?.unopened === true;
