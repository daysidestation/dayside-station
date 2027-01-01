// shared/CoverArt.jsx
// The one component that draws a library item's cover. Its frame comes from the
// set it stands in (CoverArtSet.jsx), or from the item's own shape when it is
// `alone`. The frame has its final size and a neutral fill from
// the first paint; the sign for the item's kind stands in it until the picture
// arrives, and stays when there is none or it fails to load.
//
// The picture fills the frame: one of another shape is cut at its edges, evenly. Where the server says
// a picture is seen whole (a game's box), it stands inside the frame instead, as does its whole set.
// It says which title it is, so a right-click on it opens the title's menu (household/TitleMenu.jsx).
import React, { useContext, useEffect, useRef, useState } from 'react';
import { normalizeImageUrl } from '../../../../../frontend/src/lib/api.mjs';
import { artShapeOf, artUrlOf, artWholeOf } from "../browse/artShape.js";
import { sourceIconComponent } from "../browse/sourceIcons.jsx";
import Skeleton from '@/lib/ui/Skeleton.jsx';
import { CoverArtContext } from "./CoverArtSet.jsx";
import { titleProps } from '../household/titleAt.js';
import './CoverArt.scss';

/**
 * The shape an item's cover has on its own, held for as long as that item stays:
 * a later answer never moves the page under someone's finger.
 *
 * A shape can arrive after its picture. Until then the cover counts as square. The
 * shape is taken when it comes only if the box keeps its size: it is square too, or
 * the box is the set's (`boxed`). A cover alone would grow or shrink, so it stays
 * square until the item changes.
 * @param {Object|null} item
 * @param {boolean} [boxed] - the box has its size from the set, not from this shape
 */
export function useHeldShape(item, boxed = false) {
  const key = `${item?.id ?? item?.contentId ?? ''}|${artUrlOf(item) ? 1 : 0}`;
  const said = artShapeOf(item);
  const [held, setHeld] = useState({ key, shape: said });
  const fresh = held.key !== key || (held.shape === null && said !== null && (boxed || said === 'square'));
  if (fresh) setHeld({ key, shape: said });
  return (fresh ? said : held.shape) ?? 'square';
}

/**
 * The space of a cover that is not known yet, for a loading shape: the same frame,
 * empty. In a set it takes the set's frame; `alone` it is `frame`.
 */
export function CoverArtShape({ frame = null, alone = false, className = '' }) {
  const set = useContext(CoverArtContext);
  return (
    <span className={`art-frame ${className}`.trim()} data-art-frame={frame ?? set?.frame ?? 'square'} data-art-alone={alone ? '' : undefined}>
      <Skeleton height="100%" radius={0} />
    </span>
  );
}

/**
 * @param {Object} props
 * @param {Object|null} props.item - a library item (its picture, shape and kind)
 * @param {boolean} [props.alone] - one cover on its own, also inside a set
 * @param {React.ComponentType} [props.icon] - the sign to use instead of the kind's own
 * @param {number} [props.iconSize]
 * @param {string} [props.testId] - on the frame; `imgTestId` on the picture
 * @param {(url: string) => void} [props.onFailed] - told when the picture does not load
 * @param {{ onVerb?: (kind: string) => void }|false|null} [props.menu] - what the title's menu does on a surface that
 *   does it in its own way (a search); false: it has no menu (a pasted link is no title)
 * @param {boolean} [props.steady] - for what plays: the last picture stays until the next item's has loaded, then gives
 *   way to it. An album's tracks each have an address of their own for the one cover, so it stands still
 * @param {React.ReactNode} [props.children] - marks drawn over the picture (progress, a badge)
 */
export function CoverArt({
  item, alone = false, icon = null, iconSize = 20, className = '', testId, imgTestId, onFailed = null, menu = null, steady = false, children = null,
}) {
  const set = useContext(CoverArtContext);
  const boxed = !alone && !!set;
  const own = useHeldShape(item, boxed);
  const shape = boxed ? set.frame : own;
  const whole = boxed ? set.whole : artWholeOf(item);

  const url = artUrlOf(item);
  const [seen, setSeen] = useState({ url: null, state: null });
  const state = seen.url === url ? seen.state : null;
  // The last picture that loaded, and the one it took over from (under it while it comes in).
  const [last, setLast] = useState({ url: null, under: null });
  const loaded = () => {
    setSeen({ url, state: 'loaded' });
    if (steady) setLast((was) => (was.url === url ? was : { url, under: was.url }));
  };
  const imgRef = useRef(null);

  // A picture the browser already holds may have loaded before React listened.
  useEffect(() => {
    const img = imgRef.current;
    if (img?.complete && img.naturalWidth > 0) loaded();
  }, [url]); // eslint-disable-line react-hooks/exhaustive-deps -- once for each picture

  const drawn = url && state !== 'failed';
  const kept = steady && drawn ? [...new Set([last.under, last.url])].filter((held) => held && held !== url) : [];
  const KindIcon = icon ?? sourceIconComponent(item);
  return (
    <span
      {...(menu === false ? {} : titleProps(item, { menu }))}
      className={`art-frame${className ? ` ${className}` : ''}`}
      data-testid={testId}
      data-art-frame={shape}
      data-art-alone={boxed ? undefined : ''}
      data-art-fit={whole ? 'whole' : undefined}
    >
      {state !== 'loaded' && !kept.length && (
        <span className="art-frame__sign" aria-hidden><KindIcon size={iconSize} stroke={1.5} /></span>
      )}
      {/* One list: a picture that goes from coming to kept stays the same element, so it is not read again. */}
      {[...kept, ...(drawn ? [url] : [])].map((picture) => (picture !== url
        ? <img key={picture} className="art-frame__picture" src={normalizeImageUrl(picture)} alt="" data-art-kept="" />
        : <img
            key={picture}
            ref={imgRef}
            className="art-frame__picture"
            data-testid={imgTestId}
            data-art-coming={kept.length > 0 && state !== 'loaded' ? '' : undefined}
            src={normalizeImageUrl(url)}
            alt=""
            loading="lazy"
            decoding="async"
            onLoad={loaded}
            onTransitionEnd={() => setLast((was) => (was.url === url && was.under ? { url, under: null } : was))}
            onError={() => { setSeen({ url, state: 'failed' }); onFailed?.(url); }}
          />
      ))}
      {children}
    </span>
  );
}

export default CoverArt;
