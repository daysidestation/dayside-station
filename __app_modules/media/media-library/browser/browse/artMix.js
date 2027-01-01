// browse/artMix.js
// What a set of covers shown together is made of. It is worked out once, where
// the set is assembled (shared/CoverArtSet.jsx), so that every cover in the
// set stands in the same frame and no cover decides its size for itself.
import { artShapeOf, artUrlOf, artWholeOf } from "./artShape.js";

/**
 * @param {Object[]} items - library items; one without a picture counts as missing
 * @returns {{mix: 'none'|'uniform'|'mixed', shape: string|null, shapes: string[], missing: number, whole: boolean}}
 *   `shape` is the commonest; a tie goes to the shape that comes first in the
 *   list. A picture whose shape nobody said counts as square, as it is drawn.
 *   `whole`: one of them is never cut to fill a frame, so none in the set is.
 */
export function artMix(items) {
  const counts = new Map();
  let missing = 0;
  for (const item of items ?? []) {
    if (!artUrlOf(item)) { missing += 1; continue; }
    const shape = artShapeOf(item) ?? 'square';
    counts.set(shape, (counts.get(shape) ?? 0) + 1);
  }
  const shapes = [...counts.keys()];
  const shape = shapes.reduce((best, next) => (best === null || counts.get(next) > counts.get(best) ? next : best), null);
  return { mix: shapes.length === 0 ? 'none' : shapes.length === 1 ? 'uniform' : 'mixed', shape, shapes, missing, whole: (items ?? []).some((item) => artUrlOf(item) && artWholeOf(item)) };
}

/** The one frame a stacked set or a grid uses: its own shape when it has one, else a square. */
export function frameShapeOf({ mix, shape }) { return mix === 'uniform' ? shape : 'square'; }
