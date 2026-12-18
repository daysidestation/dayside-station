// Backend relay: subscribes to the garage's dumb `biometric.scan`, enriches it with
// identity + authorization facts, and rebroadcasts `fitness.identity.detected` for the
// frontend IdentityManager. Also maintains the short-lived pending-detection that the
// /emergency/{commit,abort,release} endpoints consume (the guard the old detector gave).
// Admins implicitly hold this lock — it gates admin-only surfaces (e.g. the
// fingerprint manager) AND is the sole authority for the emergency shutdown
// (arm / abort / release). There is no separate "emergency" group: emergency
// authority == admin. Kept in sync with fitness.yml `users.admin` rather than
// hand-maintained in the `locks` map, so adding an admin can't desync the gate.
export const ADMIN_LOCK = 'admin';

const DEFAULT_PENDING_TTL_MS = 30000;

// A scan is credited to a person only when their best score leads everyone else's
// by this much. The reader reports scores; it can only be refused here, never
// reassigned to someone it did not name.
const MIN_LEAD = 10;
// How long the first of an admin's two touches waits for the second.
const DEFAULT_ADMIN_CONFIRM_MS = 15000;

// Scanner-abuse auto-lockdown defaults (overridable via fitness.yml emergency.abuse).
const DEFAULT_ABUSE_THRESHOLD = 3;
const DEFAULT_ABUSE_WINDOW_SEC = 30;
// After a trip, ignore further failed scans for this long so the in-flight ceremony
// (and the lock it produces) isn't re-tripped. Once the lock is active getLockdownState
// keeps suppressing; an aborted ceremony resumes counting after this window.
const ABUSE_COOLDOWN_MS = 60000;
// Sentinel recorded as lockedBy when the lockdown is auto-tripped by scanner abuse.
const ABUSE_USER = 'abuse-protection';

// Server-side fallback: if the browser ceremony never POSTs /commit, the relay
// commits the abuse lockdown itself this long after the trip. Longer than the
// browser's MIN_CEREMONY_MS (10s) so a live kiosk normally commits first and the
// server is only a safety net. Overridable via fitness.yml emergency.abuse.
const DEFAULT_SERVER_COMMIT_DELAY_MS = 25000;
// How long an armed token may still be consumed by a (late/paused) browser
// commit. The safe direction (locking), single-use, so a generous window is fine.
const DEFAULT_ARMED_MAX_AGE_MS = 600000; // 10 min

export function buildFingerprintIdentityIndex(profiles) {
  const index = {};
  const entries = profiles instanceof Map ? [...profiles.entries()] : Object.entries(profiles || {});
  for (const [username, profile] of entries) {
    const fingerprints = profile?.identities?.fingerprints || [];
    for (const fp of fingerprints) {
      if (fp && fp.id) index[fp.id] = { userId: username, finger: fp.finger || null };
    }
  }
  return index;
}

/** Best score per person, highest first. Unfiled prints stay separate entries. */
export function scoresByPerson(scores, index) {
  const best = new Map();
  for (const entry of Array.isArray(scores) ? scores : []) {
    const userId = index[entry?.uuid]?.userId ?? null;
    if (!Number.isFinite(entry?.score)) continue;
    best.set(userId, Math.max(entry.score, best.get(userId) ?? 0));
  }
  return [...best].map(([userId, score]) => ({ userId, score })).sort((a, b) => b.score - a.score);
}

export function buildAuthz(username, fitnessConfig) {
  const locks = [];
  const locksMap = fitnessConfig?.locks || {};
  for (const [lockId, users] of Object.entries(locksMap)) {
    if (Array.isArray(users) && users.includes(username)) {
      locks.push(lockId);
    }
  }
  // Admins implicitly hold the ADMIN_LOCK (from fitness.yml users.admin) and ARE
  // the emergency authority — arming/aborting/releasing the shutdown all require
  // admin. `admin` is the single fact consumers gate on; there is no separate
  // "emergency" flag or group.
  const admins = fitnessConfig?.users?.admin || [];
  const isAdmin = Array.isArray(admins) && admins.includes(username);
  if (isAdmin && !locks.includes(ADMIN_LOCK)) {
    locks.push(ADMIN_LOCK);
  }
  return { admin: isAdmin, locks };
}

// How long an admin scan authorizes manage operations (enroll-verify / delete)
// without a second scan. The fingerprint manager is admin-gated on entry; this
// lets the gate's scan stand in for the per-operation verify within the session.
const DEFAULT_ADMIN_SESSION_TTL_MS = 300000; // 5 min

export function createIdentityRelay({
  identityChannel,
  userService,
  loadFitnessConfig,
  getLockdownState = null,
  adminIntervention = null,
  deviceId = null,
  triggerEmergencyLockdown = null,
  commitScheduler = { schedule: () => null, cancel: () => {} },
  serverCommitDelayMs = DEFAULT_SERVER_COMMIT_DELAY_MS,
  now = () => Date.now(),
  pendingTtlMs = DEFAULT_PENDING_TTL_MS,
  adminSessionTtlMs = DEFAULT_ADMIN_SESSION_TTL_MS,
  requireAdminConfirm = false,
  adminConfirmMs = DEFAULT_ADMIN_CONFIRM_MS,
  logger = console,
}) {
  if (!identityChannel?.identityDetected || !identityChannel?.emergencyCeremony || !identityChannel?.onScan) {
    throw new Error('createIdentityRelay: identityChannel is required');
  }

  let pending = null;   // { userId, at } — emergency ceremony guard
  let lastAdmin = null; // { userId, at } — most recent admin verification (sliding session)
  const matchListeners = new Set();
  const pickWindowChecks = new Set(); // () => true while a screen's player picker wants scans as picks
  let failedTimes = [];        // ms timestamps of recent failed scans (abuse counter)
  let abuseSuppressUntil = 0;  // ms; ignore failed scans until this time after a trip
  let armed = null;     // { userId, at } — abuse lockdown armed for commit
  let armTimer = null;  // scheduler handle for the server-side fallback commit
  let awaitingConfirm = null; // { userId, at } — an admin's first touch

  function emitUnrecognized(modality, at) {
    identityChannel.identityDetected({
      modality, matched: false, userId: null, finger: null,
      authz: { admin: false, locks: [] }, at,
    });
  }

  // Auto-trip: arm a single-use commit token (+ schedule the server-side fallback)
  // so the lockdown engages even if the browser ceremony never POSTs /commit, then
  // broadcast the "start ceremony" signal.
  async function tripAbuse(at, threshold, windowMs) {
    // Never auto-trip while a lockdown is already active: arming during a lock would
    // let the LockedScreen press-and-hold release succeed without an admin scan (it
    // consumes the token too). Bail if already locked.
    if (getLockdownState) {
      try {
        const state = await getLockdownState.execute({ now: Math.floor(at / 1000) });
        if (state) return; // already locked — never arm a token /release could consume
      } catch (err) {
        // Fail CLOSED. A missed abuse-trip is harmless (the next failed scan re-evaluates),
        // but arming a commit token while the lock state is unknown could let
        // /release succeed without an admin scan. Don't trip on a lookup error.
        logger.warn?.('identity.abuse_lockcheck_failed', { message: err?.message ?? null });
        return;
      }
    }
    armCommit(ABUSE_USER, at);
    identityChannel.emergencyCeremony({
      reason: 'abuse', count: threshold, windowSec: Math.round(windowMs / 1000), at,
    });
    logger.warn?.('identity.abuse_tripped', { count: threshold, windowSec: Math.round(windowMs / 1000) });
  }

  function cancelArmTimer() {
    if (armTimer != null) {
      try { commitScheduler.cancel(armTimer); } catch { /* noop */ }
      armTimer = null;
    }
  }

  // Server-authoritative commit: if the browser ceremony never finalized, the
  // relay locks down itself so an abuse trip ALWAYS engages. Single-use token —
  // whoever commits first (browser via consumeArmedCommit, or this) wins.
  async function runServerCommit() {
    armTimer = null;
    const token = armed;
    if (!token) return;            // already consumed (browser beat us) or disarmed (aborted)
    armed = null;
    if (!triggerEmergencyLockdown) return;
    try {
      if (getLockdownState) {
        const state = await getLockdownState.execute({ now: Math.floor(now() / 1000) });
        if (state) return;         // a lock already became active — nothing to do
      }
      await triggerEmergencyLockdown.execute({ lockedBy: token.userId, now: Math.floor(now() / 1000) });
      logger.warn?.('identity.abuse_server_committed', { lockedBy: token.userId });
    } catch (err) {
      logger.warn?.('identity.abuse_server_commit_failed', { message: err?.message ?? null });
    }
  }

  // Arm an abuse lockdown for commit and schedule the server-side fallback.
  function armCommit(userId, at) {
    armed = { userId, at };
    cancelArmTimer();
    if (triggerEmergencyLockdown) {
      armTimer = commitScheduler.schedule(serverCommitDelayMs, () => { runServerCommit(); });
    }
  }

  // Feed each scan's outcome into the sliding-window abuse counter. A safe
  // (authorized) scan breaks the streak; threshold failures within the window trip.
  function recordScanOutcome(failed, at) {
    const abuseCfg = loadFitnessConfig?.()?.emergency?.abuse || {};
    if (abuseCfg.enabled === false) return;
    if (!failed) { failedTimes = []; return; }
    if (at < abuseSuppressUntil) return;
    const threshold = Number(abuseCfg.threshold) > 0 ? Math.floor(Number(abuseCfg.threshold)) : DEFAULT_ABUSE_THRESHOLD;
    const windowMs = (Number(abuseCfg.window_sec) > 0 ? Number(abuseCfg.window_sec) : DEFAULT_ABUSE_WINDOW_SEC) * 1000;
    failedTimes.push(at);
    failedTimes = failedTimes.filter((t) => at - t < windowMs);
    if (failedTimes.length >= threshold) {
      failedTimes = [];
      abuseSuppressUntil = at + ABUSE_COOLDOWN_MS; // sync guard against re-entrant trips
      tripAbuse(at, threshold, windowMs).catch((err) =>
        logger.warn?.('identity.abuse_trip_failed', { message: err?.message ?? null }));
    }
  }

  function pickWindowOpen() {
    for (const fn of pickWindowChecks) {
      try { if (fn() === true) return true; } catch (err) {
        logger.warn?.('identity.pick_window_check_failed', { message: err?.message ?? null });
      }
    }
    return false;
  }

  /** Tell backend consumers of a recognised match; true when one was expecting it. */
  function notifyMatched(match) {
    let expected = false;
    for (const fn of matchListeners) {
      try { if (fn(match) === true) expected = true; } catch (err) {
        logger.warn?.('identity.match_listener_failed', { message: err?.message ?? null });
      }
    }
    return expected;
  }

  function handleScan(message) {
    const at = now();
    const modality = message.modality || 'fingerprint';
    const index = buildFingerprintIdentityIndex(userService?.getAllProfiles?.() || {});
    const scores = scoresByPerson(message.scores, index);
    const evidence = message.scores ? { scores } : {};
    const previous = awaitingConfirm;
    awaitingConfirm = null; // only an unbroken pair of touches confirms
    if (!message.matched || !message.uuid) {
      emitUnrecognized(modality, at);
      logger.info?.('identity.unrecognized', { modality, ...evidence });
      recordScanOutcome(true, at);
      return;
    }
    const entry = index[message.uuid];
    if (!entry) {
      emitUnrecognized(modality, at);
      logger.warn?.('identity.unknown_uuid', { modality, ...evidence });
      recordScanOutcome(true, at);
      return;
    }
    const own = scores.find((s) => s.userId === entry.userId)?.score;
    const rival = scores.find((s) => s.userId !== entry.userId)?.score;
    if (own != null && rival != null && own - rival < MIN_LEAD) {
      // Not counted as abuse: an honest finger can read as two people.
      emitUnrecognized(modality, at);
      logger.warn?.('identity.ambiguous', { modality, finger: entry.finger, scores });
      return;
    }
    const fitnessConfig = loadFitnessConfig?.() || {};
    const authz = buildAuthz(entry.userId, fitnessConfig);
    // A player picker is open (Reflex Ball): a grown-up touching the reader
    // there is picking themselves, so it is a pick on one touch. It carries
    // no admin power (no confirm pair, no emergency, no admin session); a
    // screen that needs a grown-up's authority closes its pick window first.
    if (authz.admin && pickWindowOpen()) {
      identityChannel.identityDetected({
        modality, matched: true, userId: entry.userId, finger: entry.finger,
        authz: { admin: false, locks: authz.locks }, pick: true, at,
      });
      logger.info?.('identity.pick', { userId: entry.userId, finger: entry.finger, ...evidence });
      notifyMatched({ userId: entry.userId, finger: entry.finger, admin: false, pick: true, at, deviceId: deviceId ?? null });
      recordScanOutcome(false, at);
      return;
    }
    if (requireAdminConfirm && authz.admin
        && !(previous?.userId === entry.userId && at - previous.at <= adminConfirmMs)) {
      awaitingConfirm = { userId: entry.userId, at };
      identityChannel.identityDetected({
        modality, matched: true, userId: entry.userId, finger: entry.finger,
        authz: { admin: false, locks: [] }, confirmRequired: true, at,
      });
      logger.info?.('identity.confirm_required', { userId: entry.userId, finger: entry.finger, ...evidence });
      recordScanOutcome(false, at);
      return;
    }
    // Admin IS the emergency authority: the same scan stamps both the short-lived
    // pending detection (consumed by /emergency/{commit,abort,release}) and the
    // longer admin session (manage operations).
    if (authz.admin) {
      if (!adminIntervention) pending = { userId: entry.userId, at };
      lastAdmin = { userId: entry.userId, at };
      logger.info?.('identity.pending_stamped', { userId: entry.userId });
      logger.info?.('identity.admin_verified', { userId: entry.userId });
    }
    const emitIdentity = (parentalIntervention = null) => identityChannel.identityDetected({
      modality, matched: true, userId: entry.userId, finger: entry.finger, authz, at,
      ...(parentalIntervention ? { parentalIntervention } : {}),
    });
    if (authz.admin && adminIntervention) {
      recordScanOutcome(false, at);
      return adminIntervention.observeAdmin({ userId: entry.userId, deviceId }).then(emitIdentity).catch(error => {
        // A failed persistence/transport must still make the originating kiosk quiet.
        emitIdentity({ purpose: 'stop', blocked: true, failed: true });
        logger.warn?.('identity.parental_stop_failed', { userId: entry.userId, error: error.message });
      });
    }
    emitIdentity();
    logger.info?.('identity.detected', {
      userId: entry.userId, finger: entry.finger, admin: authz.admin, locks: authz.locks.length, ...evidence,
    });
    // Backend consumers (economy intents) see every recognized match. A scan a
    // consumer was waiting for is legitimate even when the person holds no locks:
    // a child confirming their own purchase must never trip the abuse lockdown.
    const expected = notifyMatched({ userId: entry.userId, finger: entry.finger, admin: authz.admin, at, deviceId: deviceId ?? null });
    // Recognized members holding ≥1 lock are legitimate (resets the abuse streak);
    // a recognized identity holding NO locks counts as a failed/abusive scan.
    recordScanOutcome(authz.locks.length === 0 && !expected, at);
  }

  identityChannel.onScan(handleScan);

  return {
    /**
     * Register a backend consumer of recognized matches. `fn` returns true when
     * it was expecting this person's scan (so it counts as legitimate).
     * Returns an unsubscribe function.
     */
    onMatched(fn) {
      matchListeners.add(fn);
      return () => matchListeners.delete(fn);
    },
    /**
     * Register a pick-window check: `fn()` returns true while a screen's
     * player picker is open, so a recognised grown-up is a pick (one touch,
     * no admin power) rather than an admin scan. Returns an unsubscribe.
     */
    onPickWindow(fn) {
      pickWindowChecks.add(fn);
      return () => pickWindowChecks.delete(fn);
    },
    consumePendingDetection(nowMs = now(), maxAgeMs = pendingTtlMs) {
      if (!pending) return null;
      if (nowMs - pending.at > maxAgeMs) { pending = null; return null; }
      const consumed = pending;
      pending = null;
      return consumed;
    },
    // Consume the armed abuse-commit token (the safe, single-use lock authorization).
    consumeArmedCommit(nowMs = now(), maxAgeMs = DEFAULT_ARMED_MAX_AGE_MS) {
      if (!armed) return null;
      cancelArmTimer();
      if (nowMs - armed.at > maxAgeMs) { armed = null; return null; }
      const consumed = armed;
      armed = null;
      return consumed;
    },
    // Disarm a pending abuse commit (admin confirmed a cancel during the ceremony).
    disarmCommit() {
      armed = null;
      cancelArmTimer();
    },
    // Non-consuming: was an admin verified within the session window? Manage
    // operations reuse the admin-gate scan instead of demanding a second one.
    adminVerifiedWithin(ttlMs = adminSessionTtlMs, nowMs = now()) {
      if (!lastAdmin) return null;
      if (nowMs - lastAdmin.at > ttlMs) { lastAdmin = null; return null; }
      return { userId: lastAdmin.userId, at: lastAdmin.at };
    },
  };
}
