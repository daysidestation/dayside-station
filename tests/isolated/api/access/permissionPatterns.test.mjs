// @vitest-environment node
import { describe, expect, it } from 'vitest';
import { AccessService } from '#apps/auth/AccessService.mjs';
import { ActionCatalog } from '#apps/auth/ActionCatalog.mjs';
import { createAdministration } from '../../../../__capabilities/iam/server/public.mjs';
import { readContractManifests } from '#composition/access/accessModelSources.mjs';
import { builtInRolePermissions, describeRoles, expandRoleGrants, isDelegableRolePermission, patternPermissions, validateRolePolicy }
  from '../../../../__capabilities/iam/server/domain/roleGrants.mjs';
import { parsePattern, patternCovers, patternLabel, permissionPath, rolePatterns, selectorPattern, withPatterns }
  from '../../../../__capabilities/iam/server/domain/permissionPatterns.mjs';
import { resolveGrants } from '../../../../__capabilities/iam/server/domain/resolveGrants.mjs';
import { harnessRoles } from '../../../../__capabilities/iam/server/domain/harnessRoles.mjs';

// Every permission the contracts in this repository declare, as the access model reads them.
const declared = readContractManifests().flatMap(row => (row.permissions ?? []).map(permission => ({ ...permission, owner: row.owner })));
const services = [...new Set(declared.map(row => row.serviceId))].sort();
// What a pattern on a role a household makes can hand over: a household permission a person can call, administrator-level
// ones included. Not the owner's own actions, not the administration of access itself, not the Admin console's, not the harness.
const administratorLevel = row => row.authority === 'admin' || row.id.startsWith('admin.');
const canHold = row => row.scope === 'household' && row.effects?.length > 0 && row.effects.every(effect => ['read', 'write', 'execute'].includes(effect))
  && (row.callerKinds === undefined || row.callerKinds.includes('account')) && row.authority !== 'owner'
  && !row.id.startsWith('harness.') && !row.id.startsWith('admin.') && !(row.serviceId === 'iam' && administratorLevel(row))
  && !['grants.change', 'household.assign', 'installation.assign', 'access.invite.manage', 'access.sessions.manage', 'explorer.assume'].includes(row.id);

const permission = (id, serviceId, overrides = {}) => ({
  id, serviceId, resourceType: 'router', effects: ['read'], scope: 'household', defaultRoles: [], sensitive: true, authority: null, ...overrides,
});
const fixture = [
  permission('school.read', 'school', { sensitive: false, defaultRoles: ['admin', 'owner'] }),
  permission('school.write', 'school', { effects: ['write'] }),
  permission('school.reports.read', 'school'),
  permission('school.reports.send', 'school', { effects: ['read', 'execute'] }),
  permission('school.teacher.write', 'school', { effects: ['write'], authority: 'admin' }),
  permission('school.participant.read', 'school', { scope: 'person' }),
  permission('schoolhouse.read', 'schoolhouse'),
  permission('admin.school.read', 'school', { authority: 'admin' }),
  permission('fitness.sessions.read', 'fitness'),
  permission('admin.roster.write', 'household', { effects: ['write'], authority: 'owner' }),
  permission('installation.config.read', 'config', { scope: 'system' }),
  permission('explorer.assume', 'iam', { effects: ['execute'] }),
  permission('harness.read', 'harness'),
  permission('clock.set', 'clock', { effects: ['clock'] }),
  permission('nfc.taps.submit', 'nfc', { effects: ['write', 'execute'], sensitive: false, defaultRoles: ['member', 'admin', 'owner'] }),
];
const role = (id, patterns = [], extra = {}) => ({ id, name: id, direct: [], parents: [], patterns, ...extra });
const member = (id, roles = ['member'], ageClass = 'adult') => ({ accountId: id, personId: id, active: true, ageClass, householdId: 'home', roles, revision: 1 });
const ctx = (id, roles, ageClass) => ({ householdId: 'home', actor: { kind: 'account', id }, membership: member(id, roles, ageClass) });
const given = (roles, to = 'pat') => ({ householdId: 'home', revision: 2, grants: [], groups: [], roles,
  assignments: roles.map(row => ({ id: 'give.' + row.id, roleId: row.id, subject: { kind: 'account', id: to }, resource: null })) });
const held = (policy, catalog = fixture, who = ctx('pat')) => [...new Set(expandRoleGrants(policy, catalog, who).map(grant => grant.action))].sort();
// What a role adds for a member, beside the one default every member has.
const added = (...args) => held(...args).filter(id => id !== 'nfc.taps.submit');

describe('the grammar', () => {
  it.each([['*', 'all', []], ['school.*', 'prefix', ['school']], ['school.reports.*', 'prefix', ['school', 'reports']],
    ['school.read', 'exact', ['school', 'read']], ['arcade-game-sessions.*', 'prefix', ['arcade-game-sessions']]])('reads %s', (text, kind, prefix) => {
    expect(parsePattern(text)).toMatchObject({ pattern: text, kind, prefix, effects: null, ordinary: false });
  });

  it.each(['', '.', '**', '*.read', '*.*', 'school*', 'school.*.read', 'school..read', '.school', 'school.', 'school.**', 'school.re ad',
    'school/*', '/api/v1/school', 'GET school', null, 7, [], { pattern: 'school.*', effects: [] }, { pattern: 'school.*', effects: ['inject'] },
    { pattern: 'school.*', effects: ['read', 'read'] }, { pattern: 'school.*', deny: true }, { pattern: 'school.*', ordinary: false },
    { effects: ['read'] }])('refuses %j', entry => {
    expect(() => parsePattern(entry)).toThrow(/pattern/i);
  });

  it('narrows by effect only to a permission whose every effect is listed, and shows it as people read it', () => {
    const readOnly = parsePattern({ pattern: 'school.*', effects: ['read'] });
    expect(patternLabel(readOnly)).toBe('school.* (read)');
    expect(fixture.filter(row => patternCovers(readOnly, row)).map(row => row.id))
      .toEqual(['school.read', 'school.reports.read', 'school.participant.read', 'admin.school.read']);
    expect(patternLabel(parsePattern({ pattern: 'nfc.*', ordinary: true }))).toBe('nfc.* (ordinary only)');
  });
});

describe('the path a pattern is matched against', () => {
  it('is the id where the id starts with its service, and otherwise leads with the service', () => {
    expect(permissionPath({ id: 'school.reports.read', serviceId: 'school' })).toBe('school.reports.read');
    expect(permissionPath({ id: 'admin.shutdown.read', serviceId: 'shutdown' })).toBe('shutdown.admin.read');
    expect(permissionPath({ id: 'installation.shutdown.read', serviceId: 'shutdown' })).toBe('shutdown.installation.read');
    expect(permissionPath({ id: 'admin.enter', serviceId: 'iam' })).toBe('iam.admin.enter');
    expect(permissionPath({ id: 'cli.finance.accounts', serviceId: 'finance' })).toBe('finance.cli.accounts');
  });

  it('gives every declared permission a path of its own under the service that declares it', () => {
    expect(declared.length).toBeGreaterThan(400);
    const paths = new Map();
    for (const row of declared) {
      const path = permissionPath(row);
      expect(path === row.serviceId || path.startsWith(row.serviceId + '.'), row.id).toBe(true);
      expect([path, paths.get(path)]).toEqual([path, undefined]);
      paths.set(path, row.id);
    }
    // No path is another permission's id, so what a page shows names one permission.
    expect(declared.filter(row => permissionPath(row) !== row.id && declared.some(other => other.id === permissionPath(row)))).toEqual([]);
  });

  it('matches whole segments: a blanket never covers a service whose name merely starts the same', () => {
    const school = parsePattern('school.*');
    expect(fixture.filter(row => patternCovers(school, row)).map(row => row.serviceId)).not.toContain('schoolhouse');
    // The administration permission the service declares is the service's own, wherever its id starts.
    expect(patternCovers(school, fixture.find(row => row.id === 'admin.school.read'))).toBe(true);
    expect(patternCovers(parsePattern('admin.*'), fixture.find(row => row.id === 'admin.school.read'))).toBe(false);
    expect(patternCovers(parsePattern('school.reports.*'), fixture.find(row => row.id === 'school.read'))).toBe(false);
  });
});

describe('what a pattern covers on a role a household makes', () => {
  it.each(services)('%s.* covers only what that service declares, in this repository', serviceId => {
    const covered = patternPermissions(serviceId + '.*', declared);
    expect(covered.filter(row => row.serviceId !== serviceId)).toEqual([]);
    expect(covered.filter(row => !permissionPath(row).startsWith(serviceId + '.'))).toEqual([]);
    expect(covered).toEqual(declared.filter(row => row.serviceId === serviceId && canHold(row)));
  });

  it('* covers everything a role can hold, sensitive included, and nothing a mandatory check keeps', () => {
    const all = patternPermissions('*', declared);
    expect(all).toEqual(declared.filter(canHold));
    expect(all.some(row => row.sensitive)).toBe(true);
    expect(all.some(administratorLevel)).toBe(true);
    for (const row of all) {
      expect([row.id, row.scope, row.authority === 'owner']).toEqual([row.id, 'household', false]);
      expect(row.id.startsWith('harness.') || row.id === 'explorer.assume' || row.id.startsWith('admin.') || row.id.startsWith('access.policy.')).toBe(false);
      expect(row.effects.every(effect => ['read', 'write', 'execute'].includes(effect))).toBe(true);
      expect(row.callerKinds ?? ['account']).toContain('account');
    }
    expect(held(given([role('everything', ['*'])]))).toEqual(
      ['fitness.sessions.read', 'nfc.taps.submit', 'school.read', 'school.reports.read', 'school.reports.send', 'school.teacher.write',
        'school.write', 'schoolhouse.read']);
  });

  it('school.* gives the person everything in school, what only administrators could do included, and a deeper prefix gives its own', () => {
    expect(added(given([role('teacher', ['school.*'])]))).toEqual(
      ['school.read', 'school.reports.read', 'school.reports.send', 'school.teacher.write', 'school.write']);
    // The administrator-level ones are marked as handed over by the role, which is what lets a person who is no administrator use them.
    const rows = expandRoleGrants(given([role('teacher', ['school.*'])]), fixture, ctx('pat'));
    expect(rows.filter(row => row.delegated).map(row => row.action).sort()).toEqual(['school.teacher.write']);
    // Named as a parent, a built-in role still gives its reviewed defaults and nothing administrator-level.
    expect(expandRoleGrants(given([role('deputy', [], { parents: ['admin'] })]), fixture, ctx('pat')).some(row => row.delegated)).toBe(false);
    expect(added(given([role('deputy', [], { parents: ['admin'] })]))).toEqual(['school.read']);
    expect(added(given([role('reporter', ['school.reports.*'])]))).toEqual(['school.reports.read', 'school.reports.send']);
    expect(added(given([role('viewer', [{ pattern: 'school.*', effects: ['read'] }])]))).toEqual(['school.read', 'school.reports.read']);
    expect(added(given([role('one', ['school.write'])]))).toEqual(['school.write']);
    // Somebody not given the role holds none of it.
    expect(held(given([role('teacher', ['school.*'])]), fixture, ctx('sam'))).toEqual(['nfc.taps.submit']);
  });

  it('covers a permission added under a held prefix with no change to the policy', () => {
    const policy = given([role('teacher', ['school.*']), role('everything', ['*'])]);
    const later = [...fixture, permission('school.grades.write', 'school', { effects: ['write'] }), permission('printer.print', 'printer', { effects: ['execute'] })];
    expect(held(given([role('teacher', ['school.*'])]), later)).toContain('school.grades.write');
    expect(held(given([role('teacher', ['school.*'])]), later)).not.toContain('printer.print');
    expect(held(policy, later)).toEqual(expect.arrayContaining(['school.grades.write', 'printer.print']));
    expect(describeRoles(policy, later).find(row => row.id === 'teacher').covered)
      .toContainEqual({ action: 'school.grades.write', path: ['teacher'], pattern: 'school.*', wide: true });
  });

  it('selects only eligible pure reads across services, now and later, directly and through a parent', () => {
    const reads = { pattern: '*', effects: ['read'] };
    expect(patternLabel(parsePattern(reads))).toBe('* (read)');
    expect(() => validateRolePolicy(given([role('reader', ['*.read'])]), fixture)).toThrow(/pattern/i);

    const later = [...fixture,
      permission('school.roster', 'school', { authority: 'admin' }),
      permission('fitness.history', 'fitness'),
      permission('school.save.read', 'school', { effects: ['write'] }),
      permission('school.run', 'school', { effects: ['execute'] }),
      permission('school.sync.read', 'school', { effects: ['read', 'write'] }),
      permission('school.device.read', 'school', { callerKinds: ['device'] }),
      permission('fitness.service.read', 'fitness', { callerKinds: ['service'] }),
      permission('school.owner.read', 'school', { authority: 'owner' }),
      permission('admin.enter', 'iam', { authority: 'admin' }),
      permission('access.policy.read', 'iam', { authority: 'admin' }),
      permission('access.sessions.manage', 'iam'),
    ];
    const before = ['fitness.sessions.read', 'school.read', 'school.reports.read', 'schoolhouse.read'];
    const after = [...before, 'fitness.history', 'school.roster'].sort();
    expect(held(given([]), later)).toEqual(['nfc.taps.submit']);
    const reader = role('reader', [reads]);
    const child = role('child', [], { parents: ['reader'] });
    const inherited = given([reader, child]);
    inherited.assignments = inherited.assignments.filter(row => row.roleId === 'child');
    for (const policy of [given([reader]), inherited]) {
      validateRolePolicy(policy, fixture);
      expect(added(policy)).toEqual(before);
      expect(added(policy, later)).toEqual(after);
      const who = ctx('pat');
      const grants = expandRoleGrants(policy, later, who);
      expect(grants.filter(row => row.delegated).map(row => row.action)).toEqual(['school.roster']);
      const restricted = { ...policy, grants: [{ id: 'no', action: 'fitness.history', effect: 'deny',
        mandatory: false, scope: 'household', grantee: { kind: 'person', id: 'pat' } }] };
      const decide = action => resolveGrants(who, action, { type: 'router', id: action.serviceId, householdId: 'home' },
        restricted, 'candidate', grants);
      expect(decide(later.find(row => row.id === 'fitness.history'))).toMatchObject({ effect: 'deny', sources: ['no'] });
      expect(decide(later.find(row => row.id === 'school.roster'))).toMatchObject({ effect: 'allow', delegated: true });
    }
    const schoolOnly = given([role('reader', [{ ...reads, pattern: 'school.*' }])]);
    expect(added(schoolOnly, later)).toEqual(['school.read', 'school.reports.read', 'school.roster']);
  });

  it('reserves creating, adding, inheriting and assigning * (read) for the owner at policy preview', async () => {
    const reader = role('reader', [{ pattern: '*', effects: ['read'] }]);
    const child = role('child', [], { parents: ['reader'] });
    const save = definition => ({ kind: 'saveRole', role: definition });
    const assign = (roleId, subject = { kind: 'person', id: 'pat' }) => ({
      kind: 'assign', assignment: { id: 'give.' + roleId, roleId, subject, resource: null },
    });
    const permissions = [permission('school.read', 'school', { resourceType: 'household' })];
    const descriptor = { scope: 'household', callerKinds: ['account'], surfaces: ['browser'], proof: ['session'] };
    const actions = new ActionCatalog([{ id: 'grants.change', authority: 'admin', ...descriptor },
      { id: 'school.read', ...descriptor }]);
    const catalog = { action: id => actions.action(id), permissions: () => permissions };
    const members = [member('ola', ['owner', 'admin']), member('ada', ['admin']), member('pat')];
    const lookup = (_home, id) => members.find(row => row.accountId === id);
    const directory = { snapshot: () => ({ revision: 1, members }), member: lookup, forAccount: lookup };
    const now = Date.now();
    const identity = person => ({ ...ctx(person.accountId, person.roles),
      session: { id: 'session', authMethod: 'passkey', proofAt: now }, evidence: [{ kind: 'session', expiresAt: now + 60000 }] });
    for (const [roles, candidate] of [
      [[], save(reader)], [[role('reader')], save(reader)], [[reader], save(child)],
      [[reader], assign('reader')], [[reader, child], assign('child')],
      [[reader, child], assign('child', { kind: 'group', id: 'staff' })],
    ]) {
      const policy = { ...given(roles), assignments: [], groups: [{ id: 'staff', personIds: ['pat'] }], grants: [{ id: 'change', action: 'grants.change',
        scope: 'household', effect: 'allow', grantee: { kind: 'role', id: 'admin' } }] };
      const policies = { readForDecision: () => policy };
      const accessService = new AccessService({ catalog, policies, memberships: directory, clock: () => now, audit: () => true });
      const api = createAdministration({ policies, directory, accessService, current: () => true, hash: JSON.stringify,
        permissions: () => permissions, actions: () => [], services: () => [], clock: () => now });
      const preview = person => api.preview(identity(person), { householdId: 'home', ...candidate }, policy.revision);
      expect(await preview(members[0])).toMatchObject({ digest: expect.any(String), diff: { kind: candidate.kind } });
      expect(await preview(members[1])).toEqual({ status: 403 });
      // An administrator can give the same current permission through a service prefix.
      const narrower = save(role('school-reader', [{ pattern: 'school.*', effects: ['read'] }]));
      expect(await api.preview(identity(members[1]), { householdId: 'home', ...narrower }, policy.revision))
        .toMatchObject({ digest: expect.any(String), diff: { kind: 'saveRole' } });
    }
  });

  it('stacks through parent roles, and names the pattern and the role it comes from', () => {
    const policy = given([role('coach', ['fitness.*']), role('teacher', ['school.reports.*'], { parents: ['coach'] })]);
    policy.assignments = policy.assignments.filter(row => row.roleId === 'teacher');
    expect(added(policy)).toEqual(['fitness.sessions.read', 'school.reports.read', 'school.reports.send']);
    const teacher = describeRoles(policy, fixture).find(row => row.id === 'teacher');
    expect(teacher.covered).toContainEqual({ action: 'fitness.sessions.read', path: ['teacher', 'coach'], pattern: 'fitness.*', wide: true });
    expect(teacher.future).toEqual([{ path: ['teacher'], pattern: 'school.reports.*' }, { path: ['teacher', 'coach'], pattern: 'fitness.*' }]);
  });

  it('a personal deny still beats a pattern', () => {
    const policy = { ...given([role('teacher', ['school.*'])]),
      grants: [{ id: 'no', action: 'school.write', effect: 'deny', mandatory: false, scope: 'household', grantee: { kind: 'person', id: 'pat' } }] };
    const who = ctx('pat');
    const action = id => ({ id, scope: 'household' });
    const decide = id => resolveGrants(who, action(id), { type: 'router', id: null, householdId: 'home' }, policy, 'candidate', expandRoleGrants(policy, fixture, who));
    expect(decide('school.write')).toMatchObject({ effect: 'deny', sources: ['no'] });
    expect(decide('school.read').effect).toBe('allow');
  });

  it('refuses a pattern for a service nobody declares, a restricted permission by name, and one written twice', () => {
    const check = patterns => () => validateRolePolicy(given([role('made', patterns)]), fixture);
    expect(check(['school.*', 'fitness.sessions.*', '*', 'school.read', 'school.teacher.write'])).not.toThrow();
    for (const patterns of [['admin.*'], ['nothing.*'], ['admin.roster.write'], ['harness.read'],
      ['explorer.assume'], ['installation.config.read'], ['school.*', 'school.*'], ['*.read']]) expect(check(patterns), patterns.join()).toThrow();
  });
});

describe('what no pattern reaches', () => {
  const everything = given([role('everything', ['*', 'school.*', 'household.*', 'iam.*', 'config.*', 'clock.*', 'harness.*'])]);

  it('the harness, by any pattern, on any role a household makes', () => {
    const got = held(everything, [...fixture, ...declared]);
    expect(got.filter(id => id.startsWith('harness.'))).toEqual([]);
    expect(got).not.toContain('clock.set');
    expect(got).not.toContain('explorer.assume');
    for (const id of harnessRoles) {
      expect(() => validateRolePolicy(given([role(id, ['*'])]), fixture), id).toThrow();
      expect(() => validateRolePolicy({ ...given([]), grants: [{ id: 'x', action: 'school.read', effect: 'allow', scope: 'household', grantee: { kind: 'role', id } }] }, fixture), id).toThrow();
    }
  });

  it('the owner\'s own actions, the administration of access, the installation, and other people\'s own records', () => {
    const access = [permission('admin.enter', 'iam', { resourceType: 'app' }), permission('access.policy.read', 'iam', { authority: 'admin' }),
      permission('access.policy.write', 'iam', { effects: ['write'], authority: 'admin' }), permission('grants.change', 'iam', { effects: ['write'] })];
    const got = held(everything, [...fixture, ...access]);
    for (const id of ['admin.roster.write', 'admin.school.read', 'installation.config.read', 'school.participant.read', ...access.map(row => row.id)]) expect(got, id).not.toContain(id);
    // Nor do the real contracts' own: a role with every pattern cannot enter Admin or change the policy.
    const real = held(everything, declared);
    for (const id of ['admin.enter', 'access.policy.read', 'access.policy.write', 'admin.roster.write', 'admin.profile.write', 'explorer.assume', 'otp.cards.enroll']) {
      expect(declared.some(row => row.id === id), id).toBe(true);
      expect(real, id).not.toContain(id);
    }
  });

  it('another household: a policy gives nothing to a caller of a different one', () => {
    expect(expandRoleGrants(everything, fixture, { ...ctx('pat'), householdId: 'other' })).toEqual([]);
    expect(expandRoleGrants(everything, fixture, { householdId: 'home', actor: { kind: 'account', id: 'pat' }, membership: { ...member('pat'), householdId: 'other' } })).toEqual([]);
    expect(expandRoleGrants({ ...everything, householdId: 'other' }, fixture, ctx('pat'))).toEqual([]);
  });

  it('a device or a service: a pattern is for people', () => {
    const policy = { ...given([role('everything', ['*'])]), assignments: [{ id: 'd', roleId: 'everything', subject: { kind: 'service', id: 'lens' }, resource: { type: 'router', id: 'A' } }] };
    expect(expandRoleGrants(policy, fixture, { householdId: 'home', actor: { kind: 'service', id: 'lens' } })).toEqual([]);
  });
});

describe('the built-in roles, by rule', () => {
  const ids = list => list.map(row => row.id);
  const household = fixture.filter(row => row.scope === 'household' && row.id !== 'explorer.assume' && row.id !== 'harness.read');

  it('the owner holds *, an administrator the same without the owner-only actions, a member the declared defaults', () => {
    expect(ids(builtInRolePermissions('owner', fixture))).toEqual(ids(household));
    expect(ids(builtInRolePermissions('admin', fixture))).toEqual(ids(household).filter(id => id !== 'admin.roster.write'));
    expect(ids(builtInRolePermissions('member', fixture))).toEqual(['nfc.taps.submit']);
    expect(held(given([]), fixture, ctx('ola', ['owner']))).toContain('admin.roster.write');
    expect(held(given([]), fixture, ctx('ada', ['admin']))).not.toContain('admin.roster.write');
    expect(held(given([]), fixture, ctx('ada', ['admin']))).toContain('school.teacher.write');
    expect(held(given([]), fixture, ctx('pat'))).toEqual(['nfc.taps.submit']);
  });

  it('covers a permission declared later without a new revision, and never one only a device or a service calls', () => {
    const later = [...fixture, permission('printer.print', 'printer'), permission('camera.event.write', 'camera', { callerKinds: ['service'] })];
    for (const who of [ctx('ola', ['owner']), ctx('ada', ['admin'])]) {
      expect(held(given([]), later, who)).toContain('printer.print');
      expect(held(given([]), later, who)).not.toContain('camera.event.write');
    }
    expect(held(given([]), later, ctx('pat'))).not.toContain('printer.print');
  });

  it('belongs to verified adult membership: a child, a parent role and an assignment get only the reviewed defaults', () => {
    expect(held(given([]), fixture, ctx('kid', ['admin', 'owner'], 'child'))).toEqual([]);
    expect(held(given([role('deputy', [], { parents: ['admin'] })]))).toEqual(['nfc.taps.submit', 'school.read']);
    const assigned = { ...given([]), assignments: [{ id: 'a', roleId: 'admin', subject: { kind: 'account', id: 'pat' }, resource: null, subjectPersonId: 'pat' }] };
    expect(held(assigned)).toEqual(['nfc.taps.submit', 'school.read']);
  });
});

describe('a whole-service selection of the older kind', () => {
  // The rule it had: the service's reviewed ordinary administrator defaults, with every effect listed.
  const authority = row => row.authority || row.id.startsWith('admin.')
    || ['grants.change', 'household.assign', 'installation.assign', 'access.invite.manage', 'access.sessions.manage', 'explorer.assume'].includes(row.id);
  const before = ({ serviceId, effects }, catalog) => catalog.filter(row => row.scope === 'household' && row.sensitive === false
    && row.effects.length && row.effects.every(effect => ['read', 'write', 'execute'].includes(effect)) && !authority(row)
    && row.defaultRoles?.includes('admin') && row.serviceId === serviceId
    && (effects === '*' || row.effects.every(effect => effects.includes(effect)))).map(row => row.id);
  // The one thing a selection gave that a pattern does not: an ordinary default only a device or a service calls,
  // which no person could use. In this repository there is none, so the two cover the same.
  it('never covered an ordinary default that only a device or a service calls', () => {
    expect(declared.filter(row => row.sensitive === false && row.defaultRoles?.includes('admin') && row.callerKinds && !row.callerKinds.includes('account'))
      .map(row => row.id)).toEqual([]);
  });


  it.each(services.flatMap(serviceId => ['*', ['read'], ['read', 'write']].map(effects => [serviceId, effects])))(
    'on %s with effects %j is read as a pattern that covers exactly what it covered', (serviceId, effects) => {
      const selector = { serviceId, effects, includeFuture: true };
      const policy = given([{ id: 'old', name: 'old', direct: [], parents: [], selectors: [selector] }]);
      const got = describeRoles(policy, declared).find(row => row.id === 'old').direct;
      expect(got).toEqual(before(selector, declared));
      expect(got.filter(id => declared.find(row => row.id === id).sensitive)).toEqual([]);
      const written = withPatterns(policy.roles[0]);
      expect(written).not.toHaveProperty('selectors');
      expect(describeRoles(given([written]), declared).find(row => row.id === 'old').direct).toEqual(got);
    });

  it('becomes an ordinary-only pattern, so it does not gain the sensitive permissions a new pattern covers', () => {
    expect(selectorPattern({ serviceId: 'school', effects: '*', includeFuture: true })).toEqual({ pattern: 'school.*', ordinary: true });
    expect(selectorPattern({ serviceId: 'school', effects: ['write', 'read'], includeFuture: true })).toEqual({ pattern: 'school.*', effects: ['read', 'write'], ordinary: true });
    // One that was not for the future gave nothing of its own: its permissions are named in `direct`.
    expect(selectorPattern({ serviceId: 'school', effects: '*', includeFuture: false })).toBeNull();
    const old = { id: 'old', name: 'old', direct: [], parents: [], selectors: [{ serviceId: 'school', effects: '*', includeFuture: true }] };
    expect(held(given([old]))).toEqual(['nfc.taps.submit', 'school.read']);
    expect(held(given([role('new', ['school.*'])]))).toContain('school.write');
    expect(withPatterns(old)).toEqual({ id: 'old', name: 'old', direct: [], parents: [], patterns: [{ pattern: 'school.*', ordinary: true }] });
    expect(rolePatterns({ patterns: ['school.*'], selectors: old.selectors }).map(patternLabel)).toEqual(['school.*', 'school.* (ordinary only)']);
    expect(withPatterns({ id: 'r', name: 'r', direct: [], parents: [], selectors: [] })).toEqual({ id: 'r', name: 'r', direct: [], parents: [] });
  });
});
