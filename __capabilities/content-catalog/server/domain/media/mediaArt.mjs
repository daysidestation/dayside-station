/**
 * Shape hints: `art: {url, shape}` on every item and container, so a client sizes
 * the picture's box on the first frame (spec section 4). Where the source draws the
 * picture larger than `url`, an item's own page also gets `sizes` ({width, url}, from
 * `metadata.artSizes`) and takes the one its screen needs; lists keep the small one.
 *
 * `fit: 'whole'` marks a picture that says something at its edges and is never cut to fill a frame: a game's box.
 *
 * The shape comes from what the source's own record says of its picture (its size,
 * `metadata.width`/`height`, or a `thumbRatio` of height/width; else the shape it
 * states, `metadata.artShape`), else from what the item is (`SHAPES`). No picture is
 * opened to find out: how one of another shape is drawn in that box is the client's to say.
 *
 * @module content-catalog/domain/media/mediaArt
 */
import { resolveKind } from './mediaKinds.mjs';

export const ART_SHAPES = Object.freeze(['landscape', 'square', 'tall', 'vertical']);
const SHAPE_SET = new Set(ART_SHAPES);

/** What an item is (its type, or its media kind) to the shape of its picture. Anything else is square. */
export const SHAPES = Object.freeze({
  // A poster or a cover.
  film: 'tall', movie: 'tall', show: 'tall', series: 'tall', season: 'tall',
  book: 'tall', ebook: 'tall', audiobook: 'tall', issue: 'tall', magazine: 'tall', comic: 'tall',
  // A frame of what it plays.
  episode: 'landscape', video: 'landscape', clip: 'landscape', short: 'landscape', recording: 'landscape',
  course: 'landscape', sessions: 'landscape', collection: 'landscape',
  image: 'landscape', photo: 'landscape', slideshow: 'landscape',
  // A record's cover, or a picture someone chose.
  music: 'square', artist: 'square', album: 'square', track: 'square', song: 'square', playlist: 'square',
  program: 'square', query: 'square', game: 'square', console: 'square',
  talks: 'square', poems: 'square', scripture: 'square', hymns: 'square', songs: 'square',
  author: 'square', person: 'square', unknown: 'square',
});

/** What an item is to how its picture may not be drawn: these are shown whole. */
const WHOLE = new Set(['game']);

/** What a collection holds, by the type of the library it is in: posters, or records. */
const HOLDS = Object.freeze({ movie: SHAPES.film, show: SHAPES.show, artist: SHAPES.music });

/** Types that say only "a set of these": its kind says of what, so the kind goes first. */
const SETS = new Set(['collection', 'series']);

/**
 * A shape from width and height: wider than ~7:6 is landscape, near 1:1 square,
 * a poster (2:3) tall, narrower than ~3:5 (a 9:16 phone clip) vertical.
 * @returns {string|null}
 */
export function shapeFromSize(width, height) {
  const w = Number(width);
  const h = Number(height);
  if (!(w > 0) || !(h > 0)) return null;
  const ratio = w / h;
  if (ratio > 1.15) return 'landscape';
  if (ratio >= 0.87) return 'square';
  if (ratio >= 0.6) return 'tall';
  return 'vertical';
}

const inTable = (word) => (Object.hasOwn(SHAPES, word) ? SHAPES[word] : null);

/** The shape of an item's picture by what the item is. */
function shapeByTable(item, kind) {
  const type = String(item?.metadata?.type ?? item?.type ?? '').trim().toLowerCase();
  const holds = type === 'collection' && Object.hasOwn(HOLDS, item?.metadata?.librarySectionType ?? '')
    ? HOLDS[item.metadata.librarySectionType] : null;
  if (holds) return holds;
  const byKind = kind === 'unknown' ? null : inTable(kind);
  const byType = inTable(type);
  return (SETS.has(type) ? byKind ?? byType : byType ?? byKind)
    ?? (/video/i.test(item?.mediaType ?? '') ? SHAPES.video : SHAPES.unknown);
}

const fitOf = (item, kind) => ([item?.metadata?.type ?? item?.type, kind].some((word) => WHOLE.has(word)) ? { fit: 'whole' } : {});

const pictureOf = (item) => {
  const url = item?.thumbnail ?? item?.imageUrl ?? item?.image ?? null;
  return typeof url === 'string' && url ? url : null;
};

/**
 * The art hint of an item: its shape is always one of ART_SHAPES.
 * @param {Object|null} item
 * @param {string} [kind] - its media kind; absent: what the item itself says
 * @returns {{url: string|null, shape: string, sizes?: Array<{width: number, url: string}>}}
 */
export function artOf(item, kind = resolveKind(item)) {
  const meta = item?.metadata ?? {};
  const ratio = Number(meta.thumbRatio);
  const bySize = shapeFromSize(meta.width, meta.height)
    ?? (ratio > 0 ? shapeFromSize(1, ratio) : null);
  const stated = SHAPE_SET.has(meta.artShape) ? meta.artShape : null;
  const sizes = Array.isArray(meta.artSizes) && meta.artSizes.length > 0 ? { sizes: meta.artSizes } : {};
  return { url: pictureOf(item), shape: bySize ?? stated ?? shapeByTable(item, kind), ...fitOf(item, kind), ...sizes };
}

/** A list row with its `art`. A shape it already has is kept while it is about the same picture. */
export function withArt(row) {
  if (!row || typeof row !== 'object') return row;
  const url = pictureOf(row);
  const own = row.art;
  if (SHAPE_SET.has(own?.shape) && (own.url == null || own.url === url)) return { ...row, art: { url, shape: own.shape, ...(own.fit ? { fit: own.fit } : fitOf(row, resolveKind(row))) } };
  return { ...row, art: artOf(row) };
}

export default { ART_SHAPES, SHAPES, shapeFromSize, artOf, withArt };
