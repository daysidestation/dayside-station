// shared/OwnCover.jsx
// The cover of an item's own page: one picture alone, large, whole and in its own proportions. Its room is kept by
// the shape the server said (CoverArt.scss), filled and with the kind's sign until a picture is there, so nothing
// moves when it comes; then the picture alone is seen, against the top of that room. Where the source draws it larger
// (`art.sizes`), the browser takes the size this screen needs and lays it over the small one, which is there sooner: a
// source may have to make the large one first. Covers standing together are CoverArt's.
import React, { useEffect, useRef, useState } from 'react';
import { normalizeImageUrl } from '../../../../../frontend/src/lib/api.mjs';
import { artSizesOf, artUrlOf } from '../browse/artShape.js';
import { sourceIconComponent } from '../browse/sourceIcons.jsx';
import { titleProps } from '../household/titleAt.js';
import { useHeldShape } from './CoverArt.jsx';

// How wide the page draws it (.detail-layout in browse/Browse.scss).
const DRAWN = '(max-width: 767px) 112px, (max-width: 1199px) 240px, 380px';
const SHAPE_RATIO = { tall: 2 / 3, landscape: 16 / 9, square: 1 };

export function OwnCover({ item, className = '' }) {
  const shape = useHeldShape(item);
  const url = artUrlOf(item);
  const sizes = artSizesOf(item);
  // `natural`: the size of the first picture there. It gives both their shape, so the second one moves nothing.
  const [seen, setSeen] = useState({ url: null });
  const { natural = null, ready = [], failed = [] } = seen.url === url ? seen : {};
  const small = useRef(null), large = useRef(null);
  const note = (change) => setSeen((was) => { const now = was.url === url ? was : { url }; return { ...now, ...change(now) }; });
  const loaded = (which, img) => {
    const { naturalWidth: width, naturalHeight: height } = img ?? {};
    if (width > 0 && height > 0) note((was) => ({ natural: was.natural ?? { width, height }, ready: [...(was.ready ?? []), which] }));
  };
  // A picture the browser already holds may have loaded before React listened.
  useEffect(() => { for (const [which, { current }] of [['small', small], ['large', large]]) if (current?.complete) loaded(which, current); // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [url]);
  const picture = (which, ref) => ({
    ref, className: 'own-cover__picture', alt: '', decoding: 'async', src: normalizeImageUrl(url),
    style: natural ? { aspectRatio: `${natural.width} / ${natural.height}` } : undefined,
    'data-narrow': natural && natural.width / natural.height < SHAPE_RATIO[shape] ? '' : undefined,
    'data-ready': ready.includes(which) ? '' : undefined,
    onLoad: (event) => loaded(which, event.currentTarget),
    onError: () => note((was) => ({ failed: [...(was.failed ?? []), which] })),
  });
  const KindIcon = sourceIconComponent(item);
  return (
    <span className={`art-frame own-cover ${className}`.trim()} data-art-frame={shape} data-art-alone="" data-loaded={natural ? '' : undefined} {...titleProps(item)}>
      {!natural && <span className="art-frame__sign" aria-hidden><KindIcon size={48} stroke={1.5} /></span>}
      {url && !failed.includes('small') && <img key={url} {...picture('small', small)} />}
      {url && sizes.length > 0 && !failed.includes('large') && (
        <img key={`${url}|large`} sizes={DRAWN} srcSet={sizes.map((size) => `${size.url} ${size.width}w`).join(', ')} {...picture('large', large)} />
      )}
    </span>
  );
}

export default OwnCover;
