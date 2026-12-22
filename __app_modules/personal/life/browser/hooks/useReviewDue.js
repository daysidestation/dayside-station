import { useEffect, useState } from 'react';
import { daysideApiResponse } from "../../../../../frontend/src/lib/api.mjs";
import { getUser } from "../../../../../frontend/src/lib/auth.js";

/**
 * Whether the signed-in person has a review follow-up that is due.
 *
 * It asks only on that person's own Now: the member shown must be the account
 * the stored token names, and the token must carry a session id. For any other
 * member no request is made and nothing is shown. The request names no member;
 * the server answers for the session. A refusal or a failure shows nothing.
 *
 * @param {string|null} shownUsername - the member the Now view is showing
 * @returns {boolean}
 */
export function useReviewDue(shownUsername) {
  const [due, setDue] = useState(false);

  useEffect(() => {
    setDue(false);
    const user = getUser();
    if (!shownUsername || !user?.sid || user.sub !== shownUsername) return undefined;
    let current = true;
    daysideApiResponse('api/v1/life/reviews/due', { method: 'GET' })
      .then((response) => (response.ok ? response.json() : null))
      .then((body) => { if (current) setDue(body?.due === true); })
      .catch(() => { /* the indicator is absent on any failure */ });
    return () => { current = false; };
  }, [shownUsername]);

  return due;
}
