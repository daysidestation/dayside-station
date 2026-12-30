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

/**
 * What plays in a title's place: `part`, with the title it was opened from (`openedFrom`), unless it is the title
 * itself, as a film is. A list that wrote its name on the title has it on that too.
 */
export function inPlaceOf(title, part) {
  const listId = title.metadata?.listId;
  const from = title.id === part.id ? null : title.id;
  if (!listId && !from) return part;
  return Object.assign(Object.create(Object.getPrototypeOf(part)), part, {
    ...(from ? { openedFrom: from } : {}),
    ...(listId ? { metadata: { ...part.metadata, listId } } : {}),
  });
}

/** The unopened title of these that `part` belongs to, by what it says it is in; -1 when none. */
export function titleOfPart(titles, part) {
  const { showId, seasonId, grandparentId, parentId } = part?.metadata ?? {};
  const within = new Set([showId, seasonId, grandparentId, parentId].filter((id) => id != null && id !== '')
    .map((id) => (String(id).includes(':') ? String(id) : `${part.source}:${id}`)));
  return titles.findIndex((title) => isUnopened(title) && within.has(title.id));
}
