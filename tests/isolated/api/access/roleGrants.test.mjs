import { describe, expect, it } from 'vitest';
import { expandRoleGrants, describeRoles, isDelegableRolePermission } from '../../../../__capabilities/iam/server/domain/roleGrants.mjs';
import { resolveGrants } from '../../../../__capabilities/iam/server/domain/resolveGrants.mjs';
import { AccessService } from '#apps/auth/AccessService.mjs';

const permission = (id, serviceId, resourceType, effects, overrides = {}) => ({
  id, serviceId, resourceType, effects, scope: 'household', defaultRoles: ['admin', 'owner'],
  sensitive: false, operations: [], ...overrides,
});
const map = permission('nfc.tags.map', 'nfc', 'device', ['write']);
const read = permission('nfc.tags.read', 'nfc', 'device', ['read']);
const schoolRead = permission('school.progress', 'school', 'course', ['read']);
const schoolWrite = permission('school.assign', 'school', 'course', ['write']);
const mixed = permission('school.seen', 'school', 'course', ['read', 'write']);
const adminEnter = permission('admin.enter', 'iam', 'app', ['read']);
const baseline = [map, schoolRead, schoolWrite, mixed, adminEnter];
const upgraded = [...baseline, read];
const membership = (id, roles = ['member']) => ({ accountId: id, personId: id + '-person', active: true, ageClass: 'adult', householdId: 'home', roles, revision: 1 });
const account = (id, roles) => ({ householdId: 'home', actor: { kind: 'account', id }, membership: membership(id, roles), surface: 'browser', evidence: [{ kind: 'session', expiresAt: 10 }] });
const ada = account('ada', ['admin']);
const pat = account('pat');
const lens = { householdId: 'home', actor: { kind: 'service', id: 'lens' }, surface: 'service', evidence: [{ kind: 'service', expiresAt: 10 }] };
const role = (id, direct = [], parents = [], selectors = []) => ({ id, name: id, direct, parents, selectors });
const assignment = (id, roleId, subject, resource = null) => ({ id, roleId, subject, resource });
const teacher = role('teacher', [map.id]);
const target = { type: 'device', id: 'A' };
const policy = {
  householdId: 'home', revision: 1, grants: [], roles: [teacher],
  assignments: [assignment('teaching', teacher.id, lens.actor, target)], groups: [],
};
const actions = (snapshot, permissions, ctx) => expandRoleGrants(snapshot, permissions, ctx).map(g => g.action);
const resource = (type, id, ownerId = null) => ({ type, id, ownerId, householdId: 'home' });
const action = (p, overrides = {}) => ({
  id: p.id, scope: p.scope, callerKinds: ['device', 'account', 'service'],
  surfaces: ['service', 'browser'], proof: ['device', 'session', 'service'], ...overrides,
});
const resolve = (snapshot, ctx, p, res, evaluator) =>
  resolveGrants(ctx, action(p), res, snapshot, evaluator, expandRoleGrants(snapshot, upgraded, ctx));

describe('role expansion', () => {
  it('extends existing admin only; fixed direct selections stay fixed', () => {
    expect(actions(policy, upgraded, ada)).toContain(read.id);
    expect(actions(policy, upgraded, lens)).toEqual([map.id]);
    expect(actions(policy, upgraded, pat)).not.toContain(read.id);
    expect(actions(policy, upgraded, { ...ada, householdId: 'other' })).toEqual([]);
    expect(actions(policy, upgraded, { ...ada, membership: { ...ada.membership, ageClass: 'child' } })).not.toContain(read.id);
  });

  it('tracks diamond paths while deduplicating leaves', () => {
    const diamond = { ...policy, roles: [teacher, role('left', [], ['teacher']), role('right', [], ['teacher']), role('top', [], ['left', 'right'])],
      assignments: [assignment('shared', 'top', pat.actor, target)] };
    const summary = describeRoles(diamond, upgraded).find(r => r.id === 'top');
    expect(summary.inherited).toEqual([
      { action: map.id, path: ['top', 'left', 'teacher'] },
      { action: map.id, path: ['top', 'right', 'teacher'] },
    ]);
    expect(expandRoleGrants(diamond, upgraded, pat)).toHaveLength(1);
    expect(expandRoleGrants(diamond, upgraded, pat)[0].paths).toEqual(summary.inherited.map(r => r.path));
  });

  it.each([
    [role('teacher'), teacher],
    [role('owner')],
    [role('oculusDei')],
    [role('broken', ['missing'])],
    [role('cycle', [], ['cycle'])],
    [role('a', [], ['b']), role('b', [], ['a'])],
    [role('broken', [], ['unknown'])],
    [role('broken', [adminEnter.id])],
    [role('broken', [], [], [{ serviceId: 'nfc', effects: ['inject'], includeFuture: true }])],
  ])('rejects invalid roles', (...roles) => {
    expect(() => describeRoles({ ...policy, roles, assignments: [] }, upgraded)).toThrow();
  });

  it('honors service and effect as one selection and each assignment target', () => {
    const snapshot = { ...policy, roles: [
      role('nfc-admin', [], [], [{ serviceId: 'nfc', effects: '*', includeFuture: true }]),
      role('school-viewer', [], [], [{ serviceId: 'school', effects: ['read'], includeFuture: true }]),
      role('iam', [], [], [{ serviceId: 'iam', effects: '*', includeFuture: true }]),
    ], assignments: [
      assignment('nfc', 'nfc-admin', pat.actor, target),
      assignment('school', 'school-viewer', pat.actor, { type: 'course', id: 'B' }),
      assignment('iam', 'iam', pat.actor),
    ] };
    expect(actions(snapshot, upgraded, pat)).toEqual(expect.arrayContaining([map.id, read.id, schoolRead.id]));
    expect(actions(snapshot, upgraded, pat)).not.toContain(adminEnter.id);
    expect(resolve(snapshot, pat, read, resource('device', 'A')).effect).toBe('allow');
    expect(resolve(snapshot, pat, read, resource('device', 'B')).effect).toBe('deny');
    expect(resolve(snapshot, pat, schoolRead, resource('course', 'B')).effect).toBe('allow');
    expect(resolve(snapshot, pat, schoolWrite, resource('course', 'B')).effect).toBe('deny');
    expect(resolve(snapshot, pat, mixed, resource('course', 'B')).effect).toBe('deny');
  });

  it('projects future leaves from reviewed defaults, including inherited built-ins', () => {
    const fixed = permission('nfc.fixed', 'nfc', 'device', ['read'], { defaultRoles: [] });
    const ownerOnly = permission('nfc.owner-only-default', 'nfc', 'device', ['read'], { defaultRoles: ['owner'] });
    const permissions = [map, read, fixed, ownerOnly];
    const snapshot = { ...policy, assignments: [], roles: [
      role('selector', [fixed.id], [], [{ serviceId: 'nfc', effects: ['read'], includeFuture: true }]),
      role('ancestor', [ownerOnly.id], ['owner']),
      role('child', [], ['selector', 'ancestor']),
    ] };
    const summaries = new Map(describeRoles(snapshot, permissions).map(summary => [summary.id, summary]));
    expect(summaries.get('selector').direct).toEqual([fixed.id, read.id]);
    expect(summaries.get('selector').futureActions).toEqual([read.id]);
    expect(summaries.get('ancestor').direct).toEqual([ownerOnly.id]);
    expect(summaries.get('ancestor').futureActions).toEqual([map.id, read.id]);
    expect(summaries.get('child').futureActions).toEqual([read.id, map.id]);
    // The owner holds `*`: every household permission, declared with a default or without.
    expect(summaries.get('owner').futureActions).toEqual([map.id, read.id, fixed.id, ownerOnly.id]);
    expect(summaries.get('admin').futureActions).toEqual([map.id, read.id, fixed.id, ownerOnly.id]);
    expect(summaries.get('member').futureActions).toEqual([]);
  });

  it('honors fixed selectors, safe inheritance and restricted permissions', () => {
    const restricted = [...upgraded,
      permission('nfc.private', 'nfc', 'device', ['read'], { sensitive: true }),
      permission('nfc.system', 'nfc', 'device', ['read'], { scope: 'system' }),
      permission('nfc.inject', 'nfc', 'device', ['inject']),
      permission('nfc.owner', 'nfc', 'device', ['write'], { authority: 'owner' })];
    const fixed = { ...policy, roles: [role('teacher', [map.id], [], [{ serviceId: 'nfc', effects: '*', includeFuture: false }])] };
    expect(actions(fixed, restricted, lens)).toEqual([map.id]);
    const inheriting = { ...policy, roles: [role('teacher', [], ['admin'])],
      assignments: [assignment('inherit', 'teacher', pat.actor, target)] };
    expect(actions(inheriting, restricted, pat)).toEqual(expect.arrayContaining([map.id, read.id]));
    expect(actions({ ...inheriting, assignments: policy.assignments }, restricted, lens)).toEqual([]);
    for (const id of ['nfc.private', 'nfc.system', 'nfc.inject', 'nfc.owner', adminEnter.id]) {
      expect(actions(inheriting, restricted, pat)).not.toContain(id);
    }
  });

  it('adds a sensitive household permission only where a role names it', () => {
    const calendar = permission('calendar.read', 'calendar', 'router', ['read'], { sensitive: true });
    const catalog = [...upgraded, calendar];
    const named = { ...policy, roles: [role('helper', [calendar.id])], assignments: [assignment('help', 'helper', pat.actor)] };
    expect(actions(named, catalog, pat)).toContain(calendar.id);
    expect(actions({ ...named, assignments: [] }, catalog, pat)).not.toContain(calendar.id);
    const automatic = { ...named, roles: [role('helper', [], ['admin'], [{ serviceId: 'calendar', effects: '*', includeFuture: true }])] };
    expect(actions(automatic, catalog, pat)).not.toContain(calendar.id);
    // An administrator holds it as one: `*`, from verified membership and from nowhere else.
    expect(actions(named, catalog, ada)).toContain(calendar.id);
    expect(actions(named, catalog, { ...ada, membership: { ...ada.membership, ageClass: 'child' } })).not.toContain(calendar.id);
    for (const [id, overrides] of [['camera.view', { authority: 'admin' }], ['health.history', { scope: 'person' }], ['installation.config.read', { scope: 'system' }],
      ['admin.roster.read', {}], ['explorer.assume', {}], ['grants.change', {}]]) {
      expect(isDelegableRolePermission(permission(id, 'x', 'router', ['read'], { sensitive: true, ...overrides })), id).toBe(false);
    }
  });

  it.each(['candidate', 'baseline'])('preserves role tier, group membership, exceptions and revocation for %s', evaluator => {
    const snapshot = { ...policy, groups: [{ id: 'staff', personIds: [pat.membership.personId] }],
      assignments: [assignment('staff-teacher', 'teacher', { kind: 'group', id: 'staff' }, target)] };
    const res = resource('device', 'A');
    expect(resolve(snapshot, pat, map, res, evaluator).effect).toBe('allow');
    expect(resolve({ ...snapshot, groups: [{ id: 'staff', personIds: [] }] }, pat, map, res, evaluator).effect).toBe('deny');
    const deny = { id: 'override', effect: 'deny', mandatory: false, action: map.id, scope: 'household', grantee: { kind: 'person', id: pat.membership.personId } };
    expect(resolve({ ...snapshot, grants: [deny] }, pat, map, res, evaluator)).toMatchObject({ effect: 'deny', sources: ['override'] });
    expect(resolve({ ...snapshot, installationLimits: [{ ...deny, mandatory: true }] }, pat, map, res, evaluator).effect).toBe('deny');
  });
});

describe('shared AccessService decision', () => {
  it('keeps authority, owner relationship, credential and session independent', async () => {
    const member = { ...ada.membership };
    const device = { householdId: 'home', actor: { kind: 'device', id: 'A' }, surface: 'service',
      evidence: [{ kind: 'device', expiresAt: 10 }],
      deviceOwner: { accountId: member.accountId, personId: member.personId },
      credentialGrants: [{ action: read.id, resource: target }] };
    const deviceGrant = { id: 'device.read', grantee: device.actor, action: read.id, scope: 'resource', resource: target, effect: 'allow' };
    let snapshot = { ...policy, grants: [deviceGrant] };
    const descriptors = [action(read, { relationship: 'device-owner' }), action(adminEnter, { authority: 'admin' })];
    const service = new AccessService({
      catalog: { permissions: () => upgraded, action: id => descriptors.find(p => p.id === id) },
      policies: { read: () => snapshot }, clock: () => 0,
      memberships: { forAccount: (_h, id) => id === member.accountId ? member : pat.membership,
        member: (_h, id) => id === member.personId ? member : pat.membership },
      audit: () => true,
    });
    const res = resource('device', 'A', member.personId);
    expect((await service.authorize(device, read.id, res)).effect).toBe('allow');
    expect(await service.explain({ ctx: device, action: read.id, resource: res })).toMatchObject({
      effect: 'allow', matchedGrants: { roleSources: [expect.objectContaining({ roleId: 'admin', paths: [['admin']] })] },
    });
    expect((await service.authorize({ ...device, evidence: [] }, read.id, res)).effect).toBe('deny');
    expect((await service.authorize({ ...device, credentialGrants: [] }, read.id, res)).effect).toBe('deny');
    snapshot = { ...snapshot, grants: [] };
    expect((await service.authorize(device, read.id, res)).effect).toBe('deny');
    expect((await service.authorize({ ...device, deviceOwner: { ...device.deviceOwner, personId: 'stranger' } }, read.id, res)).effect).toBe('deny');
    const app = resource('app', 'admin');
    expect((await service.authorize(ada, adminEnter.id, app)).effect).toBe('allow');
    expect((await service.authorize(pat, adminEnter.id, app)).effect).toBe('deny');
    snapshot = { ...snapshot, assignments: [assignment('false-admin', 'admin', pat.actor)] };
    expect((await service.authorize(pat, adminEnter.id, app)).effect).toBe('deny');
    snapshot = { ...snapshot, grants: [{ id: 'admin-refused', action: adminEnter.id, scope: 'household', effect: 'deny',
      mandatory: false, grantee: { kind: 'person', id: member.personId } }] };
    expect((await service.authorize(ada, adminEnter.id, app)).effect).toBe('deny');
    expect((await service.authorize({ ...ada, evidence: [] }, adminEnter.id, app)).effect).toBe('deny');
  });
});
