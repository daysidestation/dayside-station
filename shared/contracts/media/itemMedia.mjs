/**
 * What home says an item is, as every player reads it (the media kinds spec):
 *
 * `{ terms?, relations?, art? }`:
 * - `terms`: the words for it and for its collection ("track", "this album", "Track 2 of 11").
 * - `relations`: what it belongs to, who made it, and the list it was started from (`source`).
 * - `art`: its picture and the picture's shape.
 *
 * The server puts all three on a queue item and on a /play answer. A screen's session report passes them on
 * in `currentItem` (playerSessionBridge.normalizePlayableItem), and a phone reads them there as it reads its
 * own player's item. A queue row carries `terms`, `art.shape` and `relations.source` only ({@link withRowMedia});
 * whoever adopts the session gives the current row the rest back ({@link withItemRelations}).
 *
 * Beside the block, `library` is the title of the library the item is from ("Music"), on a queue item and on
 * `currentItem` ({@link libraryOf}). A household's settings are keyed by it.
 *
 * Every field is optional, and one that is not an object is read as missing: words never make a snapshot
 * invalid. This module is the one place the fields are named.
 */

const FIELDS = ['terms', 'relations', 'art'];
const record = (value) => (value !== null && typeof value === 'object' && !Array.isArray(value) ? value : null);

/** The title of the library `item` is from: as presented, else its catalog metadata's. Null when neither says. */
export function libraryOf(item) {
  const text = (value) => (typeof value === 'string' && value.trim() ? value : null);
  return text(item?.library) ?? text(item?.metadata?.librarySectionTitle);
}

/** The item's block from its presented answer (`src`), else from the item it was loaded as (`fallback`). */
export function presentedMedia(src, fallback = null) {
  const out = {};
  for (const field of FIELDS) {
    const value = record(src?.[field]) ?? record(fallback?.[field]);
    if (value) out[field] = value;
  }
  return out;
}

/**
 * `media` with the list its queue `entry` was started from, and the entry's place in it. A /play answer for
 * one item does not know the list; the queue answer that brought the item does.
 */
export function withStartedFrom(media, entry) {
  const source = record(record(entry?.relations)?.source);
  if (!source || record(media.relations?.source)) return media;
  const ordinal = record(entry.terms)?.ordinal;
  return {
    ...media,
    ...(media.terms && ordinal ? { terms: { ...media.terms, ordinal } } : {}),
    relations: { ...media.relations, source },
  };
}

/** `item` without its block and library, for a merge where another item's words must not come through. */
export function withoutMedia(item) {
  const { terms: _terms, relations: _relations, art: _art, library: _library, ...rest } = item ?? {};
  return rest;
}

/**
 * A queue `entry` with what the playing `item`, the same content, says of it: a published row leaves out its
 * makers, what it belongs to and its picture, and the item has them. The entry's own list stands when the
 * item names none.
 */
export function withItemRelations(entry, item) {
  const { relations, art } = presentedMedia(item);
  if (!relations && !art) return entry;
  return {
    ...entry,
    ...(relations ? { relations: withStartedFrom({ relations }, entry).relations } : {}),
    ...(art ? { art } : {}),
  };
}

// One trimmed object per whole one, so an unchanged row compares as unchanged (clipQueueWire.sameItems).
const trimmed = new WeakMap();
function only(value, field) {
  if (!record(value) || !value[field]) return null;
  if (!trimmed.has(value)) trimmed.set(value, { [field]: value[field] });
  return trimmed.get(value);
}

function rowMedia(item) {
  if (!record(item) || ![...FIELDS, 'library'].some((field) => field in item)) return item;
  const { terms, relations, art } = item;
  const list = record(record(relations)?.source) ? only(relations, 'source') : null;
  const shape = only(art, 'shape');
  return {
    ...withoutMedia(item),
    ...(record(terms) ? { terms } : {}),
    ...(list ? { relations: list } : {}),
    ...(shape ? { art: shape } : {}),
  };
}

/**
 * A session snapshot as it is reported: each queue row with its words, its picture's shape and the list it was
 * started from. What it belongs to, who made it and its library are on `currentItem` alone.
 */
export function withRowMedia(snapshot) {
  const items = snapshot?.queue?.items;
  if (!Array.isArray(items)) return snapshot;
  const rows = items.map(rowMedia);
  return rows.every((row, i) => row === items[i]) ? snapshot : { ...snapshot, queue: { ...snapshot.queue, items: rows } };
}
