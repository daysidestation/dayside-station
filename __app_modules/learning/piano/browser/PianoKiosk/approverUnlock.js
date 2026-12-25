import { DaysideAPI } from '../../../../../frontend/src/lib/api.mjs';

/**
 * Approver-locked areas of the shared piano kiosk, as State Gates entitlements
 * asked for whoever is selected on this kiosk (period `parent-unlock:<deviceId>`):
 *
 * - `games`: an approver profile's Games (`piano.parent-games`). A child's Games
 *   stay on their schoolwork (`piano.games`), never on a code.
 * - `curfew`: the evening curfew lifted for the selected user, child or parent
 *   (`piano.curfew-lift`). It does not touch a child's schoolwork gate.
 * - `karaoke`: karaoke opened without the everyone-finished-schoolwork gate, on a
 *   parent's own profile (`piano.parent-karaoke`). A child's profile never asks.
 * - `recorder`: starting a recording of the room, whoever is selected
 *   (`piano.parent-recorder`). A yes to it opens nothing else.
 *
 * An approver unlocks with the household admin code (it proves an approver is here,
 * not which one) or by approving on their own phone (no setup: its
 * confirmed fingerprint key is enough). Choosing a profile
 * is free; only these areas ask. This module only talks to the server: the code
 * is checked there, and the browser never sees the secret.
 */
export const AREA_CAPABILITY = Object.freeze({ games: 'piano.parent-games', curfew: 'piano.curfew-lift', karaoke: 'piano.parent-karaoke', recorder: 'piano.parent-recorder' });
/** How often use of the kiosk renews an unlock (the server's window is 5 minutes). */
export const RENEW_EVERY_MS = 60_000;
export const DEFAULT_IDLE_MS = 5 * 60_000;
/** How often the kiosk asks whether an approver's phone has answered. */
export const PHONE_POLL_MS = 2_000;

/** This kiosk's id as a period key: the launch URL's `?device=`, or a generic browser id. */
export function unlockDeviceId(kioskDeviceId) {
  const raw = typeof kioskDeviceId === 'string' && kioskDeviceId.trim() ? kioskDeviceId.trim() : 'piano-browser';
  const clean = raw.toLowerCase().replace(/[^a-z0-9._-]/g, '-').replace(/^[^a-z0-9]+/, '').slice(0, 64);
  return clean || 'piano-browser';
}

/**
 * Whether an approver profile's Games are locked here. Only on the shared, open
 * kiosk: a browser with a kiosk identity (`?device=`, on every kiosk launch URL),
 * or one not signed in as that approver. An approver's own signed-in browser is not asked.
 * Until the approver list arrives (or when it cannot be read) a profile School does
 * not gate (`schoolLearner: false`) is treated as an approver: locked, not open.
 */
export function gamesLockedFor(user, { parents = null, kioskDeviceId = null, signedInUserId = null } = {}) {
  const id = user?.id;
  if (!id) return false;
  if (!kioskDeviceId && signedInUserId && signedInUserId === id) return false;
  if (Array.isArray(parents)) return parents.includes(id);
  return user.schoolLearner === false;
}

/** What one unlock opens for this user: an approver gets every area, anyone else the curfew. */
export function areasFor(subjectId, parents = []) {
  return Array.isArray(parents) && parents.includes(subjectId) ? ['games', 'curfew', 'karaoke'] : ['curfew'];
}

/** What to ask an approver for. A yes to recording is only that: it never lifts a child's curfew. */
export function areasToAsk(area, subjectId, parents = []) {
  return area === 'recorder' ? ['recorder'] : [...new Set([area, ...areasFor(subjectId, parents)])];
}

/** The live `granted` decision for this area, user and kiosk, or null. Degraded, expired or another kiosk's never counts. */
export function grantedArea(payload, { area, subjectId, deviceId, at = Date.now() }) {
  const periodId = `parent-unlock:${deviceId}`;
  return (payload?.items ?? []).find((item) => item?.capabilityId === AREA_CAPABILITY[area]
    && item?.subject?.id === subjectId
    && item?.period?.id === periodId
    && item.decision === 'granted'
    && item.degraded !== true
    && item.basisState === 'satisfied'
    && (item.validUntil == null || item.validUntil > at)) ?? null;
}

/** The status, and with `deviceId` this kiosk's open unlock and outstanding phone asks. */
export function fetchUnlockStatus({ deviceId = null } = {}) {
  return DaysideAPI(`api/v1/state-gates/parent-unlock${deviceId ? `?${new URLSearchParams({ deviceId })}` : ''}`);
}

/** `{ok, validUntil, areas}` or `{ok: false, reason: 'wrong'|'locked', lockedOutUntil?}`; throws on 4xx/5xx. */
export function submitUnlockCode({ subjectId, deviceId, areas, code }) {
  return DaysideAPI('api/v1/state-gates/parent-unlock', { subjectId, deviceId, areas, code }, 'POST');
}

export function renewUnlock({ deviceId }) {
  return DaysideAPI('api/v1/state-gates/parent-unlock/renew', { deviceId }, 'POST');
}

/** Locks everything open on this kiosk; names what the kiosk believes is open, for a server that restarted. */
export function lockUnlocks({ deviceId, subjectId = null, areas = null, reason }) {
  return DaysideAPI('api/v1/state-gates/parent-unlock/lock', { deviceId, subjectId, areas, reason }, 'POST');
}

/**
 * Ask an approver's own phone to unlock `areas` for the selected user.
 * `{ok: true, requestId, expiresAt}` or `{ok: false, reason}`.
 */
export function askUnlockPhone({ subjectId, deviceId, areas, approverId }) {
  return DaysideAPI('api/v1/state-gates/parent-unlock/phone', { subjectId, deviceId, areas, approverId }, 'POST');
}

/** `{state: pending|open|refused|expired, validUntil?}` for a request this kiosk made. */
export function pollUnlockPhone({ requestId, deviceId }) {
  const query = new URLSearchParams({ deviceId }).toString();
  return DaysideAPI(`api/v1/state-gates/parent-unlock/phone/${encodeURIComponent(requestId)}?${query}`);
}

/** Ask the gate: this area's decision for this user on this kiosk. */
export async function readAreaDecision({ area, subjectId, deviceId, at = Date.now() }) {
  const payload = await DaysideAPI(`api/v1/entitlements?${new URLSearchParams({
    capabilityId: AREA_CAPABILITY[area], subjectKind: 'learner', subjectId,
    periodKind: 'interval', periodId: `parent-unlock:${deviceId}`,
  })}`);
  return grantedArea(payload, { area, subjectId, deviceId, at });
}
