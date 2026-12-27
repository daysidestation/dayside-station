import { useCallback, useEffect, useRef } from 'react';

// Outside React state: a new answer can remount the gate between the press and its result.
let pressed = false;

/**
 * Where the keyboard stands after Retry on a failed check. The button goes while the check runs, so the
 * focus falls to the document. It comes back to Retry if the check fails again, and goes to the page's
 * main content once there is a page. Focus that somebody has moved in the meantime is left alone.
 *
 * `phase` is 'waiting', 'failed' or 'open'. Returns the ref for the region that holds Retry, and Retry's handler.
 */
export function useRetryFocus(phase, onRetry) {
  const region = useRef(null);
  useEffect(() => {
    if (!pressed || phase === 'waiting') return;
    pressed = false;
    if (document.activeElement && document.activeElement !== document.body) return;
    if (phase === 'failed') { region.current?.querySelector('button')?.focus(); return; }
    const main = document.querySelector('main') ?? document.querySelector('h1');
    if (!main) return;
    if (!main.hasAttribute('tabindex')) main.setAttribute('tabindex', '-1');
    main.focus({ preventScroll: true });
  }, [phase]);
  const retry = useCallback(() => { pressed = true; onRetry?.(); }, [onRetry]);
  return [region, retry];
}
