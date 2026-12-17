import { resolveGrants } from '../../../../../__capabilities/iam/server/public.mjs';
import { describe, expect, it } from 'vitest';
import { decideAccess } from './AccessPolicy.mjs';

const policy = {
  revision: 7,
  grants: [
    { id: 'admin-owner', action: 'admin.enter', grantee: { kind: 'role', id: 'owner' }, scope: 'household', effect: 'allow' },
    { id: 'finance-owner', action: 'finance.read', grantee: { kind: 'account', id: 'account' }, scope: 'system', effect: 'allow' },
    { id: 'player', action: 'game.startProtected', grantee: { kind: 'device', id: 'garage' }, scope: 'household', effect: 'allow' },
    { id: 'self-health', action: 'health.read', grantee: { kind: 'role', id: 'member' }, scope: 'self', effect: 'allow' },
  ],
};

const descriptors = {
  'admin.enter': { id: 'admin.enter', scope: 'household', callerKinds: ['account'], surfaces: ['browser'], proof: ['session'] },
  'finance.read': { id: 'finance.read', scope: 'household', callerKinds: ['account'], surfaces: ['browser'], proof: ['session'] },
  'game.startProtected': {
    id: 'game.startProtected', scope: 'household', callerKinds: ['device'], surfaces: ['kiosk'], proof: ['biometric_user'],
  },
  'health.read': { id: 'health.read', scope: 'person', callerKinds: ['account'], surfaces: ['browser'], proof: ['session'] },
};

const member = {
  active: true, householdId: 'a', accountId: 'account', personId: 'sam', ageClass: 'adult', roles: ['owner', 'member'],
};
const adult = {
  now: 10, householdId: 'a', surface: 'browser', actor: { kind: 'account', id: 'account' },
  membership: member, evidence: [{ kind: 'session', expiresAt: 100 }],
};
const keyGrants = [{ action: 'game.startProtected' }];
const station = {
  now: 10, householdId: 'a', surface: 'kiosk', actor: { kind: 'device', id: 'garage' },
  deviceId: 'garage', evidence: [{ kind: 'device', expiresAt: 100 }], credentialGrants: keyGrants,
  availableProofs: ['biometric_user'],
};
const house = { householdId: 'a', type: 'view', id: 'home' };
const decide = (ctx, name, resource = house, snapshot = policy) => decideAccess(ctx, descriptors[name], resource, snapshot, undefined, resolveGrants);

describe('authorization intersects household, surface, proof, grant and subject', () => {
  it('requires a current adult membership with Admin authority and its own grant', () => {
    const teen = { ...adult, membership: { ...member, ageClass: 'teen' } };
    const ordinary = { ...adult, membership: { ...member, roles: ['member'] } };
    expect(decide(teen, 'admin.enter').effect).toBe('deny');
    expect(decide(ordinary, 'admin.enter').effect).toBe('deny');
    expect(decide(adult, 'admin.enter')).toMatchObject({ effect: 'allow', policyRevision: 7 });
    expect(decide({ ...adult, now: 100 }, 'admin.enter')).toMatchObject({ effect: 'deny', reason: 'unauthenticated' });
    expect(decide({ ...adult, membership: null }, 'admin.enter').effect).toBe('deny');
    expect(decide({ ...station, membership: member }, 'admin.enter').effect).toBe('deny');
    expect(decide(adult, 'unknown.action').effect).toBe('deny');
    expect(decide(adult, 'finance.read').effect).toBe('deny');
  });

  it('checks resource and actor scope before challenging for available proof', () => {
    expect(decide(station, 'game.startProtected').effect).toBe('challenge');
    expect(decide({ ...station, availableProofs: [] }, 'game.startProtected').effect).toBe('unavailable');
    expect(decide({ ...station, credentialGrants: [] }, 'game.startProtected').effect).toBe('deny');
    expect(decide(station, 'game.startProtected', { ...house, householdId: 'b' }).reason).toBe('foreign_resource');
    const accepted = [...station.evidence, { kind: 'biometric_user', expiresAt: 12 }];
    expect(decide({ ...station, evidence: accepted }, 'game.startProtected').effect).toBe('allow');
    expect(decide({ ...station, evidence: accepted, now: 12 }, 'game.startProtected').effect).toBe('challenge');
  });

  it('keeps self access specific and applies an explicit resource denial over broader grants', () => {
    const record = { type: 'health', id: 'rec1', householdId: 'a', ownerId: 'sam' };
    expect(decide(adult, 'health.read', record).effect).toBe('allow');
    expect(decide(adult, 'health.read', { ...record, ownerId: 'patient' }).effect).toBe('deny');
    const deny = {
      id: 'withheld', action: 'health.read', grantee: { kind: 'account', id: 'account' },
      scope: 'resource', resource: { type: 'health', id: 'rec1' }, effect: 'deny',
    };
    expect(decide(adult, 'health.read', record, { ...policy, grants: [...policy.grants, deny] }))
      .toMatchObject({ effect: 'deny', reason: 'explicit_denial' });
    expect(decide(adult, 'health.read', { ...record, id: 'rec2' }, { ...policy, grants: [...policy.grants, deny] })
      .effect).toBe('allow');
  });
});
