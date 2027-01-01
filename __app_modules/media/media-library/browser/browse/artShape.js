// browse/artShape.js
// The one place the browser reads the shape of an item's picture. The server
// says it (`art.shape`, on every list answer); nothing here guesses from a type.
// The Library draws three shapes: a picture taller still ("vertical", which the
// phone's player has a box for) stands in the tall frame.
export const ART_SHAPES = ['landscape', 'square', 'tall'];

/** The address of an item's picture, or null when it has none. */
export function artUrlOf(item) { return item?.thumbnail || item?.art?.url || null; }

/** The larger pictures an item's own page may take, `[{ width, url }]`; none where its source draws one size. */
export const artSizesOf = (item) => (Array.isArray(item?.art?.sizes) ? item.art.sizes : []);

/** Whether the server said the picture is never cut to fill its frame. */
export const artWholeOf = (item) => item?.art?.fit === 'whole';

/** The shape of an item's art as the server said it; null when it said none (never a guess by type). */
export function artShapeOf(item) {
  const shape = item?.art?.shape === 'vertical' ? 'tall' : item?.art?.shape;
  return ART_SHAPES.includes(shape) ? shape : null;
}
