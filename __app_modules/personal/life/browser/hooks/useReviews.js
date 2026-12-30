import { accessDenied } from '../lib/accessDenied.js';
import { useCallback, useEffect, useState, useSyncExternalStore } from 'react';
import { inPhoneApp } from "../../../../../frontend/src/lib/daysideKiosk.js";
import { DaysideAPI } from "../../../../../frontend/src/lib/api.mjs";
import { getUser, subscribeToken } from "../../../../../frontend/src/lib/auth.js";
import { phoneNotSignedIn } from "../../../../../frontend/src/lib/phoneSignIn.js";
import { useRefreshableRead } from '@/lib/hooks/useRefreshableRead.js';

const account = () => getUser()?.sub ?? null;
const BASE = 'api/v1/life/reviews';

/** What a failed review call means to the screen: a kind, the API code and the status. */
export function reviewFailure(err) {
  const status = err?.status ?? null;
  const code = err?.body?.error ?? null;
  let kind = 'failed';
  // The phone app signs its pages in by itself (lib/phoneSignIn.js): there it is a failed call, to try again.
  if (phoneNotSignedIn(err)) kind = 'failed';
  else if (status === 401) kind = 'signin';
  else if (status === 404) kind = 'missing';
  else if (status === 409 && code === 'stale_revision') kind = 'stale';
  else if (status === 409 || status === 400) kind = 'refused';
  return { kind, code, status };
}

async function call(path, body) {
  try {
    return await (body ? DaysideAPI(path, body, 'POST') : DaysideAPI(path));
  } catch (err) {
    // The thrown error carries a kind, a code and a status, and none of the server's text.
    throw Object.assign(new Error('review_request_failed'), reviewFailure(err));
  }
}

/**
 * Every review call. A call that names a review sends the id in the JSON body,
 * so a review id is never part of a URL. No call names a person: the server
 * answers for the signed-in account.
 */
export const reviewApi = Object.freeze({
  list: () => call(BASE),
  create: (question, period) => call(BASE, { question, period }),
  load: (id) => call(`${BASE}/load`, { id }),
  save: (id, revision, patch) => call(`${BASE}/save`, { ...patch, id, revision }),
  moments: (id, revision) => call(`${BASE}/moments`, { id, revision }),
  seal: (id, revision) => call(`${BASE}/seal`, { id, revision }),
  followUp: (id, revision, answers) => call(`${BASE}/followup`, { ...answers, id, revision }),
});

/**
 * The signed-in account's review list.
 * status: loading | ready | signin (no session) | unavailable (Review is not
 * running on this install, or the account has no profile) | error.
 */
export function useReviews() {
  const owner = useSyncExternalStore(subscribeToken, account);
  const [state, setState] = useState(null);
  const read = useCallback(async isCurrent => {
    setState(previous => previous?.owner === owner && previous.status === 'ready'
      ? { ...previous, refreshFailed: false } : null);
    try {
      const body = await reviewApi.list();
      if (isCurrent()) setState({ owner, status: 'ready', reviews: Array.isArray(body?.reviews) ? body.reviews : [] });
    } catch (error) {
      if (!isCurrent()) return;
      const status = error.kind === 'signin' ? 'signin' : error.kind === 'missing' ? 'unavailable' : 'error';
      const retain = status === 'error' && !accessDenied(error);
      setState(previous => retain && previous?.owner === owner && previous.status === 'ready'
        ? { ...previous, refreshFailed: true } : { owner, status, reviews: [] });
    }
  }, [owner]);
  const { reload: refresh } = useRefreshableRead(read);
  useEffect(() => { refresh(); }, [refresh]);
  const current = state?.owner === owner ? state : { status: 'loading', reviews: [] };
  const waiting = current.status === 'error' && inPhoneApp();
  useEffect(() => (waiting ? subscribeToken(refresh) : undefined), [waiting, refresh]);

  return { ...current, refresh, api: reviewApi };
}
