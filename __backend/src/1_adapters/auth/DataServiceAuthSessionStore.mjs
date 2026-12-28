import { randomUUID } from 'node:crypto';
import { IAuthSessionRepository } from '#apps/auth/ports/IAuthSessionRepository.mjs';
import { capBrowserSession, resolveBrowserSessionPolicy, sessionDeadline } from '#domains/access/services/BrowserSessionPolicy.mjs';
import { isAccessIdentifier } from '#domains/access/value-objects/Membership.mjs';
import { InfrastructureError } from '#system/utils/errors/index.mjs';

const PATH = 'state/auth-sessions';
const LEGACY_PATH = 'auth/sessions';
const validMoment = value => Number.isSafeInteger(value) && value >= 0;
const scoped = row => row.accountId != null || row.householdId != null;

function validRow(row) {
  if (!row || !isAccessIdentifier(row.id) || typeof row.username !== 'string' || !row.username
      || !Number.isFinite(Date.parse(row.createdAt)) || !Number.isFinite(Date.parse(row.lastSeenAt))) return false;
  if (!scoped(row)) return true;
  return isAccessIdentifier(row.accountId) && isAccessIdentifier(row.householdId)
    && validMoment(row.issuedAt) && validMoment(row.absoluteDeadline) && row.absoluteDeadline > row.issuedAt
    && validMoment(row.lastActivityAt) && row.lastActivityAt >= row.issuedAt
    && (row.idleLimitMs === null || (Number.isSafeInteger(row.idleLimitMs) && row.idleLimitMs > 0));
}

function inScope(row, scope) {
  if (scope === undefined) return !scoped(row);
  return isAccessIdentifier(scope?.householdId) && row.householdId === scope.householdId
    && (scope.accountId === undefined || (isAccessIdentifier(scope.accountId) && row.accountId === scope.accountId));
}

const unavailable = cause => new InfrastructureError('Session store unavailable', { code: 'store_unreadable', cause });

export class DataServiceAuthSessionStore extends IAuthSessionRepository {
  #data;
  #clock;
  #idFn;
  #logger;
  #policyFor;
  #deviceLost;
  #deviceOwner;
  #pairingHolds;

  /**
   * `deviceLost(deviceId)`: a session on a device the household marked lost has ended, however it was marked.
   * `deviceOwner(deviceId)`: a session a device opened lasts only while that person owns it.
   * `pairingHolds(pairing)`: one opened with a pairing ends with that pairing. All three are asked at every read,
   * so it does not matter who changed them, or in which process.
   */
  constructor({ dataService, deviceLost = () => false, deviceOwner = null, pairingHolds = () => false, clock = Date.now, idFn = randomUUID, logger = console, policyFor = resolveBrowserSessionPolicy }) {
    super();
    if (!dataService) throw new Error('DataServiceAuthSessionStore requires dataService');
    this.#data = dataService.system;
    this.#deviceLost = deviceLost;
    this.#deviceOwner = deviceOwner;
    this.#pairingHolds = pairingHolds;
    this.#clock = clock;
    this.#idFn = idFn;
    this.#logger = logger;
    this.#policyFor = policyFor === resolveBrowserSessionPolicy ? () => policyFor() : policyFor;
  }

  #all() {
    return this.#stored().filter(row => !row.deviceId || (!this.#lost(row.deviceId) && this.#owned(row)));
  }

  #owned(row) {
    try {
      return (!this.#deviceOwner || this.#deviceOwner(row.deviceId) === row.username)
        && (!row.pairing || this.#pairingHolds(row.pairing) === true);
    } catch { return false; }
  }

  // A mark that cannot be read ends the session: that device signs itself in again.
  #lost(deviceId) {
    try { return this.#deviceLost(deviceId); } catch { return true; }
  }

  #stored() {
    try {
      const entry = this.#data.readStrictEntry(PATH);
      if (!entry.found) {
        const legacy = this.#data.readStrictEntry(LEGACY_PATH);
        if (!legacy.found) return [];
        const legacyRows = legacy.value?.sessions;
        if (!Array.isArray(legacyRows) || !legacyRows.every(validRow)
            || new Set(legacyRows.map(row => row.id)).size !== legacyRows.length) {
          throw new Error('Invalid legacy session records');
        }
        return legacyRows;
      }
      const rows = entry.value?.sessions;
      if (!Array.isArray(rows) || !rows.every(validRow) || new Set(rows.map(row => row.id)).size !== rows.length) {
        throw new Error('Invalid session records');
      }
      return rows;
    } catch (error) {
      this.#logger.error?.('access.store.unreadable', { store: 'sessions' });
      throw unavailable(error);
    }
  }

  #save(sessions) {
    if (!this.#data.writeAtomic(PATH, { sessions })) throw unavailable();
  }

  create({ id = this.#idFn(), username, accountId, householdId, userAgent = null, ip = null, credentialRevision = null, membershipRevision, authMethod = 'password', factorRevision = null, deviceId = null, pairing = null, replaceSid = null }) {
    const now = Number(this.#clock());
    const at = new Date(now).toISOString();
    let row = {
      id, username, createdAt: at, lastSeenAt: at,
      userAgent: typeof userAgent === 'string' ? userAgent.slice(0, 180) : null,
      ip: typeof ip === 'string' ? ip.slice(0, 60) : null,
      ...(deviceId && { deviceId }), ...(deviceId && pairing && { pairing }),
    };
    if (accountId !== undefined || householdId !== undefined) {
      if (!isAccessIdentifier(accountId) || !isAccessIdentifier(householdId)) throw new Error('Invalid session scope');
      const policy = this.#policyFor(householdId);
      row = {
        ...row, accountId, householdId, credentialRevision, ...(membershipRevision === undefined ? {} : { membershipRevision }), authMethod, factorRevision, proofAt: now, issuedAt: now, lastActivityAt: now,
        absoluteDeadline: now + policy.absoluteLifetimeMs, idleLimitMs: policy.idleTimeoutMs,
      };
    }
    const sessions = this.#all();
    if (!validRow(row) || sessions.some(entry => entry.id === id)) throw new Error('Invalid new session');
    if (replaceSid !== null) {
      const previous = sessions.find(entry => entry.id === replaceSid && inScope(entry, { householdId, accountId }));
      if (!previous || previous.credentialRevision !== credentialRevision
          || (previous.membershipRevision !== undefined && previous.membershipRevision !== membershipRevision)) return null;
      const live = capBrowserSession(previous, this.#policyFor(householdId));
      if (now < live.issuedAt || now >= sessionDeadline(live)) return null;
      row = { ...live, id, authMethod, factorRevision, proofAt: now };
    }
    this.#save([...sessions.filter(entry => entry.id !== replaceSid), row]);
    this.#logger.info?.('auth.session.created', { id, householdId: householdId ?? null, accountId: accountId ?? null });
    return scoped(row) ? { ...row, expiresAt: sessionDeadline(row) } : { id };
  }

  resolve({ sid, accountId, householdId, now = Number(this.#clock()), activity = false }) {
    if (!isAccessIdentifier(sid) || !isAccessIdentifier(accountId) || !isAccessIdentifier(householdId) || !validMoment(now)) return null;
    const sessions = this.#all();
    const index = sessions.findIndex(row => row.id === sid && inScope(row, { accountId, householdId }));
    if (index < 0) return null;
    const before = sessions[index];
    const row = capBrowserSession(before, this.#policyFor(householdId));
    if (now < row.issuedAt || now >= sessionDeadline(row)) {
      this.#save(sessions.filter(entry => entry.id !== sid));
      this.#logger.info?.('auth.session.expired', { id: sid, accountId, householdId });
      return null;
    }
    if (activity && now > row.lastActivityAt) {
      row.lastActivityAt = now;
      row.lastSeenAt = new Date(now).toISOString();
    }
    if (row.lastActivityAt !== before.lastActivityAt || row.absoluteDeadline !== before.absoluteDeadline
      || row.idleLimitMs !== before.idleLimitMs) {
      sessions[index] = row;
      this.#save(sessions);
    }
    return { authMethod: 'password', factorRevision: null, ...row, expiresAt: sessionDeadline(row) };
  }

  capHousehold(householdId, policy) {
    if (!isAccessIdentifier(householdId)) throw new Error('Invalid session scope');
    const rows = this.#all();
    this.#save(rows.map(row => inScope(row, { householdId }) ? capBrowserSession(row, policy) : row));
  }

  isActive(id) {
    return Boolean(id && this.#all().some(row => row.id === id && !scoped(row)));
  }

  touch(id) {
    if (!id) return;
    const sessions = this.#all();
    const row = sessions.find(entry => entry.id === id && !scoped(entry));
    if (!row) return;
    const now = Number(this.#clock());
    if (now - Date.parse(row.lastSeenAt) < 60_000) return;
    row.lastSeenAt = new Date(now).toISOString();
    try { this.#save(sessions); } catch {
      this.#logger.warn?.('auth.session.touch_failed', { id });
    }
  }

  list(scope) {
    const now = Number(this.#clock());
    return this.#all().filter(row => inScope(row, scope) && (!scoped(row)
      || now < sessionDeadline(capBrowserSession(row, this.#policyFor(row.householdId)))))
      .map(({ id, username, createdAt, lastSeenAt, userAgent, ip, accountId, householdId }) => ({
        id, username, createdAt, lastSeenAt, userAgent, ip, ...(accountId ? { accountId, householdId } : {}),
      }))
      .sort((a, b) => b.lastSeenAt.localeCompare(a.lastSeenAt));
  }

  #remove(predicate) {
    const sessions = this.#all();
    const next = sessions.filter(row => !predicate(row));
    const removed = sessions.length - next.length;
    if (removed) this.#save(next);
    return removed;
  }

  revoke(selector) {
    const legacy = typeof selector === 'string';
    const sid = legacy ? selector : selector?.sid;
    if (!isAccessIdentifier(sid)) return false;
    const removed = this.#remove(row => row.id === sid && inScope(row, legacy ? undefined : selector));
    if (removed) this.#logger.info?.('auth.session.revoked', { id: sid, householdId: selector?.householdId ?? null });
    return removed > 0;
  }

  revokeAllExcept(keep) {
    const legacy = typeof keep === 'string' || keep == null;
    const sid = legacy ? keep : keep.sid;
    return { removed: this.#remove(row => row.id !== sid && inScope(row, legacy ? undefined : keep)) };
  }

  /** End every session a household device holds, whichever sign-in made it. */
  revokeDevice(deviceId) {
    // The stored rows: those of a lost device are already hidden from every other read.
    const sessions = this.#stored();
    const next = sessions.filter(row => !deviceId || row.deviceId !== deviceId);
    const removed = sessions.length - next.length;
    if (removed) this.#save(next);
    if (removed) this.#logger.info?.('auth.session.device_revoked', { deviceId, removed });
    return { removed };
  }

  revokeAccount(accountId) {
    if (!isAccessIdentifier(accountId)) throw new Error('Invalid session account');
    return { removed: this.#remove(row => row.accountId === accountId) };
  }
}

export default DataServiceAuthSessionStore;
