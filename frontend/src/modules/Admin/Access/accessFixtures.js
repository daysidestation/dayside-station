// An invented household for the Access view's specs and renders. Nothing here
// describes a real installation. `answer(path)` plays the projection routes.

const SERVICES = ['media', 'school', 'finance', 'fitness', 'iam', 'devices'];
const VERBS = [['GET', 'read'], ['POST', 'write'], ['PUT', 'write'], ['DELETE', 'write']];
const NOUNS = ['queue', 'items', 'sessions', 'reports', 'settings', 'history', 'targets', 'drafts', 'exports', 'notes', 'labels', 'limits'];

const permissions = [];
const operations = [];
for (const serviceId of SERVICES) {
  for (const noun of NOUNS) {
    for (const effect of ['read', 'write']) {
      permissions.push({
        id: `${serviceId}.${noun}.${effect}`, serviceId, effects: effect === 'read' ? ['read'] : ['read', 'write'], scope: 'household',
        sensitive: serviceId === 'iam' || (serviceId === 'finance' && effect === 'write'),
        defaultRoles: serviceId === 'iam' || (serviceId === 'finance' && effect === 'write') ? [] : effect === 'read' && serviceId !== 'finance' ? ['admin', 'member', 'owner'] : ['admin', 'owner'],
      });
    }
    for (const [method, effect] of VERBS) {
      for (const tail of ['', '/:id']) {
        if (method === 'POST' && tail) continue;
        const path = `/api/v1/${serviceId}/${noun}${tail}`;
        operations.push({
          id: `${serviceId}.${noun}.${method.toLowerCase()}${tail ? '.one' : ''}`, channel: 'http', operation: `${method} ${path}`,
          serviceId, action: `${serviceId}.${noun}.${effect}`, access: 'protected',
          ...(serviceId === 'devices' && noun === 'sessions' ? { unchecked: true } : {}),
        });
      }
    }
  }
  operations.push({ id: `browser.${serviceId}`, channel: 'spa', operation: `/${serviceId}`, serviceId, action: `${serviceId}.items.read`, access: 'protected' });
  operations.push({ id: `browser.${serviceId}.detail`, channel: 'spa', operation: `/${serviceId}/detail/:id`, serviceId, action: `${serviceId}.items.read`, access: 'protected' });
  operations.push({ id: `live.${serviceId}.updates`, channel: 'ws', operation: `${serviceId}:updates`, serviceId, action: `${serviceId}.items.read`, access: 'protected' });
  operations.push({ id: `job.${serviceId}.nightly`, channel: 'job', operation: `${serviceId}.nightly`, serviceId, action: `${serviceId}.settings.write`, access: 'protected' });
}
operations.push({ id: 'status.ping', channel: 'http', operation: 'GET /api/v1/ping', serviceId: 'devices', action: null, access: 'public' });
operations.push({ id: 'legacy.upload', channel: 'http', operation: 'POST /api/v1/legacy/upload', serviceId: 'media', action: null, access: 'refused' });
operations.push({ id: 'media.clips/raw.v2~wide', channel: 'http', operation: 'GET /api/v1/media/clips/raw', serviceId: 'media', action: 'media.items.read', access: 'protected' });
operations.push({ id: 'browser.admin.access', channel: 'spa', operation: '/admin/access', serviceId: 'iam', action: 'iam.settings.read', access: 'protected' });
operations.push({ id: 'broken.widgets.list', channel: 'http', operation: 'GET /api/v1/widgets', serviceId: 'widgets', action: null, access: 'invalid', invalid: true });
operations.push({ id: 'broken.widgets.save', channel: 'http', operation: 'POST /api/v1/widgets', serviceId: 'widgets', action: null, access: 'invalid', invalid: true });

const roles = [
  { id: 'owner', name: 'Owner', builtIn: true, parents: [] },
  { id: 'admin', name: 'Administrator', builtIn: true, parents: [] },
  { id: 'member', name: 'Member', builtIn: true, parents: [] },
  { id: 'helper', name: 'Helper', builtIn: false, parents: ['member'], direct: ['school.reports.write', 'school.drafts.write'], denied: ['media.exports.read'] },
];
const people = [
  { id: 'adult-one', signIn: true, ageClass: 'adult', roles: ['owner'], through: 'membership' },
  { id: 'adult-two', signIn: true, ageClass: 'adult', roles: ['admin'], through: 'membership' },
  { id: 'teen-one', signIn: true, ageClass: 'minor', roles: ['member', 'helper'], through: 'assignment' },
  { id: 'child-one', signIn: true, ageClass: 'minor', roles: ['member'], through: 'membership' },
  { id: 'child-two', signIn: false, ageClass: 'minor', roles: [], through: 'membership' },
];
const exceptions = [{ id: 'grant-7', person: 'teen-one', permission: 'finance.reports.read', effect: 'allow' },
  { id: 'grant-9', person: 'child-one', permission: 'media.queue.write', effect: 'deny' }];
const screens = [
  { id: 'screen-a', label: 'Shared screen A', paired: true, areas: [{ id: 'media', act: true }, { id: 'school', act: false }] },
  { id: 'tablet-b', label: 'Shared tablet B', paired: true, areas: [{ id: 'school', act: true }] },
  { id: 'panel-c', label: 'Wall panel C', paired: false, areas: [] },
];
const services = [
  { id: 'relay-one', label: 'Sensor relay', calls: [{ entry: 'POST /api/v1/fitness/sessions', conditional: false }, { entry: 'GET /api/v1/fitness/settings', conditional: true }, { entry: 'POST /api/v1/fitness/telemetry', conditional: false }], live: { sends: ['fitness:updates'], hears: [] } },
  { id: 'scheduler', label: 'Scheduler', calls: [{ entry: 'POST /api/v1/media/exports', conditional: false }], live: { sends: [], hears: ['media:updates'] } },
];
const SOURCE = '__backend/src/3_applications/auth/backgroundService.mjs';

const byId = (list, id) => list.find(row => row.id === id);
const permission = id => byId(permissions, id);
const roleDirect = role => role.direct ?? [];
const roleSelected = role => role.builtIn ? permissions.filter(row => row.defaultRoles.includes(role.id)).map(row => row.id) : [];
const roleInherited = role => role.parents.flatMap(parent => {
  const from = byId(roles, parent);
  return [...roleDirect(from), ...roleSelected(from)].map(id => ({ id, from: parent }));
});
const roleHolds = (role, id) => roleDirect(role).includes(id) ? 'direct' : roleSelected(role).includes(id) ? 'default'
  : roleInherited(role).some(row => row.id === id) ? 'inherited' : null;
function peopleHolding(id) {
  return people.flatMap(person => {
    if (!person.signIn) return [];
    if (exceptions.some(row => row.person === person.id && row.permission === id && row.effect === 'deny')) return [];
    const grant = exceptions.find(row => row.person === person.id && row.permission === id && row.effect === 'allow');
    const own = id.endsWith('history.read') && person.ageClass === 'minor' ? { own: true } : {};
    const role = person.roles.find(roleId => roleHolds(byId(roles, roleId), id) && !(byId(roles, roleId).denied ?? []).includes(id));
    if (role) return [{ id: person.id, via: { kind: 'role', id: role }, ...own }];
    return grant ? [{ id: person.id, via: { kind: 'exception', id: grant.id } }] : [];
  });
}
const pathOf = row => row.operation;
function screensCalling(row) {
  if (row.channel !== 'http' || row.access !== 'protected') return [];
  return screens.flatMap(screen => !screen.paired ? [] : screen.areas.flatMap(area => area.id !== row.serviceId ? []
    : row.action.endsWith('.read') ? [{ id: screen.id, via: { area: area.id, kind: 'view' } }]
      : area.act && row.operation.startsWith('POST') ? [{ id: screen.id, via: { area: area.id, kind: 'act' } }] : []));
}
function servicesCalling(row) {
  return services.flatMap(service => service.calls.filter(call => call.entry === pathOf(row))
    .map(call => ({ id: service.id, via: { entry: call.entry, ...(call.conditional ? { conditional: true } : {}) } })));
}
const callers = row => row.access !== 'protected' ? { people: [], screens: [], services: [] }
  : { people: peopleHolding(row.action), screens: screensCalling(row), services: servicesCalling(row) };
const unique = list => [...new Map(list.map(row => [row.id + JSON.stringify(row.via), row])).values()];
const grouped = list => [...new Set(list.map(row => row.serviceId))].sort().map(serviceId => ({ serviceId, list: list.filter(row => row.serviceId === serviceId) }));

export const fixtureModel = {
  mode: 'warn', live: 'on', liveState: 'judged', policyRevision: 0, policySaved: false, rosterSaved: false,
  counts: {
    people: people.length, screens: screens.filter(row => row.paired).length, services: services.length, roles: roles.length,
    permissions: permissions.length, apis: operations.filter(row => !row.invalid && row.channel !== 'spa').length,
    views: operations.filter(row => row.channel === 'spa').length,
  },
  reasons: {},
  unchecked: { routes: operations.filter(row => row.unchecked).length, withoutRule: 3, undeclared: null, live: false,
    reasons: { undeclared: 'measured_by_the_contract_check' } },
  invalid: 2,
  invalidContracts: [{ owner: '__app_modules/widgets', operations: 2, errors: ['operations[1].access must be one of protected, public, refused'] }],
  index: {
    people: people.map(({ id, signIn }) => ({ id, signIn })), screens: screens.map(({ id, label, paired }) => ({ id, label, paired })),
    services: services.map(({ id, label }) => ({ id, label })), roles: roles.map(({ id, builtIn }) => ({ id, builtIn })),
  },
};
export const fixtureMode = {
  mode: 'warn', live: 'on',
  enforce: { ready: false, missing: ['No release is pinned (auth.iam.release_revision).', 'Household home does not use scoped sessions (auth.iam.households.home.sessions).'],
    procedure: '__docs/runbooks/identity-access-rollout.md' },
};

function entity(kind, id) {
  if (kind === 'operations') {
    const row = byId(operations, id);
    return row && { ...row, permission: row.action ? { id: row.action, serviceId: permission(row.action).serviceId, sensitive: permission(row.action).sensitive } : null,
      alsoNeeds: row.id === 'browser.admin.access' ? ['iam.items.read'] : [], callers: callers(row) };
  }
  if (kind === 'permissions') {
    const row = permission(id);
    if (!row) return null;
    const needing = operations.filter(entry => entry.action === id);
    return { ...row, operations: needing, roles: roles.flatMap(role => roleHolds(role, id) ? [{ id: role.id, how: roleHolds(role, id) }] : []),
      holders: { people: peopleHolding(id), screens: unique(needing.flatMap(screensCalling)), services: unique(needing.flatMap(servicesCalling)) } };
  }
  if (kind === 'roles') {
    const row = byId(roles, id);
    return row && { id, name: row.name, builtIn: row.builtIn, parents: row.parents, direct: roleDirect(row), inherited: roleInherited(row), selected: roleSelected(row),
      denied: row.denied ?? [], holders: people.filter(person => person.roles.includes(id)).map(person => ({ kind: 'person', id: person.id, through: person.through })) };
  }
  return null;
}
function principal(kind, id) {
  if (kind === 'person') {
    const row = byId(people, id);
    if (!row) return null;
    const held = permissions.flatMap(entry => peopleHolding(entry.id).filter(holder => holder.id === id).map(holder => ({ id: entry.id, serviceId: entry.serviceId, via: holder.via, ...(holder.own ? { own: true } : {}) })));
    return { kind, id, signIn: row.signIn, ...(row.signIn ? {} : { reason: 'no_account' }), ageClass: row.ageClass,
      roles: row.roles.map(role => ({ id: role, through: row.through })),
      exceptions: exceptions.filter(grant => grant.person === id).map(({ id: grantId, permission: action, effect }) => ({ id: grantId, permission: action, effect })),
      services: grouped(held).map(({ serviceId, list }) => ({ serviceId, permissions: list.map(({ serviceId: _drop, ...rest }) => rest),
        operations: list.reduce((sum, entry) => sum + operations.filter(op => op.action === entry.id).length, 0) })) };
  }
  if (kind === 'screen') {
    const row = byId(screens, id);
    if (!row) return null;
    const matched = operations.flatMap(op => screensCalling(op).filter(caller => caller.id === id).map(caller => ({ ...op, via: caller.via })));
    return { kind, id, label: row.label, paired: row.paired, areas: row.areas,
      services: grouped(matched).map(({ serviceId, list }) => ({ serviceId, operations: list })), undeclared: row.paired && id === 'screen-a' ? ['GET /api/v1/media/artwork/:id'] : [] };
  }
  if (kind === 'service') {
    const row = byId(services, id);
    if (!row) return null;
    const matched = operations.flatMap(op => servicesCalling(op).filter(caller => caller.id === id).map(caller => ({ ...op, via: caller.via })));
    return { kind, id, label: row.label, readOnly: true, source: SOURCE,
      calls: row.calls.map(call => ({ ...call, operation: operations.find(op => op.operation === call.entry)?.id ?? null })), live: row.live,
      services: grouped(matched).map(({ serviceId, list }) => ({ serviceId, operations: list })) };
  }
  return null;
}
function search(query, kind) {
  const words = query.toLowerCase().split(/\s+/).filter(Boolean);
  if (!words.length && !kind) return [];
  const candidates = [
    ...people.map(row => ({ kind: 'person', id: row.id, label: row.id })), ...screens.map(row => ({ kind: 'screen', id: row.id, label: row.label })),
    ...services.map(row => ({ kind: 'service', id: row.id, label: row.label })), ...roles.map(row => ({ kind: 'role', id: row.id, label: row.name })),
    ...permissions.map(row => ({ kind: 'permission', id: row.id, label: row.id })),
    ...operations.map(row => ({ kind: row.channel === 'spa' ? 'view' : 'operation', id: row.id, label: row.operation, also: row.action })),
  ];
  return candidates.filter(row => (!kind || row.kind === kind) && words.every(word => `${row.id} ${row.label} ${row.also ?? ''}`.toLowerCase().includes(word)))
    .slice(0, 50).map(({ kind: found, id, label }) => ({ kind: found, id, label }));
}

/** Plays a projection route. `path` is what the page asks for, with or without a leading slash. */
export function answer(path, { model = fixtureModel, mode = fixtureMode } = {}) {
  const url = new URL(path.replace(/^\/?/, '/'), 'http://station.invalid');
  const parts = url.pathname.replace(/^\/api\/v1\/admin\/access\/?/, '').split('/').map(decodeURIComponent);
  const found = body => body ? { status: 200, body } : { status: 404, body: { code: 'not_found' } };
  if (parts[0] === 'model') return found(model);
  if (parts[0] === 'mode') return found(mode);
  if (parts[0] === 'search') return found({ results: search(url.searchParams.get('query') ?? '', url.searchParams.get('kind')) });
  if (parts[0] === 'operations' && parts.length === 1) {
    const words = (url.searchParams.get('query') ?? '').toLowerCase().split(/\s+/).filter(Boolean);
    const channel = url.searchParams.get('channel');
    const rows = operations.filter(row => (!channel || row.channel === channel)
      && words.every(word => `${row.id} ${row.operation} ${row.action} ${row.serviceId}`.toLowerCase().includes(word)));
    const offset = Number(url.searchParams.get('offset') ?? 0), limit = Number(url.searchParams.get('limit') ?? 100);
    return found({ total: rows.length, items: rows.slice(offset, offset + limit) });
  }
  if (parts[0] === 'principals') return found(principal(parts[1], parts.slice(2).join('/')));
  return found(entity(parts[0], parts.slice(1).join('/')));
}
