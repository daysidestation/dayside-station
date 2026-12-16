import { ApplicationError } from '#apps/common/errors/ApplicationError.mjs';
import { EntityNotFoundError } from '#domains/core/errors/index.mjs';
import { InfrastructureError } from '#system/utils/errors/index.mjs';
import { isAccessIdentifier } from '#domains/access/value-objects/Membership.mjs';

const lifetime = 48 * 3_600_000;
const eligible = member => member?.active && member.ageClass === 'adult' && isAccessIdentifier(member.accountId);
const invalid = () => new ApplicationError('Enrollment is unavailable', { code: 'invalid_invite' });
const refused = () => new ApplicationError('The account cannot be enrolled', { code: 'forbidden' });

export class AccountEnrollments {
  #serialized = Promise.resolve();

  constructor({ accounts, memberships, store, authentication, clock, id, operator = null, revokeAccountSessions = null }) {
    Object.assign(this, { accounts, memberships, store, authentication, clock, id, operator, revokeAccountSessions });
  }

  #run(operation) {
    const result = this.#serialized.then(operation);
    this.#serialized = result.catch(() => {});
    return result;
  }

  #member(householdId, accountId, personId) {
    const member = this.memberships.forAccount(householdId, accountId);
    if (!eligible(member) || member.personId !== personId || member.householdId !== householdId) throw refused();
    return member;
  }

  #mayInvite(householdId, invitedBy, member) {
    const actor = this.memberships.forAccount(householdId, invitedBy);
    return eligible(actor) && actor.householdId === householdId
      && actor.roles.some(role => role === 'owner' || role === 'admin')
      && (!member.roles.some(role => role === 'owner' || role === 'admin') || actor.roles.includes('owner'));
  }

  issueInvite({ householdId, loginName, invitedBy }) {
    return this.#run(async () => {
      const member = this.memberships.forLogin(householdId, loginName);
      if (!member) throw new EntityNotFoundError('Membership', 'unresolved');
      if (!eligible(member)) throw refused();
      if (!this.#mayInvite(householdId, invitedBy, member)) throw refused();
      const id = this.id();
      const token = this.authentication.createInviteToken();
      const verifier = await this.authentication.hashSecret(token);
      const current = this.#member(householdId, member.accountId, member.personId);
      if (!this.#mayInvite(householdId, invitedBy, current)) throw refused();
      const now = this.clock();
      const invites = this.store.read(householdId).filter(row => row.expiresAt > now).map(row => (
        row.personId === member.personId && row.status === 'pending' ? { ...row, status: 'cancelled' } : row
      ));
      this.store.write(householdId, [...invites, {
        id, verifier, issuedAt: now, expiresAt: now + lifetime, status: 'pending',
        accountId: member.accountId, personId: member.personId, invitedBy,
      }]);
      return { secret: `${id}.${token}`, inviteId: id, expiresAt: now + lifetime };
    });
  }

  async #readInvite(householdId, secret) {
    const split = typeof secret === 'string' && secret.length < 256 && /^([\w-]+)\.([\w-]+)$/.exec(secret);
    if (!split || !isAccessIdentifier(householdId)) throw invalid();
    const [, id, token] = split;
    const invites = this.store.read(householdId);
    const row = invites.find(invite => invite.id === id);
    if (!row || row.expiresAt <= this.clock() || !await this.authentication.verifySecret(token, row.verifier)
      || row.expiresAt <= this.clock()) throw invalid();
    if (row.status === 'consumed') throw new ApplicationError('Enrollment was already consumed', { code: 'invite_consumed' });
    if (row.status !== 'pending') throw invalid();
    return { row, invites };
  }

  async lookupInvite({ householdId, secret }) {
    try {
      const { row } = await this.#readInvite(householdId, secret);
      const member = this.#member(householdId, row.accountId, row.personId);
      return { username: member.alias, householdId };
    } catch (error) {
      if (['invalid_invite', 'invite_consumed', 'forbidden'].includes(error.code)) return null;
      throw error;
    }
  }

  cancelInvite({ householdId, inviteId }) {
    return this.#run(() => {
      const rows = this.store.read(householdId);
      if (!rows.some(row => row.id === inviteId && row.status === 'pending')) return false;
      this.store.write(householdId, rows.map(row => row.id === inviteId ? { ...row, status: 'cancelled' } : row));
      return true;
    });
  }

  async #establish(member, password, enrollmentId, existingPassword, allowExisting) {
    const { accountId, householdId, personId } = member;
    const previous = this.accounts.credentialFor(accountId);
    if (previous?.passwordDigest) {
      const sameEnrollment = previous.enrollmentId === enrollmentId;
      const proof = sameEnrollment ? password : existingPassword;
      if ((!sameEnrollment && !allowExisting) || typeof proof !== 'string' || !proof.length || proof.length > 1024
          || !await this.authentication.verifySecret(proof, previous.passwordDigest)) throw refused();
      const current = this.#member(householdId, accountId, personId);
      if (this.accounts.credentialFor(accountId)?.revision !== previous.revision) throw refused();
      return this.#sessionInput(current, previous);
    }
    const passwordDigest = await this.authentication.hashSecret(password);
    const current = this.#member(householdId, accountId, personId);
    const credential = this.accounts.replaceCredential(accountId, previous?.revision ?? 0, { passwordDigest, enrollmentId });
    return this.#sessionInput(current, credential);
  }

  #sessionInput(member, credential) {
    return {
      username: member.alias, accountId: member.accountId, personId: member.personId,
      householdId: member.householdId, credentialRevision: credential.revision,
    };
  }

  #recoveryMembership({ householdId, personId, accountId }, proof) {
    const owner = this.#member(householdId, accountId, personId);
    if (!owner.roles.includes('owner') || owner.revision !== proof.membershipRevision || owner.accountId !== proof.accountId) throw refused();
    return owner;
  }

  async #recover(member, password, enrollmentId, proof) {
    const { accountId } = member;
    const currentOwner = () => this.#recoveryMembership(member, proof);
    if (!this.revokeAccountSessions) throw new InfrastructureError('Recovery session revocation unavailable', { code: 'policy_adapter_unavailable' });
    currentOwner();
    const previous = this.accounts.credentialFor(accountId);
    let credential = previous;
    if (previous?.enrollmentId === enrollmentId) {
      if (!previous.passwordDigest || !await this.authentication.verifySecret(password, previous.passwordDigest)) throw refused();
    } else {
      const revision = previous?.revision ?? 0;
      if (revision !== proof.credentialRevision) throw refused();
      const passwordDigest = await this.authentication.hashSecret(password);
      currentOwner();
      credential = this.accounts.replaceCredential(accountId, revision, { passwordDigest, enrollmentId });
    }
    currentOwner();
    await this.revokeAccountSessions(accountId);
    const owner = currentOwner();
    if (this.accounts.credentialFor(accountId)?.revision !== credential.revision) throw refused();
    return this.#sessionInput(owner, credential);
  }

  acceptInvite({ householdId, secret, password, existingPassword }) {
    return this.#run(async () => {
      const { row, invites } = await this.#readInvite(householdId, secret);
      const member = this.#member(householdId, row.accountId, row.personId);
      const user = await this.#establish(member, password, row.id, existingPassword, true);
      this.store.write(householdId, invites.map(invite => invite.id === row.id ? { ...invite, status: 'consumed' } : invite));
      return user;
    });
  }

  claim({ householdId, loginName, password, secret }) {
    if (!this.operator) throw new InfrastructureError('Owner enrollment unavailable', { code: 'policy_adapter_unavailable' });
    return this.#run(async () => {
      const member = this.memberships.forLogin(householdId, loginName);
      if (!eligible(member) || !member.roles.includes('owner')) throw refused();
      return this.operator.consumeBootstrap({ householdId, personId: member.personId, secret }, (enrollmentId, proof) => {
        if (proof?.kind === 'recovery') return this.#recover(member, password, enrollmentId, proof);
        if (proof) throw refused();
        return this.#establish(member, password, enrollmentId, null, false);
      });
    });
  }
}
