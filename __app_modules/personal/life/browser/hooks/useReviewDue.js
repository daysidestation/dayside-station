import { useEffect, useState, useSyncExternalStore } from 'react';
import { daysideApiResponse } from "../../../../../frontend/src/lib/api.mjs";
import { getUser, subscribeToken } from "../../../../../frontend/src/lib/auth.js";

/**
 * Only the signed-in person's own page can show a follow-up. null means
 * that check is still running. An unavailable check discloses nothing.
 */
export function useReviewDue(shownUsername) {
  const session = useSyncExternalStore(subscribeToken, () => {
    const user = getUser();
    return shownUsername && user?.sub === shownUsername && user.sid ? user.sid : null;
  });
  const [result, setResult] = useState(null);

  useEffect(() => {
    setResult(null);
    if (!session) return;
    const controller = new AbortController();
    daysideApiResponse('api/v1/life/reviews/due', { method: 'GET', signal: controller.signal })
      .then(response => response.ok ? response.json() : null)
      .catch(() => null)
      .then(body => {
        if (!controller.signal.aborted) setResult({ session, shownUsername, due: body?.due === true });
      });
    return () => controller.abort();
  }, [session, shownUsername]);

  if (!session) return false;
  return result?.session === session && result.shownUsername === shownUsername ? result.due : null;
}
