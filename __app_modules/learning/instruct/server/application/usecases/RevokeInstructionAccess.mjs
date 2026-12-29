import { ApplicationError } from '#apps/common/errors/ApplicationError.mjs';
import { mayAccess } from '../access.mjs';
import { validRelationships } from '../../domain/InstructionScope.mjs';

const refuse = () => { throw new ApplicationError('Access denied', { code: 'instruct_denied' }); };

export class RevokeInstructionAccess {
  constructor(deps) { Object.assign(this, deps); }

  async revokeInstructionAccess({ identity, householdId }, grantId) {
    const permit = () => mayAccess(this.iam, identity, ['instruct.relationships.read', 'instruct.revoke.write', 'grants.change'],
      { householdId, now: this.clock() });
    if (householdId !== this.householdId || !await permit()) refuse();
    const { revision, grants } = await this.relationships.read();
    const grant = grants.find(row => row.id === grantId && row.householdId === householdId && row.effect === 'allow');
    if (!grant || !await permit()) refuse();
    const revokedAt = grant.revokedAt ?? this.clock();
    if (grant.revokedAt === undefined) {
      const next = validRelationships({ revision: revision + 1, grants: grants.map(row =>
        row === grant ? { ...grant, revokedAt } : row) });
      // The store calls the fence immediately after replacement, before unlocking.
      const written = await this.relationships.compareAndSwap(revision, next, () => {
        this.sessions.invalidate(grant);
        this.logger?.info?.('instruct.access.revoked', { actorId: identity.actor.id, grantId,
          participantId: grant.participantId, accountId: grant.accountId });
      }, permit);
      if (written === 'denied') refuse();
      if (written === false) {
        const latest = (await this.relationships.read()).grants.find(row => row.id === grantId && row.householdId === householdId);
        if (latest?.revokedAt !== undefined && await permit()) return { grantId, revokedAt: latest.revokedAt };
        throw new ApplicationError('Access changed. Reload the relationship.', { code: 'stale_revision' });
      }
    }
    return { grantId, revokedAt };
  }
}
