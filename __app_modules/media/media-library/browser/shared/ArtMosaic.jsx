// shared/ArtMosaic.jsx
// A list's cover, made of what is in it: four covers in one frame. With fewer than four it is the
// first, whole. Each of the four is whole too, and they stand against each other, so four posters make a poster.
// One that does not load gives its place to the next; with none left, the sign for the list's kind stays.
import React, { useState } from 'react';
import { normalizeImageUrl } from '../../../../../frontend/src/lib/api.mjs';
import { ArtFrame } from './ArtFrame.jsx';

const COVERS = 4;
const NONE = new Set();

/**
 * @param {Object} props
 * @param {Object} props.item - the list: its id and kind, for the frame and the sign
 * @param {string[]} props.urls - the covers of what is in it, in its order
 */
export function ArtMosaic({ item, urls }) {
  const [failed, setFailed] = useState(NONE);
  const [loaded, setLoaded] = useState(NONE);
  const add = (set) => (url) => set((known) => new Set(known).add(url));
  const covers = urls.filter((url) => !failed.has(url));
  if (covers.length < COVERS) return <ArtFrame item={{ ...item, thumbnail: covers[0] ?? null }} onFailed={add(setFailed)} />;
  const four = covers.slice(0, COVERS);
  return (
    <ArtFrame item={{ ...item, thumbnail: null }}>
      <span className="art-mosaic" data-loaded={four.every((url) => loaded.has(url)) || undefined} aria-hidden>
        {four.map((url) => (
          <img key={url} src={normalizeImageUrl(url)} alt="" loading="lazy" decoding="async"
            onLoad={() => add(setLoaded)(url)} onError={() => add(setFailed)(url)} />
        ))}
      </span>
    </ArtFrame>
  );
}

export default ArtMosaic;
