import express from 'express';
import request from 'supertest';
import { describe, expect, it } from 'vitest';
import { createAdministration } from './Administration.mjs';
import { mountAdministration } from '../api/administration.mjs';
import { hasEligibleSuccessor } from '#apps/auth/MembershipDirectory.mjs';
import { transferHouseholdOwnership } from '#domains/access/services/OwnerSuccession.mjs';

const owner = { householdId: 'home', personId: 'owner', accountId: 'owner-account', storageKey: 'owner', alias: 'owner', ageClass: 'adult', active: true, roles: ['owner'], revision: 1 };
const adult = { householdId: 'home', personId: 'adult', accountId: 'adult-account', storageKey: 'adult', alias: 'adult', ageClass: 'adult', active: true, roles: ['member'], revision: 1 };
const teen = { householdId: 'home', personId: 'teen', accountId: 'teen-account', storageKey: 'teen', alias: 'teen', ageClass: 'teen', active: true, roles: ['member'], revision: 1 };
const identity = {
  householdId: 'home', actor: { kind: 'account', id: 'owner-account' },
  membership: { ...owner }, session: { authMethod: 'passkey', proofAt: 1000, id: 'session' },
};

function setup(members = [owner, adult, teen], now = 2000) {
  let roster = { householdId: 'home', schema: 'household-memberships/v1', revision: 4, members };
  const directory = {
    snapshot: () => roster,
    memberships: { write: (_householdId, next) => { roster = structuredClone(next); } },
  };
  const api = createAdministration({
    directory, clock: () => now, credentialReady: (_household, member) => member.accountId !== 'no-credential',
    hasEligibleSuccessor, transferOwnership: transferHouseholdOwnership,
    accessService: { runAuthorized: async ({ revalidate }, effect) => revalidate() ? effect() : { status: 403 } },
    current: () => true,
  });
  return { api, read: () => roster };
}

describe('household membership administration', () => {
  it('rejects stale revisions without changing the membership roster', async () => {
    const { api, read } = setup();
    const before = structuredClone(read());
    expect(await api.assignMembership(identity, { personId: 'adult', roles: ['admin'], expectedRevision: 3 })).toEqual({ status: 409 });
    expect(read()).toEqual(before);
  });

  it('preserves the last eligible owner and leaves the roster unchanged on refusal', async () => {
    const { api, read } = setup([owner]);
    const before = structuredClone(read());
    expect(await api.assignMembership(identity, { personId: 'owner', roles: ['member'], expectedRevision: 4 })).toEqual({ status: 403 });
    expect(read()).toEqual(before);
  });

  it('rejects teen and uncredentialed successors without changing the roster', async () => {
    const { api, read } = setup();
    const before = structuredClone(read());
    expect(await api.assignMembership(identity, { personId: 'owner', roles: ['member'], successorId: 'teen', expectedRevision: 4 })).toEqual({ status: 403 });
    expect(read()).toEqual(before);
    const noCredential = { ...adult, accountId: 'no-credential' };
    const second = setup([owner, noCredential]);
    expect(await second.api.assignMembership(identity, { personId: 'owner', roles: ['member'], successorId: 'adult', expectedRevision: 4 })).toEqual({ status: 403 });
    expect(second.read().members[0].roles).toEqual(['owner']);
  });

  it('transfers ownership atomically to an eligible accepted account', async () => {
    const { api, read } = setup();
    expect(await api.assignMembership(identity, { personId: 'owner', roles: ['member'], successorId: 'adult', expectedRevision: 4 })).toEqual({ revision: 5 });
    expect(read().members.map(member => [member.personId, member.roles, member.revision])).toEqual([
      ['owner', ['member'], 5], ['adult', ['member', 'owner'], 5], ['teen', ['member'], 1],
    ]);
  });

  it('mounts the revisioned membership command and refuses a foreign household', async () => {
    const { api, read } = setup();
    const app = express();
    app.use(express.json());
    app.use('/access', (req, _res, next) => {
      req.authIdentity = identity;
      req.householdId = req.get('x-household') ?? 'home';
      next();
    }, mountAdministration(express.Router(), api));
    await request(app).post('/access/membership').send({
      personId: 'adult', roles: ['admin'], expectedRevision: 4,
    }).expect(200).expect({ revision: 5 });
    const after = structuredClone(read());
    await request(app).post('/access/membership').set('x-household', 'other').send({
      personId: 'adult', roles: ['member'], expectedRevision: 5,
    }).expect(403);
    expect(read()).toEqual(after);
  });

  it('does not permit an admin or a non-owner to assign household roles', async () => {
    const { api, read } = setup();
    const before = structuredClone(read());
    const admin = { ...identity, membership: { ...owner, roles: ['admin'] } };
    expect(await api.assignMembership(admin, { personId: 'adult', roles: ['admin'], expectedRevision: 4 })).toEqual({ status: 403 });
    expect(read()).toEqual(before);
  });

  it('requires a current strong owner proof at the assignment effect', async () => {
    const { api, read } = setup([owner, adult, teen], 400000);
    const before = structuredClone(read());
    const expired = { ...identity, session: { ...identity.session, proofAt: 0 } };
    expect(await api.assignMembership(expired, { personId: 'adult', roles: ['admin'], expectedRevision: 4 })).toEqual({ status: 403 });
    expect(read()).toEqual(before);
  });
});
