import { useEffect, useRef } from 'react';
import { whileDocumentVisible } from '@/lib/hooks/useVisibleRefresh.js';

const DRAG_PX = 10;
const SWIPE_PX = 56;
const AFTER_SCROLL_MS = 150;

/**
 * Touch rules for the scene body: a sideways drag looks at the next scene, and
 * a drag or a scroll never counts as a tap on the button under the finger.
 */
export function useBodyTouch(onSwipe) {
  const start = useRef(null);
  const dragged = useRef(false);
  const scrolledAt = useRef(-Infinity);
  return {
    onPointerDown(event) {
      if (event.isPrimary === false) return;
      dragged.current = false;
      start.current = {
        x: event.clientX, y: event.clientY,
        canSwipe: !event.target.closest('[data-no-swipe], input'),
      };
    },
    onPointerMove(event) {
      const from = start.current;
      if (from && Math.hypot(event.clientX - from.x, event.clientY - from.y) > DRAG_PX) dragged.current = true;
    },
    onPointerUp(event) {
      const from = start.current;
      start.current = null;
      if (!from) return;
      const x = event.clientX - from.x;
      const y = event.clientY - from.y;
      if (Math.hypot(x, y) > DRAG_PX) dragged.current = true;
      if (from.canSwipe && Math.abs(x) >= SWIPE_PX && Math.abs(x) > 1.5 * Math.abs(y)) onSwipe(x < 0 ? 1 : -1);
    },
    onPointerCancel() {
      start.current = null;
      dragged.current = true;
    },
    onScroll() { scrolledAt.current = performance.now(); },
    onClickCapture(event) {
      // A keyboard or screen-reader press (detail 0) is always meant.
      if (event.detail === 0) return;
      if (dragged.current || performance.now() - scrolledAt.current < AFTER_SCROLL_MS) {
        event.preventDefault();
        event.stopPropagation();
      }
    },
  };
}

/** Keep the phone's screen on while a show is open. Browsers without it just dim as usual. */
export function useScreenOn(active) {
  useEffect(() => {
    if (!active || !navigator.wakeLock?.request) return undefined;
    // The browser drops the lock whenever the page is hidden, so ask again on return.
    return whileDocumentVisible(() => {
      let released = false;
      let lock = null;
      navigator.wakeLock.request('screen').then(granted => {
        if (released) void granted.release().catch(() => {});
        else lock = granted;
      }).catch(() => { /* low battery can refuse it; the page works without */ });
      return () => {
        released = true;
        void lock?.release().catch(() => {});
      };
    });
  }, [active]);
}
