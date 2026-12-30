// Asks again for an answer that is `pending` (a source did not say in time what
// this person may see), with growing pauses while the page is in sight, and an end.
import { useCallback, useEffect, useState } from 'react';
import { whileDocumentVisible } from '../../../../../frontend/src/lib/hooks/useVisibleRefresh.js';
import { ASK_AGAIN_MS } from './displaysMemory.js';

/**
 * @param {{data: any, resourceKey: string, loading: boolean, revalidating: boolean, poll: Function, reload: Function}} read - a useApiResource result
 * @returns {{gaveUp: boolean, retry: () => void}} `gaveUp`: still pending after the last pause
 */
export function useAskAgain({ data, resourceKey, loading, revalidating, poll, reload }) {
  const [asked, setAsked] = useState({ key: resourceKey, times: 0 });
  const times = asked.key === resourceKey ? asked.times : 0;
  const pending = data?.pending === true;
  const busy = loading || revalidating;
  useEffect(() => {
    if (busy) return undefined;
    if (!pending) {
      if (data && times) setAsked({ key: resourceKey, times: 0 });
      return undefined;
    }
    if (times >= ASK_AGAIN_MS.length) return undefined;
    return whileDocumentVisible(() => {
      const timer = setTimeout(() => {
        setAsked({ key: resourceKey, times: times + 1 });
        poll();
      }, ASK_AGAIN_MS[times]);
      return () => clearTimeout(timer);
    });
  }, [busy, data, pending, poll, resourceKey, times]);
  const retry = useCallback(() => { setAsked({ key: resourceKey, times: 0 }); reload(); }, [reload, resourceKey]);
  return { gaveUp: pending && !busy && times >= ASK_AGAIN_MS.length, retry };
}

export default useAskAgain;
