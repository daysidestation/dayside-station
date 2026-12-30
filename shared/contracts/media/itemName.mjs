/**
 * What an item is called, decided once for both sides of the wire: by the
 * server when it chooses what to offer, by the page when it draws.
 */

const words = (value) => (typeof value === 'string' ? value.trim() : '');
// "Season 1" names nothing: the show above it does.
const GENERIC = /^(season|series|specials?|volume|vol\.?|disc|part)\s*\d*$/i;

/** The show, album or container that names an item, or null. */
export function containerName(row) {
  const [parent, above, holder] = [row?.parentTitle, row?.grandparentTitle, row?.containerTitle].map(words);
  return (GENERIC.test(parent) ? '' : parent) || above || holder || parent || null;
}

/** Its own title, or null for none: an item titled with its id has none, unless the id is plain words ("evening-list"). */
export function ownTitle(row) {
  const title = words(row?.title);
  const id = words(row?.contentId) || words(row?.id);
  const isId = ([id, id.slice(id.indexOf(':') + 1)].includes(title) && !/^[a-z][a-z _-]*$/i.test(title)) || /^(\w+:)?\d+#\d+$/.test(title);
  return title && !isId ? title : null;
}

/** An item's own title, else what it is in, else null: then nobody could tell what it is, and it is not offered. */
export function itemName(row) {
  return ownTitle(row) ?? containerName(row);
}
