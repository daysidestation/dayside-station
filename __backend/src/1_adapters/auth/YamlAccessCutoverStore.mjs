import { createHash } from 'node:crypto';
import { isAccessIdentifier } from '#domains/access/value-objects/Membership.mjs';
import { DomainInvariantError } from '#domains/core/errors/index.mjs';
import { InfrastructureError } from '#system/utils/errors/index.mjs';

const schema = 'household-access-cutover/v1';
const path = 'auth/access-cutover';

function valid(row, index) {
  return row && row.revision === index + 1 && isAccessIdentifier(row.surfaceId) && ['enforce', 'closed'].includes(row.mode)
    && /^[a-f0-9]{64}$/.test(row.sourceDigest) && Number.isSafeInteger(row.at) && row.at >= 0
    && Array.isArray(row.affected) && row.affected.every(isAccessIdentifier)
    && row.decisions && typeof row.decisions === 'object' && !Array.isArray(row.decisions)
    && Object.entries(row.decisions).every(([id, value]) => isAccessIdentifier(id) && isAccessIdentifier(value?.choice)
      && Number.isSafeInteger(value.revision) && value.revision >= 1);
}

export class YamlAccessCutoverStore {
  constructor({ dataService }) { this.data = dataService.household; }

  read(householdId) {
    if (!isAccessIdentifier(householdId)) throw new Error('Invalid cutover household');
    try {
      const entry = this.data.readStrictEntry(path, householdId);
      if (!entry.found) return { schema, householdId, revision: 0, history: [] };
      const value = entry.value;
      if (value?.schema !== schema || value.householdId !== householdId || !Array.isArray(value.history)
          || value.revision !== value.history.length || !value.history.every(valid)) throw new Error('Invalid cutover history');
      return value;
    } catch (cause) {
      throw new InfrastructureError('Access cutover store unavailable', { code: 'store_unreadable', cause });
    }
  }

  append(householdId, expectedRevision, change) {
    const before = this.read(householdId);
    if (before.revision !== expectedRevision) throw new DomainInvariantError('Access cutover changed', { code: 'stale_revision' });
    if (!valid(change, expectedRevision)) throw new Error('Invalid cutover record');
    const next = { ...before, revision: change.revision, history: [...before.history, change] };
    if (!this.data.writeAtomic(path, next, householdId)) {
      throw new InfrastructureError('Access cutover could not be saved', { code: 'store_unreadable' });
    }
  }
}

export function releaseRevision({ schema, build, baseline, candidate }) {
  return createHash('sha256').update(JSON.stringify([schema, build, baseline, candidate])).digest('hex');
}

export function readRelease(system, revision) {
  const entry = system.readStrictEntry('auth/iam-release');
  const snapshot = entry.value;
  if (!entry.found || snapshot?.revision !== revision || releaseRevision(snapshot) !== revision
      || Object.keys(snapshot).length !== 5) return null;
  return snapshot;
}
