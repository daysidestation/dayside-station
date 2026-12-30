import { describe, expect, it } from 'vitest';
import { createAccessModel } from '../../../../__capabilities/iam/server/application/AccessModel.mjs';
import { liveState, readContractManifests, uncheckedRoutes } from '#composition/access/accessModelSources.mjs';

// An invented household: one administrator, one adult member, one child with no sign-in.
const member = (personId, roles, extra = {}) => ({
  householdId: 'home', personId, accountId: 'account-' + personId, ageClass: 'adult', active: true, revision: 1, roles, ...extra,
});
const roster = { householdId: 'home', members: [
  member('adult-a', ['member', 'admin']), member('adult-b', ['member']), member('child-a', ['member'], { accountId: null, ageClass: 'child' }),
] };
const permission = (id, serviceId, extra = {}) => ({
  id, serviceId, resourceType: 'router', scope: 'household', defaultRoles: ['admin', 'owner'], sensitive: false, resolver: 'registered.dispatch',
  effects: ['read'], callerKinds: ['account'], surfaces: ['browser'], proof: ['session'], ...extra,
});
const operation = (operationId, text, action, extra = {}) => ({
  surfaceId: 'http.' + operationId.split('.')[0], channel: 'http', operation: text, variant: '', action, operationId, access: 'protected', ...extra,
});
const manifests = [
  { owner: '__app_modules/media/media-library', permissions: [permission('media.queue.write', 'media', { effects: ['write'] }), permission('media.read', 'media')],
    operations: [
      operation('media.queue.add', 'POST /api/v1/media/queue', 'media.queue.write'),
      operation('media.queue.next', 'POST /api/v1/media/queue/next', 'media.queue.write'),
      operation('media.list', 'GET /api/v1/list', 'media.read'),
      operation('media.health', 'GET /api/v1/media/health', null, { access: 'public' }),
    ] },
  { owner: 'frontend', permissions: [permission('media.enter', 'media', { resourceType: 'app' })],
    operations: [
      operation('browser.media', '/media', 'media.enter', { channel: 'spa' }),
      operation('browser.media.queue', '/media/queue', 'media.enter', { channel: 'spa' }),
    ] },
];
const allow = (id, action, grantee, extra = {}) => ({ id, action, scope: 'household', effect: 'allow', grantee, ...extra });
const policy = (grants = [], extra = {}) => ({
  householdId: 'home', schema: 'household-access/v1', revision: 4, roles: [], assignments: [], groups: [],
  grants: [
    ...['media.queue.write', 'media.read', 'media.enter'].map(action => allow('starter.admin.' + action, action, { kind: 'role', id: 'admin' })),
    ...grants,
  ], ...extra,
});
const screens = { paired: [
  { id: 'screen-a', label: 'Screen A', areas: [{ id: 'media', act: true }], opens: [
    { operation: 'POST /api/v1/media/queue', area: 'media', kind: 'act' }, { operation: 'GET /api/v1/list', area: 'media', kind: 'view' },
    { operation: 'GET /api/v1/auth/context', area: null, kind: 'view' },
  ] },
  { id: 'screen-b', label: 'Screen B', areas: [{ id: 'school', act: false }], opens: [{ operation: 'GET /api/v1/auth/context', area: null, kind: 'view' }] },
  { id: 'screen-c', label: 'Screen C', paired: false, areas: [], opens: [] },
] };
const services = [
  { id: 'queue-worker', name: 'Queue worker', source: 'services.mjs', live: { sends: [], hears: [] },
    calls: [{ entry: 'POST /media/queue', operation: 'POST /api/v1/media/queue', conditional: false }] },
  { id: 'other-worker', name: 'Other worker', source: 'services.mjs', live: { sends: [], hears: [] },
    calls: [{ entry: 'GET /elsewhere', operation: 'GET /api/v1/elsewhere', conditional: true }] },
];
const model = (overrides = {}) => createAccessModel({
  manifests, policy: policy(), roster, screens, services, mode: 'warn', live: 'on', liveState: 'judged', policySaved: true, ...overrides,
});

describe('who can call an operation', () => {
  it('names the administrator by role, the screen by area and the service by list entry, and nobody else', () => {
    expect(model().operation('media.queue.add').callers).toEqual({
      people: [{ id: 'adult-a', via: { kind: 'role', id: 'admin', pattern: '* (without owner-only actions)' } }],
      screens: [{ id: 'screen-a', via: { area: 'media', kind: 'act' } }],
      services: [{ id: 'queue-worker', via: { entry: 'POST /media/queue' } }],
    });
  });

  it('never gives a screen or a service a role', () => {
    const { callers } = model().operation('media.queue.add');
    for (const entry of [...callers.screens, ...callers.services]) expect(entry.via).not.toHaveProperty('kind', 'role');
    expect(model().role('admin').holders).toEqual([{ kind: 'person', id: 'adult-a', through: 'membership' }]);
  });

  it('a personal deny removes the person', () => {
    const denied = model({ policy: policy([{ id: 'deny.adult-a', action: 'media.queue.write', scope: 'household', effect: 'deny',
      grantee: { kind: 'person', id: 'adult-a' } }]) });
    expect(denied.operation('media.queue.add').callers.people).toEqual([]);
    expect(denied.operation('media.list').callers.people.map(row => row.id)).toEqual(['adult-a']);
  });

  it('a personal allow adds the person as an exception', () => {
    const allowed = model({ policy: policy([allow('allow.adult-b', 'media.queue.write', { kind: 'person', id: 'adult-b' })]) });
    expect(allowed.operation('media.queue.add').callers.people).toEqual([
      { id: 'adult-a', via: { kind: 'role', id: 'admin', pattern: '* (without owner-only actions)' } },
      { id: 'adult-b', via: { kind: 'exception', id: 'allow.adult-b' } },
    ]);
  });

  it('a grant made to a group is named as the group, not as a role or an exception', () => {
    const grouped = model({ policy: policy([allow('allow.group', 'media.queue.write', { kind: 'group', id: 'helpers' })]),
      roster: { ...roster, members: roster.members.map(row => row.personId === 'adult-b' ? { ...row, groups: ['helpers'] } : row) } });
    expect(grouped.operation('media.queue.add').callers.people).toContainEqual({ id: 'adult-b', via: { kind: 'group', id: 'helpers' } });
  });

  it('a member with no account can sign in nowhere, so holds nothing', () => {
    const open = model({ policy: policy([allow('allow.child-a', 'media.read', { kind: 'person', id: 'child-a' })]) });
    expect(open.operation('media.list').callers.people.map(row => row.id)).toEqual(['adult-a']);
    expect(open.principal('person', 'child-a')).toMatchObject({ signIn: false, reason: 'no_account', services: [] });
  });

  it('an operation behind a second door lists only those who hold both', () => {
    const behind = model({
      policy: policy([allow('allow.adult-b', 'media.queue.write', { kind: 'person', id: 'adult-b' })]),
      alsoNeeds: row => row.id === 'media.queue.add' ? ['media.enter'] : [],
    });
    expect(behind.operation('media.queue.add')).toMatchObject({ alsoNeeds: ['media.enter'] });
    expect(behind.operation('media.queue.add').callers.people.map(row => row.id)).toEqual(['adult-a']);
    expect(behind.operation('media.queue.next').callers.people.map(row => row.id)).toEqual(['adult-a', 'adult-b']);
  });

  it('IF11.3: a person who holds the action but not admin.enter is no caller of what sits behind the Admin door', () => {
    const view = model({
      manifests: [{ ...manifests[0], operations: [
        operation('media.manage', 'POST /api/v1/admin/queue', 'media.queue.write'),
        operation('media.queue.add', 'POST /api/v1/media/queue', 'media.queue.write'),
      ] }, manifests[1], { owner: '__capabilities/iam', permissions: [permission('admin.enter', 'iam')], operations: [] }],
      alsoNeeds: row => row.id === 'media.manage' ? ['admin.enter'] : [],
      policy: policy([allow('starter.admin.enter', 'admin.enter', { kind: 'role', id: 'admin' }),
        allow('allow.adult-b', 'media.queue.write', { kind: 'person', id: 'adult-b' })]),
    });
    expect(view.permission('media.queue.write').holders.people.map(row => row.id)).toContain('adult-b');
    expect(view.operation('media.manage').callers.people.map(row => row.id)).toEqual(['adult-a']);
    expect(view.operation('media.queue.add').callers.people.map(row => row.id)).toEqual(['adult-a', 'adult-b']);
  });

  it('IF11.3: a call a service makes only sometimes is named as conditional, in both directions', () => {
    const sometimes = { id: 'sometimes-worker', name: 'Sometimes worker', source: 'services.mjs', live: { sends: [], hears: [] },
      calls: [{ entry: 'GET /list', operation: 'GET /api/v1/list', conditional: true }] };
    const view = model({ services: [...services, sometimes] });
    expect(view.operation('media.list').callers.services).toEqual([{ id: 'sometimes-worker', via: { entry: 'GET /list', conditional: true } }]);
    expect(view.operation('media.queue.add').callers.services).toEqual([{ id: 'queue-worker', via: { entry: 'POST /media/queue' } }]);
    expect(view.principal('service', 'sometimes-worker').calls).toEqual([{ entry: 'GET /list', conditional: true, operation: 'media.list' }]);
  });

  it('requires every declared permission for that variant, without changing its siblings', () => {
    const entry = operation('media.queue', 'POST /api/v1/media/queue', 'media.queue.write');
    const forMember = actions => model({
      manifests: [{ ...manifests[0], operations: [
        { ...entry, variant: 'append', additionalActions: ['media.read'] },
        { ...entry, variant: 'clear' },
      ] }, manifests[1]],
      policy: policy(actions.map(action => allow('grant.' + action, action, { kind: 'person', id: 'adult-b' }))),
    });
    const writeOnly = forMember(['media.queue.write']);
    expect(writeOnly.operation('media.queue~append').callers.people.map(row => row.id)).toEqual(['adult-a']);
    expect(writeOnly.operation('media.queue~clear').callers.people.map(row => row.id)).toEqual(['adult-a', 'adult-b']);
    const both = forMember(['media.queue.write', 'media.read']);
    expect(both.operation('media.queue~append').callers.people.map(row => row.id)).toEqual(['adult-a', 'adult-b']);
    expect(both.operation('media.queue~append').callers.screens.map(row => row.id)).toEqual(['screen-a']);
    expect(both.operation('media.queue~append').callers.services.map(row => row.id)).toEqual(['queue-worker']);
  });

  it('combines declared and Admin requirements once in both directions and excludes the primary action', () => {
    const view = model({
      manifests: [{ ...manifests[0], operations: [
        operation('media.manage', 'POST /api/v1/admin/queue', 'media.queue.write',
          { additionalActions: ['media.read', 'admin.enter'] }),
      ] }, { owner: '__capabilities/iam', permissions: [permission('admin.enter', 'iam')], operations: [] }],
      alsoNeeds: () => ['admin.enter', 'media.queue.write'],
    });
    expect(view.operation('media.manage').alsoNeeds.toSorted()).toEqual(['admin.enter', 'media.read']);
    for (const id of ['media.read', 'admin.enter']) {
      expect(view.permission(id).alsoNeededFor.map(row => row.id)).toEqual(['media.manage']);
      expect(view.permission(id).operations).toEqual([]);
    }
    expect(view.permission('media.queue.write').alsoNeededFor).toEqual([]);
    expect(view.permission('media.queue.write').operations.map(row => row.id)).toEqual(['media.manage']);
  });

  it('keeps an unresolved requirement visible but never implies a person satisfies it', () => {
    const view = model({ manifests: [{ ...manifests[0], operations: [
      operation('media.draft', 'POST /api/v1/media/draft', 'media.queue.write', { additionalActions: ['missing.read'] }),
    ] }] });
    const draft = view.operation('media.draft');
    expect(draft.alsoNeeds).toEqual(['missing.read']);
    expect(draft.callers.people).toEqual([]);
  });

  it('ignores malformed extra requirements on a broken declaration and still reads the good owner', () => {
    const view = model({ manifests: [...manifests, { owner: 'broken', invalid: true, operations: [
      operation('broken.op', 'POST /api/v1/broken', 'media.queue.write', { additionalActions: { bad: 'media.read' } }),
    ] }] });
    expect(view.operation('broken.op')).toMatchObject({ invalid: true, alsoNeeds: [], callers: { people: [] } });
    expect(view.permission('media.read').alsoNeededFor).toEqual([]);
    expect(view.permission('media.read').operations.map(row => row.id)).toEqual(['media.list']);
  });

  it('a public operation lists no callers: it is open, and its access class says so', () => {
    expect(model().operation('media.health')).toMatchObject({ access: 'public', action: null, callers: { people: [], screens: [], services: [] } });
  });
});

describe('who holds a permission', () => {
  it('is the union of the callers of its operations', () => {
    const view = model({ policy: policy([allow('allow.adult-b', 'media.queue.write', { kind: 'person', id: 'adult-b' })]) });
    const found = view.permission('media.queue.write');
    const union = kind => [...new Map(found.operations.flatMap(row => view.operation(row.id).callers[kind]).map(row => [row.id, row])).values()]
      .sort((a, b) => a.id.localeCompare(b.id));
    expect(found.holders).toEqual({ people: union('people'), screens: union('screens'), services: union('services') });
    expect(found.holders.people.map(row => row.id)).toEqual(['adult-a', 'adult-b']);
    expect(found.holders.screens.map(row => row.id)).toEqual(['screen-a']);
    expect(found.holders.services.map(row => row.id)).toEqual(['queue-worker']);
  });

  it('shows the operations that need it and the roles that grant it', () => {
    expect(model().permission('media.queue.write')).toMatchObject({
      id: 'media.queue.write', serviceId: 'media', effects: ['write'], scope: 'household', sensitive: false, defaultRoles: ['admin', 'owner'],
      operations: [{ id: 'media.queue.add' }, { id: 'media.queue.next' }],
    });
    expect(model().permission('media.queue.write').roles).toContainEqual({ id: 'admin', how: 'direct' });
    expect(model().permission('nothing.here')).toBeNull();
  });

  it('a household role holds what it names and what it inherits, and its holders are the people assigned', () => {
    const custom = model({ policy: policy([], {
      roles: [{ id: 'helper', name: 'Helper', direct: ['media.read'], parents: [], selectors: [] },
        { id: 'lead', name: 'Lead', direct: ['media.queue.write'], parents: ['helper'], selectors: [] }],
      assignments: [{ id: 'assign.lead', roleId: 'lead', subject: { kind: 'person', id: 'adult-b' }, resource: null }],
    }) });
    expect(custom.role('lead')).toMatchObject({
      id: 'lead', builtIn: false, direct: ['media.queue.write'], inherited: [{ id: 'media.read', from: 'helper' }],
      holders: [{ kind: 'person', id: 'adult-b', through: 'assignment' }],
    });
    expect(custom.operation('media.list').callers.people).toContainEqual({ id: 'adult-b', via: { kind: 'role', id: 'lead' } });
    expect(custom.role('nobody')).toBeNull();
  });
});

describe('what a role holds, as patterns', () => {
  const school = { owner: '__app_modules/learning/school', permissions: [
    permission('school.read', 'school', { sensitive: true, defaultRoles: [] }),
    permission('school.reports.send', 'school', { effects: ['read', 'execute'], sensitive: true, defaultRoles: [] }),
    permission('school.teacher.write', 'school', { effects: ['write'], authority: 'admin', sensitive: true, defaultRoles: [] }),
    permission('school.participant.read', 'school', { scope: 'person', sensitive: true, defaultRoles: [] }),
    permission('admin.school.read', 'school', { authority: 'admin', sensitive: true, defaultRoles: [] }),
    permission('admin.roster.write', 'household', { effects: ['write'], authority: 'owner', sensitive: true, defaultRoles: [] }),
  ], operations: [operation('school.list', 'GET /api/v1/school', 'school.read'), operation('school.nightly', 'school nightly', 'school.reports.send', { channel: 'job', surfaceId: 'jobs' })] };
  const withRoles = (roles, extra = {}, members = roster.members) => model({ manifests: [...manifests, school], policy: policy([], { roles,
    assignments: [{ id: 'assign', roleId: roles.at(-1).id, subject: { kind: 'person', id: 'adult-b' }, resource: null }], ...extra }),
  roster: { householdId: 'home', members: [...members, member('adult-o', ['member', 'owner'])] } });
  const teacher = { id: 'teacher', name: 'Teacher', direct: [], parents: [], patterns: ['school.*'] };
  const lead = { id: 'lead', name: 'Lead', direct: ['media.read'], parents: ['teacher'], patterns: [{ pattern: 'media.*', effects: ['write'] }] };

  it('matches assignment pins to local members in the index and both details', () => {
    const assignments = [
      { subject: { kind: 'account', id: 'account-adult-a' }, subjectHomeId: 'elsewhere', subjectPersonId: 'adult-a' },
      { subject: { kind: 'account', id: 'account-adult-a' }, subjectPersonId: 'former-person' },
      { subject: { kind: 'person', id: 'adult-a' }, subjectAccountId: 'former-account' },
      { subject: { kind: 'group', id: 'helpers' }, subjectMembers: [
        { personId: 'adult-a', accountId: 'former-account' }, { personId: 'adult-b', accountId: 'account-adult-b' },
      ] },
    ].map((row, index) => ({ id: 'assignment-' + index, roleId: 'lead', resource: null, ...row }));
    const view = withRoles([teacher, lead], { assignments, groups: [{ id: 'helpers', personIds: ['adult-a', 'adult-b'] }] });
    const index = view.summary().index;
    expect(index.roles.find(row => row.id === 'lead').peopleCount).toBe(1);
    expect(view.role('lead').holders).toEqual([{ kind: 'person', id: 'adult-b', through: 'assignment' }]);
    for (const id of ['adult-a', 'adult-b']) {
      const count = id === 'adult-b' ? 1 : 0;
      expect(index.people.find(row => row.id === id).roleCount).toBe(count);
      expect(view.principal('person', id).roles.filter(row => row.id === 'lead')).toHaveLength(count);
    }
  });

  it.each(['person', 'account', 'group'])('excludes a child from a pinned %s assignment just as grant expansion does', kind => {
    const child = member('child', ['member'], { ageClass: 'child' });
    const subject = {
      person: { subject: { kind, id: child.personId }, subjectAccountId: child.accountId },
      account: { subject: { kind, id: child.accountId }, subjectPersonId: child.personId },
      group: { subject: { kind, id: 'helpers' }, subjectMembers: [{ personId: child.personId, accountId: child.accountId }] },
    }[kind];
    const view = model({ roster: { householdId: 'home', members: [child] }, policy: policy([], {
      roles: [teacher, lead], groups: [{ id: 'helpers', personIds: [child.personId] }],
      assignments: [{ id: 'assignment', roleId: 'lead', resource: null, ...subject }],
    }) });
    const index = view.summary().index;
    expect(index.people[0].roleCount).toBe(0);
    expect(index.roles.find(row => row.id === 'lead').peopleCount).toBe(0);
    expect(view.role('lead').holders).toEqual([]);
    expect(view.principal('person', child.personId).roles.map(row => row.id)).not.toContain('lead');
  });

  it('matches personal settings by kind even when account and person IDs overlap', () => {
    const view = model({ policy: policy([
      allow('person-setting', 'media.read', { kind: 'person', id: 'adult-b' }),
      allow('account-setting', 'media.read', { kind: 'account', id: 'account-adult-b' }),
      allow('other-account', 'media.enter', { kind: 'account', id: 'adult-b' }),
      allow('other-person', 'media.queue.write', { kind: 'person', id: 'account-adult-b' }),
    ]) });
    expect(view.summary().index.people.find(row => row.id === 'adult-b').personalSettingCount).toBe(1);
    expect(view.principal('person', 'adult-b').exceptions.map(row => row.id)).toEqual(['person-setting', 'account-setting']);
  });

  it('counts distinct assignments, personal settings, paired screens and inherited patterns', () => {
    const assignments = [
      ['person', 'adult-b'], ['account', 'account-adult-b'], ['group', 'helpers'],
      ['device', 'screen-a'], ['device', 'screen-c'], ['device', 'other-device'],
    ].map(([kind, id], index) => ({ id: 'assignment-' + index, roleId: 'lead', subject: { kind, id }, resource: null }));
    const view = model({
      policy: policy([
        allow('one', 'media.read', { kind: 'person', id: 'adult-b' }),
        allow('two', 'media.read', { kind: 'account', id: 'account-adult-b' }),
        allow('three', 'media.enter', { kind: 'account', id: 'adult-b' }),
        allow('four', 'media.queue.write', { kind: 'person', id: 'account-adult-b' }),
      ], { roles: [teacher, lead], assignments, groups: [{ id: 'helpers', personIds: ['adult-b'] }] }),
      screens: { paired: [{ ...screens.paired[0], lastSeenAt: 100, areas: [{ id: 'media', act: true, extra: 1 }] }, ...screens.paired.slice(1)] },
      services: [{ ...services[0], lastCalledAt: 200, calls: [...services[0].calls, ...services[0].calls, { operation: '/media' }] }, services[1]],
    });
    const index = view.summary().index;
    expect(index.people).toEqual([
      { id: 'adult-a', signIn: true, place: 'admin', roleCount: 0, personalSettingCount: 0 },
      { id: 'adult-b', signIn: true, place: 'member', roleCount: 1, personalSettingCount: 1 },
      { id: 'child-a', signIn: false, place: 'member', roleCount: 0, personalSettingCount: 0 },
    ]);
    expect(index.roles).toContainEqual({ id: 'lead', name: 'Lead', builtIn: false, peopleCount: 1, screenCount: 1, patternCount: 2 });
    expect(index.roles).toContainEqual({ id: 'teacher', name: 'Teacher', builtIn: false, peopleCount: 0, screenCount: 0, patternCount: 1 });
    expect(index.screens[0]).toEqual({ id: 'screen-a', label: 'Screen A', paired: true, areas: [{ id: 'media', act: true }], lastSeenAt: 100 });
    expect(index.services).toEqual([
      { id: 'other-worker', label: 'Other worker', apiCount: 0, lastCalledAt: null },
      { id: 'queue-worker', label: 'Queue worker', apiCount: 1, lastCalledAt: 200 },
    ]);
  });

  it('keeps unavailable counts and observations distinct from measured zeros', () => {
    const index = model({ policy: null }).summary().index;
    expect(index.people[0]).toMatchObject({ place: 'admin', roleCount: null, personalSettingCount: null });
    expect(index.screens[0].lastSeenAt).toBeNull();
    expect(index.roles.find(row => row.id === 'member')).toMatchObject({ peopleCount: null, screenCount: null, patternCount: 0 });
    expect(model({ roster: null, screens: null }).summary().index.roles[0]).toMatchObject({ peopleCount: null, screenCount: null });
    const partial = model({ policy: null, roster: { ...roster, members: [member('adult', ['member', 'reader'])] } });
    expect(partial.summary().index.roles.find(row => row.id === 'reader').patternCount).toBeNull();
  });

  it('keeps directly named permissions inherited from different parent roles on separate branches', () => {
    const editor = { id: 'editor', name: 'Editor', parents: [], direct: ['media.queue.write'] };
    const reader = { id: 'reader', name: 'Reader', parents: [], direct: ['media.read'] };
    const lead = { id: 'lead', name: 'Lead', direct: [], parents: ['editor', 'reader'] };
    const view = withRoles([editor, reader, lead]);
    const detail = view.principal('person', 'adult-b', { sources: 'branch' });
    expect(detail.services.find(row => row.serviceId === 'media').branches).toEqual([
      { via: { kind: 'role', id: 'lead', from: 'editor' }, permissions: [{ id: 'media.queue.write' }] },
      { via: { kind: 'role', id: 'lead', from: 'reader' }, permissions: [{ id: 'media.read' }] },
    ]);
    const flat = view.principal('person', 'adult-b').services.find(row => row.serviceId === 'media');
    expect(flat.permissions.map(entry => entry.via)).toEqual([editor, reader].map(() => ({ kind: 'role', id: 'lead' })));
  });

  it('groups permissions by the complete winning source and keeps own on individual permissions', () => {
    const view = withRoles([teacher, lead], { grants: [
      allow('group.read', 'media.enter', { kind: 'group', id: 'helpers' }),
      allow('personal.read', 'school.participant.read', { kind: 'person', id: 'adult-b' }, { scope: 'self' }),
    ] }, roster.members.map(row => row.personId === 'adult-b' ? { ...row, groups: ['helpers'] } : row));
    const grouped = view.principal('person', 'adult-b', { sources: 'branch' });
    const flat = view.principal('person', 'adult-b');
    expect(grouped.services).toEqual([
      { serviceId: 'media', operations: 5, branches: [
        { via: { kind: 'role', id: 'lead', pattern: 'media.* (write)' }, permissions: [{ id: 'media.queue.write' }] },
        { via: { kind: 'role', id: 'lead' }, permissions: [{ id: 'media.read' }] },
        { via: { kind: 'group', id: 'helpers' }, permissions: [{ id: 'media.enter' }] },
      ] },
      { serviceId: 'school', operations: 2, branches: [
        { via: { kind: 'role', id: 'lead', pattern: 'school.*', from: 'teacher' }, permissions: [{ id: 'school.read' }, { id: 'school.reports.send' }, { id: 'school.teacher.write' }] },
        { via: { kind: 'exception', id: 'personal.read' }, permissions: [{ id: 'school.participant.read', own: true }] },
      ] },
    ]);
    expect({ ...grouped, services: flat.services }).toEqual(flat);
  });

  it('shows the few patterns, its parents\' with the parent named, and what they cover today by app', () => {
    const view = withRoles([teacher, lead]);
    expect(view.role('teacher')).toMatchObject({
      patterns: [{ pattern: 'school.*', label: 'school.*', from: 'teacher', inherited: false }],
      direct: [], selected: ['school.read', 'school.reports.send', 'school.teacher.write'],
      // A blanket is a blanket: one of the three was an administrator's alone before the role held it.
      covers: { total: 3, sensitive: 3, administratorLevel: 1, apps: [{ app: '__app_modules/learning/school', serviceId: 'school', count: 3, of: 5 }],
        // Under `school.*` by name and kept by a mandatory check: the Admin console's own, and one person's own records.
        withheld: { administratorOnly: 1, ownerOnly: 0, personal: 1, installation: 0, other: 0 } },
    });
    expect(view.role('lead')).toMatchObject({
      patterns: [{ pattern: 'media.*', effects: ['write'], label: 'media.* (write)', from: 'lead', inherited: false },
        { pattern: 'school.*', label: 'school.*', from: 'teacher', inherited: true }],
      direct: ['media.read'], selected: ['media.queue.write'], inherited: [{ id: 'school.read', from: 'teacher' }, { id: 'school.reports.send', from: 'teacher' },
        { id: 'school.teacher.write', from: 'teacher' }],
      covers: { total: 5, administratorLevel: 1, apps: [{ serviceId: 'school', count: 3, of: 5 }, { serviceId: 'media', count: 2, of: 2 }] },
    });
  });

  it('shows the owner as *, an administrator as * without the owner-only actions, and a member with no pattern', () => {
    const view = withRoles([teacher]);
    expect(view.role('owner')).toMatchObject({ patterns: [{ pattern: '*', label: '*', from: 'owner', inherited: false }], covers: { total: 8, withheld: { personal: 1, ownerOnly: 0 } } });
    expect(view.role('admin')).toMatchObject({ patterns: [{ pattern: '*', without: 'owner-only', label: '* (without owner-only actions)' }],
      covers: { total: 7, withheld: { ownerOnly: 1, personal: 1 } } });
    expect(view.role('member')).toMatchObject({ patterns: [], covers: { total: 0 } });
    // The owner holds the owner-only action, the administrator does not, through membership alone.
    expect(view.permission('admin.roster.write').holders.people).toEqual([{ id: 'adult-o', via: { kind: 'role', id: 'owner', pattern: '*' } }]);
  });

  it('names, for a permission and an operation, the pattern through which each role and person is covered', () => {
    const view = withRoles([teacher, lead]);
    expect(view.permission('school.read')).toMatchObject({ id: 'school.read', path: 'school.read' });
    expect(view.permission('admin.school.read').path).toBe('school.admin.read');
    expect(view.permission('school.read').roles).toEqual([
      { id: 'admin', how: 'default', pattern: '* (without owner-only actions)' },
      { id: 'lead', how: 'inherited', pattern: 'school.*', from: 'teacher' },
      { id: 'owner', how: 'default', pattern: '*' },
      { id: 'teacher', how: 'default', pattern: 'school.*' },
    ]);
    expect(view.permission('media.read').roles).toContainEqual({ id: 'lead', how: 'direct' });
    expect(view.operation('school.list')).toMatchObject({ permission: { id: 'school.read', path: 'school.read' } });
    expect(view.operation('school.list').callers.people).toEqual([
      { id: 'adult-a', via: { kind: 'role', id: 'admin', pattern: '* (without owner-only actions)' } },
      { id: 'adult-b', via: { kind: 'role', id: 'lead', pattern: 'school.*', from: 'teacher' } },
      { id: 'adult-o', via: { kind: 'role', id: 'owner', pattern: '*' } },
    ]);
    // The teacher's pattern hands over what an administrator alone could do in school, and nothing of the kind elsewhere.
    expect(view.permission('school.teacher.write').holders.people).toContainEqual({ id: 'adult-b', via: { kind: 'role', id: 'lead', pattern: 'school.*', from: 'teacher' } });
    expect(view.permission('admin.roster.write').holders.people.map(row => row.id)).toEqual(['adult-o']);
    // "The whole app" is the few prefixes listed for it.
    expect(view.permission('admin.school.read').holders.people.map(row => row.id)).toEqual(['adult-a', 'adult-o']);
    expect(view.summary().apps).toContainEqual({ app: '__app_modules/learning/school', grantable: 3,
      prefixes: [{ pattern: 'household.*', serviceId: 'household', declared: 1, grantable: 0, administratorLevel: 0 },
        { pattern: 'school.*', serviceId: 'school', declared: 5, grantable: 3, administratorLevel: 1 }] });
  });

  it('reads a whole-service selection of the older kind as an ordinary-only pattern', () => {
    const view = withRoles([{ id: 'old', name: 'Old', direct: [], parents: [], selectors: [{ serviceId: 'media', effects: ['read'], includeFuture: true }] }]);
    expect(view.role('old')).toMatchObject({ patterns: [{ pattern: 'media.*', effects: ['read'], ordinary: true, label: 'media.* (read; ordinary only)' }],
      selected: ['media.enter', 'media.read'] });
  });

  it('lists what runs without a person, read-only: services, jobs and the harness roles of a test installation', () => {
    const system = withRoles([teacher]).system();
    expect(system).toMatchObject({ readOnly: true,
      services: [{ id: 'other-worker', label: 'Other worker', calls: [{ entry: 'GET /elsewhere', conditional: true }] },
        { id: 'queue-worker', source: 'services.mjs', calls: [{ entry: 'POST /media/queue', conditional: false }] }],
      jobs: [{ id: 'school.nightly', name: 'school nightly', serviceId: 'school', permission: 'school.reports.send' }] });
    expect(system.harnessRoles).toHaveLength(8);
    expect(system.harnessRoles[0]).toEqual({ id: 'oculusDei', capability: '*.read', meaning: expect.stringMatching(/test run/), testInstallationOnly: true, grantable: false });
    expect(system.harnessRoles.at(-1)).toMatchObject({ id: 'opusDei', capability: 'all seven', grantable: false });
    // None of them is a role of the household.
    expect(withRoles([teacher]).summary().index.roles.map(row => row.id)).toEqual(['admin', 'member', 'owner', 'teacher']);
    expect(withRoles([teacher]).role('opusDei')).toBeNull();
  });
});

describe('one person, screen or service', () => {
  it('says how each gets access and what it can do, by service', () => {
    const view = model();
    expect(view.principal('person', 'adult-a')).toMatchObject({
      kind: 'person', id: 'adult-a', signIn: true, roles: [{ id: 'admin', through: 'membership' }, { id: 'member', through: 'membership' }],
      services: [{ serviceId: 'media', operations: 5 }],
    });
    expect(view.principal('screen', 'screen-a')).toMatchObject({
      kind: 'screen', paired: true, areas: [{ id: 'media', act: true }], undeclared: ['GET /api/v1/auth/context'],
      services: [{ serviceId: 'media', operations: [{ id: 'media.queue.add', via: { area: 'media', kind: 'act' } }, { id: 'media.list', via: { area: 'media', kind: 'view' } }] }],
    });
    expect(view.principal('screen', 'screen-c')).toMatchObject({ paired: false, services: [] });
    expect(view.principal('service', 'other-worker')).toMatchObject({
      kind: 'service', readOnly: true, source: 'services.mjs', calls: [{ entry: 'GET /elsewhere', conditional: true, operation: null }], services: [],
    });
    expect(view.principal('service', 'queue-worker').calls).toEqual([{ entry: 'POST /media/queue', conditional: false, operation: 'media.queue.add' }]);
    for (const [kind, id] of [['person', 'nobody'], ['screen', 'nothing'], ['service', 'nothing'], ['role', 'admin']]) {
      expect(view.principal(kind, id)).toBeNull();
    }
  });
});

describe('the summary', () => {
  it('counts what it can and says why for what it cannot', () => {
    const summary = model().summary();
    expect(summary).toMatchObject({
      mode: 'warn', live: 'on', liveState: 'judged', policyRevision: 4, policySaved: true,
      counts: { people: 3, screens: 2, services: 2, roles: 3, permissions: 3, apis: 4, views: 2 }, invalid: 0,
    });
    expect(summary.counts.views).toBe(manifests.flatMap(row => row.operations).filter(row => row.channel === 'spa').length);
    const blind = model({ roster: null, screens: null, policy: null, reasons: { screens: 'pairing_records_unreadable' } }).summary();
    expect(blind.counts).toMatchObject({ people: null, screens: null, roles: null, apis: 4 });
    expect(blind.reasons).toEqual({ people: 'member_list_unavailable', screens: 'pairing_records_unreadable', roles: 'policy_unavailable' });
    expect(blind.policySaved).toBe(false);
  });

  it('says what the judge does not check', () => {
    const summary = model({ liveState: 'open', unchecked: { routes: 1, withoutRule: 0, operations: ['GET /api/v1/list'] } }).summary();
    expect(summary.unchecked).toMatchObject({ routes: 1, withoutRule: 0, live: true, undeclared: null });
    expect(model({ unchecked: { operations: ['GET /api/v1/list'] } }).operation('media.list').unchecked).toBe(true);
    expect(model().summary().unchecked).toMatchObject({ routes: null, reasons: { routes: 'routes_not_surveyed' } });
  });

  it('a contract with an error is counted as invalid, and the other services are still listed', () => {
    const broken = { owner: '__app_modules/games/chess', invalid: true, errors: ['/operations/0 must have required property access'],
      operations: [{ operationId: 'chess.move', operation: 'POST /api/v1/chess/move', channel: 'http', action: 'chess.write' }, 'nonsense'] };
    const view = model({ manifests: [...manifests, broken, { owner: '__app_modules/games/arcade', invalid: true, errors: ['unreadable'] }] });
    const summary = view.summary();
    expect(summary.invalid).toBe(1);
    expect(summary.invalidContracts).toEqual([
      { owner: '__app_modules/games/chess', operations: 2, errors: ['/operations/0 must have required property access'] },
      { owner: '__app_modules/games/arcade', operations: null, errors: ['unreadable'] },
    ]);
    expect(summary.counts).toMatchObject({ apis: 4, views: 2, permissions: 3 });
    expect(view.operation('chess.move')).toMatchObject({ invalid: true, access: 'invalid', callers: { people: [], screens: [], services: [] } });
    expect(view.operations({ query: 'media' }).total).toBe(6);
  });
});

describe('finding things', () => {
  it('lists operations and views by words, in pages', () => {
    const view = model();
    expect(view.operations().total).toBe(6);
    expect(view.operations({ query: 'queue post' }).items.map(row => row.id)).toEqual(['media.queue.add', 'media.queue.next']);
    expect(view.operations({ channel: 'spa' }).items.map(row => row.id)).toEqual(['browser.media', 'browser.media.queue']);
    expect(view.operations({ limit: 2, offset: 1 }).items.map(row => row.id)).toEqual(['media.queue.next', 'media.list']);
    expect(view.operations({ query: 'queue' }).items[0]).toEqual({
      id: 'media.queue.add', channel: 'http', operation: 'POST /api/v1/media/queue', serviceId: 'media', action: 'media.queue.write', access: 'protected',
    });
  });

  it('searches operations, views, permissions and roles together, at most fifty', () => {
    const many = { owner: '__app_modules/media/feed', permissions: [], operations: Array.from({ length: 80 }, (_, index) =>
      operation('feed.queue.' + index, 'GET /api/v1/feed/queue/' + index, null, { access: 'public' })) };
    const view = model({ manifests: [...manifests, many], policy: policy([], {
      roles: [{ id: 'queue-keeper', name: 'Queue keeper', direct: ['media.queue.write'], parents: [], selectors: [] }] }) });
    const found = view.search('queue');
    expect(found).toHaveLength(50);
    expect(new Set(found.map(row => row.kind))).toEqual(new Set(['service', 'role', 'permission', 'operation', 'view']));
    // What starts with the word comes before what only contains it.
    expect(found.slice(0, 2)).toEqual([{ kind: 'service', id: 'queue-worker', label: 'Queue worker' }, { kind: 'role', id: 'queue-keeper', label: 'Queue keeper' }]);
    expect(view.search('media.queue.write')[0]).toEqual({ kind: 'permission', id: 'media.queue.write', label: 'media.queue.write' });
    expect(view.search('screen a')).toEqual([{ kind: 'screen', id: 'screen-a', label: 'Screen A' }]);
    expect(view.search('adult-b')).toEqual([{ kind: 'person', id: 'adult-b', label: 'adult-b' }]);
    expect(view.search('')).toEqual([]);
    expect(view.search('', { kind: 'service' }).map(row => row.id)).toEqual(['queue-worker', 'other-worker']);
  });

  it('pages the matches past the first fifty and says how many there are in all', () => {
    const many = { owner: '__app_modules/media/feed', permissions: [], operations: Array.from({ length: 80 }, (_, index) =>
      operation('feed.queue.' + index, 'GET /api/v1/feed/queue/' + index, null, { access: 'public' })) };
    const view = model({ manifests: [...manifests, many] });
    const all = view.searchPage('feed.queue', { kind: 'operation' });
    expect(all.total).toBe(80);
    expect(all.results).toEqual(view.search('feed.queue', { kind: 'operation' }));
    const second = view.searchPage('feed.queue', { kind: 'operation', offset: 50 });
    expect(second.total).toBe(80);
    expect(second.results).toHaveLength(30);
    expect(new Set([...all.results, ...second.results].map(row => row.id)).size).toBe(80);
    expect(view.searchPage('feed.queue', { kind: 'operation', offset: 75, limit: 500 }).results).toHaveLength(5);
    expect(view.searchPage('feed.queue', { kind: 'operation', offset: 'x', limit: -3 }).results).toHaveLength(1);
    expect(view.searchPage('', {})).toEqual({ results: [], total: 0 });
  });
});

describe('reading the contracts', () => {
  const good = owner => ({ version: 1, owner, permissions: [permission('thing.read', 'thing', { label: 'Read a fixture' })],
    operations: [operation('thing.list', 'GET /api/v1/thing', 'thing.read', { http: { responses: { 200: { description: 'ok' } } } })] });

  it('keeps a contract with an error as invalid and reads the rest, without throwing', () => {
    const files = {
      'good': good('good'),
      // No access class: the schema refuses it.
      'bad-schema': { version: 1, owner: 'bad-schema', permissions: [], operations: [{ operationId: 'bad.one', operation: 'GET /api/v1/bad', channel: 'http' }] },
    };
    const read = readContractManifests(['good', 'bad-schema', 'unreadable'], ([owner]) => {
      if (!files[owner]) throw new Error('cannot read ' + owner);
      return [files[owner]];
    });
    expect(read.map(row => [row.owner, row.invalid === true])).toEqual([['good', false], ['bad-schema', true], ['unreadable', true]]);
    expect(read[0].operations).toHaveLength(1);
    expect(read[1].operations).toHaveLength(1);
    expect(read[1].errors.length).toBeGreaterThan(0);
    expect(read[2]).toMatchObject({ errors: ['cannot read unreadable'] });
    const summary = createAccessModel({ manifests: read }).summary();
    expect(summary.invalid).toBe(1);
    expect(summary.counts.apis).toBe(1);
  });

  it('reads every installed contract in this repository', () => {
    const read = readContractManifests();
    expect(read.length).toBeGreaterThan(40);
    expect(read.filter(row => row.invalid).map(row => row.owner)).toEqual([]);
    const summary = createAccessModel({ manifests: read }).summary();
    expect(summary.counts.views).toBeGreaterThan(100);
    expect(summary.counts.apis).toBeGreaterThan(1000);
  });

  it('keeps the secondary read on all five NFC operations and counts each operation only at its primary action', () => {
    const view = createAccessModel({ manifests: readContractManifests(['__capabilities/device-dispatch']) });
    const read = {
      'nfc.tags.read': ['nfc.admin~map', 'nfc.admin~remove', 'nfc.taps'],
      'nfc.household.read': ['nfc.household~map', 'nfc.household~remove'],
    };
    for (const [permissionId, ids] of Object.entries(read)) {
      for (const id of ids) expect(view.operation(id).alsoNeeds, id).toEqual([permissionId]);
      const detail = view.permission(permissionId);
      expect(detail.alsoNeededFor.map(row => row.id).sort()).toEqual(ids);
      expect(detail.operations.map(row => row.id)).toEqual([permissionId === 'nfc.tags.read' ? 'nfc.admin~read' : 'nfc.household~read']);
      expect(view.permissionTree().permissions.find(row => row.id === permissionId).operations).toBe(1);
    }
    expect(view.operation('nfc.admin~read').alsoNeeds).toEqual([]);
  });
});

describe('the mode, from the switches as they are', () => {
  it('names the existing states and changes none', () => {
    expect(liveState({ record: null })).toBe('open');
    expect(liveState({ record: { enabled: true } })).toBe('open');
    expect(liveState({ record: { enabled: false, warn: true } })).toBe('judged');
    expect(liveState({ record: { enabled: true, warn: true }, liveEnforced: true })).toBe('enforced');
    expect(liveState({ record: { enabled: true, warn: true, live: false }, liveEnforced: false })).toBe('judged');
    expect(liveState({ record: { enabled: true, live: false }, liveEnforced: false })).toBe('open');
  });
});

describe('what the judge cannot speak for', () => {
  it('counts routes whose handler checks its own proof, and routes with no rule', () => {
    const layers = [{}, {}, {}, {}];
    const rules = new Map([[layers[0], { nativeContract: true }], [layers[1], { deviceBinding: 'embedded' }], [layers[2], { action: 'thing.read' }]]);
    const survey = {
      routes: new Map([
        [layers[0], [{ operation: 'POST /api/v1/a' }]], [layers[1], [{ operation: 'GET /api/v1/b', mountedOperation: 'GET /api/v1/mounted/b' }]],
        [layers[2], [{ operation: 'GET /api/v1/c' }]], [layers[3], [{ operation: 'GET /api/v1/d', surfaceId: 'unattributed-http' }, { operation: 'GET /api/v1/e' }]],
      ]),
      rules: { ruleFor: layer => rules.get(layer) ?? null },
    };
    expect(uncheckedRoutes(survey)).toMatchObject({ routes: 2, withoutRule: 1, operations: ['GET /api/v1/mounted/b', 'POST /api/v1/a'],
      withoutRuleRoutes: [{ id: null, method: 'GET', path: '/api/v1/d' }], undeclared: null, undeclaredRoutes: null });
    expect(uncheckedRoutes(null)).toEqual({ routes: null, withoutRule: null, operations: [], reason: 'routes_not_surveyed' });
  });

  it('matches mounted methods, surfaces and selector variants against declarations, independent of rule coverage', () => {
    const named = { channel: 'http', surfaceId: 'unattributed-http', operation: 'GET /thing', mountedOperation: 'GET /api/v1/thing' };
    const select = { channel: 'http', surfaceId: 'http.media', operation: 'POST /choose', variants: ['one', 'two'] };
    const mounted = [named, select, { ...named, mountedOperation: 'HEAD /api/v1/thing' },
      { ...select, variants: undefined, operation: 'POST /other' }, { channel: 'ws', operation: 'subscribe' }];
    const survey = { mounted, opaque: [], routes: new Map([[{}, [named, named]], [{}, [mounted[2]]]]), rules: { ruleFor: () => null } };
    const declarations = [{ operations: [
      { ...named, operation: named.mountedOperation, operationId: 'thing.read' },
      { ...select, variant: 'one', operationId: 'media.choose' },
      { ...select, surfaceId: 'different', variant: 'two', operationId: 'elsewhere.choose' },
      { ...select, operation: 'POST /unmounted', operationId: 'media.unmounted' },
    ] }];
    const unchecked = uncheckedRoutes(survey, null, declarations);
    const result = model({ unchecked }).summary().unchecked;
    expect(result.withoutRule).toBe(2);
    expect(result.withoutRuleRoutes.map(({ id, method, path }) => ({ id, method, path }))).toEqual([{ id: 'thing.read', method: 'GET', path: '/api/v1/thing' },
      { id: null, method: 'HEAD', path: '/api/v1/thing' }]);
    expect(result.undeclared).toBe(3);
    expect(result.undeclaredRoutes.map(({ id, method, path }) => ({ id, method, path }))).toEqual([{ id: null, method: 'HEAD', path: '/api/v1/thing' },
      { id: null, method: 'POST', path: '/choose' }, { id: null, method: 'POST', path: '/other' }]);
    expect(result.reasons).not.toHaveProperty('undeclared');
    for (const partial of [uncheckedRoutes({ ...survey, opaque: [{ reason: 'unknown' }] }, null, declarations),
      uncheckedRoutes(survey, null, [{ invalid: true }])]) {
      expect(model({ unchecked: partial }).summary().unchecked).toMatchObject({
        withoutRule: 2, undeclared: null, undeclaredRoutes: null, reasons: { undeclared: expect.any(String) },
      });
    }
    expect(model().summary().unchecked).toMatchObject({ withoutRuleRoutes: null, undeclaredRoutes: null });
  });

  it('preserves every affected selector under a shared mounted route', () => {
    const route = { channel: 'http', surfaceId: 'unattributed-http', operation: 'POST /pick', owner: 'fixture',
      variants: ['one', 'two', 'three', 'four'] };
    const survey = { mounted: [route], opaque: [], routes: new Map([[{}, [route]]]), rules: { ruleFor: () => null } };
    const operations = ['one', 'two'].map(variant => ({ ...route, variant, operationId: 'fixture.pick' }));
    const result = model({ unchecked: uncheckedRoutes(survey, null, [{ operations }]) }).summary().unchecked;
    expect(result).toMatchObject({ withoutRule: 1, undeclared: 1 });
    const selectors = ['four', 'one', 'three', 'two'].map(variant => ({
      surfaceId: route.surfaceId, variant, owner: 'fixture', id: ['one', 'two'].includes(variant) ? 'fixture.pick~' + variant : null,
    }));
    expect(result.withoutRuleRoutes).toEqual([{ method: 'POST', path: '/pick', id: null, selectorCount: 4, selectors }]);
    expect(result.undeclaredRoutes).toEqual([{ method: 'POST', path: '/pick', id: null, selectorCount: 2,
      selectors: selectors.filter(row => !row.id) }]);
  });

  it('counts only observed selectors even when the legacy adapter registers a parent', () => {
    const parent = { channel: 'http', surfaceId: 'http.device', operation: 'POST /pick', owner: 'fixture' };
    const mounted = [{ ...parent, variants: ['read', 'map'] }];
    const report = (mounts, variants) => uncheckedRoutes({ mounted: mounts, opaque: [], routes: new Map() }, null,
      [{ operations: variants.map(variant => ({ ...parent, variant, operationId: 'fixture.pick' })) }], [parent]);
    expect(report(mounted, ['read', 'map']).undeclared).toBe(0);
    expect(report(mounted, ['read']).undeclaredRoutes[0].selectors).toEqual([
      { surfaceId: parent.surfaceId, owner: 'fixture', variant: 'map', id: null },
    ]);
    expect(report([...mounted, parent], ['read', 'map']).undeclaredRoutes[0].selectors[0].variant).toBe('');
    expect(report([{ ...parent, variants: [] }], []).undeclared).toBeNull();
  });

  it('bounds the lists independently of the full totals and distinguishes a measured zero', () => {
    const mounted = Array.from({ length: 102 }, (_, n) => ({ surfaceId: 'unattributed-http', channel: 'http', operation: 'M-SEARCH /items/' + n }));
    const survey = { mounted, opaque: [], routes: new Map([[{}, mounted]]), rules: { ruleFor: () => null } };
    const unchecked = uncheckedRoutes(survey, null, []);
    expect(unchecked.withoutRule).toBe(102);
    expect(unchecked.undeclared).toBe(102);
    expect(unchecked.withoutRuleRoutes).toHaveLength(100);
    expect(unchecked.undeclaredRoutes).toHaveLength(100);
    expect(uncheckedRoutes(survey, null, [{ operations: mounted }])).toMatchObject({ undeclared: 0, undeclaredRoutes: [] });
  });
});

it('never links ambiguous or unbound observations to a matching refused declaration', () => {
  const prefix = { surfaceId: 'unattributed-http', channel: 'http', operation: 'POST /prefix', owner: 'fixture' };
  const operations = [{ ...prefix, operationId: 'test.prefix', access: 'refused' }];
  for (const [mounted, cause] of [[[prefix, prefix], 'ambiguous'], [[{ ...prefix, unboundTerminal: true }], 'unboundTerminal']]) {
    const unchecked = uncheckedRoutes({ mounted, opaque: [], routes: new Map() }, null, [{ operations }]);
    expect(model({ unchecked }).surveyPage(0)).toMatchObject({ total: 1, discrepancies: [{ id: null, causes: [cause] }] });
  }
});

it('keeps a single selector unresolved when two declarations or two surfaces claim it', () => {
  const mount = { surfaceId: 'http.fixture', channel: 'http', operation: 'POST /prefix', variant: 'read', owner: 'fixture' };
  const claim = { ...mount, operationId: 'test.prefix', access: 'refused' };
  const survey = { mounted: [mount], opaque: [], routes: new Map() };
  for (const [manifests, surfaces] of [
    [[{ operations: [claim] }, { operations: [{ ...claim, operationId: 'other.prefix' }] }], []],
    [[], [mount, mount]],
  ]) {
    const unchecked = uncheckedRoutes(survey, null, manifests, surfaces);
    expect(model({ unchecked }).surveyPage(0)).toMatchObject({ total: 1, discrepancies: [
      { variant: 'read', id: null, causes: expect.arrayContaining(['ambiguous']) },
    ] });
  }
});

it('enumerates long patterns and keeps unsafe operations unresolved without disclosing labels', () => {
  const route = { surfaceId: 'http.fixture', owner: 'fixture', channel: 'http', unboundTerminal: true };
  const long = { ...route, operation: 'POST /' + 'a'.repeat(520) };
  const mounted = [long, { ...route, operation: 'GET /test?token=private', variants: ['read', 'write'] },
    { ...route, operation: 'GET /test?/private=value' }, { ...route, operation: 'GET /test#private' }];
  const unchecked = uncheckedRoutes({ mounted, opaque: [], routes: new Map() }, null,
    [{ operations: [{ ...long, operationId: 'fixture.long', access: 'refused' }] }]);
  const view = model({ unchecked });
  expect(view.summary().unchecked).toMatchObject({ discrepancyCount: 5, undeclared: 3, undeclaredRoutes: [] });
  const { discrepancies } = view.surveyPage(0);
  expect(discrepancies).toContainEqual(expect.objectContaining({ operation: long.operation, id: null, causes: ['unboundTerminal'] }));
  expect(JSON.stringify(discrepancies)).not.toContain('private');
  const unresolved = discrepancies.filter(row => row.operation === null);
  expect(unresolved).toHaveLength(4);
  expect(new Set(unresolved.map(row => row.unresolvedRoute)).size).toBe(3);
  expect(unresolved.every(row => row.id === null && Number.isInteger(row.unresolvedRoute))).toBe(true);
});
