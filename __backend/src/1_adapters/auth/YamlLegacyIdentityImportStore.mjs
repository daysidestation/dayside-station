import { DatabaseSync } from 'node:sqlite';
import { join } from 'node:path';
import { deleteFileStrict, ensureDir } from '#system/utils/FileIO.mjs';
import { createHash } from 'node:crypto';
import { ILegacyIdentityImportStore } from '#apps/auth/ports/ILegacyIdentityImportStore.mjs';
import { isAccessIdentifier } from '#domains/access/value-objects/Membership.mjs';
import { InfrastructureError } from '#system/utils/errors/index.mjs';

const path = 'auth/identity-import-v1';
const sha256 = /^[0-9a-f]{64}$/;

function ordered(value) {
  if (Array.isArray(value)) return value.map(ordered);
  if (value && typeof value === 'object') {
    return Object.fromEntries(Object.keys(value).sort().map(key => [key, ordered(value[key])]));
  }
  return value;
}

export class YamlLegacyIdentityImportStore extends ILegacyIdentityImportStore {
  constructor({ dataService }) {
    super();
    this.data = dataService;
  }

  // SQLite holds the writer lock across processes and releases it on process exit.
  // No identity data is stored here. The YAML journal handles publication failures.
  withPublicationLock(publish) {
    const directory = this.data.system.resolveDir('auth');
    ensureDir(directory);
    const lock = new DatabaseSync(join(directory, 'identity-import-lock.sqlite'));
    try {
      try {
        lock.exec('BEGIN IMMEDIATE');
      } catch (cause) {
        if (cause.errcode !== 5) throw cause; // SQLITE_BUSY
        throw new InfrastructureError('Identity import in progress', { code: 'identity_import_busy', cause });
      }
      return publish();
    } finally {
      lock.close();
    }
  }

  read() {
    try {
      const entry = this.data.system.readStrictEntry(path);
      if (!entry.found) return null;
      const saved = entry.value;
      if (!sha256.test(saved?.digest ?? '') || !Array.isArray(saved.applied) || !saved.applied.every(isAccessIdentifier)) {
        throw new Error('Invalid import progress');
      }
      return saved;
    } catch (cause) {
      throw new InfrastructureError('Identity import progress unavailable', { code: 'store_unreadable', cause });
    }
  }

  write(progress) {
    if (!this.data.system.writeAtomic(path, progress)) {
      throw new InfrastructureError('Identity import progress could not be saved', { code: 'store_unreadable' });
    }
  }

  // Only remove files this attempt created, and never overwrite a subsequent edit.
  rollback({ rosters, credentials, before, progress }) {
    const remove = (scope, key, expected, id) => {
      const entry = scope.readStrictEntry(key, id);
      if (!entry.found) return;
      if (this.digest(entry.value) !== this.digest(expected)) throw new Error('Import rollback target changed');
      deleteFileStrict(scope.resolvePath(key, id), { durable: true });
    };
    if (!rosters.every(row => isAccessIdentifier(row.householdId))
        || !credentials.every(row => isAccessIdentifier(row.accountId))) throw new Error('Invalid rollback scope');
    if (this.digest(this.read()) !== this.digest(progress)) throw new Error('Import progress changed');
    for (const roster of rosters) remove(this.data.household, 'auth/memberships', roster, roster.householdId);
    for (const account of credentials) remove(this.data.system, `auth/accounts/${account.accountId}.yml`, account);
    if (before) this.write(before);
    else remove(this.data.system, path, progress);
  }

  backup(householdId, before) {
    if (!isAccessIdentifier(householdId) || !sha256.test(before.digest)) throw new Error('Invalid import backup scope');
    const backup = `auth/_backups/memberships-before-${before.digest}.yml`;
    const previous = this.data.household.readStrictEntry(backup, householdId);
    if (previous.found && this.digest(previous.value) === this.digest(before)) return;
    if (previous.found || !this.data.household.writeAtomic(backup, before, householdId)) {
      throw new InfrastructureError('Identity import backup unavailable', { code: 'store_unreadable' });
    }
  }

  digest(document) {
    return createHash('sha256').update(JSON.stringify(ordered(document))).digest('hex');
  }
}
