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
