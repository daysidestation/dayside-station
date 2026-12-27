import { useCallback, useContext, useEffect, useRef } from 'react';
import { PublicAuthContext } from './PublicAuthContext.jsx';

const LOOK_MS = 100;
const GIVE_UP_MS = 4000;

/**
 * Where the keyboard stands after Retry on a failed check. The button goes while the check runs, so the
 * focus falls to the document. It comes back to Retry if the check fails again, and goes to the main
 * content, or the heading, of what is shown otherwise. An app may draw that late, so it is looked for
 * during a few seconds. Whoever moves the focus, uses a key or the pointer, or goes elsewhere is left alone.
 *
 * `phase` is 'waiting', 'failed' or 'open'. `asked` says that Retry was pressed in this gate: a gate inside it that
 * makes the second check is handed the outer one's. Returns the region's ref, Retry's handler and `asked`.
 */
export function useRetryFocus(phase, onRetry, outer = null) {
  const visit = useContext(PublicAuthContext)?.visit;
  const region = useRef(null);
  const own = useRef(false);
  const asked = outer ?? own;

  useEffect(() => () => { asked.current = false; }, [asked, visit]);

  useEffect(() => {
    if (!asked.current || phase === 'waiting') return undefined;
    const free = () => !document.activeElement || document.activeElement === document.body;
    if (phase === 'failed') {
      asked.current = false;
      if (free()) region.current?.querySelector('button')?.focus();
      return undefined;
    }
    let target = null;
    const until = Date.now() + GIVE_UP_MS;
    const stop = () => { asked.current = false; };
    const look = () => {
      if (Date.now() > until || (!free() && document.activeElement !== target)) stop();
      if (!asked.current) { clearInterval(timer); return; }
      // Kept up until the time is over: a redirect inside the app draws its main content again.
      if (!free()) return;
      target = document.querySelector('main') ?? document.querySelector('h1');
      if (!target) return;
      if (!target.hasAttribute('tabindex')) target.setAttribute('tabindex', '-1');
      target.focus({ preventScroll: true });
    };
    const timer = setInterval(look, LOOK_MS);
    look();
    window.addEventListener('keydown', stop, true);
    window.addEventListener('pointerdown', stop, true);
    return () => {
      clearInterval(timer);
      window.removeEventListener('keydown', stop, true);
      window.removeEventListener('pointerdown', stop, true);
    };
  }, [asked, phase]);

  const retry = useCallback(() => { asked.current = true; onRetry?.(); }, [asked, onRetry]);
  return [region, retry, asked];
}
