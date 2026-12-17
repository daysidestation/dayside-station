// @vitest-environment node
import { AccountSessions } from '../../../../__capabilities/iam/server/public.mjs';
import { AccountEnrollments } from '#apps/auth/AccountEnrollments.mjs';
import { DataServiceAuthSessionStore } from '#adapters/auth/DataServiceAuthSessionStore.mjs';
import { requireOwnerContinuity, transferHouseholdOwnership } from '#domains/access/services/OwnerSuccession.mjs';

import { createScopedAuthRuntime } from '#composition/access/scopedAuth.mjs';
import { signToken } from '#system/auth/jwt.mjs';
import { tokenResolver } from '#api/middleware/tokenResolver.mjs';
import { randomUUID } from 'node:crypto';
import { vi } from 'vitest';

vi.mock('#composition/access/accountFactors.mjs', () => ({
  createAccountFactors: () => ({ currentRevision: async () => 1 }),
}));

function fixture() {
  let rows = [], file, created = 0, entropy = 0;
  const members = ['owner', 'guest'].map(accountId => ({
    householdId: 'a', accountId, personId: accountId, alias: accountId, roles: [accountId === 'owner' ? 'owner' : 'member'],
    active: true, ageClass: 'adult', revision: 1,
  }));
  const find = (hid, id) => members.find(m => m.householdId === hid && m.accountId === id);
  const memberships = { forAccount: find, forLogin: find };
  const proof = Symbol();
  const enrollment = new AccountEnrollments({
    verifyRecipient: input => input === proof && ({
      provider: 'telegram', issuer: 'test-bot', subject: '123', householdId: 'a', personId: 'guest', accountId: 'guest',
    }),
    memberships, accounts: { credentialFor: () => null, replaceCredential: () => ({ revision: ++created }) },
    store: { read: () => rows, write: (_, value) => { rows = value; } },
    authentication: { createInviteToken: () => 'random' + ++entropy, hashSecret: async x => x, verifySecret: async (x,y) => x === y },
    clock: Date.now, id: () => 'inv',
  });
  const sessionStore = new DataServiceAuthSessionStore({ logger: {}, dataService: { system: {
    readStrictEntry: () => ({ found: !!file, value: file }),
    writeAtomic: (_, value) => { file = value; return true; },
  } } });
  const session = sessionStore.create({ username: 'owner', accountId: 'owner', householdId: 'a', credentialRevision: 1, membershipRevision: 1 });
  const iam = new AccountSessions({
    memberships, enrollment, sessionStore, credentialRevision: () => 1,
    verifyRequest: req => req === proof && ({ hid: 'a', sub: 'owner', aid: 'owner', sid: session.id, exp: session.expiresAt / 1000 }),
  });
  const invite = async (channel = 'password') => ({ householdId: 'a', ...(await enrollment.issueInvite({ channel, householdId: 'a', loginName: 'guest', invitedBy: 'owner' })) });
  return { iam, enrollment, invite, members, proof, session, created: () => created };
}

it('Enroll and revoke sessions', async () => {
  const { iam, enrollment, invite, proof, session, created } = fixture();
  const input = { ...await invite(), password: 'synthetic' };
  const results = await Promise.allSettled([enrollment.acceptInvite(input), enrollment.acceptInvite(input)]);
  expect(results.map(x => x.status)).toEqual(['fulfilled', 'rejected']);
  expect(iam.authenticate(proof)?.actor.id).toBe('owner');
  expect(iam.list({ householdId: 'b' })).toEqual([]);
  expect(iam.list({ householdId: 'a' })).toHaveLength(1);
  expect(iam.revoke({ householdId: 'b' }, session.id)).toBe(false);
  expect(iam.revoke({ householdId: 'a' }, session.id)).toBe(true);
  expect([created(), results[1].status === 'fulfilled', iam.authenticate(proof)]).toEqual([1, false, null]);
});

it('requires independently verified Telegram identity and consumes once without a password', async () => {
  const { iam, enrollment, invite, proof, created } = fixture();
  const input = await invite('telegram');
  await expect(enrollment.acceptInvite({ ...input, password: 'wrong-path' })).rejects.toThrow();
  await expect(enrollment.acceptLinkedInvite(input, { householdId: 'a', personId: 'guest', accountId: 'guest' })).rejects.toThrow();
  await expect(iam.redeem(input, { verified: true, personId: 'guest' })).rejects.toThrow();
  await expect(iam.redeem({ ...input, householdId: 'b' }, proof)).rejects.toThrow();
  await expect(iam.redeem(input, proof)).resolves.toBe('guest');
  await expect(iam.redeem(input, proof)).rejects.toThrow();
  expect(created()).toBe(1);
});

it('requires succession and rejects stale ownership', () => {
  const { members, iam, proof } = fixture();
  expect(() => requireOwnerContinuity(members, members.slice(1))).toThrow();
  members.splice(0, 2, ...transferHouseholdOwnership(members, ...members, 2));
  expect(members[1].roles).toContain('owner');
  expect(iam.authenticate(proof)).toBeNull();
});

it('checks signed proof, live credentials and last owner at the runtime boundary', async () => {
  const jwt = { secret: randomUUID(), algorithm: 'HS256', issuer: 'test' };
  const owner = { ...fixture().members[0], storageKey: 'owner' };
  const guest = { ...fixture().members[1], storageKey: 'guest' };
  const roster = { householdId: 'a', schema: 'household-memberships/v1', revision: 1, members: [owner, guest] };
  const credential = { schema: 'installation-account/v1', revision: 1, accountId: 'owner', passwordDigest: 'synthetic' };
  const records = new Map([['config/auth', { jwt }], ['auth/memberships', roster], ['auth/accounts/owner.yml', credential]]);
  const store = {
    readStrictEntry: key => ({ found: records.has(key), value: records.get(key) }),
    writeAtomic: (key, value) => { records.set(key, value); return true; },
  };
  records.set('auth/accounts/guest.yml', { ...credential, accountId: 'guest' });
  const runtime = createScopedAuthRuntime({
    configService: { householdExists: id => id === 'a', getAllHouseholdIds: () => ['a'] },
    dataService: { system: store, household: store, user: {} }, logger: {}, enabledHouseholds: ['a'],
  });
  const session = runtime.sessionStore.create({ authMethod: 'passkey', factorRevision: 1, username: 'owner', accountId: 'owner', householdId: 'a', credentialRevision: 1 });
  const token = signToken({ sub: 'owner', aid: 'owner', hid: 'a', sid: session.id }, jwt.secret, { issuer: jwt.issuer, expiresIn: 60 });
  const resolve = token => {
    const req = { headers: { authorization: 'Bearer ' + token }, householdBinding: { mapped: true }, householdId: 'a' };
    tokenResolver({ scopedSessions: runtime.tokenOptions })(req, null, () => {});
    return req.authIdentity;
  };
  expect(resolve('forged')).toBeUndefined();
  expect(resolve(token)?.actor.id).toBe('owner');
  expect(() => runtime.memberships.write('a', { ...roster, members: [] })).toThrow(/eligible owner/);
  credential.revision++;
  expect(resolve(token)).toBeUndefined();
  credential.revision--;
  const request = { token, householdId: 'a', householdBinding: { mapped: true } };
  await expect(runtime.transferOwner(request, 'guest')).resolves.toBe(true);
  expect(runtime.directory.forAccount('a', 'guest').roles).toContain('owner');
  expect(resolve(token)).toBeUndefined();
});
