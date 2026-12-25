/**
 * Approver presence: what the household's six-digit admin code proves, and how
 * hard a wrong guess is made.
 *
 * The code is the time-based one the household tablet's padlock already takes
 * (RFC 6238: 30 s steps, 6 digits, one step of drift either side), checked here
 * against the same secret, so an approver has one code for every surface. The rules
 * below are the tablet's (`ParentGate.java`, `Totp.java`), kept exactly:
 *
 * - a code one step either side of now counts; a step already used never does
 *   again (newest first, so a fresh code is not refused for an older match);
 * - three wrong codes in a row are free, then every code is refused for 30 s,
 *   1, 2, 4 ... minutes, at most an hour; a right code ends the run.
 *
 * Pure: no clock, no secret, no I/O. The caller hands in `nowMs` and the steps a
 * verifier matched.
 */

export const APPROVER_CODE_STEP_MS = 30_000;
export const APPROVER_CODE_DIGITS = 6;
export const APPROVER_CODE_DRIFT_STEPS = 1;
export const APPROVER_CODE_FREE_TRIES = 3;
export const APPROVER_CODE_FIRST_LOCKOUT_MS = 30_000;
export const APPROVER_CODE_MAX_LOCKOUT_MS = 60 * 60 * 1000;

/** The claim an approver-presence method writes, and the period it is bound to. */
export const APPROVER_CODE_PUBLISHER = 'parent-code';
export const APPROVER_PHONE_PUBLISHER = 'parent-phone';
/**
 * Whether a device-trust key summary makes its phone an approver's unlock phone:
 * an active key the owner confirmed, for biometric proofs, that asks for the
 * fingerprint on every use. The caller only asks about devices the parent owns.
 * @param {{purpose?: string, status?: string, confirmedBy?: string|null, userAuth?: string}|null} key
 */
export function isApproverPhoneKey(key) {
  return key?.status === 'active' && key.purpose === 'biometric' && key.userAuth === 'biometric-per-use'
    && typeof key.confirmedBy === 'string' && key.confirmedBy.length > 0
    && typeof key.deviceId === 'string' && typeof key.keyId === 'string';
}

/**
 * The kiosk's approver-locked areas. An approver unlocks an area for whoever is
 * selected, on one kiosk: `games` (an approver profile's Games; a child's games
 * stay on schoolwork), `curfew` (the evening curfew, lifted for anyone) and
 * `karaoke` (karaoke without the everyone-finished-schoolwork gate; an approver's own profile) and
 * `recorder` (starting a recording of the room, whoever is selected).
 * Each is one claim type, asserted by either method's publisher.
 */
export const APPROVER_UNLOCK_AREAS = Object.freeze({
  games: Object.freeze({ claimTypeId: 'parent-unlock.games', parentsOnly: true }),
  curfew: Object.freeze({ claimTypeId: 'parent-unlock.curfew', parentsOnly: false }),
  karaoke: Object.freeze({ claimTypeId: 'parent-unlock.karaoke', parentsOnly: true }),
  recorder: Object.freeze({ claimTypeId: 'parent-unlock.recorder', parentsOnly: false }),
});
const PERIOD_PREFIX = 'parent-unlock:';
const DEVICE_ID = /^[a-z0-9][a-z0-9._-]{0,63}$/i;

export function isApproverUnlockArea(area) {
  return typeof area === 'string' && Object.hasOwn(APPROVER_UNLOCK_AREAS, area);
}

export function isApproverCodeShape(code) {
  return typeof code === 'string' && /^\d{6}$/.test(code);
}

export function isPresenceDeviceId(deviceId) {
  return typeof deviceId === 'string' && DEVICE_ID.test(deviceId);
}

/**
 * The period an approver's presence is asserted on: one per kiosk, open-ended, so
 * the assertion's own `validUntil` is what ends it. A grant on one kiosk is not
 * read on another (its period is a different instance).
 */
/** One open-ended period per kiosk; an assertion's validUntil ends it. */
export function approverUnlockPeriod(deviceId) {
  if (!isPresenceDeviceId(deviceId)) throw new TypeError('an approver unlock needs a device id');
  return Object.freeze({ kind: 'interval', id: `${PERIOD_PREFIX}${deviceId}`, startsAt: 0, endsAt: null });
}

/** The time step that holds `nowMs`. */
export function approverCodeStep(nowMs) {
  return Math.floor(nowMs / APPROVER_CODE_STEP_MS);
}

/** The steps a code may match now, newest first, none at or before the last used one. */
export function candidateSteps(nowMs, lastUsedStep = -Infinity) {
  const now = approverCodeStep(nowMs);
  const steps = [];
  for (let step = now + APPROVER_CODE_DRIFT_STEPS; step >= now - APPROVER_CODE_DRIFT_STEPS; step -= 1) {
    if (step > lastUsedStep) steps.push(step);
  }
  return steps;
}

/** How long every code is refused after this many wrong codes in a row; 0 while they are free. */
export function lockoutAfter(failures) {
  if (failures < APPROVER_CODE_FREE_TRIES) return 0;
  let ms = APPROVER_CODE_FIRST_LOCKOUT_MS;
  for (let i = APPROVER_CODE_FREE_TRIES; i < failures && ms < APPROVER_CODE_MAX_LOCKOUT_MS; i += 1) ms *= 2;
  return Math.min(ms, APPROVER_CODE_MAX_LOCKOUT_MS);
}

export function emptyGateState() {
  return Object.freeze({ failures: 0, lockedOutUntilMs: 0, lastUsedStep: -Infinity });
}

/** Whether a code may be tried at all right now. */
export function isLockedOut(state, nowMs) {
  return nowMs < (state?.lockedOutUntilMs ?? 0);
}

/**
 * The gate after one attempt. `matchedStep` is the step the code matched, or
 * null when it matched none.
 * @returns {{result: 'open'|'wrong', state: object}}
 */
export function recordAttempt(state, { matchedStep, nowMs }) {
  const current = state ?? emptyGateState();
  if (Number.isInteger(matchedStep)) {
    return { result: 'open', state: Object.freeze({ failures: 0, lockedOutUntilMs: 0, lastUsedStep: matchedStep }) };
  }
  const failures = current.failures + 1;
  const wait = lockoutAfter(failures);
  return {
    result: 'wrong',
    state: Object.freeze({
      failures,
      lockedOutUntilMs: wait > 0 ? nowMs + wait : current.lockedOutUntilMs,
      lastUsedStep: current.lastUsedStep,
    }),
  };
}
