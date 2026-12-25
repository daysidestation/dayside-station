import { eligibleCredential } from '../../domain/services/ScopedTotp.mjs';
import {
  APPROVER_UNLOCK_AREAS, candidateSteps, emptyGateState, isLockedOut,
  isApproverCodeShape, isApproverPhoneKey, isApproverUnlockArea, isPresenceDeviceId, approverUnlockPeriod, recordAttempt,
} from "../../domain/index.mjs";
import { appError } from "../errors.mjs";

export const PARENT_UNLOCK_IDLE_MS = 5 * 60 * 1000;
export const PARENT_UNLOCK_MAX_MS = 60 * 60 * 1000;

const METHODS = Object.freeze({
  code: Object.freeze({ evidence: 'parent-code:totp' }),
  phone: Object.freeze({ evidence: 'parent-phone:biometric' }),
});
const REQUEST_ID = /^[A-Za-z0-9_.:-]{1,96}$/;
/** An approver's phone is asked about a different user or area at most this often (one pending ask is replaced, never stacked). */
export const PARENT_PHONE_SUPERSEDE_MS = 15_000;
const sameAreas = (a = [], b = []) => a.length === b.length && a.every((x) => b.includes(x));

/**
 * Approver-locked areas on a shared kiosk.
 *
 * An approver unlocks an area (`games`, `curfew`, `karaoke`, `recorder`; domain APPROVER_UNLOCK_AREAS) for
 * whoever is selected on one kiosk: claim `parent-unlock.<area> = true` for that
 * user on the kiosk's period (`parent-unlock:<deviceId>`), valid for `idleMs`.
 * The kiosk renews it while in use (never past `maxMs` from the unlock) and
 * locks it, every area at once, when the approver is done, after `idleMs` idle,
 * or when the selection changes. What an area opens is the household policy's
 * business (entitlements `piano.parent-games`, `piano.curfew-lift`,
 * `piano.parent-karaoke`). `games` and `karaoke` are
 * only for an approver's own profile; a child's games stay on schoolwork.
 *
 * Who proves it. The selected user may be a child, so the proof is about a
 * parent being at the kiosk, not about the selected profile:
 * - a personal credential identifies one user. Shared roles and cards with
 *   several assignees never identify an individual. Every user sharing a card
 *   must qualify, and the selected subject must be among them.
 *   The lockout ladder and serialized attempts are shared by the household.
 * - the phone names the approver: `askPhone` raises an approval that only the
 *   chosen approver (`approverId`) can decide, on their own phone (a device the
 *   device file says they own) with its unlock key: device trust's active,
 *   owner-confirmed biometric key that asks for the fingerprint on every use
 *   (domain isApproverPhoneKey). No setup step: such a phone works at once, and a
 *   revoked key stops it at once. Approvals hands the verified decision to
 *   `phoneApproved`, which checks the signing key is still that key. Each
 *   request is single use, expires with the approval (its own window, not the
 *   kiosk pad's), and is bound to the kiosk, the selected user and the areas
 *   asked. One outstanding ask per parent per kiosk: asking again refreshes it.
 *   A lockout asks every approver with such a phone by itself. The phone is never
 *   blocked by the code lockout, and its approval clears it.
 *
 * One unlock per kiosk at a time: a new one for another user locks the old.
 * A restart forgets open unlocks (renew then fails and the kiosk locks; the
 * claims run out on their own) and the lockout run. The secret never reaches
 * this class; the verifier answers which step a code matched.
 *
 * `phone` is `{raise({subjectId, deviceId, item}) -> {ok, requestId, expiresAt} |
 * {ok: false, code}, withdraw({requestId, deviceId}), devicesOwnedBy(userId) ->
 * device ids, keysOf(deviceId) -> device-trust key summaries}`; the approval's subject is
 * the approving parent and its item says who and what ("Unlock Games for Sam
 * on the piano").
 */
export class ApproverUnlocks {
  #verifier; #directory; #observe; #phone; #now; #idleMs; #maxMs; #logger;
  #resolveCodePolicy;
  #usedSteps = new Map();
  #gates = new Map();
  #unlocks = new Map();
  #requests = new Map();
  #revisions = new Map();
  #queue = new Map();

  constructor({
    verifier, resolveCodePolicy, directory, observe, now, idleMs = PARENT_UNLOCK_IDLE_MS, maxMs = PARENT_UNLOCK_MAX_MS,
    phone = null, logger = null,
  }) {
    if (!verifier || !directory || typeof observe !== 'function' || typeof now !== 'function') {
      throw new TypeError('ApproverUnlocks requires verifier, directory, observe and now');
    }
    if (phone && (typeof phone.devicesOwnedBy !== 'function' || typeof phone.keysOf !== 'function')) {
      throw new TypeError('The phone method requires devicesOwnedBy and keysOf');
    }
    this.#resolveCodePolicy = resolveCodePolicy;
    this.#verifier = verifier; this.#directory = directory; this.#observe = observe; this.#now = now;
    this.#phone = phone;
    this.#idleMs = idleMs; this.#maxMs = maxMs; this.#logger = logger;
  }

  #log(level, event, fields) {
    try { this.#logger?.[level]?.(`state-gates.parent-unlock.${event}`, fields); } catch { /* never let a log decide */ }
  }

  #serial(householdId, task) {
    const previous = this.#queue.get(householdId) ?? Promise.resolve();
    const run = previous.catch(() => {}).then(task);
    this.#queue.set(householdId, run.catch(() => {}));
    return run;
  }

  #revision(assertionId, nowMs) {
    const next = Math.max(Math.max(1, Math.trunc(nowMs)), (this.#revisions.get(assertionId) ?? 0) + 1);
    this.#revisions.set(assertionId, next);
    return next;
  }

  /** `observe(householdId, method, assertion)`: the method picks the publisher. */
  async #publish(householdId, { subjectId, deviceId, area, method, value, nowMs, validUntil = null }) {
    const assertionId = `${method}:${area}:${subjectId}:${deviceId}`;
    await this.#observe(householdId, method, {
      assertionId,
      claimTypeId: APPROVER_UNLOCK_AREAS[area].claimTypeId,
      subject: { kind: 'learner', id: subjectId },
      period: approverUnlockPeriod(deviceId),
      value: value === true,
      sourceRevision: this.#revision(assertionId, nowMs),
      observedAt: nowMs,
      validFrom: nowMs,
      ...(value === true && validUntil != null ? { validUntil } : {}),
      evidenceRef: value === true ? METHODS[method].evidence : `parent-${method}:locked`,
    });
  }

  async #parents(householdId) {
    try {
      return await this.#directory.parentIds(householdId);
    } catch (error) {
      this.#log('error', 'directory-failed', { householdId, error: error.message });
      throw appError('The admin list cannot be read', 'APPROVER_CODE_UNAVAILABLE', 503);
    }
  }

  /** The selected user and the areas asked, checked: a member, known areas, `games` only on an approver. */
  async #requireTarget(householdId, { subjectId, deviceId, areas }) {
    if (!isPresenceDeviceId(deviceId)) throw appError('deviceId is required', 'VALIDATION_ERROR', 400);
    if (typeof subjectId !== 'string' || !subjectId || subjectId.length > 128) throw appError('subjectId is required', 'VALIDATION_ERROR', 400);
    const list = Array.isArray(areas) ? [...new Set(areas)] : [];
    if (!list.length || !list.every(isApproverUnlockArea)) throw appError('areas must name locked areas', 'VALIDATION_ERROR', 400);
    let members;
    try { members = await this.#directory.memberIds(householdId); } catch (error) {
      this.#log('error', 'directory-failed', { householdId, error: error.message });
      throw appError('The household cannot be read', 'APPROVER_CODE_UNAVAILABLE', 503);
    }
    if (!members.includes(subjectId)) throw appError('Not a household member', 'NOT_A_MEMBER', 403);
    if (list.some((area) => APPROVER_UNLOCK_AREAS[area].parentsOnly)) {
      const parents = await this.#parents(householdId);
      if (!parents.includes(subjectId)) throw appError('Only an admin profile has this area', 'NOT_A_PARENT', 403);
    }
    return list;
  }

  /** Opens (or widens) the kiosk's unlock for the user, locking another user's first. */
  async #open(householdId, { subjectId, deviceId, areas, method, nowMs, actorId }) {
    const key = `${householdId}|${deviceId}`;
    const previous = this.#unlocks.get(key);
    if (previous && previous.subjectId !== subjectId) await this.#lockUnlock(householdId, deviceId, previous, nowMs);
    const live = previous && previous.subjectId === subjectId && previous.validUntil > nowMs;
    const validUntil = nowMs + this.#idleMs;
    const unlock = {
      subjectId,
      areas: new Set([...(live ? previous.areas : []), ...areas]),
      methods: new Set([...(live ? previous.methods : []), method]),
      // A fresh proof (code or phone) starts a new hour; renewing never does.
      openedAt: nowMs,
      validUntil,
    };
    try {
      for (const area of unlock.areas) {
        for (const m of unlock.methods) await this.#publish(householdId, { subjectId, deviceId, area, method: m, value: true, nowMs, validUntil });
      }
    } catch (error) {
      // Most often the household policy does not declare the area's claim yet.
      this.#log('error', 'publish-failed', { householdId, subjectId, deviceId, method, code: error.code ?? null, error: error.message });
      throw appError('The admin unlock is not available', 'APPROVER_CODE_UNAVAILABLE', 503);
    }
    this.#unlocks.set(key, unlock);
    this.#log('info', 'opened', { householdId, subjectId, deviceId, areas: [...unlock.areas], method, validUntil, ...(actorId ? { actorId } : {}) });
    return { ok: true, validUntil, areas: [...unlock.areas], capUntil: unlock.openedAt + this.#maxMs, capForMs: this.#maxMs };
  }

  /** Publishes false for every area of an unlock, under both methods (a method never used may refuse; that is fine). */
  async #lockUnlock(householdId, deviceId, { subjectId, areas, methods = new Set() }, nowMs) {
    let failure = null;
    for (const area of areas) {
      for (const method of Object.keys(METHODS)) {
        try {
          await this.#publish(householdId, { subjectId, deviceId, area, method, value: false, nowMs });
        } catch (error) {
          if (methods.has(method)) failure = error;
        }
      }
    }
    if (failure) throw failure;
  }

  async #codePolicy(householdId) {
    try {
      const policy = await this.#resolveCodePolicy(householdId);
      if (policy && await this.#verifier.isConfigured(householdId, policy.legacyRole,
        proof => eligibleCredential(proof, policy))) return policy;
    } catch { /* Configuration and directory errors must never expose credential data. */ }
    return null;
  }

  /**
   * What a kiosk needs, and the one truth it follows: who the approvers are,
   * whether the code can be checked, each approver's phone, the code lockout
   * (also as `lockedOutForMs`, so a kiosk with a drifting clock counts down
   * right), and with `deviceId` that kiosk's open unlock (a phone may have
   * approved it after the pad closed) and its outstanding phone asks.
   */
  async status(householdId, { deviceId = null } = {}) {
    const parents = await this.#parents(householdId);
    const configured = Boolean(await this.#codePolicy(householdId));
    const nowMs = this.#now();
    const gate = this.#gates.get(householdId) ?? emptyGateState();
    const locked = isLockedOut(gate, nowMs);
    const result = {
      parents: [...parents],
      configured,
      idleMs: this.#idleMs,
      lockedOutUntil: locked ? gate.lockedOutUntilMs : null,
      lockedOutForMs: locked ? gate.lockedOutUntilMs - nowMs : 0,
      phones: await this.#phoneStates(householdId, parents),
    };
    if (isPresenceDeviceId(deviceId)) {
      const key = `${householdId}|${deviceId}`;
      const open = this.#unlocks.get(key);
      result.unlock = open && open.validUntil > nowMs
        ? {
          subjectId: open.subjectId, areas: [...open.areas], validUntil: open.validUntil, validForMs: open.validUntil - nowMs,
          capUntil: open.openedAt + this.#maxMs, capForMs: open.openedAt + this.#maxMs - nowMs,
        }
        : null;
      result.asks = [...this.#requests.values()]
        .filter((r) => r.key === key && r.state === 'pending' && r.expiresAt > nowMs)
        .map((r) => ({ approverId: r.approverId, expiresAt: r.expiresAt, subjectId: r.subjectId, areas: [...r.areas] }));
    }
    return result;
  }

  /** Per parent: `ready` (their own phone has an unlock key) or `none`. Empty when not wired. */
  async #phoneStates(householdId, parents) {
    if (!this.#phone) return {};
    const states = {};
    for (const parentId of parents) {
      try {
        states[parentId] = (await this.#phoneKeys(parentId)).length ? 'ready' : 'none';
      } catch (error) {
        this.#log('warn', 'phone-state-failed', { householdId, parentId, error: error.message });
        states[parentId] = 'none';
      }
    }
    return states;
  }

  /**
   * The unlock keys of an approver's own phones: for each device the device file
   * says they own, device trust's keys that pass isApproverPhoneKey.
   */
  async #phoneKeys(parentId) {
    const found = [];
    for (const deviceId of (await this.#phone.devicesOwnedBy(parentId)) ?? []) {
      for (const key of (await this.#phone.keysOf(deviceId)) ?? []) {
        if (key?.deviceId === deviceId && isApproverPhoneKey(key)) found.push({ deviceId, keyId: key.keyId });
      }
    }
    return found;
  }

  /**
   * The household admin code, unlocking `areas` for the selected user on this
   * kiosk. `{ok: true, validUntil, areas}`, or `{ok: false, reason: 'wrong'|'locked',
   * lockedOutUntil?}`. Not set up or unreadable is a 503: the kiosk stays locked.
   */
  verify(householdId, { subjectId, deviceId, areas, code } = {}) {
    return this.#serial(householdId, async () => {
      const list = await this.#requireTarget(householdId, { subjectId, deviceId, areas });
      const checked = await this.#checkCode(householdId, { code, deviceId, subjectId, escape: false });
      if (!checked.ok) {
        // A lockout (not every wrong code) asks the approvers' phones.
        if (checked.lockedOutUntil) this.#notifyLater(householdId, { subjectId, deviceId, areas: list });
        return checked;
      }
      const { nowMs, actorId } = checked;
      return this.#open(householdId, { subjectId, deviceId, areas: list, method: 'code', nowMs, actorId });
    });
  }

  /** Consumes an approver credential for tablet exit without opening kiosk areas. */
  verifyEscape(householdId, { deviceId, code } = {}) {
    return this.#serial(householdId, async () => {
      if (!isPresenceDeviceId(deviceId)) return { ok: false, reason: 'invalid-device' };
      try {
        const checked = await this.#checkCode(householdId, { code, deviceId, subjectId: null, escape: true });
        if (checked.ok) return { ok: true };
        return checked;
      } catch (error) {
        if (error.code !== 'APPROVER_CODE_UNAVAILABLE') throw error;
        return { ok: false, reason: 'unavailable' };
      }
    });
  }

  // Called inside the household queue. Used steps and lockouts are process-local;
  // a server restart forgets them, including codes still in the drift window.
  async #checkCode(householdId, { code, deviceId, subjectId, escape }) {
    const nowMs = this.#now();
    const gate = this.#gates.get(householdId) ?? emptyGateState();
    if (isLockedOut(gate, nowMs)) {
      this.#log('warn', 'refused-locked', { householdId, subjectId, deviceId, lockedOutUntil: gate.lockedOutUntilMs });
      return { ok: false, reason: 'locked', lockedOutUntil: gate.lockedOutUntilMs, lockedOutForMs: gate.lockedOutUntilMs - nowMs };
    }
    const policy = await this.#codePolicy(householdId);
    if (escape && policy?.requiredRole !== 'parent') return { ok: false, reason: 'unavailable' };
    if (!policy) throw appError('The admin code is unavailable', 'APPROVER_CODE_UNAVAILABLE', 503);
    const steps = candidateSteps(nowMs);
    let proof = null;
    if (isApproverCodeShape(code)) {
      try {
        proof = await this.#verifier.verify(householdId, code, steps, policy.legacyRole);
      } catch {
        throw appError('The admin code is unavailable', 'APPROVER_CODE_UNAVAILABLE', 503);
      }
    }
    if (proof && !eligibleCredential(proof, policy, subjectId)) proof = null;
    const used = this.#usedSteps.get(householdId) ?? new Map();
    for (const [id, step] of used) if (step < steps.at(-1)) used.delete(id);
    const matchedStep = proof?.step ?? null;
    if (proof && matchedStep <= (used.get(proof.credentialId) ?? -Infinity)) {
      this.#log('info', 'code-reused', { householdId, subjectId, deviceId });
      return { ok: false, reason: 'used' };
    }
    const { result, state } = recordAttempt(gate, { matchedStep, nowMs });
    this.#gates.set(householdId, state);
    if (result !== 'open') {
      const lockedOutUntil = isLockedOut(state, nowMs) ? state.lockedOutUntilMs : null;
      this.#log('warn', 'wrong', { householdId, subjectId, deviceId, failures: state.failures, lockedOutUntil });
      return { ok: false, reason: 'wrong', ...(lockedOutUntil ? { lockedOutUntil, lockedOutForMs: lockedOutUntil - nowMs } : {}) };
    }
    used.set(proof.credentialId, matchedStep);
    this.#usedSteps.set(householdId, used);
    const actorId = proof.owner.type === 'user' ? proof.owner.id : undefined;
    return { ok: true, nowMs, actorId };
  }

  /** Keeps the kiosk's unlock alive while it is used; never past `maxMs` from when it opened. */
  renew(householdId, { deviceId } = {}) {
    return this.#serial(householdId, async () => {
      if (!isPresenceDeviceId(deviceId)) throw appError('deviceId is required', 'VALIDATION_ERROR', 400);
      const key = `${householdId}|${deviceId}`;
      const unlock = this.#unlocks.get(key);
      const nowMs = this.#now();
      const validUntil = unlock ? Math.min(nowMs + this.#idleMs, unlock.openedAt + this.#maxMs) : 0;
      if (!unlock || unlock.validUntil <= nowMs || validUntil <= nowMs) {
        this.#unlocks.delete(key);
        return { ok: false, reason: 'expired' };
      }
      for (const area of unlock.areas) {
        for (const method of unlock.methods) {
          await this.#publish(householdId, { subjectId: unlock.subjectId, deviceId, area, method, value: true, nowMs, validUntil });
        }
      }
      this.#unlocks.set(key, { ...unlock, validUntil });
      return { ok: true, validUntil, capUntil: unlock.openedAt + this.#maxMs, capForMs: unlock.openedAt + this.#maxMs - nowMs };
    });
  }

  /**
   * Locks everything open on the kiosk. `subjectId`/`areas` name what the kiosk
   * believes is open, so a lock after a restart still publishes `false`.
   */
  lock(householdId, { deviceId, subjectId = null, areas = null, reason = 'kiosk' } = {}) {
    return this.#serial(householdId, async () => {
      if (!isPresenceDeviceId(deviceId)) throw appError('deviceId is required', 'VALIDATION_ERROR', 400);
      const nowMs = this.#now();
      const key = `${householdId}|${deviceId}`;
      const known = this.#unlocks.get(key) ?? null;
      this.#unlocks.delete(key);
      for (const [requestId, request] of this.#requests) {
        if (request.key === key && request.state === 'pending') this.#requests.set(requestId, { ...request, state: 'refused' });
      }
      const targets = [];
      if (known) targets.push(known);
      const named = Array.isArray(areas) ? areas.filter(isApproverUnlockArea) : [];
      if (typeof subjectId === 'string' && subjectId && named.length && !(known && known.subjectId === subjectId)) {
        targets.push({ subjectId, areas: new Set(named), methods: new Set() });
      }
      for (const target of targets) await this.#lockUnlock(householdId, deviceId, target, nowMs);
      this.#log('info', 'locked', { householdId, deviceId, subjectId: known?.subjectId ?? subjectId, reason: String(reason).slice(0, 32) });
      return { ok: true };
    });
  }

  /**
   * Asks an approver's phone to unlock `areas` for the selected user.
   * `{ok: true, requestId, expiresAt}` or `{ok: false, reason}`: `no-phone`
   * (no phone of theirs has an unlock key), `just-asked`, `already-open`,
   * `limit`. A non-parent approver is a 403; not wired a 503.
   */
  askPhone(householdId, { subjectId, deviceId, areas = null, approverId } = {}) {
    return this.#serial(householdId, async () => {
      if (!isPresenceDeviceId(deviceId)) throw appError('deviceId is required', 'VALIDATION_ERROR', 400);
      const parents = await this.#parents(householdId);
      if (typeof approverId !== 'string' || !parents.includes(approverId)) throw appError('Not an admin', 'NOT_A_PARENT', 403);
      if (!this.#phone) throw appError('The phone method is not set up', 'PARENT_PHONE_UNAVAILABLE', 503);
      const nowMs = this.#now();
      const key = `${householdId}|${deviceId}`;
      const list = await this.#requireTarget(householdId, { subjectId, deviceId, areas });
      if (!(await this.#phoneKeys(approverId)).length) return { ok: false, reason: 'no-phone' };
      return this.#ask(householdId, { key, deviceId, approverId, subjectId, areas: list, nowMs });
    });
  }

  /**
   * One outstanding phone ask per parent per kiosk: while one is pending it is
   * refreshed (bound to the latest user and areas) instead of raising another,
   * so mashing keys cannot stack notifications on a phone. The approval keeps
   * its own window (the approvals type's `expires_after`) whether or not the
   * kiosk's pad is still open.
   */
  async #ask(householdId, { key, deviceId, approverId, subjectId, areas, nowMs }) {
    for (const [id, request] of this.#requests) if (request.expiresAt <= nowMs) this.#requests.delete(id);
    for (const [requestId, request] of this.#requests) {
      if (request.key !== key || request.approverId !== approverId || request.state !== 'pending') continue;
      // The same ask again is the same request: nothing new on the phone.
      if (request.subjectId === subjectId && sameAreas(request.areas, areas)) {
        return { ok: true, requestId, expiresAt: request.expiresAt, again: true };
      }
      // Never re-bound: a different user or area supersedes it with a new
      // request, at most every PARENT_PHONE_SUPERSEDE_MS so switching users
      // cannot spam a phone.
      if (nowMs - request.raisedAt < PARENT_PHONE_SUPERSEDE_MS) {
        return { ok: false, reason: 'just-asked', retryInMs: request.raisedAt + PARENT_PHONE_SUPERSEDE_MS - nowMs };
      }
      this.#requests.set(requestId, { ...request, state: 'superseded' });
      try {
        await this.#phone.withdraw?.({ requestId, deviceId });
      } catch (error) {
        this.#log('warn', 'phone-withdraw-failed', { householdId, requestId, error: error.message });
      }
      this.#log('info', 'phone-superseded', { householdId, approverId, deviceId, requestId });
    }
    let raised;
    try {
      raised = await this.#phone.raise({ subjectId: approverId, deviceId, item: await this.#cardItem(householdId, { deviceId, subjectId, areas }) });
    } catch (error) {
      this.#log('error', 'phone-raise-failed', { householdId, approverId, deviceId, error: error.message });
      throw appError('The phone cannot be asked', 'PARENT_PHONE_UNAVAILABLE', 503);
    }
    if (!raised?.ok) {
      const code = raised?.code ?? 'UNKNOWN';
      this.#log('warn', 'phone-raise-refused', { householdId, approverId, deviceId, code });
      if (code === 'ALREADY_OPEN') return { ok: false, reason: 'already-open' };
      if (code === 'LIMIT_REACHED') return { ok: false, reason: 'limit' };
      // This screen is not on the card type's requester list: say so. It is a permission, not a phone that cannot be reached.
      if (code === 'REQUESTER_NOT_ALLOWED' || code === 'SUBJECT_NOT_ALLOWED') return { ok: false, reason: 'not-allowed' };
      throw appError('The phone cannot be asked', 'PARENT_PHONE_UNAVAILABLE', 503);
    }
    this.#requests.set(raised.requestId, {
      key, householdId, deviceId, approverId, subjectId, areas,
      raisedAt: nowMs, expiresAt: raised.expiresAt, state: 'pending', validUntil: null,
    });
    this.#log('info', 'phone-asked', { householdId, subjectId, approverId, deviceId, requestId: raised.requestId });
    return { ok: true, requestId: raised.requestId, expiresAt: raised.expiresAt };
  }

  /** What the phone card says: who and what ("Unlock Games for Sam on the piano"). */
  async #cardItem(householdId, { deviceId, subjectId, areas }) {
    let name = subjectId;
    try { name = (await this.#directory.displayName?.(subjectId)) || subjectId; } catch { /* the id stands */ }
    const what = areas[0] === 'recorder' ? 'Allow recording the room' : areas[0] === 'karaoke' ? 'Open Karaoke' : areas.includes('games') ? 'Unlock Games' : 'Lift the curfew';
    return { contentId: `parent-unlock:${deviceId}:${subjectId}:${areas.join('+')}`, label: `${what} for ${name} on the piano` };
  }

  /**
   * A lockout (not each wrong code) asks every approver with an unlock phone, so a
   * parent can unlock from wherever they are. Queued after the attempt (the
   * kiosk's answer never waits on a phone) and never fails it. Rate-limited by
   * `#ask`: one outstanding ask per parent per kiosk.
   */
  #notifyLater(householdId, { subjectId, deviceId, areas }) {
    if (!this.#phone) return;
    this.#serial(householdId, async () => {
      const nowMs = this.#now();
      const key = `${householdId}|${deviceId}`;
      for (const approverId of await this.#parents(householdId)) {
        try {
          if (!(await this.#phoneKeys(approverId)).length) continue;
          await this.#ask(householdId, { key, deviceId, approverId, subjectId, areas, nowMs });
        } catch (error) {
          this.#log('warn', 'phone-notify-failed', { householdId, approverId, deviceId, error: error.message });
        }
      }
    }).catch(() => { /* logged above */ });
  }

  /**
   * Approvals' handoff: a verified decision on request `requestId`, whose
   * subject is the approving parent and requester the kiosk. Unlocks only for a
   * request this class raised, pending and in time, for that approver and kiosk,
   * decided by that approver, biometric, with their own phone's unlock key as it
   * stands now (a key revoked since the ask is refused). Used once.
   */
  phoneApproved(householdId, { requestId, subjectId, deviceId, approver } = {}) {
    return this.#serial(householdId, async () => {
      const nowMs = this.#now();
      const request = typeof requestId === 'string' && REQUEST_ID.test(requestId) ? this.#requests.get(requestId) : null;
      const refuse = (reason) => {
        if (request?.state === 'pending') this.#requests.set(requestId, { ...request, state: 'refused' });
        this.#log('warn', 'phone-refused', { householdId, requestId: request ? requestId : null, reason });
        return { ok: false, reason };
      };
      if (!request || request.householdId !== householdId) return refuse('unknown-request');
      if (request.state !== 'pending') return refuse('used');
      if (request.expiresAt <= nowMs) return refuse('expired');
      if (request.approverId !== subjectId || request.deviceId !== deviceId) return refuse('mismatch');
      if (approver?.userId !== request.approverId || approver?.biometric !== true) return refuse('not-the-parent');
      if (typeof approver.deviceId !== 'string' || typeof approver.keyId !== 'string') return refuse('no-proof');
      let keys;
      try {
        keys = await this.#phoneKeys(request.approverId);
      } catch {
        return refuse('keys-unavailable');
      }
      if (!keys.some((k) => k.deviceId === approver.deviceId && k.keyId === approver.keyId)) return refuse('not-their-phone');
      let opened;
      try {
        opened = await this.#open(householdId, { subjectId: request.subjectId, deviceId, areas: request.areas, method: 'phone', nowMs });
      } catch {
        return refuse('gate-unavailable');
      }
      this.#requests.set(requestId, { ...request, state: 'open', validUntil: opened.validUntil });
      // An approver proved themselves on their phone: the wrong codes before it no longer count.
      const gate = this.#gates.get(householdId);
      if (gate && (gate.failures || gate.lockedOutUntilMs)) {
        this.#gates.set(householdId, Object.freeze({ ...gate, failures: 0, lockedOutUntilMs: 0 }));
        this.#log('info', 'lockout-cleared', { householdId, requestId, approverId: request.approverId });
      }
      return { ok: true };
    });
  }

  /** The kiosk's poll: `{state: pending|open|refused|expired, validUntil?}`, only to the kiosk that asked. */
  phoneStatus(householdId, { requestId, deviceId } = {}) {
    const request = typeof requestId === 'string' ? this.#requests.get(requestId) : null;
    if (!request || request.householdId !== householdId || request.deviceId !== deviceId) {
      throw appError('No such request', 'NOT_FOUND', 404);
    }
    if (request.state === 'pending' && request.expiresAt <= this.#now()) return { state: 'expired' };
    return request.state === 'open' ? { state: 'open', validUntil: request.validUntil } : { state: request.state };
  }
}

export default ApproverUnlocks;
