/**
 * The picture a person pointed at, as `{ data, words, box, width }`. It runs inside the page and is whole in itself.
 * `data`: a data URL of a kind every browser shows, or null where the page keeps a picture of another site from being read.
 * `words`: what the page says is in it. `box`: where it stands in the window, whose width is `width`; null when it is not there.
 */
export async function pagePicture(address) {
  const MOST = 7e6, LONGEST = 3000;
  const everywhere = function* (root) {
    for (const one of root.querySelectorAll('*')) {
      if (one.localName === 'img') yield one;
      // Chrome refuses to be asked about anything but an HTML element, such as a drawing.
      const inside = one instanceof HTMLElement ? globalThis.chrome?.dom?.openOrClosedShadowRoot?.(one) ?? one.shadowRoot : null;
      if (inside) yield* everywhere(inside);
    }
  };
  const image = [...everywhere(document)].find(one => one.currentSrc === address || one.src === address);
  const asData = blob => new Promise((done, fail) => {
    const reader = new FileReader();
    reader.onload = () => done(reader.result);
    reader.onerror = () => fail(reader.error);
    reader.readAsDataURL(blob);
  });
  /** Drawn again: for a kind that not every browser shows, and for one too large to carry. */
  const drawn = picture => {
    const width = picture.naturalWidth || picture.width, height = picture.naturalHeight || picture.height;
    const canvas = document.createElement('canvas');
    const fit = Math.min(1, LONGEST / Math.max(width, height));
    canvas.width = Math.max(1, Math.round(width * fit));
    canvas.height = Math.max(1, Math.round(height * fit));
    const brush = canvas.getContext('2d');
    brush.drawImage(picture, 0, 0, canvas.width, canvas.height);
    const exact = canvas.toDataURL('image/png');
    if (exact.length <= MOST) return exact;
    // JPEG has no transparency, and would show it black.
    brush.globalCompositeOperation = 'destination-over';
    brush.fillStyle = '#fff';
    brush.fillRect(0, 0, canvas.width, canvas.height);
    return canvas.toDataURL('image/jpeg', .85);
  };
  const read = async () => {
    const answer = await fetch(address);
    const blob = answer.ok ? await answer.blob() : null;
    if (!blob?.type.startsWith('image/')) return null;
    if (/^image\/(png|jpeg|gif|webp)$/.test(blob.type) && blob.size * 1.4 <= MOST) return asData(blob);
    return drawn(image ?? await createImageBitmap(blob));
  };
  const ready = image?.complete && image.naturalWidth > 0;
  // An address made for this page alone (blob:) may have been given up since; what is drawn from it is still there.
  const data = await read().catch(() => null) ?? await (async () => (ready ? drawn(image) : null))().catch(() => null);
  if (!data && image) {
    // It will be photographed, so all of it has to be in the window.
    image.scrollIntoView({ block: 'nearest', inline: 'nearest', behavior: 'instant' });
    await new Promise(done => { setTimeout(done, 150); });
  }
  const box = image?.getBoundingClientRect();
  return {
    data, words: (image?.closest('figure')?.querySelector('figcaption')?.textContent || image?.alt || '').replace(/\s+/g, ' ').trim().slice(0, 200),
    box: box?.width && box.height ? { x: box.x, y: box.y, width: box.width, height: box.height } : null, width: innerWidth,
  };
}
