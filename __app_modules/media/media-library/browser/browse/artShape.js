// browse/artShape.js
// The one place the browser reads the shape of an item's picture. The server
// says it (`art.shape`, on every list answer); nothing here guesses from a type.
// The Library draws three shapes: a picture taller still ("vertical", which the
// phone's player has a box for) stands whole in the tall frame.
export const ART_SHAPES = ['landscape', 'square', 'tall'];

const RATIO = { landscape: '16 / 9', square: '1 / 1', tall: '2 / 3' };

/** The shape of an item's art as the server said it; null when it said none (never a guess by type). */
export function artShapeOf(item) {
  const shape = item?.art?.shape === 'vertical' ? 'tall' : item?.art?.shape;
  return ART_SHAPES.includes(shape) ? shape : null;
}

/** The CSS aspect-ratio of a shape's frame; square when no shape was said. */
export function ratioFor(shape) { return RATIO[shape] ?? RATIO.square; }
