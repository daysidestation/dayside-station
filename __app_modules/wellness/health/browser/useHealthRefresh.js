import { useCallback, useEffect, useRef, useState } from 'react';
import { subscribeToken } from '@/lib/auth.js';
import { useVisibleRefresh } from '@/lib/hooks/useVisibleRefresh.js';

const POLL_MS = 15_000;
const NOTHING = { key: null, outcome: null };
// The same outcome again is no change, however many error objects say it.
const ended = (key, outcome) => last => (last.key === key && last.outcome === outcome ? last : { key, outcome });
const visible = () => document.visibilityState === 'visible';

/**
 * Keep one mounted reader current while its view is open, and say how its last
 * read ended. `resource` is what useApiResource returned for `key`.
 *
 * A read refused with 401 is not asked again by the timer, by focus or by
 * coming back to the page: the answer cannot change until somebody signs in.
 * A changed sign-in asks once; so does the person's Retry, which calls
 * `reload` itself. The first answer starts the timer again. Any other failure
 * keeps the timer.
 *
 * `ready`: the server has answered for `key` since the view was last opened,
 * and no later read of it failed. A saved copy alone does not count.
 */
export function useHealthRefresh({ active, key, resource, reload, poll, refreshOnFocus }) {
  const { data, error } = resource;
  const pending = resource.loading || resource.revalidating;
  const [read, setRead] = useState(NOTHING);
  const seen = useRef({ pending: false, data: null });
  const askOnReturn = useRef(false); // somebody signed in while the page was hidden

  useEffect(() => {
    const before = seen.current;
    seen.current = { pending, data };
    if (!active) {
      askOnReturn.current = false;
      setRead(NOTHING);
    // A refusal that lands after the sign-in was for the previous one.
    } else if (error) setRead(ended(key, error.status === 401 && !askOnReturn.current ? 'refused' : 'failed'));
    // A reader that has just been switched on shows its saved copy for a
    // moment before its own read starts; that is not an answer.
    else if (!pending && data != null && (before.pending || before.data !== data)) {
      setRead(visible() ? ended(key, 'answered') : NOTHING);
    }
  }, [active, key, data, error, pending]);

  // What was answered before the page was hidden is checked again on return.
  useEffect(() => {
    if (!active) return undefined;
    const forget = () => {
      if (visible()) askOnReturn.current = false;
      else setRead(last => (last.outcome === 'answered' ? NOTHING : last));
    };
    document.addEventListener('visibilitychange', forget);
    return () => document.removeEventListener('visibilitychange', forget);
  }, [active]);

  const signInNeeded = active && read.outcome === 'refused';
  useVisibleRefresh({ active: active && !signInNeeded, intervalMs: POLL_MS, reload, poll, refreshOnFocus });

  // Asks once for the new sign-in, in place of a read still on its way for the
  // previous one. A hidden page leaves that to the refresh on return.
  const signedIn = useCallback(() => {
    if (visible()) { reload(); return; }
    askOnReturn.current = true;
    setRead(NOTHING);
  }, [reload]);
  useEffect(() => (active && (signInNeeded || pending) ? subscribeToken(signedIn) : undefined),
    [active, signInNeeded, pending, signedIn]);

  return { ready: active && read.key === key && read.outcome === 'answered', signInNeeded };
}
