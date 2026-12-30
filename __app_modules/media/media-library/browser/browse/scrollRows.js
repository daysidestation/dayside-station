// browse/scrollRows.js
// Where a page's rows stand to the window: the scroll area they are in, and which of them is first in view.
import { useEffect, useRef } from 'react';

export function findScrollHost(node) {
  let current = node?.parentElement ?? null;
  while (current) {
    if (current.matches?.('.media-canvas, [data-media-scroll-host], [data-testid="scroll-host"]')) return current;
    current = current.parentElement;
  }
  return null;
}

/** The place of the first of `nodes`, which stand in reading order, that passes; `nodes.length` for none. */
export function firstThat(nodes, passes) {
  let low = 0;
  let high = nodes.length;
  while (low < high) {
    const middle = (low + high) >> 1;
    if (passes(nodes[middle].getBoundingClientRect())) high = middle; else low = middle + 1;
  }
  return low;
}

/** Runs `look(host)` when the page's scroll area has moved or the window changed size, once per frame. */
export function useScrollLook(rootRef, look, on) {
  const latest = useRef(look);
  latest.current = look;
  useEffect(() => {
    const host = on ? findScrollHost(rootRef.current) : null;
    if (!host) return undefined;
    let frame = 0;
    const later = () => { if (!frame) frame = requestAnimationFrame(() => { frame = 0; latest.current(host); }); };
    host.addEventListener('scroll', later, { passive: true });
    window.addEventListener('resize', later);
    return () => { host.removeEventListener('scroll', later); window.removeEventListener('resize', later); if (frame) cancelAnimationFrame(frame); };
  }, [rootRef, on]);
}
