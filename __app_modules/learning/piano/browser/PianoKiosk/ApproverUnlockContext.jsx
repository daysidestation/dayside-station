import { createContext, useCallback, useContext, useEffect, useMemo, useRef, useState } from 'react';
import { getUser } from '../../../../../frontend/src/lib/auth.js';
import getLogger from '../../../../../frontend/src/lib/logging/Logger.js';
import { resolveProfile, GUEST_PROFILE } from './pianoUser.js';
import { KIOSK_DEVICE_ID } from './kioskDeviceIdentity.js';
import { activitySignal } from './activitySignal.js';
import { usePianoUser } from './PianoUserContext.jsx';
import ApproverCodePad from './ApproverCodePad.jsx';
import {
  DEFAULT_IDLE_MS, PHONE_POLL_MS, RENEW_EVERY_MS, areasToAsk, askUnlockPhone, fetchUnlockStatus, gamesLockedFor,
  lockUnlocks, pollUnlockPhone, readAreaDecision, renewUnlock, submitUnlockCode, unlockDeviceId,
} from './approverUnlock.js';

/**
 * Admin-locked areas of the shared piano kiosk: an admin profile's Games, and
 * the curfew (for whoever is selected). Choosing a profile is free; these areas
 * ask for the household admin code or an admin's phone, and State Gates
 * decides (`piano.parent-games`, `piano.curfew-lift`).
 *
 * One unlock at a time, for the selected user, held in memory only (a reload
 * locks). It belongs to that user: choosing someone else locks it. Use of the
 * kiosk renews it; five minutes without a touch, key or note locks it, and so
 * does "Lock" — everything at once, on the server too. Idle re-locks in place
 * (a game asks again, the menu greys); "Lock" bumps `lockSeq`, which the shell
 * answers by leaving for home.
 */
const ApproverUnlockContext = createContext(null);

const AREA_TITLE = Object.freeze({ games: 'Unlock Games', curfew: 'Lift the curfew', karaoke: 'Open Karaoke', recorder: 'Record the room' });

function phoneMessage(reason) {
  return ({
    'no-phone': 'That admin has no phone for piano unlocks. Enter the code.',
    'already-open': 'That phone was asked already. Check it.',
    limit: 'Too many phone asks today. Enter the code.',
    'not-allowed': "This screen can't ask a phone. Enter the code.",
    refused: 'Not approved on the phone. Try again.',
    expired: 'No answer from the phone. Try again.',
    'just-asked': 'A phone was asked a moment ago. Try again in a few seconds.',
  })[reason] ?? "Can't reach the phone. Enter the code.";
}

/** How long before the hour cap the kiosk warns, with a one-tap way to keep it unlocked. */
export const CAP_WARN_MS = 2 * 60_000;
const DEFAULT_CAP_MS = 60 * 60_000;

const signedInUserId = () => {
  try { return getUser()?.sub ?? null; } catch { return null; }
};
const nameOf = (profile) => profile?.group_label || profile?.name || null;

export const STATUS_TIMEOUT_MS = 4000;
export const STATUS_POLL_OPEN_MS = 3000;
export const STATUS_POLL_MS = 15_000;

/** The server's lockout and unlock windows, on this tablet's clock (it may drift from the server's). */
function onThisClock(s) {
  const now = Date.now();
  const lockedUntilLocal = s.lockedOutForMs > 0 ? now + s.lockedOutForMs
    : (s.lockedOutForMs == null && s.lockedOutUntil ? s.lockedOutUntil : null);
  return { ...s, lockedUntilLocal };
}

export function ApproverUnlockProvider({ children }) {
  const { users, currentUser } = usePianoUser();
  const logger = useMemo(() => getLogger().child({ component: 'piano-parent-unlock' }), []);
  const deviceId = useMemo(() => unlockDeviceId(KIOSK_DEVICE_ID), []);
  // undefined while loading; null when it could not be read (asked again every 30 s).
  const [status, setStatus] = useState(undefined);
  const [unlock, setUnlock] = useState(null);
  const [pad, setPad] = useState(null);
  const [padState, setPadState] = useState({ busy: false, message: null, tone: 'info' });
  const [phoneWait, setPhoneWait] = useState(null);
  const [lockSeq, setLockSeq] = useState(0);
  const lastRenewRef = useRef(0);
  // Bumped by every lock: a status read that started before it is stale and dropped.
  const epochRef = useRef(0);

  // A stalled or malformed answer is a failed read: Games waits on this for everyone,
  // children included, so it must never wait for ever.
  const loadStatus = useCallback(() => {
    let timer = null;
    const slow = new Promise((_, reject) => { timer = setTimeout(() => reject(new Error('status timed out')), STATUS_TIMEOUT_MS); });
    const epoch = epochRef.current;
    return Promise.race([fetchUnlockStatus({ deviceId }), slow])
      .then((s) => {
        if (!s || !Array.isArray(s.parents)) throw new Error('status unreadable');
        if (epoch === epochRef.current) setStatus(onThisClock(s));
        return s;
      })
      .finally(() => clearTimeout(timer));
  }, [deviceId]);
  useEffect(() => {
    let cancelled = false;
    let timer = null;
    const load = () => {
      loadStatus().catch((error) => {
        if (cancelled) return;
        logger.warn('piano.parent-unlock.status-failed', { error: error?.message ?? String(error) });
        setStatus(null);
        timer = setTimeout(load, 30_000);
      });
    };
    load();
    return () => { cancelled = true; if (timer) clearTimeout(timer); };
  }, [loadStatus, logger]);

  // The server's status is the one truth (the lockout above all): read again every
  // few seconds while the pad is open, and now and then otherwise (an admin's phone
  // may have unlocked this kiosk after the pad closed).
  const padOpen = Boolean(pad);
  const statusLoaded = status !== undefined;
  useEffect(() => {
    if (!statusLoaded) return undefined;
    const timer = setInterval(() => { loadStatus().catch(() => { /* the last answer stands */ }); }, padOpen ? STATUS_POLL_OPEN_MS : STATUS_POLL_MS);
    return () => clearInterval(timer);
  }, [padOpen, statusLoaded, loadStatus]);

  const parents = Array.isArray(status?.parents) ? status.parents : null;
  const live = unlock && unlock.validUntil > Date.now() ? unlock : null;

  /** Whether this area is open for this user (default: the selected one) right now. */
  const isUnlocked = useCallback((area, subjectId = currentUser) => Boolean(
    live && live.subjectId === subjectId && live.areas.includes(area),
  ), [live, currentUser]);

  /** Whether Games ask for an admin on this profile (an admin's profile, on the open kiosk). */
  const gamesLocked = useCallback((userId = currentUser) => gamesLockedFor(
    users.find((u) => u.id === userId) ?? (userId ? { id: userId } : null),
    { parents, kioskDeviceId: KIOSK_DEVICE_ID, signedInUserId: signedInUserId() },
  ), [users, currentUser, parents]);

  /** Whether this profile is an admin's (the only kind that can open karaoke or Games by code). */
  const isApproverProfile = useCallback((userId = currentUser) => Boolean(
    userId && Array.isArray(parents) && parents.includes(userId),
  ), [parents, currentUser]);

  /** Locks everything on this kiosk, on the server too. `announce` bumps lockSeq (the shell leaves for home). */
  const lockAll = useCallback((reason = 'kiosk', { announce = true } = {}) => {
    epochRef.current += 1;
    setPhoneWait(null);
    setStatus((s) => (s ? { ...s, unlock: null } : s));
    setUnlock((current) => {
      if (current) {
        lockUnlocks({ deviceId, subjectId: current.subjectId, areas: current.areas, reason })
          .catch(() => { /* the window runs out on its own */ });
      }
      return null;
    });
    if (announce) setLockSeq((n) => n + 1);
    logger.info('piano.parent-unlock.locked', { reason });
  }, [deviceId, logger]);

  // An unlock belongs to whoever it was opened for: choosing someone else locks it.
  useEffect(() => {
    if (unlock && unlock.subjectId !== currentUser) lockAll('switched', { announce: false });
  }, [currentUser, unlock, lockAll]);

  /** Opens the pad for an area, for the selected user. `then` runs once it is open; `onCancel` on cancel. */
  const requestUnlock = useCallback((area, { then = null, onCancel = null, extend = false } = {}) => {
    // Nobody (guest) is not a household member: there is no one to unlock for.
    if (!currentUser || currentUser === GUEST_PROFILE.id) return false;
    logger.info('piano.parent-unlock.asked', { area, subjectId: currentUser });
    // No lockout is copied here: the pad reads the live status, and a fresh read starts now.
    setPadState({ busy: false, message: null, tone: 'info' });
    setPhoneWait(null);
    setPad({ area, subjectId: currentUser, then, onCancel, extend: Boolean(extend) });
    loadStatus().catch(() => { /* the loaded status stands */ });
    return true;
  }, [currentUser, loadStatus, logger]);

  /** The area is open: hold it, and finish the pad if it was asking for it. */
  const opened = useCallback((subjectId, areas, validUntil, method, { capForMs = DEFAULT_CAP_MS } = {}) => {
    lastRenewRef.current = Date.now();
    setUnlock({ subjectId, areas, validUntil, openedAt: lastRenewRef.current, capAt: lastRenewRef.current + capForMs });
    setPhoneWait(null);
    setStatus((s) => (s ? { ...s, lockedOutUntil: null, lockedOutForMs: 0, lockedUntilLocal: null } : s));
    logger.info('piano.parent-unlock.opened', { subjectId, areas, method });
    if (!pad || !areas.includes(pad.area)) return;
    setPadState({ busy: false, message: null, tone: 'info' });
    const then = pad.then;
    setPad(null);
    then?.();
  }, [pad, logger]);

  /** The gate decides: the area must read granted before anything opens. */
  const confirm = useCallback(async (subjectId, area, fallbackUntil) => {
    const decision = await readAreaDecision({ area, subjectId, deviceId });
    return decision ? (decision.validUntil ?? fallbackUntil) : null;
  }, [deviceId]);

  // A phone approved this kiosk while the pad was closed (or another kiosk tab
  // asked): the server says so, the gate confirms, and the area opens here.
  const adoptingRef = useRef(false);
  useEffect(() => {
    const open = status?.unlock;
    if (!open || open.subjectId !== currentUser || adoptingRef.current) return;
    if (live && open.areas.every((a) => live.areas.includes(a))) return;
    adoptingRef.current = true;
    const epoch = epochRef.current;
    const until = Date.now() + Math.max(0, open.validForMs ?? 0);
    confirm(open.subjectId, open.areas[0], until)
      .then((validUntil) => {
        if (!validUntil || epoch !== epochRef.current) return;
        logger.info('piano.parent-unlock.adopted', { subjectId: open.subjectId, areas: open.areas });
        opened(open.subjectId, open.areas, until, 'phone', { capForMs: open.capForMs ?? DEFAULT_CAP_MS });
      })
      .catch(() => { /* asked again on the next status */ })
      .finally(() => { adoptingRef.current = false; });
  }, [status, currentUser, live, confirm, opened, logger]);

  const submitCode = useCallback(async (code) => {
    if (!pad) return null;
    const { subjectId, area } = pad;
    const areas = areasToAsk(area, subjectId, parents ?? []);
    setPadState((s) => ({ ...s, busy: true, message: null }));
    try {
      const result = await submitUnlockCode({ subjectId, deviceId, areas, code });
      if (!result?.ok) {
        if (result?.lockedOutForMs > 0) {
          setStatus((s) => (s ? onThisClock({ ...s, lockedOutUntil: result.lockedOutUntil, lockedOutForMs: result.lockedOutForMs }) : s));
        }
        if (result?.reason === 'used') {
          // Right, but already used: not a wrong try, nothing counted.
          setPadState({ busy: false, tone: 'info', message: 'That code was just used. Wait for the next code.' });
          logger.info('piano.parent-unlock.code-reused', { area });
          return 'used';
        }
        setPadState({ busy: false, tone: 'error', message: result?.reason === 'locked' ? null : 'That code did not work. Try again.' });
        logger.info('piano.parent-unlock.refused', { area, reason: result?.reason ?? 'unknown' });
        return 'wrong';
      }
      const validUntil = await confirm(subjectId, area, result.validUntil);
      if (!validUntil) {
        setPadState({ busy: false, tone: 'error', message: 'The code was right, but this lock is not on. Tell the household admin.' });
        logger.warn('piano.parent-unlock.gate-closed', { area, subjectId });
        return 'closed';
      }
      opened(subjectId, result.areas ?? areas, validUntil, 'code', { capForMs: result.capForMs ?? DEFAULT_CAP_MS });
      return 'open';
    } catch (error) {
      setPadState({ busy: false, tone: 'error', message: "Can't check the admin code right now. Try again soon." });
      logger.warn('piano.parent-unlock.check-failed', { area, status: error?.status ?? null, error: error?.message ?? String(error) });
      return 'error';
    }
  }, [pad, parents, deviceId, confirm, opened, logger]);

  // Never blocked: not by a lockout, not while a phone is already asked (asking
  // again refreshes the one request), not after one ran out.
  const askPhone = useCallback(async (approverId) => {
    if (!pad) return;
    const { subjectId } = pad;
    const areas = areasToAsk(pad.area, subjectId, parents ?? []);
    setPadState((s) => ({ ...s, message: 'Asking the phone…', tone: 'info' }));
    try {
      const asked = await askUnlockPhone({ subjectId, deviceId, areas, approverId });
      if (!asked?.ok) {
        setPadState((s) => ({ ...s, message: phoneMessage(asked?.reason), tone: 'error' }));
        return;
      }
      setPhoneWait({ approverId, requestId: asked.requestId, subjectId, areas });
      setPadState((s) => ({ ...s, message: 'Check the phone.', tone: 'info' }));
      logger.info('piano.parent-unlock.phone-asked', { approverId, subjectId });
    } catch (error) {
      setPadState((s) => ({ ...s, message: phoneMessage(null), tone: 'error' }));
      logger.warn('piano.parent-unlock.phone-failed', { status: error?.status ?? null });
    }
  }, [pad, phoneWait, parents, deviceId, logger]);

  // Waiting on a phone: poll until it answers; a yes still goes through the gate.
  useEffect(() => {
    if (!phoneWait || !pad) return undefined;
    let cancelled = false;
    const { requestId, subjectId, areas } = phoneWait;
    const stop = (reason) => {
      setPhoneWait(null);
      setPadState((s) => ({ ...s, message: phoneMessage(reason), tone: 'error' }));
    };
    const timer = setInterval(async () => {
      let answer;
      try {
        answer = await pollUnlockPhone({ requestId, deviceId });
      } catch {
        if (!cancelled) { clearInterval(timer); stop(null); }
        return;
      }
      if (cancelled || answer?.state === 'pending') return;
      clearInterval(timer);
      if (answer?.state !== 'open') { stop(answer?.state ?? null); return; }
      const validUntil = await confirm(subjectId, areas[0], answer.validUntil).catch(() => null);
      if (cancelled) return;
      if (!validUntil) { stop(null); return; }
      opened(subjectId, areas, validUntil, 'phone', { capForMs: DEFAULT_CAP_MS });
    }, PHONE_POLL_MS);
    return () => { cancelled = true; clearInterval(timer); };
  }, [phoneWait, pad, deviceId, confirm, opened]);

  /** The area that asked was left (Lock went home, a route changed): its pad goes too, quietly. */
  const dismissUnlock = useCallback((area) => {
    setPad((p) => (p && p.area === area ? null : p));
  }, []);

  const cancelPad = useCallback(() => {
    const onCancel = pad?.onCancel;
    if (pad) logger.info('piano.parent-unlock.cancelled', { area: pad.area });
    setPad(null);
    setPhoneWait(null);
    onCancel?.();
  }, [pad, logger]);

  // While open: renew on use, lock after idleMs without any, and let go when the server's window ends.
  const idleMs = status?.idleMs ?? DEFAULT_IDLE_MS;
  useEffect(() => {
    if (!unlock) return undefined;
    let cancelled = false;
    const check = async () => {
      if (cancelled) return;
      const now = Date.now();
      const lastUse = Math.max(activitySignal.lastActivityAt(), unlock.openedAt ?? 0);
      const capped = unlock.capAt != null && now >= unlock.capAt;
      const idle = now - lastUse >= idleMs;
      if (capped || idle || now >= unlock.validUntil) {
        // Said as it is: the hour ran out, nobody used it, or the server's window closed.
        const reason = capped ? 'cap' : idle ? 'idle' : 'expired';
        logger.info(`piano.parent-unlock.${reason}-lock`, { idleFor: now - lastUse, openFor: now - (unlock.openedAt ?? now) });
        // Quietly: whatever is open re-locks in place (a game asks again; the menu greys).
        lockAll(reason, { announce: false });
        return;
      }
      if (lastUse > lastRenewRef.current && now - lastRenewRef.current >= RENEW_EVERY_MS) {
        lastRenewRef.current = now;
        try {
          const renewed = await renewUnlock({ deviceId });
          if (cancelled) return;
          if (renewed?.ok) {
            setUnlock((u) => (u ? {
              ...u, validUntil: renewed.validUntil,
              capAt: renewed.capForMs != null ? Date.now() + renewed.capForMs : u.capAt,
            } : u));
          }
          else lockAll('renew-refused', { announce: false });
        } catch {
          if (!cancelled) lockAll('renew-failed', { announce: false });
        }
      }
    };
    const timer = setInterval(check, 5_000);
    const expiry = setTimeout(check, Math.max(0, unlock.validUntil - Date.now()) + 10);
    return () => { cancelled = true; clearInterval(timer); clearTimeout(expiry); };
  }, [unlock, idleMs, deviceId, lockAll, logger]);

  const anyUnlocked = Boolean(live);
  // Ready once the approver list answered (or could not be read) and the roster is in.
  const ready = status !== undefined && users.length > 0;
  const value = useMemo(() => ({
    isUnlocked, gamesLocked, isApproverProfile, requestUnlock, dismissUnlock, lockAll, anyUnlocked, lockSeq, ready,
    // Reads the server's status now (a stage command waiting on an admin's phone); an approval it finds opens here.
    refreshStatus: loadStatus,
  }), [isUnlocked, gamesLocked, isApproverProfile, requestUnlock, dismissUnlock, lockAll, anyUnlocked, lockSeq, ready, loadStatus]);

  const padProfile = pad ? resolveProfile(users, pad.subjectId) ?? { id: pad.subjectId, name: pad.subjectId } : null;
  const phones = pad ? Object.entries(status?.phones ?? {})
    .filter(([, state]) => state === 'ready')
    .map(([id]) => {
      const name = nameOf(resolveProfile(users, id));
      return { id, label: id === pad.subjectId ? 'my phone' : `${name ?? 'an admin'}'s phone` };
    }) : [];
  // An approver's own phone works with no setup (the server says `ready`). With the
  // phone method on and no admin's phone able to approve: code only, said plainly.
  const phoneStates = Object.values(status?.phones ?? {});
  const note = pad && phoneStates.length > 0 && !phones.length ? 'No phone can approve unlocks. Use the admin code.' : null;
  return (
    <ApproverUnlockContext.Provider value={value}>
      {children}
      {!pad && live && <CapWarning unlock={live} onExtend={() => requestUnlock(['games', 'curfew'].find((area) => live.areas.includes(area)) ?? live.areas[0], { extend: true })} />}
      <ApproverCodePad
        open={!!pad}
        profile={padProfile}
        title={pad ? (pad.extend ? 'Keep it unlocked' : AREA_TITLE[pad.area]) : undefined}
        backLabel="Cancel"
        busy={padState.busy}
        message={padState.message}
        tone={padState.tone}
        lockedUntil={status?.lockedUntilLocal ?? null}
        onSubmit={submitCode}
        onCancel={cancelPad}
        phones={phones}
        waitingFor={phoneWait?.approverId ?? null}
        onAskPhone={askPhone}
        note={note}
      />
    </ApproverUnlockContext.Provider>
  );
}

/**
 * The hour cap is coming: say so on screen before it locks, with one tap to keep
 * it unlocked (the code or a phone again, which starts a new hour). Opaque, in
 * the bottom corner, over whatever is open.
 */
function CapWarning({ unlock, onExtend }) {
  const [now, setNow] = useState(() => Date.now());
  const due = unlock.capAt != null ? unlock.capAt - now : Infinity;
  useEffect(() => {
    if (unlock.capAt == null) return undefined;
    const tick = setInterval(() => setNow(Date.now()), 1000);
    return () => clearInterval(tick);
  }, [unlock.capAt]);
  if (due > CAP_WARN_MS || due <= 0) return null;
  const seconds = Math.ceil(due / 1000);
  return (
    <div className="piano-unlock-capwarn" role="alert" data-testid="unlock-cap-warning">
      <span>Unlocked time ends in {Math.floor(seconds / 60)}:{String(seconds % 60).padStart(2, '0')}</span>
      <button type="button" className="piano-unlock-capwarn__extend" onClick={onExtend} data-testid="unlock-cap-extend">Keep unlocked</button>
    </div>
  );
}

/** The kiosk's approver-locked areas; null outside the provider (the office screen, a bare test). */
export function useApproverUnlock() {
  return useContext(ApproverUnlockContext);
}

export default ApproverUnlockContext;
