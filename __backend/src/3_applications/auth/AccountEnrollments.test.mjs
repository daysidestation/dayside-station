import { describe, expect, it, vi } from 'vitest';
import { AccountEnrollments } from './AccountEnrollments.mjs';

function fixture({ sharedCredential = null } = {}) {
  const adult = { active: true, ageClass: 'adult', roles: ['member'], revision: 1 };
  const people = [
    { ...adult, accountId: 'owner', personId: 'owner', householdId: 'a', alias: 'owner', roles: ['owner'] },
    { ...adult, accountId: 'new', personId: 'new-a', householdId: 'a', alias: 'alice' },
    { ...adult, accountId: 'new', personId: 'new-b', householdId: 'b', alias: 'alice' },
    { ...adult, accountId: 'child', personId: 'child', householdId: 'a', alias: 'child', ageClass: 'child' },
  ];
  const householdRows = new Map();
  const keys = new Map(sharedCredential ? [['new', sharedCredential]] : []);
  let seq = 0;
  let now = 0, entropy = 0;
  const clock = () => now;
  const read = id => structuredClone(householdRows.get(id) ?? []);
  const store = { read, write: vi.fn((id, value) => householdRows.set(id, structuredClone(value))) };
  const accounts = {
    credentialFor: accountId => keys.get(accountId) ?? null,
    replaceCredential: vi.fn((accountId, revision, record) => {
      const current = { ...record, revision: revision + 1 };
      keys.set(accountId, current);
      return current;
    }),
  };
  const memberships = {
    forLogin: (householdId, alias) => people.find(p => p.householdId === householdId && p.alias === alias),
    forAccount: (householdId, accountId) => people.find(p => p.householdId === householdId && p.accountId === accountId),
  };
  const auth = {
    createInviteToken: () => `token${++entropy}`,
    hashSecret: async secret => 'verifier:' + secret,
    verifySecret: async (secret, verifier) => 'verifier:' + secret === verifier,
  };
  const open = extras => new AccountEnrollments({ accounts, memberships, store, authentication: auth, clock, id: () => `invite-${++seq}`, ...extras });
  return { open, accounts, store, read, advance: delta => { now += delta; } };
}

const inviteParams = { householdId: 'a', invitedBy: 'owner', loginName: 'alice' };
const accept = secret => ({ householdId: 'a', secret, password: 'new-password' });

describe('AccountEnrollments', () => {
  it('replaces only the recovery-designated credential and resumes an interrupted session revocation without a second reset', async () => {
    const { open, accounts } = fixture();
    accounts.replaceCredential('owner', 0, { passwordDigest: 'verifier:old' });
    const revokeAccountSessions = vi.fn().mockRejectedValueOnce(new Error('interrupted revocation')).mockResolvedValue(undefined);
    const proof = { kind: 'recovery', accountId: 'owner', credentialRevision: 1, membershipRevision: 1 };
    const operator = { consumeBootstrap: vi.fn(async (_input, accept) => accept('recovery-id', proof)) };
    const claim = { householdId: 'a', loginName: 'owner', password: 'replacement', secret: 'one-use-fixture' };
    const enrollment = open({ operator, revokeAccountSessions, isInstallationOwner: member => member.accountId === 'owner' });
    await expect(enrollment.claim(claim)).rejects.toThrow('interrupted revocation');
    await expect(enrollment.claim({ ...claim, password: 'wrong' })).rejects.toMatchObject({ code: 'forbidden' });
    await expect(enrollment.claim(claim)).resolves.toEqual({ repairOnly: true, accountId: 'owner', credentialRevision: 2 });
    expect(accounts.replaceCredential).toHaveBeenCalledTimes(2);
    expect(revokeAccountSessions.mock.calls).toEqual([['owner'], ['owner']]);
  });


  it('requires owner or admin authority, scopes secrets, and consumes one concurrent acceptance', async () => {
    const { open, accounts, read } = fixture();
    const setup = open();
    await expect(setup.issueInvite({ ...inviteParams, loginName: 'child' })).rejects.toMatchObject({ code: 'forbidden' });
    await expect(setup.issueInvite({ ...inviteParams, invitedBy: 'new' })).rejects.toMatchObject({ code: 'forbidden' });
    const invite = await setup.issueInvite(inviteParams);
    expect(JSON.stringify(read('a'))).not.toContain(invite.secret);
    const restarted = open();
    await expect(restarted.acceptInvite({ ...accept(invite.secret), householdId: 'b' })).rejects.toMatchObject({ code: 'invalid_invite' });
    const input = { ...accept(invite.secret), recipientCode: invite.recipientCode };
    const outcomes = await Promise.allSettled([restarted.acceptInvite(input), restarted.acceptInvite(input)]);
    expect(outcomes).toMatchObject([
      { status: 'fulfilled', value: { householdId: 'a', accountId: 'new', personId: 'new-a' } },
      { status: 'rejected', reason: { code: 'invite_consumed' } },
    ]);
    expect(accounts.replaceCredential).toHaveBeenCalledOnce();
    await expect(open().acceptInvite({ ...accept(invite.secret), recipientCode: invite.recipientCode })).rejects.toMatchObject({ code: 'invite_consumed' });
  });

  it('rejects forwarded links, proof from another recipient, expired and exhausted codes', async () => {
    const { open, accounts, advance } = fixture();
    const setup = open();
    const invite = await setup.issueInvite(inviteParams);
    const other = await setup.issueInvite({ ...inviteParams, loginName: 'owner' });
    await expect(setup.acceptInvite(accept(invite.secret))).rejects.toMatchObject({ code: 'forbidden' });
    for (let i = 0; i < 5; i++) {
      await expect(open().acceptInvite({ ...accept(invite.secret), recipientCode: other.recipientCode })).rejects.toThrow();
    }
    await expect(open().acceptInvite({ ...accept(invite.secret), recipientCode: invite.recipientCode })).rejects.toThrow();
    advance(15 * 60_000);
    await expect(setup.acceptInvite({ ...accept(other.secret), recipientCode: other.recipientCode })).rejects.toThrow();
    expect(accounts.replaceCredential).not.toHaveBeenCalled();
  });

  it('fails closed on older first-password invitations without a code verifier', async () => {
    const { open, accounts, store, read } = fixture();
    const invite = await open().issueInvite(inviteParams);
    const [row] = read('a');
    delete row.codeVerifier;
    store.write('a', [row]);
    await expect(open().acceptInvite({ ...accept(invite.secret), recipientCode: invite.recipientCode }))
      .rejects.toMatchObject({ code: 'forbidden' });
    expect(accounts.replaceCredential).not.toHaveBeenCalled();
  });

  it('requires verified linked identity before adding a password to a Telegram account', async () => {
    const { open, accounts } = fixture({ sharedCredential: { passwordDigest: null, enrollmentId: 'linked', revision: 1 } });
    const setup = open({ verifyRecipient: async subject => ({
      provider: 'telegram', issuer: 'bot', subject, accountId: 'new', householdId: 'a', personId: subject,
    }) });
    const invite = await setup.issueInvite(inviteParams);
    const input = { ...accept(invite.secret), recipientCode: invite.recipientCode };
    await expect(setup.acceptInvite({ ...input, subject: 'wrong' })).rejects.toThrow();
    expect(accounts.replaceCredential).not.toHaveBeenCalled();
    await expect(setup.acceptInvite({ ...input, subject: 'new-a' })).resolves.toMatchObject({ accountId: 'new' });
  });

  it('requires proof for an existing shared account and never resets its credential', async () => {
    const { open, accounts } = fixture({ sharedCredential: { passwordDigest: 'verifier:existing', revision: 4 } });
    const setup = open();
    const old = await setup.issueInvite(inviteParams);
    const current = await setup.issueInvite(inviteParams);
    await expect(setup.acceptInvite({ ...accept(old.secret), existingPassword: 'existing' })).rejects.toMatchObject({ code: 'invalid_invite' });
    await expect(setup.acceptInvite(accept(current.secret))).rejects.toMatchObject({ code: 'forbidden' });
    await expect(setup.acceptInvite({ ...accept(current.secret), existingPassword: 'existing' }))
      .resolves.toMatchObject({ accountId: 'new', credentialRevision: 4 });
    expect(accounts.replaceCredential).not.toHaveBeenCalled();
  });

  it('resumes a credential established before an interrupted enrollment marker', async () => {
    const { open, accounts, store, advance } = fixture();
    const setup = open();
    const invite = await setup.issueInvite(inviteParams);
    store.write.mockImplementationOnce(() => { throw new Error('interrupted'); });
    await expect(setup.acceptInvite({ ...accept(invite.secret), recipientCode: invite.recipientCode })).rejects.toThrow('interrupted');
    await expect(open().acceptInvite({ ...accept(invite.secret), recipientCode: invite.recipientCode })).resolves.toMatchObject({ accountId: 'new', credentialRevision: 1 });
    expect(accounts.replaceCredential).toHaveBeenCalledOnce();
    const renewed = await setup.issueInvite(inviteParams);
    advance(49 * 3_600_000);
    await expect(setup.acceptInvite({ ...accept(renewed.secret), existingPassword: 'new-password' }))
      .rejects.toMatchObject({ code: 'invalid_invite' });
  });
});
