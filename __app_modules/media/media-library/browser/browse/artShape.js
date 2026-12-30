// browse/artShape.js
// The one place the browser reads the shape of an item's picture. The server
// says it (`art.shape`, on every list answer); nothing here guesses from a type.
export const ART_SHAPES = ['landscape', 'square', 'tall', 'vertical'];

const RATIO = { landscape: '16 / 9', square: '1 / 1', tall: '2 / 3', vertical: '9 / 16' };

/** The shape of an item's art: what the server said, else null (never a guess by type). */
export function artShapeOf(item) {
  const shape = item?.art?.shape;
  return ART_SHAPES.includes(shape) ? shape : null;
}

/** The CSS aspect-ratio of a shape's frame; the neutral frame when the shape is not known. */
export function ratioFor(shape) { return RATIO[shape] ?? RATIO.square; }
