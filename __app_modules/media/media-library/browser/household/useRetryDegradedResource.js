// One recovery read for a household read that came back `degraded: true`
// (a catalog lookup ran out of time, so some rows lack their display fields).
// While the page is visible, ten seconds later the resource is polled once
// per resource key; it is never retried twice. Used by the start page and
// History. While that read is still to come it answers true, so a page can keep
// the places of rows that may yet arrive.
import { useEffect, useRef } from 'react';
import { whileDocumentVisible } from "../../../../../frontend/src/lib/hooks/useVisibleRefresh.js";
import mediaLog from "../logging/mediaLog.js";
import { READ_WAIT_MS, useOverdue } from '../fleet/useConnection.js';

export const DEGRADED_RELOAD_MS = 10_000;

/**
 * @param {{data: any, resourceKey: string, revalidating: boolean, poll: Function}} resource - a useApiResource result
 * @param {string|null} deviceId - for the log line
 * @returns {boolean} whether the answer is not complete and the one more read has not answered yet
 */
export function useRetryDegradedResource({ data, resourceKey, revalidating, error = null, poll }, deviceId) {
  const retriedKeys = useRef(new Set());
  const askedWith = useRef(null); // the answer that was there when it was read again
  const degraded = data?.degraded === true;
  useEffect(() => {
    if (!degraded || revalidating || retriedKeys.current.has(resourceKey)) return undefined;
    return whileDocumentVisible(() => {
      if (retriedKeys.current.has(resourceKey)) return undefined;
      const timer = setTimeout(() => {
        retriedKeys.current.add(resourceKey);
        askedWith.current = data;
        mediaLog.householdDegradedReload({ deviceId, resource: resourceKey });
        poll();
      }, DEGRADED_RELOAD_MS);
      return () => clearTimeout(timer);
    });
  }, [degraded, revalidating, resourceKey, poll, deviceId]); // eslint-disable-line react-hooks/exhaustive-deps -- a new `data` is a new read: `revalidating` changes with it
  const waiting = degraded && !error && (!retriedKeys.current.has(resourceKey) || askedWith.current === data);
  const overdue = useOverdue(waiting, resourceKey, DEGRADED_RELOAD_MS + READ_WAIT_MS);
  return waiting && !overdue;
}

export default useRetryDegradedResource;
