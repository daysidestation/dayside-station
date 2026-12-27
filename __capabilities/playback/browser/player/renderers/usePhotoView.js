import { useCallback, useEffect, useRef, useState } from 'react';
import { getActionBus } from '../../../../../frontend/src/lib/input/ActionBus.js';
import { initialView, pageView } from './paged/pageView.js';

const PAN_STEP = 0.25;

/**
 * Zoom and pan of the photo on screen, for a remote: it takes the receiver's `reading:command` words zoom, fit and pan
 * from the ActionBus and answers `reading:handled`. Next and previous are the session's own, as a photo is an item in a
 * queue. `limits()` says how far the photo runs past the screen at zoom 1, as { width, height } in screens; `onZoomed`
 * hears when a zoom begins and when it is undone.
 */
export function usePhotoView({ photoId, limits, onZoomed }) {
  const [view, setView] = useState(initialView);
  const now = useRef(view);
  const hooks = useRef({ limits, onZoomed });
  hooks.current = { limits, onZoomed };

  const change = useCallback((next) => {
    const was = now.current;
    now.current = next;
    setView(next);
    if ((was.zoom > 1) !== (next.zoom > 1)) hooks.current.onZoomed?.(next.zoom > 1);
  }, []);
  const reset = useCallback(() => { if (now.current !== initialView) change(initialView); }, [change]);

  useEffect(() => reset, [photoId, reset]);

  useEffect(() => {
    const bus = getActionBus();
    const run = ({ action, to, direction }) => {
      const seen = now.current;
      const size = hooks.current.limits() ?? { width: 1, height: 1 };
      const reach = (zoom) => ({ limitX: Math.max(0, (size.width * zoom - 1) / 2), limitY: Math.max(0, (size.height * zoom - 1) / 2) });
      if (action === 'zoom') {
        const zoomed = pageView(seen, { type: 'zoom', to });
        change(zoomed.zoom === 1 ? initialView : pageView(zoomed, { type: 'pan', ...reach(zoomed.zoom) }));
        return true;
      }
      if (action === 'fit' && to === 'page') { reset(); return true; }
      if (action === 'pan') {
        const step = direction === 'right' || direction === 'down' ? PAN_STEP : -PAN_STEP;
        const across = direction === 'left' || direction === 'right';
        const moved = pageView(seen, { type: 'pan', dx: across ? step : 0, dy: across ? 0 : step, ...reach(seen.zoom) });
        if (Math.abs(moved.x - seen.x) < 0.001 && Math.abs(moved.y - seen.y) < 0.001) return false;
        change(moved);
        return true;
      }
      return false;
    };
    return bus.subscribe('reading:command', ({ commandId, ...command } = {}) => {
      bus.emit('reading:handled', { commandId, ok: run(command) });
    });
  }, [change, reset]);

  const read = useCallback(() => ({ zoom: now.current.zoom, fit: 'page', layout: 'single' }), []);
  const style = { transform: `translate(${0 - view.x * 100}%, ${0 - view.y * 100}%) scale(${view.zoom})` };
  return { style, read, reset };
}
