// shared/CoverArtSet.jsx
// A set of covers shown together. The set is read once (browse/artMix.js) and
// every CoverArt inside it follows: one frame for all. A set of one shape takes
// that shape; a mixed set takes a square. This is also where it is decided whether the covers fill
// their frames or stand whole inside them: the same for all of a set.
// One cover on its own stands outside a set, or says `alone` (CoverArt.jsx).
// The size is the list's to say: `--art-size` on it, or on any element above it.
import React, { createContext, useMemo, useState } from 'react';
import { artMix, frameShapeOf } from "../browse/artMix.js";
import './CoverArt.scss';

export const CoverArtContext = createContext(null);

/**
 * @param {Object} props
 * @param {Object[]} props.items - the items whose covers are shown
 * @param {string|null} [props.frame] - the frame, whatever the set holds: a search's answers arrive one source at a
 *   time, and one of another shape must not resize the covers already drawn
 * @param {string} [props.as] - the element drawn
 * @param {string|null} [props.hold] - while this stays the same the frame does too: a list that loads more as it is
 *   read never resizes the rows already on screen
 */
export function CoverArtSet({ items, frame: fixed = null, as: Element = 'div', hold = null, children, ...rest }) {
  const { mix, shape, whole } = artMix(items);
  const now = mix === 'none' ? null : frameShapeOf({ mix, shape });
  const [held, setHeld] = useState({ hold, frame: now });
  // Nothing to hold until the first cover is known.
  const stale = held.hold !== hold || held.frame === null || hold === null;
  if (stale && (held.hold !== hold || held.frame !== now)) setHeld({ hold, frame: now });
  const frame = fixed ?? (stale ? now : held.frame) ?? 'square';
  const context = useMemo(() => ({ frame, whole }), [frame, whole]);
  return (
    <CoverArtContext.Provider value={context}>
      <Element {...rest} data-art-mix={mix} data-art-shape={shape ?? undefined} data-art-frame={frame} data-art-fit={whole ? 'whole' : undefined}>
        {children}
      </Element>
    </CoverArtContext.Provider>
  );
}

export default CoverArtSet;
