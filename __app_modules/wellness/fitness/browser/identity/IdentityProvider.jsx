import React, {
  createContext, useCallback, useEffect, useMemo, useRef, useState,
} from 'react';
import { DaysideMediaPath } from '@/lib/api.mjs';
import getLogger from '@/lib/logging/Logger.js';
import { useFitnessSelector, shallowEqualSelection } from "../context/FitnessContext.jsx";
import { wsService } from '@/services/WebSocketService.js';
import useEmergencyLockdown, {
  PHASE_NORMAL, PHASE_TRIGGERING, PHASE_LOCKED,
} from "../hooks/useEmergencyLockdown.js";
import { playCueOnce } from "../player/hooks/useGovernanceAudioDuck.js";
import { primeCueAudio } from "../player/hooks/audioCuePlayer.js";
import "./IdentityProvider.scss";

let _logger;
const logger = () => (_logger ??= getLogger().child({ component: 'identity-manager' }));

const IDENTITY_TOPIC = 'fitness.identity.detected';

// A scan that lands within this window of an unlock/identify modal being active
// is leftover unlock context (e.g. a game-unlock admin fingerprint arriving a beat
// after its modal closed), NOT the emergency gesture — don't open the ceremony.
export const UNLOCK_COOLDOWN_MS = 4000;

// An admin scan can arrive a beat BEFORE its unlock modal registers (finger
// already down as the user taps a game). Delay opening the emergency ceremony
// this long; if a registerUnlock lands in the window, the scan was an unlock,
// not an emergency. The value is a heuristic — a scan typically precedes its
// tap-handler by well under this — and the >window case (a slow tap after the
// ceremony already opened) is handled by the registerUnlock dismiss below, so a
// late unlock still backs the ceremony out.
export const CEREMONY_DEBOUNCE_MS = 400;

// Ported from useUnlock.js (retired in a later task). Both sound path and volume
// are config-driven (fitness.yml → unlock.{sound,volume}); these are fallbacks.
// NO ASSET FILENAME HERE — the chime is `unlock.sound` in the fitness config.
// A hardcoded fallback is a second source of truth that nothing updates: when
// the UX assets moved out from under `apps/`, the config was corrected and the
// constant here was not, so the "fallback" pointed at a 404. Unset means
// silent (`playCueOnce` returns false on a falsy sound), which is honest.
const DEFAULT_UNLOCK_VOLUME = 0.15;
// Safety cap on the success-screen hold: if the chime never reports completion
// (silent/autoplay-rejected device), resolve the verdict anyway after this.
const SUCCESS_HOLD_CAP_MS = 6000;
const CONFIRM_BANNER_MS = 15000;

export const IdentityContext = createContext(null);

/**
 * Frontend router for `fitness.identity.detected`. Single owner of the emergency
 * hook, plus an unlock sub-API. Routes each enriched identity event by app context
 * (is an unlock modal open? what is the emergency phase?). Replaces both the old
 * per-request useUnlock POST flow and the old fitness.emergency.detected trigger.
 */
export function IdentityProvider({ children }) {
  const emergency = useEmergencyLockdown();

  // Selected, not the whole context: this provider wraps the app, and reading
  // useFitness() re-rendered it (and its value's consumers) on every sensor
  // update. It needs the config and the configured-user list, which is rebuilt
  // per render but holds the same user objects — compare it element-wise.
  const { fitnessConfiguration, configuredUsers } = useFitnessSelector(
    (c) => ({ fitnessConfiguration: c?.fitnessConfiguration, configuredUsers: c?.userCollections?.all }),
    (a, b) => a.fitnessConfiguration === b.fitnessConfiguration
      && shallowEqualSelection(a.configuredUsers ?? null, b.configuredUsers ?? null),
  );

  // Unlock state surface.
  const [activeLock, setActiveLock] = useState(null);
  const [unlockState, setUnlockState] = useState('idle'); // 'idle'|'scanning'|'confirm'|'granted'|'denied'|'unauthorized'
  const [unlockedUser, setUnlockedUser] = useState(null);
  // Who the open prompt is waiting for, so it can show their faces.
  const [expectedPeople, setExpectedPeople] = useState([]);
  const accessRef = useRef({});
  // An admin's first touch with no prompt open (lock screen, emergency stop).
  const [confirming, setConfirming] = useState(null);
  const confirmTimerRef = useRef(null);
  useEffect(() => () => clearTimeout(confirmTimerRef.current), []);

  // Refs read inside the (stable) WS handler to avoid stale closures.
  const activeLockRef = useRef(null);
  // Timestamp of the most recent unlock/identify modal activity. A scan within
  // UNLOCK_COOLDOWN_MS of this is leftover unlock context, not the emergency gesture.
  const lastUnlockActivityRef = useRef(0);
  // Armed-but-not-yet-fired ceremony open (debounced by CEREMONY_DEBOUNCE_MS so an
  // imminent unlock can cancel it). Null when nothing is armed.
  const pendingCeremonyTimerRef = useRef(null);
  // identifyOnly: resolve on ANY recognized finger (no per-lock authz check).
  // Used by surfaces that only need to KNOW who scanned — e.g. the emulator
  // save-game identity prompt — rather than gate on a permission.
  const identifyOnlyRef = useRef(false);
  // adminOnly: resolve ONLY on authz.admin === true (e.g. the emulator arcade
  // unlock gate that requires a parent's finger regardless of per-lock perms).
  const adminOnlyRef = useRef(false);
  // Ids the open prompt will accept (null/empty = no restriction).
  const expectIdsRef = useRef(null);
  const [expectEnforced, setExpectEnforced] = useState(false);
  // Why the last recognised finger was refused ('not-expected' | null).
  const [unlockReason, setUnlockReason] = useState(null);
  const verdictResolverRef = useRef(null);
  // A decided-but-not-yet-resolved grant (during the "Access Granted" chime
  // hold). If a cancel/tap lands in that window, clearUnlock must honor THIS
  // grant rather than downgrade it to a cancellation — otherwise a successful
  // (often retry) unlock launches anonymous. See IdentityProvider.test.jsx.
  const pendingGrantRef = useRef(null);
  const emergencyRef = useRef(emergency);
  emergencyRef.current = emergency;

  // Config-driven chime sound/volume, held in refs so the async match closure reads
  // live values (fitness.yml → unlock.{sound,volume}; root sometimes wrapped .fitness).
  const soundRef = useRef(null);
  const volumeRef = useRef(DEFAULT_UNLOCK_VOLUME);
  const cfgRoot = fitnessConfiguration?.fitness || fitnessConfiguration || {};
  const cfgSound = cfgRoot?.unlock?.sound;
  soundRef.current = (typeof cfgSound === 'string' && cfgSound.trim()) ? cfgSound.trim() : null;
  const cfgVolume = Number(cfgRoot?.unlock?.volume);
  volumeRef.current = Number.isFinite(cfgVolume) ? cfgVolume : DEFAULT_UNLOCK_VOLUME;
  accessRef.current = { admins: cfgRoot?.users?.admin, locks: cfgRoot?.locks };

  // Roster SSOT for resolving a matched userId → display name (same source the
  // participant grid uses). Held in a ref so the async match closure reads live.
  const rosterRef = useRef([]);
  rosterRef.current = Array.isArray(configuredUsers) ? configuredUsers : [];

  // Resolve a matched userId → { name, avatarSrc } using the roster (slug/id/name
  // match) + avatar-by-slug convention. Ported from useUnlock.js.
  const resolvePerson = useCallback((userId) => {
    const match = rosterRef.current.find((u) => {
      const keys = [u?.id, u?.slug, u?.name].filter(Boolean).map((s) => String(s).toLowerCase());
      return userId && keys.includes(String(userId).toLowerCase());
    });
    const name = match?.displayName || match?.name || match?.title || userId || null;
    const avatarSrc = userId ? DaysideMediaPath(`/static/img/users/${userId}`) : null;
    return { userId: userId || null, name, avatarSrc };
  }, []);

  const resolveVerdict = useCallback((verdict) => {
    const resolve = verdictResolverRef.current;
    verdictResolverRef.current = null;
    if (resolve) resolve(verdict);
  }, []);

  // Single stable handler for every identity event — reads activeLock/phase/emergency
  // from refs so the WS subscription can be installed once (handler identity stable).
  const handleIdentity = useCallback((msg) => {
    // A server-authenticated stop outranks local modal state and legacy ceremonies.
    if (msg.parentalIntervention) {
      if (msg.parentalIntervention.blocked) {
        emergencyRef.current?.adoptParentalStop?.({actorId:msg.userId,...(msg.parentalIntervention.epoch!=null?{epoch:msg.parentalIntervention.epoch}:{})});
        return;
      }
      if (msg.parentalIntervention.purpose !== 'unlock') return;
    }
    if (!msg || msg.topic !== IDENTITY_TOPIC) return;
    const lock = activeLockRef.current;

    clearTimeout(confirmTimerRef.current);
    if (msg.confirmRequired && !lock) {
      setConfirming(resolvePerson(msg.userId));
      confirmTimerRef.current = setTimeout(() => setConfirming(null), CONFIRM_BANNER_MS);
      logger().info('confirm-required', { userId: msg.userId ?? null, phase: emergencyRef.current?.phase ?? null });
      return;
    }
    setConfirming(null);

    // (1) A modal is open: only the active lock's authorization matters.
    if (lock) {
      lastUnlockActivityRef.current = Date.now();
      // An expect prompt takes only its named people: anyone else (an admin
      // included) is refused at once, with no first-touch confirm step.
      const expectIds = expectIdsRef.current;
      const notExpected = (msg.matched === true || msg.confirmRequired === true)
        && !!expectIds?.length
        && !expectIds.includes(String(msg.userId ?? '').toLowerCase());
      if (msg.confirmRequired && !notExpected) {
        // An admin's first touch: nothing is granted (not even identity) until
        // the server sees the same person again.
        setUnlockedUser(resolvePerson(msg.userId));
        setUnlockState('confirm');
        logger().info('unlock-confirm-required', { lock, userId: msg.userId ?? null });
        return;
      }
      const recognized = msg.matched === true;
      const authorized = recognized && !notExpected
        && (identifyOnlyRef.current
          || (adminOnlyRef.current
            ? msg.authz?.admin === true
            : (Array.isArray(msg.authz?.locks) && msg.authz.locks.includes(lock))));

      if (!authorized) {
        if (recognized) {
          // Recognized, but this person isn't permitted for this lock (e.g. a
          // known non-admin at an admin-only surface). Show who it was so the
          // prompt can say "recognized, but not allowed" rather than "unknown".
          setUnlockedUser(resolvePerson(msg.userId));
          setUnlockReason(notExpected ? 'not-expected' : null);
          setUnlockState('unauthorized');
          logger().info('unlock-unauthorized', { lock, userId: msg.userId ?? null, ...(notExpected ? { reason: 'not-expected' } : {}) });
        } else {
          setUnlockState('denied');
          logger().info('unlock-denied', { lock });
        }
        // Do NOT resolve — a wrong finger shouldn't close the modal; an admin
        // can still scan and be granted.
        return;
      }

      const person = resolvePerson(msg.userId);
      logger().info('unlock-granted', { lock, userId: msg.userId ?? null });
      setUnlockState('granted');
      setUnlockedUser(person);

      // Commit the grant: from here the outcome is decided. A cancel during the
      // hold (below) must resolve THIS, not a cancellation.
      const grantVerdict = { matched: true, userId: msg.userId };
      const grantResolver = verdictResolverRef.current;
      pendingGrantRef.current = grantVerdict;

      // Hold the "Access Granted" confirmation while the chime plays, then resolve.
      // Resolves on chime end, on a silent/rejected device, or after the safety cap.
      let done = false;
      let capTimer = null;
      const finish = () => {
        if (done) return;
        done = true;
        clearTimeout(capTimer);
        // A cancelled/replaced request owns a different resolver. Its old
        // sound or safety timer must not touch the new request's grant.
        if (verdictResolverRef.current !== grantResolver) return;
        pendingGrantRef.current = null;
        resolveVerdict(grantVerdict);
      };
      const played = playCueOnce({ sound: soundRef.current, volume: volumeRef.current, onDone: finish });
      if (!played) { finish(); return; }
      capTimer = setTimeout(finish, SUCCESS_HOLD_CAP_MS);
      return;
    }

    // (2) No modal open: only admins drive the emergency state machine. Admin IS
    // the emergency authority — there is no separate emergency flag.
    if (!msg.matched || !msg.authz?.admin) return;
    const phase = emergencyRef.current?.phase;
    if (phase === PHASE_NORMAL) {
      if (Date.now() - lastUnlockActivityRef.current < UNLOCK_COOLDOWN_MS) {
        logger().info('emergency-ceremony-suppressed', { userId: msg.userId ?? null, reason: 'unlock-cooldown' });
        return;
      }
      if (pendingCeremonyTimerRef.current) return; // already armed; don't stack
      const armedUserId = msg.userId ?? null;
      logger().info('emergency-ceremony-armed', { userId: armedUserId, debounceMs: CEREMONY_DEBOUNCE_MS });
      pendingCeremonyTimerRef.current = setTimeout(() => {
        pendingCeremonyTimerRef.current = null;
        // A modal opened during the debounce → the scan was an unlock, not an emergency.
        if (activeLockRef.current) {
          logger().info('emergency-ceremony-cancelled', { userId: armedUserId, reason: 'unlock-opened' });
          return;
        }
        if (emergencyRef.current?.phase !== PHASE_NORMAL) return;
        logger().info('emergency-ceremony-start', { userId: armedUserId });
        emergencyRef.current?.triggerCeremony?.();
      }, CEREMONY_DEBOUNCE_MS);
    } else if (phase === PHASE_TRIGGERING) {
      logger().info('emergency-ceremony-abort', { userId: msg.userId ?? null });
      emergencyRef.current?.abort?.();
    } else if (phase === PHASE_LOCKED) {
      // An admin scan releases the lockdown immediately — even ahead of the
      // scheduled lockedUntil. We're already past the `msg.authz.admin` guard
      // above, and the relay just stamped a pending detection that /release
      // consumes, so release() succeeds without a second scan. The press-and-hold
      // path remains as a manual fallback.
      logger().info('emergency-release-scan', { userId: msg.userId ?? null });
      emergencyRef.current?.release?.();
    }
  }, [resolvePerson, resolveVerdict]);

  // Subscribe once. handleIdentity is stable (deps are stable callbacks).
  useEffect(() => {
    const unsub = wsService.subscribe([IDENTITY_TOPIC], handleIdentity);
    return () => { if (typeof unsub === 'function') unsub(); };
  }, [handleIdentity]);

  // Clear any armed ceremony timer on unmount to avoid leaks/act warnings.
  useEffect(() => () => {
    if (pendingCeremonyTimerRef.current) clearTimeout(pendingCeremonyTimerRef.current);
  }, []);

  const registerUnlock = useCallback((lock, { identifyOnly = false, adminOnly = false, expect = null } = {}) => {
    const { admins = [], locks = {} } = accessRef.current;
    const ids = expect
      ?? (adminOnly || lock === 'admin' ? admins : identifyOnly ? [] : locks[lock] ?? []);
    setExpectedPeople(ids.filter(Boolean).map((id) => {
      const person = resolvePerson(id);
      const name = person.name === id ? id.charAt(0).toUpperCase() + id.slice(1) : person.name;
      return { ...person, name };
    }));
    // Called from a user gesture in consumers — prime the cue element now so the
    // async success chime can play later.
    primeCueAudio('unlock-request');
    activeLockRef.current = lock;
    lastUnlockActivityRef.current = Date.now();
    // A modal is opening → the earlier admin scan was for this unlock, not an
    // emergency. Cancel any armed (debounced) ceremony open.
    if (pendingCeremonyTimerRef.current) {
      clearTimeout(pendingCeremonyTimerRef.current);
      pendingCeremonyTimerRef.current = null;
      logger().info('emergency-ceremony-cancelled', { reason: 'unlock-registered' });
    }
    // A modal is opening. If a ceremony already went up (scan landed >debounce before
    // this tap's handler ran), the scan was for THIS unlock — back the ceremony out.
    if (emergencyRef.current?.phase === PHASE_TRIGGERING) {
      logger().info('emergency-ceremony-dismissed', { reason: 'unlock-registered' });
      emergencyRef.current?.dismissCeremony?.();
    }
    identifyOnlyRef.current = !!identifyOnly;
    const enforced = Array.isArray(expect) && expect.length > 0;
    expectIdsRef.current = enforced ? expect.map((id) => String(id).toLowerCase()) : null;
    setUnlockReason(null);
    setExpectEnforced(enforced);
    adminOnlyRef.current = !!adminOnly;
    pendingGrantRef.current = null; // fresh attempt — no decided grant yet
    setActiveLock(lock);
    setUnlockState('scanning');
    if (emergencyRef.current?.supervisionEnabled) {
      setUnlockState('preparing');
      emergencyRef.current.beginUnlockContext().then(() => {
        if (activeLockRef.current === lock) setUnlockState('scanning');
      }).catch(() => {
        if (activeLockRef.current === lock) setUnlockState('denied');
      });
    }
    setUnlockedUser(null);
    logger().info('unlock-registered', { lock, identifyOnly: !!identifyOnly, adminOnly: !!adminOnly, expectSet: enforced, expectCount: enforced ? expect.length : 0 });
    return new Promise((resolve) => { verdictResolverRef.current = resolve; });
  }, [resolvePerson]);

  // Sugar for "just tell me who scanned" — any recognized finger resolves with a
  // userId; no authorization gate. `lock` is a synthetic key (prompt label only).
  const registerIdentify = useCallback(
    (lock = 'identify', options = {}) => registerUnlock(lock, { ...options, identifyOnly: true }),
    [registerUnlock],
  );

  // Sugar for "require an admin finger" — authorizes on authz.admin regardless of
  // per-lock permissions. Used by the emulator arcade unlock gate.
  const registerAdmin = useCallback(
    (lock = 'admin') => registerUnlock(lock, { adminOnly: true }),
    [registerUnlock],
  );

  const clearUnlock = useCallback(() => {
    if (emergencyRef.current?.supervisionEnabled) void emergencyRef.current.clearUnlockContext().catch(() => {});
    lastUnlockActivityRef.current = Date.now();
    activeLockRef.current = null;
    identifyOnlyRef.current = false;
    adminOnlyRef.current = false;
    expectIdsRef.current = null;
    setExpectEnforced(false);
    setUnlockReason(null);
    setActiveLock(null);
    setUnlockedUser(null);
    setExpectedPeople([]);
    setUnlockState('idle');
    // Honor a grant that was already decided (a tap during the success-hold);
    // only a cancel with NO decided grant resolves as a true cancellation.
    const pendingGrant = pendingGrantRef.current;
    pendingGrantRef.current = null;
    resolveVerdict(pendingGrant || { matched: false, reason: 'cancelled' });
  }, [resolveVerdict]);

  const value = useMemo(() => ({
    // Emergency pass-through (single owner).
    phase: emergency.phase,
    lockedUntil: emergency.lockedUntil,
    lockedBy: emergency.lockedBy,
    commit: emergency.commit,
    abort: emergency.abort,
    release: emergency.release,
    dismissCeremony: emergency.dismissCeremony,
    // Unlock sub-API.
    registerUnlock,
    registerIdentify,
    registerAdmin,
    clearUnlock,
    activeLock,
    unlockState,
    unlockedUser,
    expectedPeople,
    expectEnforced,
    unlockReason,
  }), [
    emergency.phase, emergency.lockedUntil, emergency.lockedBy,
    emergency.commit, emergency.abort, emergency.release, emergency.dismissCeremony,
    registerUnlock, registerIdentify, registerAdmin, clearUnlock, activeLock, unlockState, unlockedUser, expectedPeople, expectEnforced, unlockReason,
  ]);

  return (
    <IdentityContext.Provider value={value}>
      {children}
      {confirming ? (
        <div className="identity-confirm" role="status">
          <img src={confirming.avatarSrc} alt="" />
          <span>{`${confirming.name} — touch again to confirm`}</span>
        </div>
      ) : null}
    </IdentityContext.Provider>
  );
}

export default IdentityProvider;
