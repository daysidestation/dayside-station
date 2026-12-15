import { useEffect, useRef, useState } from 'react';
import { getLogger } from '../../../../../frontend/src/lib/logging/Logger.js';

/**
 * While a menu says its list is still on its way (`pendingList`), the screen
 * asks again after these waits, the last repeating: the job usually writes the
 * list within seconds.
 */
export const PENDING_LIST_RETRY_MS = Object.freeze([5000, 15000, 30000]);
/**
 * A list still missing after this long is not seconds away (its series may be
 * unable to write it): the screen warns once and slows down rather than stop,
 * so a list that turns up later still reaches a screen left open.
 */
export const PENDING_LIST_PATIENCE_MS = 10 * 60 * 1000;
export const PENDING_LIST_SLOW_RETRY_MS = 5 * 60 * 1000;

/**
 * Asks `reload()` again on a backoff while `pending` (the menu object waiting
 * for its list) is set; pass null to pause, e.g. while that menu is not the
 * frame on screen. `reload` resolves the arrived menu, or null while it is
 * still pending; `onArrived(menu, retries)` runs only if the wait was not
 * paused meanwhile. Patience is counted from the first time this menu object
 * was seen pending, so a pause does not restart the fast backoff.
 */
export function usePendingListRetry({
  pending,
  reload,
  onArrived,
  delaysMs = PENDING_LIST_RETRY_MS,
  patienceMs = PENDING_LIST_PATIENCE_MS,
  slowDelayMs = PENDING_LIST_SLOW_RETRY_MS,
}) {
  const episode = useRef(null);
  const reloadRef = useRef(reload);
  reloadRef.current = reload;
  const arrivedRef = useRef(onArrived);
  arrivedRef.current = onArrived;
  const [tick, setTick] = useState(0);
  useEffect(() => {
    if (!pending || !delaysMs.length) return undefined;
    if (episode.current?.pending !== pending) episode.current = { pending, startedAt: Date.now(), retries: 0, warned: false };
    const wait = episode.current;
    const waitedMs = Date.now() - wait.startedAt;
    const patient = waitedMs < patienceMs;
    if (!patient && !wait.warned) {
      wait.warned = true;
      getLogger().warn('menu.pending_list.still_pending', { retries: wait.retries, waitedMs });
    }
    const delay = patient ? delaysMs[Math.min(wait.retries, delaysMs.length - 1)] : slowDelayMs;
    let live = true;
    const timer = setTimeout(() => {
      wait.retries += 1;
      Promise.resolve()
        .then(() => reloadRef.current())
        .then(menu => { if (live && menu) arrivedRef.current?.(menu, wait.retries); })
        .catch(error => getLogger().warn('menu.pending_list.retry_failed', { code: error?.code }))
        .finally(() => { if (live) setTick(t => t + 1); });
    }, delay);
    return () => { live = false; clearTimeout(timer); };
  }, [pending, tick, delaysMs, patienceMs, slowDelayMs]);
}
