import { useEffect, useState } from 'react';
import { isRefusal, refuseItem } from './refusal.js';

const recheckMs = 5000;
const deadlineMs = 3000;

export async function withArtworkDeadline(operation, controller = new AbortController()) {
  const { signal } = controller;
  if (signal.aborted) throw new Error('Artwork unavailable');
  let abort;
  const cancelled = new Promise((_, reject) => {
    abort = () => reject(new Error('Artwork unavailable'));
    signal.addEventListener('abort', abort, { once: true });
  });
  const timer = setTimeout(() => controller.abort(), deadlineMs);
  try {
    return await Promise.race([operation(signal), cancelled]);
  } finally {
    clearTimeout(timer);
    signal.removeEventListener('abort', abort);
  }
}

export async function readReviewedArtwork(read, id, image, signal) {
  const item = await read('api/v1/starter-library/items/' + encodeURIComponent(id), {}, 'GET', { signal });
  // The item read verifies every required asset, its installed digest and current
  // review. Bind the displayed picture to an artwork asset in that exact item.
  const artwork = item?.assets?.find(asset => asset.role === 'artwork' && asset.url === image);
  if (!item || (item.id !== id && 'starter:' + item.itemId !== id)
      || item.kind !== 'artwork' || item.reader !== 'art' || item.readerVersion !== '1'
      || !artwork?.mime?.startsWith('image/') || !item.credits?.length
      || !/^[a-f0-9]{64}$/.test(artwork.sha256)
      || image !== '/api/v1/starter-library/assets/' + encodeURIComponent(artwork.id) + '/' + artwork.sha256) {
    refuseItem('Artwork unavailable');
  }
  return item;
}

export function useReviewedArtwork(read, id, image, initial = null) {
  const [result, setResult] = useState(null);

  useEffect(() => {
    if (!id || !image) {
      // Nothing is up. Forget the last verdict, or the same work could never return.
      setResult(null);
      return undefined;
    }
    let active = true;
    let timer;
    let controller;
    // The first check must pass. After that only a refusal takes the work down.
    let opened = Boolean(initial);
    const check = async () => {
      controller = new AbortController();
      try {
        const item = await withArtworkDeadline(signal => readReviewedArtwork(read, id, image, signal), controller);
        if (!active) return;
        // A visible rotation layer includes its caption and credits. If review
        // changed those fields, let the reader remove and refresh that layer.
        if (initial && JSON.stringify(item) !== JSON.stringify(initial)) refuseItem('Artwork changed');
        opened = true;
        setResult({ id, image, item });
        timer = setTimeout(check, recheckMs);
      } catch (error) {
        if (!active) return;
        const refused = isRefusal(error);
        if (refused || !opened) setResult({ id, image, item: false });
        if (!refused) timer = setTimeout(check, recheckMs);
      }
    };
    if (initial) timer = setTimeout(check, recheckMs);
    else check();
    return () => {
      active = false;
      clearTimeout(timer);
      controller?.abort();
    };
  }, [read, id, image, initial]);

  if (result && result.id === id && result.image === image) return result.item;
  return initial;
}
