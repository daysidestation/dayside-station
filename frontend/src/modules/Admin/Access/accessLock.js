import { useCallback, useMemo, useRef, useState } from 'react';
import { daysideApiResponse } from '../../../lib/api.mjs';
import { ACCESS_API } from './accessLinks.js';
import { REVIEW } from './words.js';

const ANSWER_MS = 10_000;

/** Sends one change and says how it ended. `status` is 0 when there was no answer. */
export async function sendAccess(path, data) {
  try {
    const response = await daysideApiResponse(path, { method: 'POST', data });
    return { status: response.status, ok: response.ok, body: await response.json().catch(() => null), locked: false };
  } catch {
    return { status: 0, ok: false, body: null, locked: false };
  }
}

/** The policy as the server has it now, whole, without touching what is on screen. No answer in time counts as none. */
async function freshPolicy() {
  let timer;
  const late = new Promise(resolve => { timer = setTimeout(() => resolve({ status: 0 }), ANSWER_MS); });
  const asked = async () => {
    const response = await daysideApiResponse(ACCESS_API);
    return { status: response.status, body: response.ok ? await response.json() : null };
  };
  try { return await Promise.race([asked(), late]); } catch { return { status: 0 }; } finally { clearTimeout(timer); }
}

/**
 * Why the policy as it was read cannot be changed from here, or null when it can.
 * `{ reason, text, retry? }`. The server refuses the same things; this says so before anybody tries.
 */
export function lockOf({ data, error }) {
  if (error) {
    if (error.status === 401) return { reason: 'refused', text: REVIEW.lock.signIn };
    if (error.status === 403) return { reason: 'refused', text: REVIEW.lock.notAdmin };
    return { reason: 'unavailable', retry: true, text: REVIEW.lock.unread };
  }
  if (!data) return null;
  if (data.mode === 'off') return { reason: 'off', text: REVIEW.lock.off };
  if (data.mode === 'warn' && data.policySaved === false) return { reason: 'unsaved', text: REVIEW.lock.unsaved };
  if (data.canChange !== true) return { reason: 'not_allowed', text: REVIEW.lock.readOnly };
  return null;
}

// Off is about the station and not about who is signed in: the editors say it themselves.
const ABOUT_THE_STATION = ['off', 'unsaved'];
/** Why Access stays locked after a refusal, or null once a fresh read says this sign-in may change it. */
function stillShut({ status, body = null }) {
  if (status === 401) return { reason: 'signedOut', text: REVIEW.lock.ended };
  if (status === 403) return { reason: 'refused', text: REVIEW.lock.noLonger };
  if (!body) return { reason: 'unavailable', text: REVIEW.lock.unsure };
  const lock = lockOf({ data: body });
  return !lock || ABOUT_THE_STATION.includes(lock.reason) ? null : { reason: lock.reason, text: `${lock.text} ${REVIEW.lock.stays}` };
}

/**
 * Whether this sign-in may still change anything under Access: one answer for every part of it. The frame holds it.
 *
 * It is locked by a handover, by a 401, and by a 403 after which a fresh read of the policy does not say that this
 * sign-in may change it (a 403 can also be about one change, and then that read is fine). What was entered stays.
 * Only such a read opens it again: `retry()`. `opened(body)` is called with the policy that did.
 *
 *   write(path, data)   the one way to send a change; sends nothing while locked. `{ status, ok, body, locked }`
 *   refused(status, policy)  a read was answered 401 or 403. `policy` when it was the policy's own ('first': never read before)
 *   leave(own)          the ownership was handed over, `own` true from the page that did it
 *   moved()             another address was opened: the page a handover left on screen does not come back
 *   typed               the editors that hold something not saved (`useTyped`)
 */
export function useAccessLock({ here, opened }) {
  const [lock, setLock] = useState(null);
  const [checking, setChecking] = useState(false);
  // What a write goes by: true at once, before anything is drawn.
  const held = useRef(null);
  const asking = useRef(false);
  const typed = useRef(new Set());
  const now = useRef(null);
  now.current = { here, opened };
  const put = useCallback(next => { held.current = next && { ...next, kept: true, retry: true }; setLock(held.current); }, []);

  const refused = useCallback(async (status, policy = null) => {
    if (held.current || ![401, 403].includes(status)) return;
    if (policy || status === 401) { put(policy === 'first' ? lockOf({ error: { status } }) : stillShut({ status })); return; }
    put({ reason: 'checking', text: null });
    const mine = held.current;
    const why = stillShut(await freshPolicy());
    if (held.current === mine) put(why);
  }, [put]);

  const write = useCallback(async (path, data) => {
    if (held.current) return { status: 401, ok: false, body: null, locked: true };
    const answer = await sendAccess(path, data);
    if (answer.status === 401 || answer.status === 403) await refused(answer.status);
    return { ...answer, locked: Boolean(held.current) };
  }, [refused]);

  const leave = useCallback(own => put({ ...stillShut({ status: 401 }), handover: true, own, at: own || typed.current.size ? now.current.here : null }), [put]);

  const moved = useCallback(() => { if (held.current?.at) put({ ...held.current, at: null }); }, [put]);

  const retry = useCallback(async () => {
    if (asking.current || !held.current) return;
    asking.current = true;
    setChecking(true);
    const was = held.current;
    const answer = await freshPolicy();
    asking.current = false;
    setChecking(false);
    if (held.current !== was) return;
    const why = stillShut(answer);
    if (why) { if (!was.handover) put(why); return; }
    put(null);
    now.current.opened(answer.body);
  }, [put]);

  return useMemo(() => ({ lock: lock && { ...lock, checking }, write, refused, leave, moved, retry, typed }), [lock, checking, write, refused, leave, moved, retry]);
}
