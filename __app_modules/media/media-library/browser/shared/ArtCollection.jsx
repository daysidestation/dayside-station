// shared/ArtCollection.jsx
// A set of covers shown together. The set is read once (browse/artMix.js) and
// every ArtFrame inside it follows, by the layout in use:
//   - `frame` (a column or a grid): one frame for all. A set of one shape takes
//     that shape; a mixed set takes a square.
//   - `strip` (side by side in one row): one height, each as wide as its shape.
// One cover on its own stands outside a set, or says `alone` (ArtFrame.jsx).
// The size is the list's to say: `--art-size` on it, or on any element above it.
import React, { createContext, useMemo, useState } from 'react';
import { artMix, frameShapeOf } from "../browse/artMix.js";
import './ArtFrame.scss';

export const ArtContext = createContext(null);

/**
 * @param {Object} props
 * @param {Object[]} props.items - the items whose covers are shown
 * @param {'frame'|'strip'} [props.treatment]
 * @param {string} [props.as] - the element drawn
 * @param {string|null} [props.hold] - while this stays the same the frame does too: a list that loads more as it is
 *   read never resizes the rows already on screen
 */
export function ArtCollection({ items, treatment = 'frame', as: Element = 'div', hold = null, children, ...rest }) {
  const { mix, shape } = artMix(items);
  const now = mix === 'none' ? null : frameShapeOf({ mix, shape });
  const [held, setHeld] = useState({ hold, frame: now });
  // Nothing to hold until the first cover is known.
  const stale = held.hold !== hold || held.frame === null || hold === null;
  if (stale && (held.hold !== hold || held.frame !== now)) setHeld({ hold, frame: now });
  const frame = (stale ? now : held.frame) ?? 'square';
  const context = useMemo(() => ({ treatment, frame }), [treatment, frame]);
  return (
    <ArtContext.Provider value={context}>
      <Element {...rest} data-art-mix={mix} data-art-shape={shape ?? undefined} data-art-treatment={treatment}
        data-art-frame={treatment === 'frame' ? frame : undefined}>
        {children}
      </Element>
    </ArtContext.Provider>
  );
}

export default ArtCollection;
