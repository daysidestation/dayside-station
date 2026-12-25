import { isDeepStrictEqual } from 'node:util';
import { sha256Text } from '#system/utils/sha256.mjs';
import { ValidationError } from '#domains/core/errors/ValidationError.mjs';
import { AuthorizationError, ConflictError, NotFoundError, OperationUnavailableError } from '#apps/common/errors/SemanticErrors.mjs';
import {
  ServiceCredentialConflict, isCredentialIdentifier, isCredentialVersion, normalizeServiceCredential,
} from './ports/IServiceCredentialRepository.mjs';

export const SERVICE_CREDENTIAL_MANAGEMENT_ACTION = 'credential.manage';
const PREFIX = 'dlsc1';
const SECRET = /^[A-Za-z0-9_-]{43}$/;
const MAX_ROTATION_OVERLAP_MS = 5 * 60_000;
const MAX_BEARER_LENGTH = 324;
const STATION_SESSION_MS = 5 * 60_000;
// No 0, O, 1 or I: a person reads the code off a screen across the room.
const CODE_LETTERS = 'ABCDEFGHJKLMNPQRSTUVWXYZ23456789';

function parseCredential(credential) {
  if (typeof credential !== 'string' || credential.length > MAX_BEARER_LENGTH) return null;
  const fields = credential.split('~');
  const [prefix, householdId, credentialId, versionText, secret] = fields;
  if (fields.length !== 5 || prefix !== PREFIX || ![householdId, credentialId].every(isCredentialIdentifier)
      || !/^[1-9][0-9]{0,15}$/.test(versionText) || !SECRET.test(secret)) return null;
  const version = Number(versionText);
  return isCredentialVersion(version) ? { householdId, credentialId, version } : null;
}

function identity(record, version = record.version) {
  const { householdId, credentialId, kind, id, grants, owner, bindingRevision } = record;
  return Object.freeze({ householdId, credentialId, kind, id, version, grants, owner, bindingRevision });
}

function metadata(record) {
  return Object.freeze({
    ...identity(record), usages: record.usages, revoked: record.revoked,
    previousVersionExpiresAt: record.previous?.expiresAt ?? null,
  });
}

/** Match a current, exact enrollment and credential scope without exposing bearer material. */
export function workloadEnrollmentGrants(principal, enrollment, now) {
  if (!principal || !enrollment || principal.revoked || enrollment.enabled === false
      || !['kind', 'id', 'credentialId'].every(field => principal[field] === enrollment[field])
      || (enrollment.expiresAt !== undefined && (!Number.isFinite(enrollment.expiresAt) || enrollment.expiresAt <= now))
      || (principal.kind === 'device' && (!principal.owner || principal.owner.personId !== enrollment.ownerPersonId))) return [];
  const workloadBinding = sha256Text(JSON.stringify([principal.householdId, principal.kind, principal.id,
    principal.credentialId, principal.bindingRevision, principal.owner?.personId, principal.owner?.accountId]));
  return principal.grants.filter(grant => grant.effect === 'allow' && grant.scope === 'resource'
    && enrollment.grants?.some(row => (row.effect === undefined || row.effect === 'allow')
      && row.action === grant.action && row.scope === grant.scope && row.grantee?.id === principal.id
      && row.grantee.kind === principal.kind && row.resource?.type === grant.resource.type
      && row.resource?.id === grant.resource.id)).map(grant => ({ ...grant, workloadBinding }));
}

/** Lifecycle for unattended callers. Composition supplies the household management authorization boundary. */
export class ServiceCredentialRegistry {
  #repository;
  #secrets;
  #runManagementAuthorized;
  #resolveEnrollment;
  #resolveWorkloadEnrollment;
  #resolveMembership;
  #now;
  #logger;
  #audit;

  constructor({ repository, secrets, runManagementAuthorized, resolveEnrollment = null, resolveWorkloadEnrollment = resolveEnrollment, resolveMembership = null, now, logger = null, audit = null }) {
    if (typeof repository?.read !== 'function' || typeof repository.write !== 'function'
        || typeof secrets?.generate !== 'function' || typeof secrets.digest !== 'function'
        || typeof secrets.matches !== 'function' || typeof runManagementAuthorized !== 'function'
        || (resolveEnrollment !== null && typeof resolveEnrollment !== 'function')
        || (resolveWorkloadEnrollment !== null && typeof resolveWorkloadEnrollment !== 'function')
        || (resolveMembership !== null && typeof resolveMembership !== 'function') || typeof now !== 'function'
        || (audit !== null && typeof audit !== 'function')) {
      throw new TypeError('ServiceCredentialRegistry requires a repository, secret adapter, authorization boundary and clock');
    }
    this.#repository = repository;
    this.#secrets = secrets;
    this.#runManagementAuthorized = runManagementAuthorized;
    this.#resolveEnrollment = resolveEnrollment;
    this.#resolveWorkloadEnrollment = resolveWorkloadEnrollment;
    this.#resolveMembership = resolveMembership;
    this.#now = now;
    this.#logger = logger;
    this.#audit = audit;
  }

  #time() {
    const timestamp = this.#now();
    if (!Number.isSafeInteger(timestamp) || timestamp < 0) {
      throw new OperationUnavailableError('Credential clock is unavailable', { code: 'credential_clock_unavailable' });
    }
    return timestamp;
  }

  async #manage({ ctx, householdId, credentialId }, operation, effect, publication = null) {
    if (![householdId, credentialId].every(isCredentialIdentifier)) {
      throw new ValidationError('Invalid service credential identity', { code: 'invalid_service_credential' });
    }
    if (ctx?.householdId !== householdId) {
      throw new AuthorizationError('Credential management requires the active household', { code: 'forbidden' });
    }
    return this.#runManagementAuthorized({
      ctx, householdId, credentialId, operation, action: SERVICE_CREDENTIAL_MANAGEMENT_ACTION, publication,
    }, effect);
  }

  async #read(householdId, credentialId) {
    const record = await this.#repository.read(householdId, credentialId);
    if (record === null) return null;
    if (record?.householdId !== householdId || record?.credentialId !== credentialId) {
      throw new OperationUnavailableError('Credential storage returned a different identity', { code: 'store_unreadable' });
    }
    return record;
  }

  async #current(householdId, credentialId) {
    const record = await this.#read(householdId, credentialId);
    if (!record) throw new NotFoundError('Service credential', credentialId, { code: 'credential_not_found' });
    return record;
  }

  async #currentForChange(householdId, credentialId, expectedVersion) {
    if (!isCredentialVersion(expectedVersion)) {
      throw new ValidationError('Expected credential version must be a positive integer', { code: 'invalid_service_credential' });
    }
    const current = await this.#current(householdId, credentialId);
    if (current.version !== expectedVersion) throw new ServiceCredentialConflict(expectedVersion, current.version);
    if (current.revoked) throw new ConflictError('Service credential was revoked', { code: 'credential_revoked' });
    return current;
  }

  #newCredential(fields) {
    const secret = this.#secrets.generate();
    if (typeof secret !== 'string' || !SECRET.test(secret)) {
      throw new OperationUnavailableError('Credential generation is unavailable', { code: 'credential_generation_unavailable' });
    }
    const credential = [PREFIX, fields.householdId, fields.credentialId, fields.version, secret].join('~');
    const station = fields.usages?.includes('station') ? {
      claimExpiresAt: this.#time() + 300_000, stationKey: null,
    } : {};
    const record = normalizeServiceCredential({ ...fields, ...station, verifierDigest: this.#secrets.digest(credential) });
    return { credential, record };
  }

  #publish(ctx, operation, record, expectedVersion) {
    const { householdId, credentialId } = record;
    return this.#repository.write(record, expectedVersion, {
      beforeCommit: publish => this.#manage({ ctx, householdId, credentialId }, operation, publish, metadata(record)),
    });
  }

  #log(event, record, ctx) {
    const { householdId, kind, id, version } = record;
    const actorId = typeof ctx?.actor?.id === 'string' ? ctx.actor.id : null;
    const receipt = { householdId, kind, id, credentialId: record.credentialId, version, actorId, actorAccountId: actorId };
    try { this.#logger?.info?.(`access.credential.${event}`, receipt); }
    catch { /* A logger failure cannot change a committed credential result. */ }
    try { this.#audit?.(`access.credential.${event}`, receipt); } catch { /* Audit recording cannot undo a committed credential change. */ }
  }

  issue({ ctx, householdId, credentialId, kind, id, usages, grants }) {
    return this.#manage({ ctx, householdId, credentialId }, 'issue', async () => {
      if (await this.#read(householdId, credentialId)) {
        throw new ConflictError('Service credential already exists', { code: 'credential_already_exists' });
      }
      const enrollment = this.#resolveEnrollment
        ? await this.#resolveEnrollment(householdId, credentialId)
        : { kind, id, usages, grants };
      if (!enrollment) throw new NotFoundError('Service credential enrollment', credentialId, { code: 'credential_enrollment_not_found' });
      let owner = null;
      if (enrollment.ownerPersonId) {
        const membership = await this.#resolveMembership?.(householdId, enrollment.ownerPersonId);
        if (!membership?.active || !membership.accountId || membership.personId !== enrollment.ownerPersonId) {
          throw new ValidationError('Credential owner must be an active linked household member', { code: 'invalid_owner_binding' });
        }
        owner = { householdId, accountId: membership.accountId, personId: membership.personId };
      }
      const { credential, record } = this.#newCredential({
        ...enrollment, householdId, credentialId, version: 1, revoked: false, previous: null,
        owner, bindingRevision: owner ? 1 : 0,
      });
      await this.#publish(ctx, 'issue', record, null);
      this.#log('issued', record, ctx);
      return Object.freeze({ credential, metadata: metadata(record) });
    });
  }

  rotate({ ctx, householdId, credentialId, expectedVersion, overlapMs = 0 }) {
    return this.#manage({ ctx, householdId, credentialId }, 'rotate', async () => {
      const current = await this.#currentForChange(householdId, credentialId, expectedVersion);
      if (!Number.isSafeInteger(overlapMs) || overlapMs < 0 || overlapMs > MAX_ROTATION_OVERLAP_MS
          || (overlapMs > 0 && current.kind !== 'service')) {
        throw new ValidationError('Credential rotation overlap is invalid', { code: 'invalid_credential_overlap' });
      }
      const previous = overlapMs > 0 ? {
        version: current.version, verifierDigest: current.verifierDigest, expiresAt: this.#time() + overlapMs,
      } : null;
      const { credential, record } = this.#newCredential({ ...current, version: current.version + 1, previous });
      await this.#publish(ctx, 'rotate', record, expectedVersion);
      this.#log('rotated', record, ctx);
      return Object.freeze({ credential, metadata: metadata(record) });
    });
  }

  revoke({ ctx, householdId, credentialId, expectedVersion }) {
    return this.#manage({ ctx, householdId, credentialId }, 'revoke', async () => {
      const current = await this.#currentForChange(householdId, credentialId, expectedVersion);
      const record = normalizeServiceCredential({
        ...current, version: current.version + 1, revoked: true, verifierDigest: null, previous: null,
      });
      await this.#publish(ctx, 'revoke', record, expectedVersion);
      this.#log('revoked', record, ctx);
      return metadata(record);
    });
  }

  metadata({ ctx, householdId, credentialId }) {
    return this.#manage({ ctx, householdId, credentialId }, 'metadata', async () =>
      metadata(await this.#current(householdId, credentialId)));
  }

  bindOwner({ ctx, householdId, credentialId, expectedVersion, expectedBindingRevision, personId }) {
    return this.#manage({ ctx, householdId, credentialId }, 'bind-owner', async () => {
      const current = await this.#currentForChange(householdId, credentialId, expectedVersion);
      if (!Number.isSafeInteger(expectedBindingRevision) || expectedBindingRevision < 0) {
        throw new ValidationError('Expected owner binding revision must be a nonnegative integer', { code: 'invalid_owner_binding' });
      }
      if (current.bindingRevision !== expectedBindingRevision) {
        throw new ServiceCredentialConflict(expectedBindingRevision, current.bindingRevision);
      }
      if (current.kind !== 'device' || !current.usages.some(usage => ['phone-inbox', 'journalist.voice'].includes(usage))) {
        throw new ValidationError('Owner binding requires an enrolled phone credential', { code: 'invalid_owner_binding' });
      }
      const membership = await this.#resolveMembership?.(householdId, personId);
      if (!membership?.active || !membership.accountId || membership.personId !== personId) {
        throw new ValidationError('Owner must be an active linked household member', { code: 'invalid_owner_binding' });
      }
      const owner = { householdId, accountId: membership.accountId, personId: membership.personId };
      if (current.owner?.accountId === owner.accountId && current.owner?.personId === owner.personId) {
        return Object.freeze({ credential: null, metadata: metadata(current) });
      }
      // A previous holder must never inherit the next owner's access. Advancing
      // the version also serializes binding changes against rotation and revoke.
      const { record, credential } = this.#newCredential({
        ...current, owner, version: current.version + 1, previous: null, bindingRevision: current.bindingRevision + 1,
      });
      await this.#publish(ctx, 'bind-owner', record, expectedVersion);
      this.#log('owner-bound', record, ctx);
      return Object.freeze({ credential, metadata: metadata(record) });
    });
  }

  async #currentIdentity(record, version = record.version) {
    if (record.owner) {
      const membership = await this.#resolveMembership?.(record.householdId, record.owner.personId);
      if (!membership?.active || membership.personId !== record.owner.personId || membership.accountId !== record.owner.accountId) return null;
    }
    return identity(record, version);
  }

  async redeemStation({ householdId, claim, publicKey }) {
    const parsed = parseCredential(claim);
    if (!parsed || parsed.householdId !== householdId || !this.#secrets.validStationKey(publicKey)) return null;
    const current = await this.#read(householdId, parsed.credentialId);
    if (!current?.claimExpiresAt || current.revoked || this.#time() >= current.claimExpiresAt
        || parsed.version !== current.version || !this.#secrets.matches(claim, current.verifierDigest)) return null;
    const next = normalizeServiceCredential({
      ...current, version: current.version + 1, verifierDigest: this.#secrets.digest(publicKey),
      stationKey: publicKey, claimExpiresAt: null, pairing: { at: this.#time(), how: 'claim' },
    });
    try {
      await this.#repository.write(next, current.version, {
        beforeCommit: publish => {
          if (this.#time() >= current.claimExpiresAt) throw new ServiceCredentialConflict(current.version, current.version);
          return publish();
        },
      });
    } catch (error) {
      if (error instanceof ServiceCredentialConflict) return null;
      throw error;
    }
    this.#log('paired', next);
    return { householdId, credentialId: next.credentialId, id: next.id, version: next.version };
  }

  // A screen shows a short code while an administrator approves it. The key it
  // sent is public, so asking again with the same key reveals nothing secret.
  #pairings = new Map();

  #pairing(householdId, matches) {
    const now = this.#time();
    for (const [key, row] of this.#pairings) if (row.expiresAt <= now) this.#pairings.delete(key);
    return [...this.#pairings.values()].find(row => row.householdId === householdId && matches(row)) ?? null;
  }

  /** The screen's half: a code to show, then the credential it was given. */
  async requestPairing({ householdId, publicKey }) {
    if (!isCredentialIdentifier(householdId) || !this.#secrets.validStationKey(publicKey)) return null;
    const known = this.#pairing(householdId, row => row.publicKey === publicKey);
    if (known?.paired) return { paired: known.paired };
    if (known) return { code: known.code, expiresAt: known.expiresAt };
    const digest = this.#secrets.digest(this.#secrets.generate());
    const code = Array.from({ length: 8 }, (_, i) => CODE_LETTERS[parseInt(digest.slice(i * 2, i * 2 + 2), 16) % 32]).join('');
    if (this.#pairing(householdId, row => row.code === code)) return null;
    if (this.#pairings.size >= 64) this.#pairings.delete(this.#pairings.keys().next().value);
    const expiresAt = this.#time() + 600_000;
    this.#pairings.set(publicKey, { householdId, publicKey, code, expiresAt, paired: null });
    this.#note('info', 'code_shown', { expiresAt });
    return { code, expiresAt };
  }

  /** A revoked record is final, so a screen paired again takes the next name. */
  async #stationRecord(householdId, id) {
    for (let turn = 1; turn <= 100; turn += 1) {
      const credentialId = 'screen.' + id + (turn > 1 ? '.' + turn : '');
      const record = await this.#read(householdId, credentialId);
      if (!record?.revoked) return { credentialId, record };
    }
    throw new ConflictError('This screen was paired too many times', { code: 'credential_revoked' });
  }

  /** The administrator's half. A screen that was already paired under this name loses access. */
  pairStation({ ctx, householdId, id, grants, code }) {
    return this.#manage({ ctx, householdId, credentialId: 'screen.' + id }, 'pair', async () => {
      const wanted = typeof code === 'string' ? code.toUpperCase().replace(/[^A-Z0-9]/g, '') : '';
      const pending = this.#pairing(householdId, row => row.code === wanted && !row.paired);
      if (!pending) throw new NotFoundError('Pairing code', null, { code: 'pairing_code_not_found' });
      const next = await this.#admitStation({ ctx, householdId, id, grants, publicKey: pending.publicKey, how: 'code' });
      pending.paired = Object.freeze({ householdId, credentialId: next.credentialId, id, version: next.version });
      return metadata(next);
    });
  }

  /**
   * For an installer that already runs the screen and has read its public key there.
   * With no `grants` a screen keeps what it had, so one that was wiped comes back as it was.
   */
  enrollStation({ ctx, householdId, id, grants = null, publicKey }) {
    return this.#manage({ ctx, householdId, credentialId: 'screen.' + id }, 'pair', async () => {
      if (!this.#secrets.validStationKey(publicKey)) throw new ValidationError('Not a screen key', { code: 'invalid_station_key' });
      return metadata(await this.#admitStation({ ctx, householdId, id, grants, publicKey, how: 'installer' }));
    });
  }

  async #admitStation({ ctx, householdId, id, grants, publicKey, how }) {
    const { credentialId, record: current } = await this.#stationRecord(householdId, id);
    const held = grants ?? current?.grants;
    if (!held) throw new ValidationError('Choose what this screen may show', { code: 'areas_required' });
    // The same screen asking again changes nothing, and keeps its session.
    if (current?.stationKey === publicKey && isDeepStrictEqual(held, current.grants)) return current;
    const next = normalizeServiceCredential({
      householdId, credentialId, kind: 'device', id, usages: ['station'], grants: held, owner: null, bindingRevision: 0,
      version: (current?.version ?? 0) + 1, revoked: false, previous: null,
      verifierDigest: this.#secrets.digest(publicKey), stationKey: publicKey, claimExpiresAt: null,
      pairing: { at: this.#time(), how },
    });
    await this.#publish(ctx, 'pair', next, current?.version ?? null);
    this.#log('paired', next, ctx);
    return next;
  }

  /** Change what a paired screen may show. It keeps its key and gets a new session by itself. */
  changeStation({ ctx, householdId, id, grants, expectedVersion }) {
    return this.#manage({ ctx, householdId, credentialId: 'screen.' + id }, 'change-station', async () => {
      const { credentialId } = await this.#stationRecord(householdId, id);
      const current = await this.#currentForChange(householdId, credentialId, expectedVersion);
      const next = normalizeServiceCredential({ ...current, grants, version: current.version + 1 });
      await this.#publish(ctx, 'change-station', next, expectedVersion);
      this.#log('changed', next, ctx);
      return metadata(next);
    });
  }

  /** Which of these screens are paired. Holds no secret. */
  async stations({ householdId, ids }) {
    return Promise.all(ids.map(async id => {
      const { record } = await this.#stationRecord(householdId, id);
      if (!record?.stationKey) return { id };
      return { id, credentialId: record.credentialId, version: record.version, grants: record.grants,
        pairing: record.pairing ?? null, keyFingerprint: this.#secrets.digest(record.stationKey).slice(0, 16),
        signedIn: this.#signedIn.get(record.stationKey) ?? null };
    }));
  }

  // The last sign-in of each key since this process started: a screen renews every minute
  // or two, too often to write down.
  #signedIn = new Map();

  #note(level, event, data) {
    try { this.#logger?.[level]?.(`access.station.${event}`, data); } catch { /* Logging cannot change an answer. */ }
  }

  // Each refusal is logged once: a removed screen asks again every minute. Anyone can
  // send a made-up name, so the list is short and nothing is logged once it is full.
  #refused = new Set();

  #refuse(credentialId, reason) {
    const key = credentialId + ' ' + reason;
    if (!this.#refused.has(key) && this.#refused.size < 200) {
      this.#refused.add(key);
      this.#note('warn', 'refused', { credentialId, reason });
    }
    return null;
  }

  // A challenge is used once and ends with this process. A session carries its own seal,
  // so a restart does not sign every screen out until its next renewal. It still ends
  // after five minutes, and at once when the pairing changes or is revoked.
  #challenges = new Map();

  #remember(cache, key, value) {
    if (cache.size >= 4096) cache.delete(cache.keys().next().value);
    cache.set(key, value);
  }

  async stationChallenge({ householdId, credentialId }) {
    if (![householdId, credentialId].every(isCredentialIdentifier)) return null;
    const record = await this.#read(householdId, credentialId);
    if (!record?.stationKey || record.revoked) return this.#refuse(credentialId, record?.revoked ? 'removed' : 'unknown');
    const expiresAt = this.#time() + 60_000;
    const challenge = ['dayside.station.session.v1', householdId, credentialId, record.version,
      expiresAt, this.#secrets.generate()].join('~');
    this.#remember(this.#challenges, challenge, { householdId, credentialId, version: record.version, expiresAt });
    return { challenge, expiresAt };
  }

  /** `keeper`: what kind of screen software signed, so an administrator can see where its key is kept. */
  async stationSession({ householdId, challenge, signature, keeper = null }) {
    const pending = this.#challenges.get(challenge);
    if (!pending || pending.householdId !== householdId) return null;
    this.#challenges.delete(challenge);
    const { credentialId, version } = pending;
    const record = await this.#read(householdId, credentialId);
    if (!record?.stationKey || record.revoked || record.version !== version || pending.expiresAt <= this.#time()
        || !this.#secrets.verifyStationProof(record.stationKey, challenge, signature)) return this.#refuse(credentialId, 'proof');
    if (!this.#signedIn.has(record.stationKey)) {
      this.#note('info', 'signed_in', { id: record.id, credentialId, version, keeper, how: record.pairing?.how ?? null });
      for (const reason of ['removed', 'unknown', 'proof']) this.#refused.delete(credentialId + ' ' + reason);
    }
    this.#remember(this.#signedIn, record.stationKey, { at: this.#time(), keeper });
    const expiresAt = this.#time() + STATION_SESSION_MS;
    const body = Buffer.from(JSON.stringify([householdId, credentialId, version, expiresAt])).toString('base64url');
    return { credential: `dss1~${body}${this.#secrets.seal(body)}`, expiresAt };
  }

  async verifyStation(credential, householdId) {
    const [, body, seal] = (typeof credential === 'string' && credential.length <= 1024
      && /^dss1~([A-Za-z0-9_-]+)([A-Za-z0-9_-]{43})$/.exec(credential)) || [];
    if (!body || !this.#secrets.sealed(body, seal)) return null;
    const [household, credentialId, version, expiresAt] = JSON.parse(Buffer.from(body, 'base64url').toString());
    const now = this.#time();
    // The upper bound covers a clock that was set back.
    if (household !== householdId || expiresAt <= now || expiresAt > now + STATION_SESSION_MS) return null;
    const record = await this.#read(householdId, credentialId);
    return record?.stationKey && !record.revoked && record.version === version ? identity(record) : null;
  }

  async verifyWorkload({ credential, operation, target }) {
    if (![operation, target?.householdId, target?.type, target?.id].every(isCredentialIdentifier)) return null;
    const claims = parseCredential(credential);
    let principal;
    if (claims) {
      if (claims.householdId !== target.householdId) return null;
      const record = await this.#read(claims.householdId, claims.credentialId);
      if (!record || record.revoked || record.usages.includes('station')) return null;
      principal = await this.#verifyBearer(record, credential, claims.version);
      if (principal?.kind === 'device' && !principal.owner) return null;
    } else {
      principal = await this.verifyStation(credential, target.householdId);
    }
    const grants = principal?.grants.filter(g => g.scope === 'resource' && g.action === operation
      && g.resource.type === target.type && g.resource.id === target.id);
    if (!grants?.length) return null;
    // Reviewed role assignments require current enrollment evidence as well.
    let enrolled = [];
    try {
      const enrollment = await this.#resolveWorkloadEnrollment?.(principal.householdId, principal.credentialId);
      enrolled = workloadEnrollmentGrants({ ...principal, grants }, enrollment, this.#time());
    } catch {
      // An unreadable enrollment provides no evidence for a reviewed assignment.
    }
    return { ...principal, principalId: principal.id, grants: grants.map(grant =>
      enrolled.find(row => row.id === grant.id) ?? grant) };
  }

  async verify({ credential, usage, originHouseholdId = null } = {}) {
    const claims = parseCredential(credential);
    if (!claims || usage === 'station' || !isCredentialIdentifier(usage)
        || (originHouseholdId !== null && originHouseholdId !== claims.householdId)) return null;
    const { householdId, credentialId, version } = claims;
    const record = await this.#read(householdId, credentialId);
    if (!record || record.revoked || !record.usages.includes(usage)) return null;
    return this.#verifyBearer(record, credential, version);
  }

  #verifyBearer(record, credential, version) {
    if (version === record.version && this.#secrets.matches(credential, record.verifierDigest)) {
      return this.#currentIdentity(record);
    }
    const previous = record.previous;
    return previous?.version === version && this.#time() < previous.expiresAt
      && this.#secrets.matches(credential, previous.verifierDigest) ? this.#currentIdentity(record, version) : null;
  }

  /** Recheck previously authenticated version claims before delayed work or delivery. */
  async verifyVersion({ householdId, credentialId, version, usage } = {}) {
    if (usage === 'station' || ![householdId, credentialId, usage].every(isCredentialIdentifier) || !isCredentialVersion(version)) return null;
    const record = await this.#read(householdId, credentialId);
    return record && !record.revoked && record.version === version && record.usages.includes(usage)
      ? this.#currentIdentity(record) : null;
  }
}
