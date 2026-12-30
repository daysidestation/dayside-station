// shared/ArtFrame.jsx
// The one component that draws a library item's cover. Its frame comes from the
// set it stands in (ArtCollection.jsx), or from the item's own shape when it is
// `alone`. The frame has its final size and a neutral fill from
// the first paint; the sign for the item's kind stands in it until the picture
// arrives, and stays when there is none or it fails to load.
//
// The picture is always whole. What it leaves of a larger frame is filled by a
// blurred, dimmed copy of itself, kept cheap because a phone's list shows many:
// the picture already loaded is drawn ONCE, when the browser is idle, into a
// canvas of at most 24 px, which the browser then stretches. There is no second
// download and no CSS filter, so scrolling moves a finished bitmap.
import React, { useContext, useEffect, useRef, useState } from 'react';
import { normalizeImageUrl } from '../../../../../frontend/src/lib/api.mjs';
import { artShapeOf, artUrlOf } from "../browse/artShape.js";
import { sourceIconComponent } from "../browse/sourceIcons.jsx";
import Skeleton from '@/lib/ui/Skeleton.jsx';
import { ArtContext } from "./ArtCollection.jsx";
import './ArtFrame.scss';

// At this size and under, the neutral fill is enough.
const TINY_PX = 60;
const BACKDROP_PX = 24;
const BLUR_PX = 6;
// A picture this near its frame's ratio leaves nothing to fill.
const FILLS = 0.03;

const whenIdle = (run) => {
  if (typeof window.requestIdleCallback === 'function') {
    const id = window.requestIdleCallback(run, { timeout: 1000 });
    return () => window.cancelIdleCallback(id);
  }
  const id = setTimeout(run, 60);
  return () => clearTimeout(id);
};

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
export function ArtShape({ frame = null, alone = false, className = '' }) {
  const set = useContext(ArtContext);
  return (
    <span className={`art-frame ${className}`.trim()} data-art-frame={frame ?? set?.frame ?? 'square'} data-art-alone={alone ? '' : undefined}>
      <Skeleton height="100%" radius={0} />
    </span>
  );
}

function drawBackdrop(img, canvas) {
  const scale = BACKDROP_PX / Math.max(canvas.clientWidth, canvas.clientHeight);
  const width = canvas.width = Math.max(1, Math.round(canvas.clientWidth * scale));
  const height = canvas.height = Math.max(1, Math.round(canvas.clientHeight * scale));
  // A canvas kept in memory, not on the graphics chip: it is painted once.
  const small = canvas.getContext('2d', { willReadFrequently: true });
  if (!small) return;
  // Down to a few pixels, then up again: the scaling is the blur.
  const { naturalWidth: w, naturalHeight: h } = img;
  const fit = Math.min(w / width, h / height);
  const down = BLUR_PX / Math.max(width, height);
  const dw = Math.max(2, Math.round(width * down));
  const dh = Math.max(2, Math.round(height * down));
  small.imageSmoothingEnabled = true;
  small.drawImage(img, (w - width * fit) / 2, (h - height * fit) / 2, width * fit, height * fit, 0, 0, dw, dh);
  small.drawImage(canvas, 0, 0, dw, dh, 0, 0, width, height);
}

/**
 * @param {Object} props
 * @param {Object|null} props.item - a library item (its picture, shape and kind)
 * @param {boolean} [props.alone] - one cover on its own, also inside a set
 * @param {React.ComponentType} [props.icon] - the sign to use instead of the kind's own
 * @param {number} [props.iconSize]
 * @param {string} [props.testId] - on the frame; `imgTestId` on the picture
 * @param {(url: string) => void} [props.onFailed] - told when the picture does not load
 * @param {React.ReactNode} [props.children] - marks drawn over the picture (progress, a badge)
 */
export function ArtFrame({
  item, alone = false, icon = null, iconSize = 20, className = '', testId, imgTestId, onFailed = null, children = null,
}) {
  const set = useContext(ArtContext);
  const boxed = !alone && !!set;
  const own = useHeldShape(item, boxed);
  const shape = boxed ? set.frame : own;

  const url = artUrlOf(item);
  const [seen, setSeen] = useState({ url: null, state: null });
  const state = seen.url === url ? seen.state : null;
  const imgRef = useRef(null);
  const canvasRef = useRef(null);
  const [backdrop, setBackdrop] = useState(false);

  // A picture the browser already holds may have loaded before React listened.
  useEffect(() => {
    const img = imgRef.current;
    if (img?.complete && img.naturalWidth > 0) setSeen({ url, state: 'loaded' });
  }, [url]);

  useEffect(() => {
    setBackdrop(false);
    const img = imgRef.current;
    if (state !== 'loaded' || !img) return undefined;
    return whenIdle(() => {
      const width = img.clientWidth;
      const height = img.clientHeight;
      if (Math.max(width, height) <= TINY_PX || !img.naturalWidth || !img.naturalHeight) return;
      const ratio = (img.naturalWidth / img.naturalHeight) / (width / height);
      if (Math.abs(ratio - 1) > FILLS) setBackdrop(true);
    });
  }, [state, url, shape]);

  useEffect(() => {
    if (backdrop && imgRef.current && canvasRef.current) drawBackdrop(imgRef.current, canvasRef.current);
  }, [backdrop]);

  const KindIcon = icon ?? sourceIconComponent(item);
  return (
    <span
      className={`art-frame${className ? ` ${className}` : ''}`}
      data-testid={testId}
      data-art-frame={shape}
      data-art-alone={boxed ? undefined : ''}
    >
      {backdrop && <canvas ref={canvasRef} className="art-frame__backdrop" data-art-backdrop="" aria-hidden />}
      {state !== 'loaded' && (
        <span className="art-frame__sign" aria-hidden><KindIcon size={iconSize} stroke={1.5} /></span>
      )}
      {url && state !== 'failed' && (
        <img
          key={url}
          ref={imgRef}
          className="art-frame__picture"
          data-testid={imgTestId}
          src={normalizeImageUrl(url)}
          alt=""
          loading="lazy"
          decoding="async"
          onLoad={() => setSeen({ url, state: 'loaded' })}
          onError={() => { setSeen({ url, state: 'failed' }); onFailed?.(url); }}
        />
      )}
      {children}
    </span>
  );
}

export default ArtFrame;
