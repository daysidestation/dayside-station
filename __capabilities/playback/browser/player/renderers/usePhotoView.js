import { useCallback, useEffect, useRef } from 'react';
import { getActionBus } from '../../../../../frontend/src/lib/input/ActionBus.js';
import { initialView, pageView } from './paged/pageView.js';

/**
 * The part of a photo a remote asked to see. A photo takes the commands of a document with one page
 * (shared/contracts/media/reading.mjs): `view` shows an exact part of it, `turn` goes to the photo before or after,
 * `close` takes it off. The rest are refused.
 *
 * `hold` stops what moves by itself while a part is shown, and `release` starts it again at the whole photo.
 */
export function usePhotoView(photo) {
  const latest = useRef(photo);
  latest.current = photo;
  const held = useRef(false);

  useEffect(() => {
    const bus = getActionBus();
    const show = ({ page, zoom, x, y }) => {
      const { boxRef, image, hold, release } = latest.current;
      const box = boxRef.current?.getBoundingClientRect(), picture = image();
      if (page !== 1 || !(box?.width > 0 && box.height > 0) || !(picture?.naturalWidth > 0)) return false;
      const shape = (picture.naturalWidth / picture.naturalHeight) / (box.width / box.height);
      const size = { width: Math.min(1, shape), height: Math.min(1, 1 / shape) };
      const view = pageView(initialView, { type: 'view', zoom, at: { x, y }, size });
      if (zoom > 1 && !held.current) { held.current = true; hold(); }
      picture.style.transform = zoom > 1 ? `translate(${-view.x * 100}%, ${-view.y * 100}%) scale(${zoom})` : '';
      if (zoom === 1 && held.current) { held.current = false; release(); }
      return true;
    };
    return bus.subscribe('reading:command', ({ commandId, ...command } = {}) => {
      const { turn, close } = latest.current;
      const ok = command.action === 'view' ? show(command)
        : command.action === 'turn' ? turn(command.to === 'prev' ? -1 : 1)
          : command.action === 'close' && typeof close === 'function' ? (close(), true) : false;
      bus.emit('reading:handled', { commandId, ok: ok === true });
    });
  }, []);

  /** A new photo is shown whole. */
  const reset = useCallback((picture) => { held.current = false; picture.style.transform = ''; }, []);
  return { reset };
}
