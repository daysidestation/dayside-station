import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { useWebSocketSubscription } from '../../../../../frontend/src/hooks/useWebSocket.js';
import { DaysideAPI } from '../../../../../frontend/src/lib/api.mjs';
import getLogger from '../../../../../frontend/src/lib/logging/Logger.js';
import { useApproverUnlock } from './ApproverUnlockContext.jsx';

const CAPABILITY = 'piano.karaoke';
const QUERY = 'api/v1/entitlements?capabilityId=piano.karaoke&subjectKind=learner&periodKind=interval';
export const KARAOKE_SCHOOL_MESSAGE = 'Karaoke opens when everyone has finished their schoolwork.';
export const KARAOKE_SUPERVISOR_MESSAGE = 'Karaoke opens when a grown-up is home.';
// The menu tile's line (its label already says Karaoke); one line at kiosk size.
export const KARAOKE_SUPERVISOR_TILE = 'Opens when a grown-up is home';
// The household policy's reason code for "no supervisor is home" (State Gates
// expression `reason:`), unknown presence included.
const SUPERVISOR_NOT_HOME = 'SUPERVISOR_NOT_HOME';

/**
 * Why karaoke is closed: `supervisor` only when every reason any closed
 * decision gives is that no supervisor is home; otherwise (schoolwork, both,
 * or no reason at all) `schoolwork`, the message the piano has always shown.
 */
function closedReason(items) {
  const codes = items.flatMap((item) => (Array.isArray(item.reasons) ? item.reasons : []).map((reason) => reason?.code));
  return codes.length > 0 && codes.every((code) => code === SUPERVISOR_NOT_HOME) ? 'supervisor' : 'schoolwork';
}

// Every learner instance evaluates the SAME household count. Never select by
// the active profile, reuse a personal games grant, or accept not_applicable.
function readAccess(payload, now) {
  const items = (Array.isArray(payload?.items) ? payload.items : []).filter((item) => (
    item?.capabilityId === CAPABILITY && item.subject?.kind === 'learner'
    && item.period?.kind === 'interval'
    && /^school-day:\d{4}-\d{2}-\d{2}$/.test(item.period.id ?? '')
    && Number.isFinite(item.period.startsAt) && Number.isFinite(item.period.endsAt)
    && now >= item.period.startsAt && now < item.period.endsAt
  ));
  const unlocked = items.length > 0 && items.every((item) => (
    item.decision === 'granted' && item.basisState === 'satisfied' && item.degraded === false
    && Number.isFinite(item.validFrom) && item.validFrom <= now
    && (item.validUntil == null || (Number.isFinite(item.validUntil) && item.validUntil > now))
  ));
  const expiresAt = unlocked ? Math.min(...items.map((item) => (
    Math.min(item.period.endsAt, item.validUntil ?? Infinity)
  ))) : null;
  const closed = items.filter((item) => item.decision !== 'granted' || item.degraded !== false);
  return { status: 'ready', unlocked, expiresAt, reason: unlocked ? null : closedReason(closed) };
}

/**
 * A shared household decision; no profile exemptions and no purchased game passes.
 *
 * The one way past it is an approver: on an approver's own profile, the household
 * admin code (or the approver's phone) opens karaoke for this kiosk (State Gates
 * `piano.parent-karaoke`, area `karaoke`). `via` says which door is open
 * (`school` or `parent`); `canAskParent`/`askParent` drive the unlock prompt.
 * `currentUser` is the selected profile (the caller knows it; this hook never
 * reads it from a context, so it still works outside the piano's providers).
 */
export default function useKaraokeSchoolAccess(currentUser = null) {
  const [snapshot, setSnapshot] = useState({ status: 'loading', unlocked: false, expiresAt: null, reason: null });
  const unlocks = useApproverUnlock();
  const generation = useRef(0);
  const lastVerdict = useRef(null);
  const logger = useMemo(() => getLogger().child({ component: 'piano-karaoke-school-access' }), []);
  const refresh = useCallback(async () => {
    const request = ++generation.current;
    try {
      const payload = await DaysideAPI(QUERY);
      if (request !== generation.current) return;
      setSnapshot(readAccess(payload, Date.now()));
    } catch (error) {
      if (request !== generation.current) return;
      logger.warn('piano.karaoke-school.read-failed', { error: error?.message ?? String(error) });
      setSnapshot({ status: 'error', unlocked: false, expiresAt: null, reason: null });
    }
  }, [logger]);
  const onStateGates = useCallback((event) => {
    const capability = event?.payload?.current?.capabilityId ?? event?.payload?.capabilityId;
    if (capability === CAPABILITY) {
      // A cached grant is no longer authoritative after its own invalidation.
      // Close now, even if the confirming HTTP read never returns.
      setSnapshot((current) => ({ status: 'loading', unlocked: false, expiresAt: null, reason: current.reason }));
    }
    if (!capability || capability === CAPABILITY) void refresh();
  }, [refresh]);
  useWebSocketSubscription('state-gates', onStateGates, [onStateGates]);

  useEffect(() => {
    void refresh();
    const timer = setInterval(refresh, 15000);
    const onVisible = () => { if (document.visibilityState === 'visible') void refresh(); };
    document.addEventListener('visibilitychange', onVisible);
    return () => {
      generation.current += 1;
      clearInterval(timer);
      document.removeEventListener('visibilitychange', onVisible);
    };
  }, [refresh]);

  // Local expiration closes playback even when offline or a read never returns.
  useEffect(() => {
    if (!snapshot.unlocked || snapshot.expiresAt == null) return undefined;
    const timer = setTimeout(() => {
      setSnapshot((current) => ({ status: 'loading', unlocked: false, expiresAt: null, reason: current.reason }));
      void refresh();
    }, Math.max(0, snapshot.expiresAt - Date.now()));
    return () => clearTimeout(timer);
  }, [snapshot.unlocked, snapshot.expiresAt, refresh]);

  const schoolUnlocked = snapshot.unlocked && snapshot.expiresAt > Date.now();
  const viaParent = !schoolUnlocked && Boolean(unlocks?.isUnlocked('karaoke', currentUser));
  const unlocked = schoolUnlocked || viaParent;
  const canAskParent = !unlocked && Boolean(unlocks?.isApproverProfile?.(currentUser));
  const askParent = useCallback((options) => unlocks?.requestUnlock('karaoke', options) ?? false, [unlocks]);
  useEffect(() => {
    const signature = `${snapshot.status}:${unlocked}:${snapshot.reason}:${viaParent}`;
    if (lastVerdict.current === signature) return;
    lastVerdict.current = signature;
    logger.info('piano.karaoke-school.verdict', { status: snapshot.status, unlocked, reason: snapshot.reason, via: viaParent ? 'parent' : null });
  }, [snapshot.status, unlocked, snapshot.reason, viaParent, logger]);
  return { ...snapshot, unlocked, via: viaParent ? 'parent' : (schoolUnlocked ? 'school' : null), canAskParent, askParent };
}
