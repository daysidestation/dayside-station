// Where a fetched /api/v1/queue answer starts.
//
// An ordered work (a book, a talk series, a course heard as audio) is answered
// in its own order with `startIndex`: the part to play first, at its
// resumePosition. A show or a music list carries no startIndex; its order
// already starts at the next item. See __docs/reference/media/queue.md.

/**
 * @param {{startIndex?: number}|null|undefined} response - the queue answer
 * @param {number} length - how many items the caller kept from it
 * @returns {number} the index to start at; 0 when the answer names none or one out of range
 */
export function queueStartIndex(response, length) {
  const at = response?.startIndex;
  return Number.isInteger(at) && at > 0 && at < length ? at : 0;
}

export default queueStartIndex;

/**
 * The query of a /api/v1/queue request for a screen load: `shuffle`, and
 * `startItem` (the item a hand-off was on) as the route's `start`, so the list
 * starts at that item, in order, instead of at its own first item. `opens=titles` says
 * what this player can do: a title of a query comes without a media address, and is
 * opened with /play when its turn comes, as every item with a content id is.
 * @param {{shuffle?: boolean, startItem?: string|null}} opts
 * @returns {string} '?…'
 */
export function queueRequestQuery({ shuffle = false, startItem = null } = {}) {
  const q = new URLSearchParams();
  if (shuffle) q.set('shuffle', 'true');
  if (typeof startItem === 'string' && startItem.trim()) q.set('start', startItem.trim());
  q.set('opens', 'titles');
  return `?${q}`;
}

/** The speeds a load may ask for: the settings layer's range (server domain/settings/vocabulary.mjs). */
const MIN_RATE = 0.5;
const MAX_RATE = 3;

const numberOf = (v) => {
  if (v == null || v === '') return null;
  const n = typeof v === 'number' ? v : Number(v);
  return Number.isFinite(n) ? n : null;
};

const PAUSED_WORDS = new Set(['1', 'true', 'yes', 'on']);

/**
 * What a load says about where and how its first item plays: a hand-off from
 * the phone carries the phone's position (`startSeconds`), its live speed
 * (`playbackRate`), and `paused` when the phone was paused. Query strings or
 * numbers; anything out of range is dropped (null), so the item then starts
 * as it would have.
 * @param {{startSeconds?: unknown, playbackRate?: unknown, paused?: unknown}|null|undefined} source
 * @returns {{startSeconds: number|null, playbackRate: number|null, paused: boolean}}
 */
export function loadStartOf(source) {
  const seconds = numberOf(source?.startSeconds);
  const rate = numberOf(source?.playbackRate);
  const paused = source?.paused;
  return {
    startSeconds: seconds != null && seconds >= 0 ? seconds : null,
    playbackRate: rate != null && rate >= MIN_RATE && rate <= MAX_RATE ? rate : null,
    paused: paused === true || PAUSED_WORDS.has(String(paused ?? '').toLowerCase()),
  };
}

/**
 * The queue with its start item set to play from `startSeconds` (`seconds`,
 * and `resume: false` so the saved place does not win) at `playbackRate`
 * (`loadPlaybackRate`: the Player sets it as the rate when the item starts,
 * over any rate the screen held), held paused there when the load says
 * `paused` (`loadPaused`). Only the start item: the rest of the list
 * starts where it would. When `startItem` is given and the item at
 * `startIndex` is not it, nothing changes (the answer did not start where the
 * hand-off was). Never mutates; returns `items` itself when nothing applies.
 * @param {object[]} items
 * @param {number} startIndex
 * @param {{startItem?: string|null, startSeconds: number|null, playbackRate: number|null, paused?: boolean}} start
 * @returns {object[]}
 */
export function withLoadStart(items, startIndex, { startItem = null, startSeconds, playbackRate, paused = false }) {
  if (!Array.isArray(items) || startSeconds == null && playbackRate == null && !paused) return items;
  const target = items[startIndex];
  if (!target) return items;
  if (typeof startItem === 'string' && startItem && target.contentId !== startItem) return items;
  const out = items.slice();
  out[startIndex] = {
    ...target,
    // `handedOff`: the place is the one it was handed over at, so the start-time rules for a saved
    // resume (short audio, nearly finished) do not drop it (useCommonMediaController).
    ...(startSeconds != null ? { seconds: startSeconds, resume: false, handedOff: true } : {}),
    ...(playbackRate != null ? { loadPlaybackRate: playbackRate } : {}),
    ...(paused ? { loadPaused: true } : {}),
  };
  return out;
}

/**
 * A play-now that hands off one item from another device: it carries a move id, or
 * a start position, and names no list position (`startItem`) and no whole-list
 * replace (`clearRest`). Such an item is the leaf that was playing elsewhere, so it
 * needs no container probe and no pre-resolve.
 */
export function isHandoffLeafCommand(op, payload = {}) {
  if (op !== 'play-now' || payload.clearRest || payload.startItem) return false;
  if (typeof payload.moveId === 'string' && payload.moveId) return true;
  return loadStartOf(payload).startSeconds != null;
}
