import { describe, expect, it } from 'vitest';
import { createAccessModel } from '../../../../__capabilities/iam/server/application/AccessModel.mjs';
import { createGrouping } from '../../../../__capabilities/iam/server/application/accessGroups.mjs';
import { readContractManifests } from '#composition/access/accessModelSources.mjs';

// An invented installation: two apps in one domain, one in another, and the shared places.
const permission = (id, serviceId, extra = {}) => ({
  id, label: 'Fixture ' + id, serviceId, resourceType: 'router', scope: 'household', defaultRoles: [], sensitive: false, resolver: 'registered.dispatch',
  effects: ['read'], callerKinds: ['account'], surfaces: ['browser'], proof: ['session'], ...extra,
});
const operation = (operationId, text, action, extra = {}) => ({
  surfaceId: 'http.' + operationId.split('.')[0], channel: 'http', operation: text, variant: '', action, operationId, access: 'protected', ...extra,
});
const manifests = [
  { owner: '__app_modules/wellness/fitness', permissions: [
    permission('fitness.sessions.read', 'fitness', { defaultRoles: ['admin', 'owner'] }),
    permission('fitness.sessions.write', 'fitness', { effects: ['read', 'write'] }),
  ], operations: [
    operation('fitness.sessions.list', 'GET /api/v1/fitness/sessions', 'fitness.sessions.read'),
    operation('fitness.sessions.one', 'GET /api/v1/fitness/sessions/:id', 'fitness.sessions.read'),
    operation('fitness.sessions.save', 'POST /api/v1/fitness/sessions', 'fitness.sessions.write'),
    operation('fitness.health', 'GET /api/v1/fitness/health', null, { access: 'public' }),
  ] },
  { owner: '__app_modules/wellness/health', permissions: [permission('health.read', 'health', { sensitive: true })],
    operations: [operation('health.list', 'GET /api/v1/health', 'health.read')] },
  { owner: '__app_modules/money/finance', permissions: [permission('finance.refresh', 'finance', { effects: ['execute'] })],
    operations: [operation('finance.refresh', 'POST /api/v1/finance/refresh', 'finance.refresh')] },
  { owner: '__capabilities/playback', permissions: [permission('play.read', 'play')],
    operations: [operation('play.list', 'GET /api/v1/play', 'play.read')] },
  { owner: '__backend', permissions: [
    permission('admin.config.read', 'config'),
    // The station's own contract declares a permission for an app's service.
    permission('fitness.receipt.print', 'fitness', { effects: ['execute'] }),
    // A service named for a whole domain.
    permission('admin.roster.read', 'money'),
  ], operations: [
    operation('config.read', 'GET /api/v1/admin/config', 'admin.config.read'),
    operation('fitness.receipt', 'POST /api/v1/fitness/receipt', 'fitness.receipt.print'),
    operation('status.read', 'GET /api/v1/status', null, { access: 'public' }),
  ] },
  { owner: 'tools', permissions: [permission('health.export.run', 'health', { effects: ['execute'] }), permission('system.backup.run', 'system', { effects: ['execute'] })],
    operations: [operation('cli.health.export', 'health export', 'health.export.run', { channel: 'cli' })] },
  { owner: 'frontend', permissions: [permission('browser.enter', 'browser')],
    operations: [
      operation('browser.fitness', '/fitness', 'fitness.sessions.read', { channel: 'spa' }),
      operation('browser.home', '/', 'browser.enter', { channel: 'spa' }),
      operation('browser.budget', '/budget', 'finance.refresh', { channel: 'spa' }),
      operation('browser.card', 'screen-app:card', null, { channel: 'spa' }),
    ] },
];
const member = (personId, roles) => ({ householdId: 'home', personId, accountId: 'account-' + personId, ageClass: 'adult', active: true, revision: 1, roles });
const roster = { householdId: 'home', members: [member('adult-a', ['member', 'admin']), member('adult-b', ['member'])] };
const policy = { householdId: 'home', schema: 'household-access/v1', revision: 2, roles: [], assignments: [], groups: [],
  grants: [{ id: 'starter.admin.fitness.sessions.read', action: 'fitness.sessions.read', scope: 'household', effect: 'allow', grantee: { kind: 'role', id: 'admin' } }] };
const screens = { paired: [{ id: 'screen-a', label: 'Screen A', areas: [], opens: [{ operation: 'GET /api/v1/fitness/sessions', area: 'fitness', kind: 'view' }] }] };
const services = [{ id: 'worker', name: 'Worker', source: 'services.mjs', live: { sends: [], hears: [] },
  calls: [{ entry: 'GET /fitness/sessions', operation: 'GET /api/v1/fitness/sessions', conditional: false }] }];
const model = (overrides = {}) => createAccessModel({ manifests, policy, roster, screens, services, ...overrides });

describe('where a contract places a permission', () => {
  const grouping = createGrouping(manifests);

  it('an app module is in the domain its directory names', () => {
    expect(grouping.groupOf('__app_modules/wellness/fitness', 'fitness')).toBe('wellness');
    expect(grouping.groupOf('__app_modules/money/finance', 'anything')).toBe('money');
  });

  it('a shared contract follows its service to the app or the domain that service names', () => {
    expect(grouping.groupOf('__backend', 'fitness')).toBe('wellness');
    expect(grouping.groupOf('tools', 'health')).toBe('wellness');
    expect(grouping.groupOf('__backend', 'money')).toBe('money');
  });

  it('what belongs to no app is grouped by where it is declared', () => {
    expect(grouping.groupOf('__capabilities/playback', 'play')).toBe('services');
    expect(grouping.groupOf('__backend', 'config')).toBe('core');
    expect(grouping.groupOf('frontend', 'browser')).toBe('core');
    expect(grouping.groupOf('tools', 'system')).toBe('tools');
    expect(grouping.groupOf('somewhere/else', 'thing')).toBe('services');
  });

  it('a service two domains both declare is left where it was declared', () => {
    const both = createGrouping([
      { owner: '__app_modules/wellness/fitness', permissions: [permission('a.read', 'shared')] },
      { owner: '__app_modules/money/finance', permissions: [permission('b.read', 'shared')] },
    ]);
    expect(both.groupOf('__backend', 'shared')).toBe('core');
  });

  it('names each group in plain words, app domains first', () => {
    expect(grouping.groups().map(group => [group.id, group.label, group.kind])).toEqual([
      ['money', 'Money', 'apps'], ['wellness', 'Wellness', 'apps'],
      ['services', 'Shared services', 'shared'], ['core', 'Station core', 'shared'], ['tools', 'Command-line tools', 'shared'],
    ]);
  });
});

describe('the permission tree', () => {
  it('gives every permission once, with its group and the facts a row shows', () => {
    const tree = model().permissionTree();
    expect(tree.permissions).toHaveLength(11);
    expect(new Set(tree.permissions.map(row => row.id)).size).toBe(11);
    expect(tree.permissions.find(row => row.id === 'fitness.sessions.read')).toEqual({
      id: 'fitness.sessions.read', label: 'Fixture fitness.sessions.read', path: 'fitness.sessions.read', group: 'wellness', serviceId: 'fitness', effects: ['read'], scope: 'household', sensitive: false,
      defaultRoles: ['admin', 'owner'], operations: 3,
      conditions: { callerKinds: ['account'], surfaces: ['browser'], proof: ['session'] },
      roles: [{ id: 'admin', how: 'direct' }, { id: 'owner', how: 'default', pattern: '*' }],
      exceptions: { allow: 0, deny: 0 }, extra: 0, limited: 0, holders: { people: 1, screens: 1, services: 1 },
    });
    // The administrator's role covers every household permission that is not the owner's alone, sensitive ones included.
    expect(tree.permissions.find(row => row.id === 'health.read')).toMatchObject({ group: 'wellness', sensitive: true, operations: 1, holders: { people: 1, screens: 0, services: 0 } });
    expect(tree.permissions.find(row => row.id === 'system.backup.run')).toMatchObject({ group: 'tools', effects: ['execute'], operations: 0 });
    expect(tree.reasons).toEqual({});
  });

  it('lists only groups that hold something, in order', () => {
    expect(model().permissionTree().groups).toEqual([
      { id: 'money', label: 'Money', kind: 'apps', permissions: 2 },
      { id: 'wellness', label: 'Wellness', kind: 'apps', permissions: 5 },
      { id: 'services', label: 'Shared services', kind: 'shared', permissions: 1 },
      { id: 'core', label: 'Station core', kind: 'shared', permissions: 2 },
      { id: 'tools', label: 'Command-line tools', kind: 'shared', permissions: 1 },
    ]);
  });

  it('does not count holders it cannot know', () => {
    const noRoster = model({ roster: null, reasons: { people: 'member_list_unreadable' } }).permissionTree();
    expect(noRoster.permissions.every(row => row.holders.people === null)).toBe(true);
    expect(noRoster.reasons).toEqual({ people: 'member_list_unreadable' });
    const noPolicy = model({ policy: null }).permissionTree();
    expect(noPolicy.permissions[0].holders.people).toBeNull();
    expect(noPolicy.reasons).toEqual({ people: 'policy_unavailable', roles: 'policy_unavailable' });
    // An unreadable policy is not a permission without a role.
    expect(noPolicy.permissions[0]).toMatchObject({ roles: null, exceptions: null, limited: null, extra: 0 });
    const noPairing = model({ screens: null, reasons: { screens: 'pairing_unavailable' } }).permissionTree();
    expect(noPairing.permissions[0].holders).toMatchObject({ screens: null, services: expect.any(Number) });
    expect(noPairing.reasons).toEqual({ screens: 'pairing_unavailable' });
  });

  it('places all of this repository\'s permissions, and names every app domain directory', () => {
    const read = readContractManifests();
    const tree = createAccessModel({ manifests: read }).permissionTree();
    const summary = createAccessModel({ manifests: read }).summary();
    expect(tree.permissions).toHaveLength(summary.counts.permissions);
    expect(tree.groups.reduce((sum, group) => sum + group.permissions, 0)).toBe(summary.counts.permissions);
    expect(tree.groups.map(group => group.id)).toEqual(['games', 'household', 'learning', 'media', 'money', 'personal', 'wellness', 'services', 'core', 'tools']);
    const known = new Set(tree.groups.map(group => group.id));
    expect(tree.permissions.filter(row => !known.has(row.group))).toEqual([]);
    expect(tree.permissions.find(row => row.id === 'finance.refresh').group).toBe('money');
  });
});

describe('the operation tree', () => {
  it('outlines a channel by group and service, with counts and no rows', () => {
    const outline = model().operationTree({ channel: 'http' });
    const item = id => expect.objectContaining({ id });
    expect(outline).toEqual({ total: 10, groups: [
      { id: 'money', label: 'Money', kind: 'apps', operations: 1, services: [{ id: 'finance', operations: 1, item: item('finance.refresh') }] },
      { id: 'wellness', label: 'Wellness', kind: 'apps', operations: 6, services: [{ id: 'fitness', operations: 5 }, { id: 'health', operations: 1, item: item('health.list') }] },
      { id: 'services', label: 'Shared services', kind: 'shared', operations: 1, services: [{ id: 'play', operations: 1, item: item('play.list') }] },
      { id: 'core', label: 'Station core', kind: 'shared', operations: 2, services: [{ id: 'config', operations: 1, item: item('config.read') }, { id: 'status', operations: 1, item: item('status.read') }] },
    ] });
    // The one operation of a service comes whole, as a row would.
    expect(outline.groups[0].services[0].item).toEqual({ id: 'finance.refresh', channel: 'http', operation: 'POST /api/v1/finance/refresh', serviceId: 'finance',
      owner: '__app_modules/money/finance', surfaceId: 'http.finance', installed: 'required', variant: '', action: 'finance.refresh', access: 'protected', group: 'money', area: 'finance' });
  });

  it('places a UI view by the app its address names, else by the permission it needs, else by its kind', () => {
    const groups = model().operationTree({ channel: 'spa' }).groups.map(group => [group.id, group.services.map(service => service.id)]);
    // `/fitness` names an app. `/budget` names none, so it follows `finance.refresh` to Money. No app claims `/` or
    // a view that is not an address: one is under the first part of its address, the other under its kind.
    expect(groups).toEqual([['money', ['finance']], ['wellness', ['fitness']], ['core', ['root', 'screen-app']]]);
  });

  it('filters by what a row shows, not by the channel every row shares', () => {
    expect(model().operationTree({ channel: 'http', query: 'http' }).total).toBe(0);
  });

  it('narrows the outline by words', () => {
    expect(model().operationTree({ channel: 'http', query: 'sessions' })).toEqual({ total: 3, groups: [
      { id: 'wellness', label: 'Wellness', kind: 'apps', operations: 3, services: [{ id: 'fitness', operations: 3 }] },
    ] });
  });

  it('gives the rows of one service when asked, each with its group', () => {
    const rows = model().operationTree({ channel: 'http', group: 'wellness', service: 'fitness', rows: true });
    expect(rows.total).toBe(5);
    expect(rows.items.map(row => row.id).sort()).toEqual(['fitness.health', 'fitness.receipt', 'fitness.sessions.list', 'fitness.sessions.one', 'fitness.sessions.save']);
    expect(rows.items[0]).toMatchObject({ group: 'wellness', area: 'fitness', serviceId: 'fitness', channel: 'http' });
    expect(model().operationTree({ channel: 'http', group: 'core', service: 'status', rows: true }).items).toMatchObject([{ id: 'status.read', area: 'status', access: 'public' }]);
    expect(model().operationTree({ channel: 'http', query: 'receipt', rows: true }).items.map(row => row.id)).toEqual(['fitness.receipt']);
    expect(model().operationTree({ channel: 'http', group: 'nowhere', rows: true })).toEqual({ total: 0, items: [] });
  });

  it('outlines all of this repository\'s APIs and views', () => {
    const view = createAccessModel({ manifests: readContractManifests() });
    const summary = view.summary();
    const apis = ['http', 'ws', 'cli', 'job'].reduce((sum, channel) => sum + view.operationTree({ channel }).total, 0);
    expect(apis).toBe(summary.counts.apis);
    expect(view.operationTree({ channel: 'spa' }).total).toBe(summary.counts.views);
  });
});

it('reconciles primary scopes by variant ID across every current channel and page', () => {
  const declarations = readContractManifests();
  const view = createAccessModel({ manifests: declarations });
  const expectedScope = new Map(declarations.flatMap(entry => entry.permissions.map(row => [row.id, row.scope])));
  const actualScope = new Map(view.permissionTree().permissions.map(row => [row.id, row.scope]));
  const expected = declarations.flatMap(entry => entry.operations);
  const actual = [];
  for (const channel of ['http', 'spa', 'ws', 'cli', 'job']) {
    const { total } = view.operationTree({ channel });
    for (let offset = 0; offset < total; offset += 1000) {
      actual.push(...view.operationTree({ channel, rows: true, offset }).items);
    }
  }
  const idOf = row => row.operationId + (row.variant ? '~' + row.variant : '');
  expect(actual.map(row => row.id).sort()).toEqual(expected.map(idOf).sort());
  for (const channel of ['http', 'all']) {
    for (const scope of ['person', 'household', 'system']) {
      const inScope = scopes => row => (channel === 'all' || row.channel === channel)
        && row.access === 'protected' && scopes.get(row.action) === scope;
      const ids = actual.filter(inScope(actualScope)).map(row => row.id).sort();
      expect(ids).toEqual(expected.filter(inScope(expectedScope)).map(idOf).sort());
    }
  }
});
