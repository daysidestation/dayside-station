// shared/OwnCover.jsx
// The cover of an item's own page: one picture alone, large, whole and in its own proportions. Its room is kept by
// the shape the server said (ArtFrame.scss), filled and with the kind's sign until the picture is there, so nothing
// moves when it comes; then the picture alone is seen, against the top of that room. The browser takes the size this
// screen needs of those the source draws (`art.sizes`); covers standing together are ArtFrame's.
import React, { useEffect, useRef, useState } from 'react';
import { normalizeImageUrl } from '../../../../../frontend/src/lib/api.mjs';
import { artSizesOf, artUrlOf } from '../browse/artShape.js';
import { sourceIconComponent } from '../browse/sourceIcons.jsx';
import { useHeldShape } from './ArtFrame.jsx';

// How wide the page draws it (.detail-layout in browse/Browse.scss).
const DRAWN = '(max-width: 767px) 112px, (max-width: 1199px) 240px, 380px';
const SHAPE_RATIO = { tall: 2 / 3, landscape: 16 / 9, square: 1 };

export function OwnCover({ item, className = '' }) {
  const shape = useHeldShape(item);
  const url = artUrlOf(item);
  const sizes = artSizesOf(item);
  const [seen, setSeen] = useState({ url: null });
  const { natural = null, small = false, failed = false } = seen.url === url ? seen : {};
  const imgRef = useRef(null);
  const loaded = () => {
    const { naturalWidth: width, naturalHeight: height } = imgRef.current ?? {};
    if (width > 0 && height > 0) setSeen((was) => ({ ...(was.url === url ? was : {}), url, natural: { width, height } }));
  };
  // A picture the browser already holds may have loaded before React listened.
  useEffect(() => { if (imgRef.current?.complete) loaded(); // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [url]);
  const larger = !small && sizes.length > 0;
  const KindIcon = sourceIconComponent(item);
  return (
    <span className={`art-frame own-cover ${className}`.trim()} data-art-frame={shape} data-art-alone="" data-loaded={natural ? '' : undefined}>
      {!natural && <span className="art-frame__sign" aria-hidden><KindIcon size={48} stroke={1.5} /></span>}
      {url && !failed && (
        <img key={`${url}|${larger}`} ref={imgRef} className="own-cover__picture" alt="" decoding="async"
          sizes={larger ? DRAWN : undefined} srcSet={larger ? sizes.map((size) => `${size.url} ${size.width}w`).join(', ') : undefined}
          src={normalizeImageUrl(url)}
          style={natural ? { aspectRatio: `${natural.width} / ${natural.height}` } : undefined}
          data-narrow={natural && natural.width / natural.height < SHAPE_RATIO[shape] ? '' : undefined}
          onLoad={loaded}
          // A size the source could not draw: the small one is better than none.
          onError={() => setSeen(larger ? { url, small: true } : { url, failed: true })} />
      )}
    </span>
  );
}

export default OwnCover;
