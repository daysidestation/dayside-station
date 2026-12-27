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

/** What the server answers when this sign-in may not have something, or is none any more. */
export const isRefusal = status => status === 401 || status === 403;
// Which refusal is the stronger: it is the one that stays and is said.
const RANK = { refused: 1, ended: 2, handover: 3 };

/**
 * Whether this sign-in may still change anything under Access: one answer for every part of it. The frame holds it.
 *
 * It is locked by a handover, by a 401, and by a 403 after which a fresh read of the policy does not say that this
 * sign-in may change it (a 403 can also be about one change, and then that read is fine). What was entered stays.
 * Only such a read opens it again: `retry()`. `opened(body, asked)` is called with the
 * policy that did, `asked` true after a Retry.
 * Every refusal counts, also while such a read is under way: only one that began after the latest refusal may open the lock.
 *
 *   write(path, data)   the one way to send a change; sends nothing while locked. `{ status, ok, body, locked }`
 *   refused(status, policy)  a read was answered 401 or 403. `policy` when it was the policy's own ('first': never read before)
 *   leave(own)          the ownership was handed over, `own` true from the page that did it
 *   moved()             another address was opened: the page a handover left on screen does not come back
 *   openings            counts the times Retry opened it: what was refused meanwhile is read again then, once each. Not after a check
 *                       that began by itself: a read this sign-in may never have would be refused and checked without end
 *   typed               the editors that hold something not saved (`useTyped`)
 */
export function useAccessLock({ here, opened }) {
  const [lock, setLock] = useState(null);
  const [checking, setChecking] = useState(false);
  const [openings, setOpenings] = useState(0);
  // What a write goes by: true at once, before anything is drawn.
  const held = useRef(null);
  // Every refusal and every opening starts a new round. A check belongs to the round it began in; its answer counts in no other.
  const round = useRef(0);
  const asking = useRef(null);
  const typed = useRef(new Set());
  const now = useRef(null);
  now.current = { here, opened };
  const put = useCallback(next => { held.current = next && { ...next, kept: true, retry: true }; setLock(held.current); }, []);

  /** One read of the policy, for the round that is on. Opens the lock, or says why it stays; the body when it opened it. */
  const check = useCallback(async () => {
    const mine = round.current;
    asking.current = mine;
    setChecking(true);
    const answer = await freshPolicy();
    if (mine !== round.current) return null;
    asking.current = null;
    setChecking(false);
    const why = stillShut(answer);
    if (!why) { round.current += 1; put(null); return answer.body; }
    const { rank } = held.current;
    // After a handover the frame says so; what a check found adds nothing to it.
    if (rank !== RANK.handover) put({ ...why, rank: Math.max(rank, answer.status === 401 ? RANK.ended : RANK.refused) });
    return null;
  }, [put]);

  /** Locks for a refusal. Of two, the stronger is what is said and what stays. */
  const shut = useCallback(next => {
    round.current += 1;
    asking.current = null;
    setChecking(false);
    if (!held.current || next.rank >= held.current.rank) put(next);
  }, [put]);

  const refused = useCallback(async (status, policy = null) => {
    if (!isRefusal(status)) return;
    if (status === 401 || policy) {
      shut({ ...(policy === 'first' ? lockOf({ error: { status } }) : stillShut({ status })), rank: status === 401 ? RANK.ended : RANK.refused });
      return;
    }
    shut(held.current?.rank === RANK.refused ? held.current : { reason: 'checking', text: null, rank: RANK.refused });
    // What ended the sign-in is opened by Retry alone.
    if (held.current.rank !== RANK.refused) return;
    const body = await check();
    if (body) now.current.opened(body, false);
  }, [shut, check]);

  const write = useCallback(async (path, data) => {
    if (held.current) return { status: 401, ok: false, body: null, locked: true };
    const answer = await sendAccess(path, data);
    if (isRefusal(answer.status)) await refused(answer.status);
    return { ...answer, locked: Boolean(held.current) };
  }, [refused]);

  const leave = useCallback(own => shut({ ...stillShut({ status: 401 }), rank: RANK.handover, handover: true, own,
    at: own || typed.current.size ? now.current.here : null }), [shut]);

  const moved = useCallback(() => { if (held.current?.at) put({ ...held.current, at: null }); }, [put]);

  const retry = useCallback(async () => {
    if (!held.current || asking.current === round.current) return;
    const body = await check();
    if (!body) return;
    setOpenings(count => count + 1);
    now.current.opened(body, true);
  }, [check]);

  return useMemo(() => ({ lock: lock && { ...lock, checking }, openings, write, refused, leave, moved, retry, typed }), [lock, checking, openings, write, refused, leave, moved, retry]);
}
