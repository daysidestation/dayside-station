/**
 * Shape hints: `art: {url, shape}` on every item and container, so a client sizes
 * the picture's box on the first frame (spec section 4).
 *
 * The shape comes from the image's known size (`metadata.width`/`height`, or a
 * `thumbRatio` of height/width), else the shape the source states for its own
 * picture (`metadata.artShape`), else the kind's default. The list answers that measure
 * pictures use no default: see application/ArtShapes.mjs.
 *
 * @module content-catalog/domain/media/mediaArt
 */
import { normalizeKind } from './mediaKinds.mjs';

export const ART_SHAPES = Object.freeze(['landscape', 'square', 'tall', 'vertical']);
const SHAPE_SET = new Set(ART_SHAPES);

const KIND_SHAPES = Object.freeze({
  show: 'tall', course: 'landscape', film: 'tall', clip: 'landscape', collection: 'landscape',
  sessions: 'landscape', music: 'square', book: 'square', talks: 'square', poems: 'square',
  scripture: 'square', hymns: 'square', songs: 'square', unknown: 'square',
});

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

/** A kind's default shape. */
export function kindShape(kind) {
  return KIND_SHAPES[normalizeKind(kind) ?? 'unknown'] ?? 'square';
}

/** The shape of a picture whose size its source knows (`width` / `height`, or `thumbRatio`), or null. */
export function sizeShapeOf(item) {
  const meta = item?.metadata ?? {};
  const ratio = Number(meta.thumbRatio);
  return shapeFromSize(meta.width, meta.height) ?? (ratio > 0 ? shapeFromSize(1, ratio) : null);
}

/** The shape the source states for its own picture (`metadata.artShape`), or null. */
export function statedShapeOf(item) {
  const stated = item?.metadata?.artShape;
  return typeof stated === 'string' && SHAPE_SET.has(stated) ? stated : null;
}

/**
 * The art hint of an item.
 * @param {Object} item
 * @param {string} kind - the resolved kind
 * @returns {{url: string|null, shape: string}}
 */
export function artOf(item, kind) {
  const url = item?.thumbnail ?? item?.imageUrl ?? item?.image ?? null;
  return { url: typeof url === 'string' && url ? url : null, shape: sizeShapeOf(item) ?? statedShapeOf(item) ?? kindShape(kind) };
}

export default { ART_SHAPES, shapeFromSize, kindShape, sizeShapeOf, statedShapeOf, artOf };
