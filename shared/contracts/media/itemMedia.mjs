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
 * own player's item. A queue row carries `terms` and `art.shape` only ({@link withRowMedia}).
 *
 * Every field is optional, and one that is not an object is read as missing: words never make a snapshot
 * invalid. This module is the one place the fields are named.
 */

const FIELDS = ['terms', 'relations', 'art'];
const record = (value) => (value !== null && typeof value === 'object' && !Array.isArray(value) ? value : null);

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

// One `{ shape }` per art object, so an unchanged row compares as unchanged (clipQueueWire.sameItems).
const shapes = new WeakMap();
function shapeOnly(art) {
  if (!record(art) || !art.shape) return null;
  if (!shapes.has(art)) shapes.set(art, { shape: art.shape });
  return shapes.get(art);
}

function rowMedia(item) {
  if (!record(item) || !FIELDS.some((field) => field in item)) return item;
  const { terms, relations: _relations, art, ...rest } = item;
  const shape = shapeOnly(art);
  return { ...rest, ...(record(terms) ? { terms } : {}), ...(shape ? { art: shape } : {}) };
}

/** A session snapshot as it is reported: each queue row with its words and picture shape, without its relations. */
export function withRowMedia(snapshot) {
  const items = snapshot?.queue?.items;
  if (!Array.isArray(items)) return snapshot;
  const rows = items.map(rowMedia);
  return rows.every((row, i) => row === items[i]) ? snapshot : { ...snapshot, queue: { ...snapshot.queue, items: rows } };
}
