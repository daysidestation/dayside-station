import { ApplicationError } from '#apps/common/errors/ApplicationError.mjs';
import { EntityNotFoundError } from '#domains/core/errors/index.mjs';
import { InfrastructureError } from '#system/utils/errors/index.mjs';
import { isAccessIdentifier } from '#domains/access/value-objects/Membership.mjs';

const lifetime = 48 * 3_600_000;
const codeLifetime = 15 * 60_000;
const eligible = member => member?.active && member.ageClass === 'adult' && isAccessIdentifier(member.accountId);
const invalid = () => new ApplicationError('Enrollment is unavailable', { code: 'invalid_invite' });
const refused = () => new ApplicationError('The account cannot be enrolled', { code: 'forbidden' });

export class AccountEnrollments {
  #serialized = Promise.resolve();

  constructor({ accounts, memberships, store, authentication, clock, id, operator = null, isInstallationOwner = () => false, verifyRecipient = null, revokeAccountSessions = null }) {
    Object.assign(this, { accounts, memberships, store, authentication, clock, id, operator, isInstallationOwner, verifyRecipient, revokeAccountSessions });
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

  issueInvite({ householdId, loginName, invitedBy, channel = 'password' }) {
    return this.#run(async () => {
      const member = this.memberships.forLogin(householdId, loginName);
      if (!member) throw new EntityNotFoundError('Membership', 'unresolved');
      if (!eligible(member) || !['password', 'telegram'].includes(channel)) throw refused();
      if (channel === 'telegram' && (!this.verifyRecipient || member.roles.some(role => role !== 'member'))) throw refused();
      if (!this.#mayInvite(householdId, invitedBy, member)) throw refused();
      const id = this.id();
      const token = this.authentication.createInviteToken();
      const verifier = await this.authentication.hashSecret(token);
      const firstPassword = channel === 'password' && !this.accounts.credentialFor(member.accountId)?.passwordDigest;
      // Separate from the URL. The issuer hands this to the recipient in person.
      const recipientCode = firstPassword ? this.authentication.createInviteToken().slice(0, 20) : null;
      const codeVerifier = firstPassword ? await this.authentication.hashSecret(recipientCode) : null;
      const current = this.#member(householdId, member.accountId, member.personId);
      if (!this.#mayInvite(householdId, invitedBy, current)) throw refused();
      const now = this.clock();
      const expiresAt = now + (firstPassword ? codeLifetime : lifetime);
      const invites = this.store.read(householdId).filter(row => row.expiresAt > now).map(row => (
        row.personId === member.personId && row.status === 'pending' ? { ...row, status: 'cancelled' } : row
      ));
      this.store.write(householdId, [...invites, {
        id, verifier, channel, codeVerifier, attempts: 0, issuedAt: now, expiresAt, status: 'pending',
        accountId: member.accountId, personId: member.personId, membershipRevision: current.revision, invitedBy,
      }]);
      return { secret: `${id}.${token}`, inviteId: id, expiresAt, recipientCode };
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
      return { username: member.alias, householdId, requiresCode: !!row.codeVerifier };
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

  async #establish(member, password, enrollmentId, existingPassword, allowExisting, invitation) {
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
    if (invitation) await this.#verifyFirstPassword(member, previous, invitation);
    const passwordDigest = await this.authentication.hashSecret(password);
    const current = this.#member(householdId, accountId, personId);
    if (invitation) this.#pending(householdId, invitation.row);
    const credential = this.accounts.replaceCredential(accountId, previous?.revision ?? 0, { passwordDigest, enrollmentId });
    return this.#sessionInput(current, credential);
  }

  #sessionInput(member, credential) {
    return {
      username: member.alias, accountId: member.accountId, personId: member.personId,
      householdId: member.householdId, membershipRevision: member.revision, credentialRevision: credential.revision,
    };
  }

  #recoveryMembership({ householdId, personId, accountId }, proof) {
    const owner = this.#member(householdId, accountId, personId);
    if (!this.isInstallationOwner(owner) || owner.revision !== proof.membershipRevision || owner.accountId !== proof.accountId) throw refused();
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
    currentOwner();
    if (this.accounts.credentialFor(accountId)?.revision !== credential.revision) throw refused();
    return { repairOnly: true, accountId, credentialRevision: credential.revision };
  }

  #pending(householdId, row) {
    const invites = this.store.read(householdId);
    const current = invites.find(invite => invite.id === row.id);
    if (current?.status !== 'pending' || current.verifier !== row.verifier || current.expiresAt <= this.clock()
        || current.accountId !== row.accountId || current.personId !== row.personId) throw invalid();
    const member = this.#member(householdId, row.accountId, row.personId);
    if ((row.membershipRevision !== undefined && row.membershipRevision !== member.revision)
        || !this.#mayInvite(householdId, row.invitedBy, member)) throw refused();
    return { member, invites };
  }

  #consume(householdId, row) {
    const { invites } = this.#pending(householdId, row);
    this.store.write(householdId, invites.map(invite => invite.id === row.id ? { ...invite, status: 'consumed' } : invite));
  }

  acceptLinkedInvite({ householdId, secret }, subject) {
    return this.#run(async () => {
      // Installation invitations for ordinary members without a local admin.
      // The first credential is the durable consumption marker.
      if (typeof secret === 'string' && /^[a-f0-9]{64}$/.test(secret)) {
        const recipient = await this.verifyRecipient?.(subject, secret);
        if (recipient?.provider !== 'telegram' || !recipient.issuer || !recipient.subject
            || recipient.householdId !== householdId || !recipient.enrollmentId
            || !Number.isSafeInteger(recipient.inviteExpiresAt) || recipient.inviteExpiresAt <= this.clock()
            || recipient.inviteExpiresAt > this.clock() + lifetime) throw invalid();
        const member = this.#member(householdId, recipient.accountId, recipient.personId);
        if (member.roles.length !== 1 || member.roles[0] !== 'member'
            || this.accounts.credentialFor(member.accountId)) throw refused();
        this.accounts.replaceCredential(member.accountId, 0, { passwordDigest: null, enrollmentId: recipient.enrollmentId });
        return member.accountId;
      }
      const { row } = await this.#readInvite(householdId, secret);
      const { member } = this.#pending(householdId, row);
      if (row.channel !== 'telegram') throw refused();
      // The adapter authenticates the transport and resolves exactly one link
      // by provider, bot and stable sender ID, independently of the invite.
      const recipient = await this.verifyRecipient?.(subject);
      if (recipient?.provider !== 'telegram' || !recipient.issuer || !recipient.subject
          || recipient.householdId !== householdId || row.personId !== recipient.personId || row.accountId !== recipient.accountId
          || member.roles.some(role => role !== 'member')) throw refused();
      this.#pending(householdId, row);
      const previous = this.accounts.credentialFor(row.accountId);
      if (!previous?.passwordDigest && !previous?.enrollmentId) {
        this.accounts.replaceCredential(row.accountId, previous?.revision ?? 0, { passwordDigest: null, enrollmentId: recipient.enrollmentId ?? row.id });
      }
      this.#consume(householdId, row);
      return row.accountId;
    });
  }

  async #verifyFirstPassword(member, previous, { row, recipientCode, subject }) {
    const { householdId } = member;
    if (!row.codeVerifier || !Number.isInteger(row.attempts) || row.attempts < 0 || row.attempts >= 5
        || typeof recipientCode !== 'string' || !recipientCode || recipientCode.length > 20) throw refused();
    if (!await this.authentication.verifySecret(recipientCode, row.codeVerifier)) {
      const { invites } = this.#pending(householdId, row);
      this.store.write(householdId, invites.map(entry => entry.id === row.id
        ? { ...entry, attempts: entry.attempts + 1 } : entry));
      throw refused();
    }
    if (previous?.enrollmentId) {
      if (subject == null) throw refused();
      const linked = await this.verifyRecipient?.(subject);
      if (linked?.provider !== 'telegram' || !linked.issuer || !linked.subject
          || linked.householdId !== householdId || linked.personId !== member.personId
          || linked.accountId !== member.accountId) throw refused();
    }
  }

  acceptInvite({ householdId, secret, password, existingPassword, recipientCode, subject }) {
    return this.#run(async () => {
      const { row } = await this.#readInvite(householdId, secret);
      const { member } = this.#pending(householdId, row);
      if ((row.channel ?? 'password') !== 'password') throw refused();
      const user = await this.#establish(member, password, row.id, existingPassword, true, { row, recipientCode, subject });
      this.#consume(householdId, row);
      return user;
    });
  }

  claim({ householdId, loginName, password, secret }) {
    if (!this.operator) throw new InfrastructureError('Owner enrollment unavailable', { code: 'policy_adapter_unavailable' });
    return this.#run(async () => {
      const member = this.memberships.forLogin(householdId, loginName);
      if (!eligible(member)) throw refused();
      return this.operator.consumeBootstrap({ householdId, personId: member.personId, secret }, (enrollmentId, proof) => {
        if (proof?.kind === 'recovery') return this.#recover(member, password, enrollmentId, proof);
        if (proof || !member.roles.includes('owner')) throw refused();
        return this.#establish(member, password, enrollmentId, null, false);
      });
    });
  }
}
