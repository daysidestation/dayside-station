// today/PicksLine.jsx
// Something for now (job 5): today's picks from the household's own library
// (GET api/v1/media/picks: at most five, the same all day, each with its one
// reason as its line) and Surprise me, which plays one of them and can be
// pressed again for another. Surprise me is a plain link at the heading's
// right: the page's one filled button belongs to Up next's lead.
import React, { useRef } from 'react';
import { PlainButton } from "../shared/PlainButton.jsx";
import { IconArrowsShuffle } from '@tabler/icons-react';
import { TileLine, TileGrid } from "../browse/TileLine.jsx";
import mediaLog from "../logging/mediaLog.js";

/** Who chose them, under the heading. */
export const PICKS_NOTE = 'Picked by the app';

/**
 * Pure: the pick Surprise me plays — any but the one it played last.
 * @param {number} count
 * @param {number|null} last
 * @param {() => number} [random]
 */
export function surpriseIndex(count, last = null, random = Math.random) {
  if (count <= 0) return null;
  if (count === 1) return 0;
  let index = Math.floor(random() * (count - 1));
  if (last !== null && index >= last) index += 1;
  return index;
}

/**
 * @param {Object} props
 * @param {Object[]} props.items - the day's picks
 * @param {(item: Object, position: number) => React.ReactNode} props.tileFor
 * @param {(item: Object, position: number) => void} props.onSurprise - plays that pick
 * @param {() => void} [props.onSeeAll]
 * @param {boolean} [props.expanded] - the whole section on its own page (See all)
 * @param {number|null} [props.limit] - the most picks shown on the start page
 * @param {() => void} [props.onBack] - the opened section's way back
 * @param {string} [props.backTo] - the name of the page it goes to
 * @param {Object} [props.slot] - the opened section's read (TileGrid)
 */
export function PicksLine({ items, tileFor, onSurprise, onSeeAll = null, expanded = false, limit = null, onBack = null, backTo = null, slot }) {
  const lastRef = useRef(null);
  if (!items.length) return null;
  const tiles = items.map((item, position) => tileFor(item, position));
  const surprise = (
    <PlainButton className="home-link home-surprise" data-testid="home-surprise"
      onClick={() => {
        const index = surpriseIndex(items.length, lastRef.current);
        lastRef.current = index;
        const item = items[index];
        mediaLog.homeSurprise({ contentId: item?.id ?? null, position: index, reason: item?.reason?.code ?? null });
        onSurprise(item, index);
      }}>
      <IconArrowsShuffle size={16} aria-hidden />
      Surprise me
    </PlainButton>
  );
  if (expanded) return <TileGrid id="picks" title="Something for now" tiles={tiles} action={surprise} onBack={onBack} backTo={backTo} slot={slot} />;
  return <TileLine id="picks" title="Something for now" tiles={tiles} limit={limit} onSeeAll={onSeeAll} action={surprise} note={PICKS_NOTE} />;
}

export default PicksLine;
