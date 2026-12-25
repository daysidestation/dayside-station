import path from 'node:path';
import { createHmac, createPublicKey, randomBytes, timingSafeEqual, verify } from 'node:crypto';
import { acquireExclusiveFileLock } from '#system/utils/exclusiveFileLock.mjs';
import { ensureDir, readYamlFromPath, saveYamlToPathAtomic } from '#system/utils/FileIO.mjs';
import { InfrastructureError } from '#system/utils/errors/InfrastructureError.mjs';
import { sha256Text } from '#system/utils/sha256.mjs';
import { ValidationError } from '#domains/core/errors/ValidationError.mjs';
import {
  IServiceCredentialRepository, IServiceCredentialSecrets, ServiceCredentialConflict,
  isCredentialIdentifier, isCredentialVersion, normalizeServiceCredential,
} from '#apps/auth/ports/IServiceCredentialRepository.mjs';

const SCHEMA = 'service-credential/v1';
const LOCK_TIMEOUT_MS = 5000;
const LOCK_RETRY_MS = 25;

function storeError(code, householdId) {
  return new InfrastructureError('Household credential store is unavailable', { code, householdId });
}

/** Strict per-credential records with atomic publication and compare-and-swap on a single writer host. */
export class YamlServiceCredentialStore extends IServiceCredentialRepository {
  #household;
  #householdIds;
  #logger;

  constructor({ dataService, householdIds, logger = null }) {
    super();
    const household = dataService?.household;
    if (typeof household?.resolvePath !== 'function' || typeof householdIds !== 'function') {
      throw new TypeError('Credential storage requires household path resolution and configured household IDs');
    }
    this.#household = household;
    this.#householdIds = householdIds;
    this.#logger = logger;
  }

  #path(householdId, credentialId) {
    if (![householdId, credentialId].every(isCredentialIdentifier)) {
      throw new ValidationError('Invalid service credential identity', { code: 'invalid_service_credential' });
    }
    try {
      const householdIds = this.#householdIds();
      if (!Array.isArray(householdIds)) throw new TypeError('Invalid household registry');
      if (!householdIds.includes(householdId)) return null;
      const key = sha256Text(credentialId);
      return this.#household.resolvePath(`auth/service-credentials/${key}.yml`, householdId);
    } catch {
      throw storeError('store_unavailable', householdId);
    }
  }

  #read(filePath, householdId, credentialId) {
    try {
      const value = readYamlFromPath(filePath);
      if (value?.schema !== SCHEMA || value.householdId !== householdId || value.credentialId !== credentialId) {
        throw new Error('Stored credential identity does not match its location');
      }
      return normalizeServiceCredential(value);
    } catch (error) {
      if (error?.code === 'ENOENT') return null;
      try {
        this.#logger?.error?.('access.store.unreadable', { householdId, adapter: 'service-credential', code: 'store_unreadable' });
      } catch { /* Preserve the storage error if logging fails. */ }
      throw storeError('store_unreadable', householdId);
    }
  }

  read(householdId, credentialId) {
    const filePath = this.#path(householdId, credentialId);
    return filePath === null ? null : this.#read(filePath, householdId, credentialId);
  }

  async #lock(filePath, householdId) {
    try { ensureDir(path.dirname(filePath), { mode: 0o700 }); }
    catch { throw storeError('store_unavailable', householdId); }

    const deadline = Date.now() + LOCK_TIMEOUT_MS;
    for (;;) {
      try { return await acquireExclusiveFileLock(`${filePath}.lock`); }
      catch (error) {
        if (error?.code !== 'FILE_LOCK_HELD' || Date.now() >= deadline) {
          throw storeError('store_unavailable', householdId);
        }
        await new Promise(resolve => setTimeout(resolve, LOCK_RETRY_MS));
      }
    }
  }

  async write(record, expectedVersion, { beforeCommit = null } = {}) {
    const next = normalizeServiceCredential(record);
    if ((expectedVersion !== null && !isCredentialVersion(expectedVersion))
        || next.version !== (expectedVersion ?? 0) + 1
        || (beforeCommit !== null && typeof beforeCommit !== 'function')) {
      throw new ValidationError('Credential writes require the next version', { code: 'invalid_service_credential' });
    }
    const { householdId, credentialId } = next;
    const filePath = this.#path(householdId, credentialId);
    if (filePath === null) throw storeError('store_unavailable', householdId);
    const lock = await this.#lock(filePath, householdId);
    let lockCurrent = true;
    let published = false;
    lock.onLost(() => { lockCurrent = false; });
    try {
      const current = this.#read(filePath, householdId, credentialId);
      if ((current?.version ?? null) !== expectedVersion || current?.revoked) {
        throw new ServiceCredentialConflict(expectedVersion, current?.version ?? null);
      }

      const publish = () => {
        if (!lockCurrent || published || this.#path(householdId, credentialId) !== filePath) {
          throw storeError('store_unavailable', householdId);
        }
        try {
          saveYamlToPathAtomic(filePath, { schema: SCHEMA, ...next }, {
            durable: true, preserveMode: true, newFileMode: 0o600,
          });
        } catch {
          throw storeError('store_unavailable', householdId);
        }
        published = true;
        return next;
      };
      if (beforeCommit) await beforeCommit(publish);
      else publish();
      if (!published) throw storeError('store_unavailable', householdId);
      return next;
    } finally {
      lockCurrent = false;
      await lock.release();
    }
  }
}

/** Keeps generated material outside the persisted record and compares digests in constant time. */
export class NodeServiceCredentialSecrets extends IServiceCredentialSecrets {
  #sealKey;

  /** `sealWith` is a secret that outlives a restart. Without one, seals end with this process. */
  constructor({ sealWith = null } = {}) {
    super();
    // Its own key, so a seal can never pass for anything else signed with that secret.
    this.#sealKey = createHmac('sha256', sealWith || randomBytes(32)).update('dayside.station.session.v1').digest();
  }

  seal(text) { return createHmac('sha256', this.#sealKey).update(text).digest('base64url'); }

  sealed(text, seal) {
    const expected = Buffer.from(this.seal(text));
    const given = Buffer.from(String(seal));
    return given.length === expected.length && timingSafeEqual(given, expected);
  }

  validStationKey(value) {
    if (typeof value !== 'string' || value.length !== 124) return false;
    try {
      const key = createPublicKey({ key: Buffer.from(value, 'base64'), format: 'der', type: 'spki' });
      return key.asymmetricKeyType === 'ec' && key.asymmetricKeyDetails.namedCurve === 'prime256v1'
        && key.export({ type: 'spki', format: 'der' }).toString('base64') === value;
    } catch { return false; }
  }

  verifyStationProof(value, challenge, signature) {
    if (!this.validStationKey(value) || typeof signature !== 'string' || signature.length > 100) return false;
    try {
      return verify('sha256', Buffer.from(challenge), {
        key: Buffer.from(value, 'base64'), format: 'der', type: 'spki',
      }, Buffer.from(signature, 'base64'));
    } catch { return false; }
  }

  generate() { return randomBytes(32).toString('base64url'); }
  digest(credential) { return sha256Text(credential); }
  matches(credential, digest) {
    if (typeof digest !== 'string' || !/^[a-f0-9]{64}$/.test(digest)) return false;
    return timingSafeEqual(Buffer.from(digest, 'hex'), Buffer.from(this.digest(credential), 'hex'));
  }
}
