import { finalAtMs } from '../sessionConsolidationPolicy.mjs';

/**
 * The `fitness.session.ended` payload for a stored session, or null when it has
 * no usable end or no participants. Shared by every path that ends a session.
 *
 *   sessionId, learnerIds, endMs, finalized   always
 *   startMs        the start; taken from the duration when the record has none,
 *                  left out when neither is usable
 *   eligibleAtMs   not finalized: when the session becomes final if nothing
 *                  more happens to it. Subscribers wait for this and never
 *                  need to know the resume window.
 *   householdId    the household whose session it is, when the caller names it
 */
export function endedPayloadFor(session, fallbackId = null, householdId = null) {
  const toMs = (raw) => (typeof raw === 'number' ? raw : (raw ? Date.parse(raw) : NaN));
  const endMs = toMs(session?.endTime);
  if (!Number.isFinite(endMs)) return null;
  const sessionId = String(session?.sessionId?.toString?.() ?? session?.sessionId ?? fallbackId ?? '');
  const learnerIds = Object.keys(session?.participants ?? {});
  if (!sessionId || !learnerIds.length) return null;
  const finalized = session.finalized === true;
  const startMs = [toMs(session.startTime), endMs - (session.durationMs ?? NaN)].find(Number.isFinite);
  return {
    sessionId, learnerIds, endMs, finalized,
    ...(startMs === undefined ? {} : { startMs }),
    ...(finalized ? {} : { eligibleAtMs: finalAtMs(endMs) }),
    ...(householdId ? { householdId } : {}),
  };
}

export default endedPayloadFor;
