// An invented household for the Access view's specs and renders. Nothing here
// describes a real installation. `answer(path)` plays the projection routes.

import { parsePattern, patternCovers, patternLabel, selectorPatterns } from './rolePatterns.js';

const SERVICES = ['media', 'school', 'finance', 'fitness', 'iam', 'hardware'];
const VERBS = [['GET', 'read'], ['POST', 'write'], ['PUT', 'write'], ['DELETE', 'write']];
const NOUNS = ['queue', 'items', 'sessions', 'reports', 'settings', 'history', 'targets', 'drafts', 'exports', 'notes', 'labels', 'limits'];

const permissions = [];
const operations = [];
for (const serviceId of SERVICES) {
  for (const noun of NOUNS) {
    for (const effect of ['read', 'write']) {
      permissions.push({
        id: `${serviceId}.${noun}.${effect}`, serviceId, effects: effect === 'read' ? ['read'] : ['read', 'write'], scope: 'household',
        callerKinds: ['account'],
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
          ...(serviceId === 'hardware' && noun === 'sessions' ? { unchecked: true } : {}),
        });
      }
    }
  }
  operations.push({ id: `browser.${serviceId}`, channel: 'spa', operation: `/${serviceId}`, serviceId, action: `${serviceId}.items.read`, access: 'protected' });
  operations.push({ id: `browser.${serviceId}.detail`, channel: 'spa', operation: `/${serviceId}/detail/:id`, serviceId, action: `${serviceId}.items.read`, access: 'protected' });
  operations.push({ id: `live.${serviceId}.updates`, channel: 'ws', operation: `${serviceId}:updates`, serviceId, action: `${serviceId}.items.read`, access: 'protected' });
  operations.push({ id: `job.${serviceId}.nightly`, channel: 'job', operation: `${serviceId}.nightly`, serviceId, action: `${serviceId}.settings.write`, access: 'protected' });
}
operations.push({ id: 'status.ping', channel: 'http', operation: 'GET /api/v1/ping', serviceId: 'hardware', action: null, access: 'public' });
operations.push({ id: 'legacy.upload', channel: 'http', operation: 'POST /api/v1/legacy/upload', serviceId: 'media', action: null, access: 'refused' });
operations.push({ id: 'media.clips/raw.v2~wide', channel: 'http', operation: 'GET /api/v1/media/clips/raw', serviceId: 'media', action: 'media.items.read', access: 'protected' });
operations.push({ id: 'browser.admin.access', channel: 'spa', operation: '/admin/access', serviceId: 'iam', action: 'iam.settings.read', access: 'protected' });
operations.push({ id: 'broken.widgets.list', channel: 'http', operation: 'GET /api/v1/widgets', serviceId: 'widgets', action: null, access: 'invalid', invalid: true });
operations.push({ id: 'broken.widgets.save', channel: 'http', operation: 'POST /api/v1/widgets', serviceId: 'widgets', action: null, access: 'invalid', invalid: true });

const ROLES = [
  { id: 'owner', name: 'Owner', builtIn: true, parents: [] },
  { id: 'admin', name: 'Administrator', builtIn: true, parents: [] },
  { id: 'member', name: 'Member', builtIn: true, parents: [] },
  { id: 'helper', name: 'Helper', builtIn: false, parents: ['member'], direct: ['school.reports.write', 'school.drafts.write'], denied: ['media.exports.read'] },
  { id: 'tutor', name: 'Tutor', builtIn: false, parents: [], direct: ['school.items.write', 'school.notes.write'] },
  // Holds a permission bound to one device, so it cannot be given across the household.
  { id: 'tag-keeper', name: 'Tag keeper', builtIn: false, parents: [], direct: ['hardware.labels.write'], deviceBound: true },
  // Selects a whole service, and limits what its holders are shown. The second inherits both and sets one limit of its own.
  { id: 'reader', name: 'Reader', builtIn: false, parents: [], direct: ['media.queue.read'],
    selectors: [{ serviceId: 'school', effects: ['read'], includeFuture: true }], content: { maxRating: 'PG', blockLabels: ['private'] } },
  // Holds a whole app as a pattern, so it covers what the app declares later.
  { id: 'coach', name: 'Coach', builtIn: false, parents: [], direct: [], patterns: ['fitness.*'] },
  { id: 'older-reader', name: 'Older reader', builtIn: false, parents: ['reader'], direct: [], content: { maxRating: 'PG-13' } },
];
const PEOPLE = [
  { id: 'adult-one', signIn: true, ageClass: 'adult', roles: ['owner'], profileRoles: ['admin'] },
  { id: 'adult-two', signIn: true, ageClass: 'adult', roles: ['admin'], profileRoles: ['admin'] },
  { id: 'adult-three', signIn: true, ageClass: 'adult', roles: ['member', 'helper'], profileRoles: ['member'] },
  { id: 'teen-one', signIn: true, ageClass: 'minor', roles: ['member', 'helper'], profileRoles: ['member'] },
  { id: 'child-one', signIn: true, ageClass: 'minor', roles: ['member'], profileRoles: [] },
  { id: 'child-two', signIn: false, ageClass: 'minor', roles: [], profileRoles: null },
  { id: 'adult-four', signIn: true, ageClass: 'adult', roles: ['member', 'reader'], profileRoles: ['member'] },
];
const EXCEPTIONS = [{ id: 'grant-7', person: 'teen-one', permission: 'finance.reports.read', effect: 'allow' },
  { id: 'grant-9', person: 'child-one', permission: 'media.queue.write', effect: 'deny' },
  { id: 'grant-11', person: 'adult-three', permission: 'finance.reports.read', effect: 'allow' }];
const HISTORY = [
  { kind: 'published', receipt: 'receipt-1', at: Date.UTC(2031, 2, 3, 9, 12), oldRevision: 0, newRevision: 1, actions: [], affectedCount: 0, note: 'seeded from profiles and declared defaults' },
  { kind: 'published', receipt: 'receipt-2', at: Date.UTC(2031, 2, 3, 9, 40), oldRevision: 1, newRevision: 2, actions: ['school.reports.write', 'school.drafts.write'], affectedCount: 0, about: [['role', 'helper', 'created']] },
  { kind: 'published', receipt: 'receipt-3', at: Date.UTC(2031, 2, 4, 18, 5), oldRevision: 2, newRevision: 3, actions: ['school.reports.write', 'school.drafts.write'], affectedCount: 2,
    about: [['role', 'helper', 'given'], ['person', 'adult-three'], ['person', 'teen-one']] },
  { kind: 'published', receipt: 'receipt-4', at: Date.UTC(2031, 2, 9, 7, 30), oldRevision: 3, newRevision: 4, actions: ['finance.reports.read'], affectedCount: 1, about: [['person', 'adult-three', 'allowed']] },
];
// What the server says of a revision since it names what changed: one sentence with the names beside the ids, and the
// people, roles and screens it changed. `older` plays a server from before it did: the rows as they are stored.
let older = false;
/** Plays a server from before the index carried facts, the history named what changed and a person's sources came by branch. */
export function setOlderServer(on) { older = Boolean(on); }
const labelOf = (kind, id) => (kind === 'role' ? byId(roles, id)?.name : kind === 'person' ? byId(people, id)?.name : kind === 'screen' ? byId(screens, id)?.label : kind === 'group' ? 'Household group' : null) ?? null;
const named = (kind, id) => (labelOf(kind, id) ? `${labelOf(kind, id)} (${id})` : id);
const listed = words => (words.length > 1 ? `${words.slice(0, -1).join(', ')} and ${words.at(-1)}` : words[0] ?? '');
function sentenceOf(row) {
  if (row.kind === 'membership') return row.change === 'handover' ? `${named('person', row.actor)} handed the ownership to ${named('person', row.person)}.`
    : `${named('person', row.actor)} made ${named('person', row.person)} ${row.to === 'admin' ? 'an administrator' : 'a member'}.`;
  if (row.sourceRevision !== undefined) return `Restored revision ${row.sourceRevision}.`;
  if (row.note) return 'Saved when Warn was switched on, from the profiles and each permission\u2019s default roles.';
  const about = row.about ?? [];
  // The server has no name for a group: it says the kind, and the id beside it.
  if (about.some(entry => entry[0] === 'group')) return `Changed access for ${about.map(entry => named(entry[0], entry[1])).join(', ')}.`;
  const role = about.find(entry => entry[0] === 'role');
  const who = about.filter(entry => entry[0] === 'person').map(entry => named('person', entry[1]));
  if (role?.[2] === 'created') return `Created the role ${named('role', role[1])}.`;
  if (role?.[2] === 'given') return `Gave the role ${named('role', role[1])} to ${listed(who)}.`;
  if (role?.[2] === 'taken') return `Took the role ${named('role', role[1])} from ${listed(who)}.`;
  if (role) return `Changed the role ${named('role', role[1])}${who.length ? `, which changed access for ${listed(who)}` : ''}.`;
  const screen = about.find(entry => entry[0] === 'screen');
  if (screen) return `Changed the areas of the screen ${named('screen', screen[1])}.`;
  const person = about.find(entry => entry[0] === 'person');
  if (person) return `${person[2] === 'denied' ? 'Denied' : 'Allowed'} ${named('person', person[1])} ${row.actions.length === 1 ? row.actions[0] : `${row.actions.length} permissions`} personally.`;
  return row.affectedCount ? `Changed access for ${row.affectedCount} ${row.affectedCount === 1 ? 'person' : 'people'}.` : 'Changed the policy. Nobody\u2019s access changed.';
}
const entitiesOf = row => (row.kind === 'membership' ? [...new Set([row.person, ...(row.change === 'handover' ? [row.actor] : [])])].map(id => ['person', id]) : row.about ?? [])
  .map(([kind, id]) => ({ kind, id, label: labelOf(kind, id) ?? id }));
const historyNow = () => copy(history).map(({ about: _about, ...row }) => (older ? row : { ...row, sentence: sentenceOf({ ...row, about: _about }), entities: entitiesOf({ ...row, about: _about }) }));
/** What `history` answers: every row newest first, or the rows that changed one entity. A permission is matched by the rows that name it. */
export function historyFixture({ kind = null, id = null } = {}) {
  const rows = historyNow().sort((a, b) => b.at - a.at || (b.newRevision ?? 0) - (a.newRevision ?? 0));
  return { revision, history: kind && id ? rows.filter(row => (kind === 'permission' ? (row.actions ?? []).includes(id) : row.entities?.some(entry => entry.kind === kind && entry.id === id))) : rows };
}
/** The moment the invented household is looked at: its log was read then, and its screens and services are that long unseen. */
export const FIXTURE_NOW = Date.UTC(2031, 2, 12, 16, 45);
/** The administrator the invented household's pages are opened by. */
export const FIXTURE_SELF = 'adult-one';
const copy = value => JSON.parse(JSON.stringify(value));
let roles, people, exceptions, history, revision, screens, groups, snapshots, classing = false;
/** Puts the invented household back as it starts. Specs that publish call it afterwards. */
export function resetFixtures() {
  classing = false;
  older = false;
  roles = copy(ROLES); people = copy(PEOPLE); screens = copy(SCREENS); exceptions = copy(EXCEPTIONS); history = copy(HISTORY); revision = 4;
  groups = []; snapshots = new Map();
}
// The household starts without groups. `seedGroups` gives it two made on these pages, one of them given a role, and one that was not.
const SEEDED = [{ id: 'policy.weekend-helpers', personIds: ['adult-three', 'adult-four'], roles: ['reader'] }, { id: 'policy.book-club', personIds: [], roles: [] },
  { id: 'imported-list', personIds: ['adult-two'], roles: [] }];
export function seedGroups(list = SEEDED) {
  groups = copy(list);
  history.push({ kind: 'published', receipt: 'receipt-5', at: Date.UTC(2031, 2, 10, 8, 5), oldRevision: 4, newRevision: 5, actions: [], affectedCount: 0, about: [['group', list[0].id], ...list[0].personIds.map(id => ['person', id])] });
  revision = 5;
}
const groupRoles = person => groups.filter(group => group.personIds.includes(person.id)).flatMap(group => group.roles);
const rolesHeld = person => [...new Set([...person.roles, ...groupRoles(person)])];
const groupAssignment = (groupId, roleId) => ({ id: `assignment.${groupId}.${roleId}`, roleId, subject: { kind: 'group', id: groupId }, resource: null });

const SCREENS = [
  { id: 'screen-a', label: 'Display A', paired: true, version: 3, areas: [{ id: 'media', act: true }, { id: 'school', act: false }] },
  { id: 'tablet-b', label: 'Tablet B', paired: true, version: 1, areas: [{ id: 'school', act: true }] },
  { id: 'panel-c', label: 'Panel C', paired: false, version: null, areas: [] },
];
// When each screen last signed in and each service last called, before the moment the invented log was read. Null: never seen.
const MINUTE = 60_000;
const LAST_SEEN = { 'screen-a': 4 * MINUTE, 'tablet-b': 52 * 60 * MINUTE, 'panel-c': null, 'relay-one': 2 * MINUTE, scheduler: null };
resetFixtures();
// Give the paired caller a real parent source in the browser household, so
// the permission projection and the actual holders refer to the same roles.
export function seedFinanceRoles(id, from) {
  const parent = byId(roles, from);
  if (parent) parent.direct = ['finance.reports.read'];
  else roles.push({ id: from, name: from, builtIn: false, parents: [], patterns: ['finance.*'] });
  const role = byId(roles, id);
  if (role) role.parents = [from];
  else roles.push({ id, name: id, builtIn: false, parents: [from], direct: [] });
  if (id !== 'admin') byId(people, 'adult-one').roles.push(id);
}
const builtInRole = id => Boolean(byId(roles, id)?.builtIn);
const throughOf = roleId => (builtInRole(roleId) ? 'membership' : 'assignment');
const services = [
  { id: 'relay-one', label: 'Sensor relay', calls: [{ entry: 'POST /api/v1/fitness/sessions', conditional: false }, { entry: 'GET /api/v1/fitness/settings', conditional: true }, { entry: 'POST /api/v1/fitness/telemetry', conditional: false }], live: { sends: ['fitness:updates'], hears: [] } },
  { id: 'scheduler', label: 'Scheduler', calls: [{ entry: 'POST /api/v1/media/exports', conditional: false }], live: { sends: [], hears: ['media:updates'] } },
];
const SOURCE = '__backend/src/3_applications/auth/backgroundService.mjs';

const byId = (list, id) => list.find(row => row.id === id);
const permission = id => byId(permissions, id);
const roleDirect = role => role.direct ?? [];
const selectedBy = selector => (selector.includeFuture ? permissions.filter(row => !row.sensitive && row.defaultRoles.includes('admin')
  && row.serviceId === selector.serviceId && (selector.effects === '*' || row.effects.every(effect => selector.effects.includes(effect)))).map(row => row.id) : []);
const patternsOf = role => [...(role.patterns ?? []), ...selectorPatterns(role.selectors)];
const coveredBy = entry => permissions.filter(row => patternCovers(parsePattern(entry), row)).map(row => row.id);
// A built-in role as the server expands it: its reviewed defaults, and for the owner and the administrator every
// household permission besides (the administrator without the owner's own).
const roleSelected = role => role.builtIn ? permissions.filter(row => row.defaultRoles.includes(role.id)
  || (role.id !== 'member' && (row.scope ?? 'household') === 'household' && (role.id === 'owner' || row.authority !== 'owner'))).map(row => row.id)
  : [...new Set(patternsOf(role).flatMap(coveredBy))];
// What `roles/:id` says a role holds: its own patterns, then each parent's with the parent named.
const heldPatterns = (role, top = true, seen = new Set()) => (seen.has(role.id) ? [] : (seen.add(role.id), [
  ...(role.builtIn ? (top && role.id !== 'member' ? [{ pattern: '*', ...(role.id === 'admin' ? { without: 'owner-only', label: '* (without owner-only actions)' } : { label: '*' }), from: role.id, inherited: false }] : [])
    : patternsOf(role).map(entry => ({ ...(typeof entry === 'string' ? { pattern: entry } : entry), label: patternLabel(entry), from: role.id, inherited: !top }))),
  ...(role.parents ?? []).map(id => byId(roles, id)).filter(Boolean).flatMap(parent => heldPatterns(parent, false, seen)),
]));
function coverageOf(role) {
  const ids = [...new Set([...roleDirect(role), ...roleSelected(role), ...roleInherited(role).map(row => row.id)])];
  const apps = [...new Set(permissions.map(row => row.serviceId))].map(serviceId => ({ app: groupOf(serviceId), serviceId,
    count: ids.filter(id => permission(id)?.serviceId === serviceId).length, of: permissions.filter(row => row.serviceId === serviceId).length })).filter(row => row.count);
  return { total: ids.length, sensitive: ids.filter(id => permission(id)?.sensitive).length, administratorLevel: 0, apps,
    withheld: { administratorOnly: 0, ownerOnly: 0, personal: 0, installation: 0, other: 0 } };
}
// A role's own limits over its parents'; blocked tags add up. Null when two parents disagree and the role does not settle it.
function roleContent(role, all = roles) {
  const inherited = (role.parents ?? []).map(id => all.find(row => row.id === id)).filter(Boolean).map(parent => roleContent(parent, all)).filter(Boolean);
  const own = role.content ?? {};
  const base = {};
  for (const key of ['unrestricted', 'maxRating', 'libraries', 'items', 'labels', 'people']) {
    const values = [...new Set(inherited.filter(row => key in row).map(row => JSON.stringify(row[key])))];
    if (values.length > 1 && !(key in own)) return null;
    if (values.length) base[key] = JSON.parse(values[0]);
  }
  const blockLabels = [...new Set([...inherited, own].flatMap(row => row.blockLabels ?? []))];
  if (own.unrestricted) for (const key of Object.keys(base)) delete base[key];
  else if (Object.keys(own).some(key => key !== 'blockLabels')) delete base.unrestricted;
  const result = { ...base, ...own, ...(blockLabels.length ? { blockLabels } : {}) };
  return Object.keys(result).length ? result : undefined;
}
const roleFuture = (role, all = roles, path = [role.id]) => [
  ...(role.selectors ?? []).filter(row => row.includeFuture).map(row => ({ path, ...row })),
  ...(role.parents ?? []).map(id => all.find(row => row.id === id)).filter(parent => parent && !parent.builtIn).flatMap(parent => roleFuture(parent, all, [...path, parent.id])),
];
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

const seenAt = id => (LAST_SEEN[id] == null ? null : FIXTURE_NOW - LAST_SEEN[id]);
function modelNow() {
  return {
  mode: 'warn', live: 'on', liveState: 'judged', policyRevision: 0, policySaved: false, rosterSaved: false,
  counts: {
    people: people.length, screens: screens.filter(row => row.paired).length, services: services.length, roles: roles.length,
    permissions: permissions.length, apis: operations.filter(row => !row.invalid && row.channel !== 'spa').length,
    views: operations.filter(row => row.channel === 'spa').length,
  },
  reasons: {},
  unchecked: { routes: operations.filter(row => row.unchecked).length, withoutRule: 3, undeclared: null, live: false,
    reasons: { undeclared: 'incomplete_route_survey' } },
  invalid: 2,
  invalidContracts: [{ owner: '__app_modules/widgets', operations: 2, errors: ['operations[1].access must be one of protected, public, refused'] }],
  index: older ? {
    people: people.map(({ id, signIn }) => ({ id, signIn })), screens: screens.map(({ id, label, paired }) => ({ id, label, paired })),
    services: services.map(({ id, label }) => ({ id, label })), roles: roles.map(({ id, builtIn }) => ({ id, builtIn })),
  } : {
    people: people.map(({ id, signIn, roles: held }) => ({ id, signIn, place: ['owner', 'admin', 'member'].find(place => held.includes(place)) ?? null,
      roleCount: held.filter(role => !builtInRole(role)).length, personalSettingCount: exceptions.filter(row => row.person === id).length })),
    screens: screens.map(({ id, label, paired, areas }) => ({ id, label, paired, areas, lastSeenAt: seenAt(id) })),
    services: services.map(({ id, label, calls }) => ({ id, label, apiCount: calls.filter(call => operations.some(row => row.operation === call.entry)).length, lastCalledAt: seenAt(id) })),
    roles: roles.map(role => ({ id: role.id, builtIn: role.builtIn, ...(role.builtIn ? {} : { name: role.name }), peopleCount: people.filter(person => person.roles.includes(role.id)).length, screenCount: 0,
      patternCount: heldPatterns(role).length })),
  },
};
}
/** The summary of the household as it starts. */
export const fixtureModel = modelNow();
/** The summary of the household as it is now, after anything published in this run. */
export const currentModel = () => ({ ...modelNow(), policyRevision: revision, policySaved: true });
export const fixtureMode = {
  mode: 'warn', live: 'on',
  enforce: { ready: false, missing: ['No release is pinned (auth.iam.release_revision).', 'Household home does not use scoped sessions (auth.iam.households.home.sessions).'],
    procedure: '__docs/runbooks/identity-access-rollout.md' },
};

export function entity(kind, id) {
  if (kind === 'operations') {
    const row = byId(operations, id);
    return row && { ...row, permission: row.action ? { id: row.action, serviceId: permission(row.action).serviceId, sensitive: permission(row.action).sensitive } : null,
      alsoNeeds: row.id === 'browser.admin.access' ? ['iam.items.read'] : [], callers: callers(row) };
  }
  if (kind === 'permissions') {
    const row = permission(id);
    if (!row) return null;
    const needing = operations.filter(entry => entry.action === id);
    return { ...row, operations: needing, roles: roles.flatMap(role => { const how = roleHolds(role, id); const [held] = role.builtIn && how && how !== 'direct' ? heldPatterns(role) : [];
      return how ? [{ id: role.id, how, ...(held ? { pattern: held.label } : {}) }] : []; }),
      holders: { people: peopleHolding(id), screens: unique(needing.flatMap(screensCalling)), services: unique(needing.flatMap(servicesCalling)) } };
  }
  if (kind === 'roles') {
    const row = byId(roles, id);
    return row && { id, name: row.name, builtIn: row.builtIn, parents: row.parents, direct: roleDirect(row), inherited: roleInherited(row),
      selected: roleSelected(row).filter(action => !roleDirect(row).includes(action)), patterns: heldPatterns(row), covers: coverageOf(row),
      denied: row.denied ?? [], holders: people.filter(person => person.roles.includes(id)).map(person => ({ kind: 'person', id: person.id, through: throughOf(id) })) };
  }
  return null;
}
function principal(kind, id, { branches = false } = {}) {
  if (kind === 'person') {
    const row = byId(people, id);
    if (!row) return null;
    const held = permissions.flatMap(entry => peopleHolding(entry.id).filter(holder => holder.id === id).map(holder => ({ id: entry.id, serviceId: entry.serviceId, via: holder.via, ...(holder.own ? { own: true } : {}) })));
    return { kind, id, signIn: row.signIn, ...(row.signIn ? {} : { reason: 'no_account' }), ageClass: row.ageClass,
      roles: row.roles.map(role => ({ id: role, through: throughOf(role) })),
      profileRoles: row.profileRoles, decidedBy: 'profile',
      exceptions: exceptions.filter(grant => grant.person === id).map(({ id: grantId, permission: action, effect }) => ({ id: grantId, permission: action, effect })),
      services: grouped(held).map(({ serviceId, list }) => ({ serviceId,
        ...(branches && !older ? { branches: [...new Set(list.map(entry => JSON.stringify(entry.via)))].map(via => ({ via: JSON.parse(via),
          permissions: list.filter(entry => JSON.stringify(entry.via) === via).map(entry => ({ id: entry.id, ...(entry.own ? { own: true } : {}) })) })) }
          : { permissions: list.map(({ serviceId: _drop, ...rest }) => rest) }),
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
    .map(({ kind: found, id, label }) => ({ kind: found, id, label }));
}

// ---- The policy routes: what the editors read, preview and publish ------------
const HOUSEHOLD = 'home';
const custom = role => !role.builtIn;
const leaves = role => [...new Set([...roleDirect(role), ...roleSelected(role), ...roleInherited(role).map(row => row.id)])];
const summaryOf = (role, all = roles) => ({
  id: role.id, name: role.name, direct: role.builtIn ? roleSelected(role) : [...new Set([...roleDirect(role), ...roleSelected(role)])], parents: role.parents,
  inherited: roleInherited(role).map(row => ({ action: row.id, path: [role.id, row.from] })),
  future: role.builtIn ? [{ path: [role.id], defaultRole: role.id }] : roleFuture(role, all), futureActions: role.builtIn ? [] : roleSelected(role),
  ...(roleContent(role, all) ? { content: roleContent(role, all) } : {}),
});
const assignmentOf = (personId, roleId) => ({ id: `assignment.${personId}.${roleId}`, roleId, subject: { kind: 'person', id: personId }, resource: null });
const assignable = person => person.ageClass === 'adult' && person.signIn;
const moneyReads = () => permissions.filter(row => row.serviceId === 'finance' && row.id.endsWith('.read'));
function decision(person, id) {
  const setting = exceptions.find(row => row.person === person.id && row.permission === id);
  const role = rolesHeld(person).find(roleId => roleHolds(byId(roles, roleId), id));
  const allowed = setting ? setting.effect === 'allow' : Boolean(role);
  const usable = assignable(person);
  return {
    effect: allowed ? 'allow' : 'deny', access: !usable ? 'unavailable' : allowed ? 'allowed' : 'denied',
    sources: setting ? [setting.id] : role ? [`role.${role}`] : [],
    roleSources: !setting && role ? [{ id: `role.${role}`, paths: [[role]], source: { kind: throughOf(role) } }] : [],
  };
}
/** What `GET api/v1/admin/access` answers for the household as it is now. */
export function policyNow(changes = {}) {
  const assignments = people.flatMap(person => person.roles.filter(id => custom(byId(roles, id))).map(id => assignmentOf(person.id, id)));
  return {
    householdId: HOUSEHOLD, revision, canChange: true, catalogAvailable: true, mode: 'warn', policySaved: true,
    roles: roles.map(role => ({ ...summaryOf(role), canChange: custom(role),
      ...(custom(role) ? { definition: { id: role.id, name: role.name, direct: roleDirect(role), parents: role.parents, selectors: role.selectors ?? [],
        ...(role.patterns ? { patterns: role.patterns } : {}), ...(role.content ? { content: role.content } : {}) } } : {}) })),
    roleActions: permissions.filter(row => !row.sensitive).map(row => row.id),
    assignments: [...assignments, ...groups.flatMap(group => group.roles.map(id => groupAssignment(group.id, id)))].map(row => ({ ...row, available: true })),
    directAssignments: assignments.map(row => ({ ...row, personId: row.subject.id })), 
    derivedAssignments: groups.flatMap(group => group.roles.flatMap(id => group.personIds.map(personId => ({ ...groupAssignment(group.id, id), personId, groupId: group.id })))), unavailableAssignments: [],
    subjects: people.map(person => ({ kind: 'person', id: person.id, label: person.id })),
    assignmentSubjects: [...people.filter(person => assignable(person) && person.id !== FIXTURE_SELF).map(person => ({ kind: 'person', id: person.id, label: person.id })),
      ...groups.filter(group => group.personIds.every(id => id !== FIXTURE_SELF && assignable(byId(people, id)))).map(group => ({ kind: 'group', id: group.id, label: group.id }))],
    groupMemberIds: people.filter(assignable).map(person => person.id),
    householdRoles: roles.filter(role => !role.deviceBound).map(role => role.id),
    groups: groups.map(({ id, personIds }) => ({ id, personIds: [...personIds] })), membershipGroups: [], membershipSources: people.map(person => ({ personId: person.id, roles: person.roles.filter(builtInRole) })),
    services: [], history: historyNow(),
    // The real answer lists every person against every permission; the invented one keeps the money reads.
    permissions: people.flatMap(person => moneyReads().map(row => ({
      personId: person.id, editable: assignable(person) && person.id !== FIXTURE_SELF, action: row.id, service: null,
      serviceId: row.serviceId, effects: row.effects, ...decision(person, row.id),
      exceptions: exceptions.filter(grant => grant.person === person.id && grant.permission === row.id).map(grant => ({ id: grant.id, effect: grant.effect })),
    }))),
    ...changes,
  };
}
/** The same policy as the server shows it in Off: read, and nothing to change. */
export const policyInOff = () => {
  const policy = policyNow();
  return { ...policy, mode: 'off', canChange: false, roleActions: [], assignmentSubjects: [],
    roles: policy.roles.map(role => ({ ...role, canChange: false })), permissions: policy.permissions.map(row => ({ ...row, editable: false })) };
};
export const fixtureCatalog = () => ({ permissions: permissions.map(row => ({ ...row, resourceType: row.id.split('.')[1], authority: null,
  operations: operations.filter(entry => entry.action === row.id).map(entry => ({ operation: entry.operation, operationId: entry.id, variant: '' })) })) });

const gained = (person, ids, after) => ids.map(id => {
  const now = decision(person, id);
  const other = { ...now, effect: after ? 'allow' : 'deny', access: !assignable(person) ? 'unavailable' : after ? 'allowed' : 'denied' };
  return { subject: { kind: 'person', id: person.id }, action: id, resource: { type: 'household', id: HOUSEHOLD }, before: now, after: other };
});
const moves = row => row.before.effect !== row.after.effect;
const holding = roleId => people.filter(person => rolesHeld(person).includes(roleId));
/** What a preview says when only the groups change: whatever moves, and like the server also what the change is about and does not move. */
function groupsBecome(next, about = () => false) {
  const was = groups, before = new Map(people.map(person => [person.id, permissions.map(row => decision(person, row.id))]));
  groups = next;
  const after = new Map(people.map(person => [person.id, permissions.map(row => decision(person, row.id))]));
  groups = was;
  return people.flatMap(person => permissions.map((row, index) => ({ subject: { kind: 'person', id: person.id }, action: row.id, resource: { type: 'household', id: HOUSEHOLD },
    before: before.get(person.id)[index], after: after.get(person.id)[index] }))).filter(row => moves(row) || about(row.subject.id, row.action));
}
const withGroup = group => [...groups.filter(row => row.id !== group.id), group];
/** The groups after a candidate, or undefined when it is not about one, or null when the server would refuse it. */
function groupsAfter(candidate) {
  if (candidate.kind === 'saveGroup') {
    const was = byId(groups, candidate.group.id), { id, personIds } = candidate.group;
    const joins = personIds.filter(personId => !was?.personIds.includes(personId));
    if ((!was && !id.startsWith('policy.')) || joins.some(personId => !byId(people, personId) || !assignable(byId(people, personId)) || (was?.roles.length && personId === FIXTURE_SELF))) return null;
    return withGroup({ id, personIds, roles: was?.roles ?? [] });
  }
  if (candidate.kind === 'assign' && candidate.assignment.subject.kind === 'group') {
    const group = byId(groups, candidate.assignment.subject.id), role = byId(roles, candidate.assignment.roleId);
    if (!group || !role || role.deviceBound || group.personIds.some(id => id === FIXTURE_SELF || !assignable(byId(people, id)))) return null;
    return withGroup({ ...group, roles: [...group.roles, role.id] });
  }
  if (candidate.kind === 'revoke') {
    const group = groups.find(row => row.roles.some(id => groupAssignment(row.id, id).id === candidate.assignmentId));
    return group && withGroup({ ...group, roles: group.roles.filter(id => groupAssignment(group.id, id).id !== candidate.assignmentId) });
  }
  if (candidate.kind === 'restore') return snapshots.get(candidate.sourceRevision);
  return undefined;
}
/** Whether a person and a permission are what a candidate is about: whoever joins, leaves or is in the group, and what its roles give. */
function aboutOf(candidate) {
  if (candidate.kind === 'restore') return undefined;
  const { groupChanges, assignmentChanges } = groupDiff(candidate);
  const row = assignmentChanges?.[0].after ?? assignmentChanges?.[0].before;
  const who = groupChanges ? [...groupChanges[0].added, ...groupChanges[0].removed] : byId(groups, row.subject.id).personIds;
  const gives = new Set((groupChanges ? byId(groups, groupChanges[0].id)?.roles ?? [] : [row.roleId]).flatMap(id => leaves(byId(roles, id))));
  return (personId, action) => who.includes(personId) && gives.has(action);
}
function groupDiff(candidate) {
  if (candidate.kind === 'restore') return { kind: 'restore', sourceRevision: candidate.sourceRevision };
  if (candidate.kind === 'saveGroup') {
    const was = byId(groups, candidate.group.id)?.personIds ?? [], now = candidate.group.personIds;
    return { kind: 'saveGroup', groupChanges: [{ id: candidate.group.id, added: now.filter(id => !was.includes(id)), removed: was.filter(id => !now.includes(id)) }] };
  }
  const row = candidate.kind === 'assign' ? candidate.assignment : groups.flatMap(group => group.roles.map(id => groupAssignment(group.id, id))).find(entry => entry.id === candidate.assignmentId);
  return { kind: candidate.kind, assignmentChanges: [candidate.kind === 'assign' ? { before: null, after: row } : { before: row, after: null }] };
}
/** What the history says a group's change was about: the group, whoever joined or left or is in it, and its roles. */
function groupAbout(candidate) {
  if (candidate.kind === 'restore') return [];
  if (candidate.kind === 'saveGroup') {
    const { added, removed } = groupDiff(candidate).groupChanges[0];
    return [['group', candidate.group.id], ...[...added, ...removed].map(id => ['person', id]), ...(byId(groups, candidate.group.id)?.roles ?? []).map(id => ['role', id])];
  }
  const { before, after } = groupDiff(candidate).assignmentChanges[0];
  const { roleId, subject } = after ?? before;
  return [['role', roleId], ['group', subject.id], ...byId(groups, subject.id).personIds.map(id => ['person', id])];
}
/** What `preview` answers for a candidate, against the household as it is now. Null when the server would refuse it. */
export function previewFixture(candidate) {
  const digest = `digest-${revision}-${JSON.stringify(candidate).length}`;
  const next = groupsAfter(candidate);
  if (next === null) return null;
  if (next) return { digest: `${digest}-${candidate.kind}`, diff: groupDiff(candidate), changes: groupsBecome(next, aboutOf(candidate)) };
  if (candidate.kind === 'assign') {
    const { roleId, subject } = candidate.assignment;
    const person = byId(people, subject.id), role = byId(roles, roleId);
    if (!person || !role || person.id === FIXTURE_SELF || role.deviceBound) return null;
    return { digest, diff: { kind: 'assign', assignmentChanges: [{ before: null, after: candidate.assignment }] }, changes: gained(person, leaves(role), true) };
  }
  if (candidate.kind === 'revoke') {
    const [, personId, roleId] = candidate.assignmentId.match(/^assignment\.([^.]+)\.(.+)$/) ?? [];
    const person = byId(people, personId), role = byId(roles, roleId);
    if (!person || !role) return null;
    const kept = new Set(person.roles.filter(id => id !== roleId).flatMap(id => leaves(byId(roles, id))));
    return { digest, diff: { kind: 'revoke', assignmentChanges: [{ before: assignmentOf(personId, roleId), after: null }] },
      changes: gained(person, leaves(role).filter(id => !kept.has(id)), false) };
  }
  if (candidate.kind === 'saveRole') {
    const before = byId(roles, candidate.role.id) ?? null;
    const after = { ...candidate.role, builtIn: false };
    // What the server refuses: limits that say nothing, a selection of nothing, and parents that disagree.
    if ((after.content && !Object.keys(after.content).length) || (after.selectors ?? []).some(row => row.effects !== '*' && !row.effects.length)
      || (after.patterns ?? []).some(entry => typeof entry !== 'string' && entry.effects && !entry.effects.length)) return null;
    const next = [...roles.filter(role => role.id !== after.id), after];
    if (next.some(role => roleContent(role, next) === null)) return null;
    const own = role => [...new Set([...roleDirect(role), ...roleSelected(role)])];
    const was = before ? leaves(before) : [];
    const added = own(after).filter(id => !was.includes(id)), removed = before ? own(before).filter(id => !own(after).includes(id)) : [];
    const key = row => JSON.stringify([row.serviceId, row.effects]);
    const labels = role => new Map(patternsOf(role ?? {}).map(entry => [patternLabel(entry), entry]));
    const said = (from, to, gain) => [...labels(from)].filter(([label]) => !labels(to).has(label)).map(([label, entry]) => {
      const ids = coveredBy(entry);
      const { blanket, prefix, effects, ordinary } = parsePattern(entry);
      const where = [...new Set(ids.map(id => permission(id).serviceId))].map(serviceId => `${serviceId} ${ids.filter(id => permission(id).serviceId === serviceId).length}`).join(', ');
      const counted = ids.length === 1 ? '1 permission' : `${ids.length} permissions`;
      const narrowed = blanket && (effects || ordinary);
      const scope = prefix.length ? `under ${prefix.join('.')}` : 'across services';
      const condition = effects ? ` if every effect ${gain ? 'is' : 'was'} ${effects.join(' or ')}` : '';
      const restriction = ordinary ? ' Ordinary permissions only. Sensitive permissions are excluded.' : '';
      const future = narrowed
        ? ` It ${gain ? 'will also cover' : 'would also have covered'} eligible permissions added later ${scope}${condition}.${restriction}`
        : '';
      const today = ids.length ? `covers ${counted} today (${where})` : 'covers nothing today';
      const removed = ids.length || !narrowed
        ? `the role no longer covers ${counted}${where ? ` (${where})` : ''} through it`
        : 'the pattern covers nothing today';
      const later = !blanket || narrowed ? '' : prefix.length
        ? ` It will also cover every permission added under ${prefix.join('.')} later.`
        : ' It will also cover every permission a role can hold that is added later.';
      const loss = blanket && !narrowed ? ', or anything added under it later' : '';
      const text = gain
        ? `Adds ${label}: ${today}.${later}${future}`
        : `Removes ${label}: ${removed}${loss}.${future}`;
      return { ...(typeof entry === 'string' ? { pattern: entry } : entry), label, future: blanket,
        covers: { total: ids.length, sensitive: ids.filter(id => permission(id).sensitive).length, services: [] }, text };
    });
    const futures = (from, to) => (from?.selectors ?? []).filter(row => row.includeFuture && !(to?.selectors ?? []).some(other => other.includeFuture && key(other) === key(row)))
      .map(row => ({ path: [after.id], ...row, actions: selectedBy(row) }));
    // A role that inherits from this one is listed too when its limits move with it.
    const children = roles.filter(role => role.id !== after.id && role.parents.includes(after.id)
      && JSON.stringify(roleContent(role)) !== JSON.stringify(roleContent(role, next)));
    return { digest, diff: { kind: 'saveRole', roleChanges: [
      { roleId: after.id, before: before && summaryOf(before), after: summaryOf(after, next), added, removed,
        addedSources: [], removedSources: [], addedFuture: futures(after, before), removedFuture: futures(before, after),
        addedPatterns: said(after, before, true), removedPatterns: said(before, after, false) },
      ...children.map(role => ({ roleId: role.id, before: summaryOf(role), after: summaryOf(role, next), added: [], removed: [],
        addedSources: [], removedSources: [], addedFuture: [], removedFuture: [] })),
    ] },
    changes: before ? holding(before.id).flatMap(person => [...gained(person, added, true), ...gained(person, removed, false)]) : [] };
  }
  if (candidate.kind === 'retireRole') {
    const before = byId(roles, candidate.roleId);
    if (!before || holding(before.id).length) return null;
    return { digest, diff: { kind: 'retireRole', roleChanges: [{ roleId: before.id, before: summaryOf(before), after: null, added: [], removed: roleDirect(before),
      addedSources: [], removedSources: [], addedFuture: [], removedFuture: [] }] }, changes: [] };
  }
  if (candidate.kind === 'restore') {
    if (!history.some(row => row.newRevision === candidate.sourceRevision && row.newRevision < revision)) return null;
    const person = byId(people, 'adult-three');
    return { digest, diff: { kind: 'restore', sourceRevision: candidate.sourceRevision }, changes: gained(person, ['finance.reports.read'], false) };
  }
  const person = byId(people, candidate.personId);
  if (!person || !moneyReads().some(row => row.id === candidate.action) || person.id === FIXTURE_SELF) return null;
  const before = decision(person, candidate.action);
  const allowed = candidate.effect === 'allow' || (candidate.effect === 'inherit' && person.roles.some(id => roleHolds(byId(roles, id), candidate.action)));
  const after = { ...before, effect: allowed ? 'allow' : 'deny', access: allowed ? 'allowed' : 'denied' };
  return { digest, diff: { personId: person.id, action: candidate.action, effect: candidate.effect, before, after },
    changes: [{ subject: { kind: 'person', id: person.id }, action: candidate.action, resource: { type: 'household', id: HOUSEHOLD }, before, after }] };
}
/** Publishes a candidate into the invented household, as `activate` would. Answers `{ revision }`. */
export function publishFixture(candidate) {
  const preview = previewFixture(candidate);
  if (!preview) return null;
  const about = groupsAfter(candidate) ? groupAbout(candidate) : null;
  const next = groupsAfter(candidate);
  // A restore goes back to the groups of the revision named, where it was published here.
  if (next) snapshots.set(revision, copy(groups));
  if (next) groups = copy(next);
  else if (candidate.kind === 'assign') byId(people, candidate.assignment.subject.id).roles.push(candidate.assignment.roleId);
  else if (candidate.kind === 'revoke') {
    const [, personId, roleId] = candidate.assignmentId.match(/^assignment\.([^.]+)\.(.+)$/);
    const person = byId(people, personId);
    person.roles = person.roles.filter(id => id !== roleId);
  } else if (candidate.kind === 'saveRole') {
    const index = roles.findIndex(role => role.id === candidate.role.id);
    // The stored role is replaced whole: limits or selections the candidate leaves out are gone.
    const { builtIn = false, denied, deviceBound } = index >= 0 ? roles[index] : {};
    const saved = { builtIn, ...(denied ? { denied } : {}), ...(deviceBound ? { deviceBound } : {}), ...candidate.role };
    if (index >= 0) roles[index] = saved; else roles.push(saved);
  } else if (candidate.kind === 'retireRole') roles = roles.filter(role => role.id !== candidate.roleId);
  else if (candidate.kind === 'restore') exceptions = exceptions.filter(row => row.id !== 'grant-11');
  else {
    exceptions = exceptions.filter(row => !(row.person === candidate.personId && row.permission === candidate.action));
    if (candidate.effect !== 'inherit') exceptions.push({ id: `personal-${candidate.personId}-${candidate.action}`, person: candidate.personId, permission: candidate.action, effect: candidate.effect });
  }
  history.push({ kind: 'published', receipt: `receipt-${revision + 1}`, at: Date.UTC(2031, 2, 12, 16, 45), oldRevision: revision, newRevision: revision + 1,
    actions: [...new Set(preview.changes.filter(moves).map(row => row.action))], affectedCount: new Set(preview.changes.filter(moves).map(row => row.subject.id)).size,
    ...(about?.length ? { about } : {}), ...(candidate.kind === 'restore' ? { sourceRevision: candidate.sourceRevision } : {}) });
  revision += 1;
  return { revision };
}

// ---- A shared screen's areas, as the pairing routes answer them ----------------
export const SCREEN_AREAS = ['media', 'home', 'fitness', 'piano', 'school', 'emulator', 'party-games'];
const screenRow = row => ({ id: row.id, name: row.label, paired: row.paired, credentialId: row.paired ? `screen.${row.id}` : null, version: row.version, areas: row.areas });
/** What `POST workloads/screens` answers for the household as it is now. */
export const screensNow = () => ({ ahead: true, areas: SCREEN_AREAS, screens: screens.map(screenRow) });
/** Plays `POST workloads/areas`. Answers `[status, body]` and changes the invented screen when it is accepted. */
export function changeAreasFixture({ screenId, areas, expectedVersion } = {}) {
  const row = byId(screens, screenId);
  if (!row || !Array.isArray(areas) || !areas.length || areas.some(area => !SCREEN_AREAS.includes(area?.id) || typeof area.act !== 'boolean')) return [400, null];
  if (!row.paired) return [403, null];
  if (row.version !== expectedVersion) return [409, null];
  row.areas = areas.map(({ id, act }) => ({ id, act }));
  row.version += 1;
  return [200, screenRow(row)];
}

// ---- What enforcement would refuse, as `refusals` answers it ------------------
const REFUSALS_UNTIL = FIXTURE_NOW;
const HOUR = 3600_000;
const PERIODS = { '24h': 24 * HOUR, '3d': 72 * HOUR, '7d': 168 * HOUR };
const seen = (firstHoursAgo, lastMinutesAgo) => ({
  firstSeen: new Date(REFUSALS_UNTIL - firstHoursAgo * HOUR).toISOString(), lastSeen: new Date(REFUSALS_UNTIL - lastMinutesAgo * 60_000).toISOString(),
});
const refusalKind = (count, callerKind, callerId, route, operationId, permission, reason, when, more = {}) => ({
  count, callerKind, callerId, roles: null, route, operationId, permission, reason, screenArea: null, needs: null, apps: [], claimedDevices: [],
  policyRevision: 4, ...when, ...more,
});
/** Every kind the invented household logged. Two have no recorded caller, as events from before warnings said for whom. */
export const REFUSAL_KINDS = [
  refusalKind(1208, 'anonymous', null, 'WS subscribe media', null, 'media.items.read', 'sign_in_or_enrolled_device_required', seen(23, 2), { apps: ['media'], claimedDevices: ['kiosk-d', 'kiosk-e'], screenArea: 'media' }),
  refusalKind(412, 'screen', 'tablet-b', 'GET /api/v1/media/queue', 'media.queue.get', 'media.queue.read', 'not_open_to_this_screen', seen(22, 4), { screenArea: 'media', apps: ['school'] }),
  refusalKind(96, 'service', 'scheduler', 'GET /api/v1/media/settings', 'media.settings.get', 'media.settings.read', 'not_on_the_service_list', seen(20, 15)),
  refusalKind(31, 'anonymous', null, 'GET /api/v1/school/reports', 'school.reports.get', 'school.reports.read', 'sign_in_required', seen(19, 48), { apps: ['school'] }),
  refusalKind(22, 'program', null, 'GET /api/v1/legacy/feed', null, null, 'no_rule_for_route', seen(18, 190)),
  refusalKind(14, 'person', 'teen-one', 'POST /api/v1/media/exports', 'media.exports.post', 'media.exports.write', 'not_permitted', seen(9, 6), { roles: 'helper,member', apps: ['media'] }),
  refusalKind(9, 'person', null, 'GET /api/v1/fitness/history', 'fitness.history.get', 'fitness.history.read', 'not_permitted', seen(21, 600), { roles: 'member', policyRevision: null }),
  refusalKind(6, 'person', 'adult-three', 'DELETE /api/v1/school/items/:id', 'school.items.delete.one', 'school.items.write', 'not_permitted', seen(50, 1800), { roles: 'helper,member', policyRevision: 3 }),
  refusalKind(4, 'screen', null, 'POST /api/v1/school/drafts', 'school.drafts.post', 'school.drafts.write', 'needs_enrolled_device_or_service', seen(20, 700), { policyRevision: null }),
  refusalKind(3, 'screen', 'tablet-b', 'POST /api/v1/finance/reports', 'finance.reports.post', 'finance.reports.write', 'not_open_to_this_screen', seen(5, 130)),
  refusalKind(2, 'person', 'teen-one', 'GET /api/v1/media/clips/raw', 'media.clips/raw.v2~wide', 'media.items.read', 'rules_unavailable', seen(3, 170), { roles: 'helper,member' }),
];
export const fixtureNotJudged = (changes = {}) => ({
  checked: 58220, unchecked: 312, failed: 2, alreadyRefused: 140, live: 'on', policyRevision: 4, listWasFull: false,
  uncheckedRoutes: [{ route: 'GET /api/v1/hardware/sessions', operationId: 'hardware.sessions.get', reason: 'route_check', count: 240 },
    { route: null, operationId: null, reason: 'connection_check', count: 40 }, { route: 'POST /api/v1/hardware/sessions', operationId: 'hardware.sessions.post', reason: 'route_check', count: 20 },
    { route: null, operationId: null, reason: 'missed_start', count: 12 }],
  summaries: 143, firstSummary: new Date(REFUSALS_UNTIL - 24 * HOUR + 240_000).toISOString(), lastSummary: new Date(REFUSALS_UNTIL - 180_000).toISOString(),
  gaps: [{ from: new Date(REFUSALS_UNTIL - 11 * HOUR).toISOString(), to: new Date(REFUSALS_UNTIL - 10.25 * HOUR).toISOString() }],
  notCovered: ['scheduled_jobs', 'command_line_tools', 'mqtt_inputs', 'checks_inside_handlers', 'content_limits', 'playback_rules', 'secure_connection_and_recent_sign_in'],
  complete: true, ...changes,
});
/** What `refusals` answers for a question, grouped as the server groups it. `kinds` replaces the household's own. */
// As the server's report classes them: an unidentified caller is "identity missing", an undeclared route or topic a
// "wrong declaration", and everything else something Enforce would really refuse. Its next steps, in its words.
const CLASS_OF = { sign_in_required: 'identity_missing', sign_in_or_enrolled_device_required: 'identity_missing', needs_enrolled_device_or_service: 'identity_missing',
  no_rule_for_route: 'wrong_declaration', no_permission_for_topic: 'wrong_declaration' };
const NEXT_STEP = { identity_missing: 'Confirm who asked, then check the sign-in session or enrolled device credential.',
  wrong_declaration: 'Check the route and declare its permission in the API contract.',
  real_refusal: 'Review who asked and what they requested. Leave the refusal in place if it is intended.',
  noise: 'Public build metadata was checked as a screen request. Check for repeats after the server update.' };
const classOf = kind => (kind.route === 'GET /build.txt' ? 'noise'
  : CLASS_OF[kind.reason] === 'identity_missing' && !['anonymous', 'program'].includes(kind.callerKind) ? 'real_refusal' : CLASS_OF[kind.reason] ?? 'real_refusal');
const CLASSES = ['identity_missing', 'wrong_declaration', 'real_refusal', 'noise'];
/** The classes the server adds to each kind and totals for the report. `classed: false` plays a server from before it did. */
export const classed = kind => { const classification = classOf(kind); return { ...kind, classification, nextStep: NEXT_STEP[classification] }; };
/** Whether the invented server classes its warnings. Off, as the server was before it did, unless a spec turns it on. */
export function setWarningClasses(on) { classing = Boolean(on); }
const hasRole = (personId, roleId) => Boolean(byId(people, personId) && rolesHeld(byId(people, personId)).includes(roleId));
export function refusalsFixture({ since = '24h', callerKind = null, callerId = null, operation = null, permission = null, role = null, group: inGroup = null, limit = 100, kinds = REFUSAL_KINDS, notJudged = {}, classes = classing } = {}) {
  const length = PERIODS[since] ?? PERIODS['24h'];
  const from = REFUSALS_UNTIL - length;
  const listed = kinds.filter(kind => Date.parse(kind.lastSeen) >= from
    && (!callerKind || kind.callerKind === callerKind) && (!callerId || kind.callerId === callerId)
    // By role: the people the role's page lists as having it. Somebody the log does not name has no role to count.
    && (!role || (kind.callerKind === 'person' && hasRole(kind.callerId, role)))
    && (!inGroup || (kind.callerKind === 'person' && byId(groups, inGroup)?.personIds.includes(kind.callerId)))
    && (!operation || kind.operationId === operation) && (!permission || kind.permission === permission)).sort((a, b) => b.count - a.count);
  const group = (key, start) => {
    const groups = new Map();
    for (const kind of listed) {
      const id = JSON.stringify(key(kind));
      const entry = groups.get(id) ?? groups.set(id, { ...start(kind), count: 0, kinds: 0 }).get(id);
      entry.count += kind.count;
      entry.kinds += 1;
    }
    return [...groups.values()].sort((a, b) => b.count - a.count);
  };
  return {
    available: true, since, from: new Date(from).toISOString(), until: new Date(REFUSALS_UNTIL).toISOString(),
    total: listed.length, refusals: listed.reduce((sum, kind) => sum + kind.count, 0), kinds: listed.slice(0, limit).map(kind => (classes ? classed(kind) : kind)),
    ...(classes ? { classTotals: CLASSES.map(classification => {
      const mine = listed.filter(kind => classed(kind).classification === classification);
      return { classification, kinds: mine.length, count: mine.reduce((sum, kind) => sum + kind.count, 0) };
    }) } : {}),
    callers: group(kind => [kind.callerKind, kind.callerId], ({ callerKind: kindOf, callerId: id }) => ({ callerKind: kindOf, callerId: id })),
    routes: group(kind => [kind.route], ({ route, operationId, permission: action }) => ({ route, operationId, permission: action })),
    notJudged: fixtureNotJudged({ ...(length > PERIODS['24h'] ? { checked: 171400, summaries: Math.round(length / 600_000) - 4, firstSummary: new Date(from + 240_000).toISOString() } : {}), ...notJudged }),
  };
}
export const refusalsUnavailable = (reason = 'log_store_unreachable', since = '24h') => ({
  available: false, reason, since, total: 0, refusals: 0, kinds: [], callers: [], routes: [], notJudged: null,
});

// ---- Place in the household --------------------------------------------------
const placeOf = person => (person.roles.includes('owner') ? 'owner' : person.roles.includes('admin') ? 'admin' : 'member');
const unfitOf = person => (person.ageClass !== 'adult' ? 'not_adult' : !person.signIn ? 'no_sign_in' : null);
/** What `GET api/v1/admin/access/membership` answers, as `you` see it. */
export function membershipNow(you = FIXTURE_SELF) {
  const owner = people.find(person => placeOf(person) === 'owner');
  return { ownerId: owner?.id ?? null, you, canChange: owner?.id === you,
    people: people.map(person => ({ id: person.id, membership: placeOf(person), adult: person.ageClass === 'adult', signIn: person.signIn, unfit: unfitOf(person) })) };
}
/**
 * Plays the membership `preview` and `activate` routes for `daysideApiResponse`,
 * as `you`. `refuse` maps a route to `[status, body]`.
 */
export function membershipServer({ you = FIXTURE_SELF, refuse = {} } = {}) {
  const pending = new Map();
  const json = (status, body) => new Response(JSON.stringify(body), { status });
  return async (path, init) => {
    const route = path.split('/').at(-1);
    if (refuse[route]) return json(...refuse[route]);
    const now = membershipNow(you);
    if (!now.canChange) return json(403, { code: 'owner_only' });
    if (route === 'preview') {
      const { kind, personId, role } = init?.data?.change ?? {};
      const target = people.find(person => person.id === personId);
      if (!target) return json(404, { code: 'no_such_member' });
      if (kind === 'role' && target.id === you) return json(409, { code: 'owner_needs_handover' });
      if ((kind === 'handover' || role === 'admin') && unfitOf(target)) return json(409, { code: unfitOf(target) });
      const summary = kind === 'handover'
        ? { kind, personId, from: placeOf(target), to: 'owner', outgoing: you, outgoingTo: 'admin', signedOut: [you, personId], text: '' }
        : { kind, personId, from: placeOf(target), to: role, signedOut: [personId], text: '' };
      const digest = 'membership-' + (pending.size + 1);
      pending.set(digest, summary);
      return json(200, { digest, summary, needsConfirm: kind === 'handover' });
    }
    const { digest, confirm } = init?.data ?? {};
    const summary = pending.get(digest);
    if (!summary) return json(409, { code: 'stale' });
    if (summary.kind === 'handover' && confirm !== summary.personId) return json(400, { code: 'confirm_required' });
    pending.delete(digest);
    const target = people.find(person => person.id === summary.personId);
    const place = (person, to) => { person.roles = [...person.roles.filter(id => !['owner', 'admin', 'member'].includes(id)), to]; };
    place(target, summary.to);
    if (summary.kind === 'handover') place(people.find(person => person.id === you), 'admin');
    history.push({ kind: 'membership', receipt: 'membership-receipt-' + history.length, at: Date.UTC(2031, 2, 10, 8, history.length), change: summary.kind,
      actor: you, person: summary.personId, from: summary.from, to: summary.to });
    return json(200, { done: true, summary });
  };
}

/** Plays a projection route. `path` is what the page asks for, with or without a leading slash. */
// Where the invented services sit: four app domains and the two shared places.
const GROUPS = [
  { id: 'learning', label: 'Learning', kind: 'apps', services: ['school'] }, { id: 'media', label: 'Media', kind: 'apps', services: ['media'] },
  { id: 'money', label: 'Money', kind: 'apps', services: ['finance'] }, { id: 'wellness', label: 'Wellness', kind: 'apps', services: ['fitness'] },
  { id: 'services', label: 'Shared services', kind: 'shared', services: ['iam'] }, { id: 'core', label: 'Station core', kind: 'shared', services: ['hardware'] },
];
const groupOf = serviceId => GROUPS.find(group => group.services.includes(serviceId))?.id ?? 'core';
/** What `permission-tree` answers for the invented household. */
export function permissionTreeFixture({ reasons = {}, browserLabels = false } = {}) {
  const rows = permissions.map(row => {
    const needing = operations.filter(operation => operation.action === row.id && !operation.invalid);
    const count = list => new Set(list.flat().map(entry => entry.id)).size;
    return { id: row.id, group: groupOf(row.serviceId), serviceId: row.serviceId, effects: row.effects, scope: row.scope, sensitive: row.sensitive,
      ...(browserLabels && row.id === 'media.items.read' ? { label: 'Read media items' } : {}),
      defaultRoles: row.defaultRoles, operations: needing.length,
      holders: { people: reasons.people ? null : peopleHolding(row.id).length, screens: reasons.screens ? null : count(needing.map(screensCalling)), services: count(needing.map(servicesCalling)) } };
  }).sort((a, b) => a.id.localeCompare(b.id));
  return { policyRevision: revision, groups: GROUPS.map(({ services: _services, ...group }) => ({ ...group, permissions: rows.filter(row => row.group === group.id).length })), permissions: rows, reasons };
}

/** What `operation-tree` answers: the outline of a channel, or with `rows` the operations of one service. */
export function operationTreeFixture({ channel = 'http', query = '', group = null, service = null, rows = null } = {}) {
  const words = query.toLowerCase().split(/\s+/).filter(Boolean);
  const found = operations.filter(row => row.channel === channel && words.every(word => `${row.id} ${row.operation} ${row.action} ${row.serviceId}`.toLowerCase().includes(word)))
    .map(row => ({ ...row, group: groupOf(row.serviceId), area: row.serviceId }));
  if (rows) {
    const items = found.filter(row => (!group || row.group === group) && (!service || row.area === service));
    return { total: items.length, items };
  }
  return { total: found.length, groups: GROUPS.flatMap(({ services: _services, ...entry }) => {
    const mine = found.filter(row => row.group === entry.id);
    const list = [...new Set(mine.map(row => row.area))].sort().map(id => {
      const own = mine.filter(row => row.area === id);
      return { id, operations: own.length, ...(own.length === 1 ? { item: own[0] } : {}) };
    });
    return mine.length ? [{ ...entry, operations: mine.length, services: list }] : [];
  }) };
}

/** What `system` answers: what runs without a person and is never given by a role. */
export function systemFixture() {
  return { readOnly: true,
    services: services.map(row => ({ id: row.id, label: row.label, source: SOURCE, calls: row.calls.map(call => ({ entry: call.entry, conditional: Boolean(call.conditional) })) })),
    jobs: operations.filter(row => row.channel === 'job').map(row => ({ id: row.id, name: row.operation, serviceId: row.serviceId, permission: row.action })),
    harnessRoles: [['oculusDei', '*.read', 'Reads everything, for checks that only look.'], ['manusDei', '*.write', 'Writes anything, for checks that set a scene.'],
      ['opusDei', 'all seven', 'Every harness power at once.']].map(([id, capability, meaning]) => ({ id, capability, meaning, testInstallationOnly: true, grantable: false })) };
}

export function answer(path, { model = fixtureModel, mode = fixtureMode } = {}) {
  const url = new URL(path.replace(/^\/?/, '/'), 'http://station.invalid');
  const parts = url.pathname.replace(/^\/api\/v1\/admin\/access\/?/, '').split('/').map(decodeURIComponent);
  const found = body => body ? { status: 200, body } : { status: 404, body: { code: 'not_found' } };
  // The household's own list: the names people are called by. The invented people have none unless a spec gives one.
  if (url.pathname === '/api/v1/admin/household') return found({ household: { id: 'home' }, members: people.map(row => ({ username: row.id, ...(row.name ? { display_name: row.name } : {}) })) });
  if (parts[0] === 'model') return found(model);
  if (parts[0] === 'mode') return found(mode);
  if (parts[0] === 'membership') return found(membershipNow());
  if (parts[0] === '') return found(policyNow());
  if (parts[0] === 'catalog') return found(fixtureCatalog());
  if (parts[0] === 'refusals') {
    const ask = Object.fromEntries(['since', 'callerKind', 'callerId', 'operation', 'permission', 'role', 'group'].map(key => [key, url.searchParams.get(key) || undefined]));
    if ((ask.role && !byId(roles, ask.role)) || (ask.group && !byId(groups, ask.group))) return found(null);
    return found(refusalsFixture({ ...ask, limit: Number(url.searchParams.get('limit') ?? 100) }));
  }
  if (parts[0] === 'permission-tree') return found(permissionTreeFixture());
  if (parts[0] === 'operation-tree') return found(operationTreeFixture(Object.fromEntries(url.searchParams)));
  if (parts[0] === 'search') {
    const all = search(url.searchParams.get('query') ?? '', url.searchParams.get('kind'));
    const offset = Number(url.searchParams.get('offset') ?? 0), limit = Math.min(50, Number(url.searchParams.get('limit') ?? 50));
    return found({ results: all.slice(offset, offset + limit), total: all.length });
  }
  if (parts[0] === 'operations' && parts.length === 1) {
    const words = (url.searchParams.get('query') ?? '').toLowerCase().split(/\s+/).filter(Boolean);
    const channel = url.searchParams.get('channel');
    const rows = operations.filter(row => (!channel || row.channel === channel)
      && words.every(word => `${row.id} ${row.operation} ${row.action} ${row.serviceId}`.toLowerCase().includes(word)));
    const offset = Number(url.searchParams.get('offset') ?? 0), limit = Number(url.searchParams.get('limit') ?? 100);
    return found({ total: rows.length, items: rows.slice(offset, offset + limit) });
  }
  if (parts[0] === 'principals') return found(principal(parts[1], parts.slice(2).join('/'), { branches: url.searchParams.get('sources') === 'branch' }));
  // A group that is not in the policy is not known, rather than unchanged.
  if (parts[0] === 'history' && url.searchParams.get('kind') === 'group' && !byId(groups, url.searchParams.get('id'))) return found(null);
  if (parts[0] === 'history') return older ? { status: 404, body: { code: 'not_found' } } : found(historyFixture({ kind: url.searchParams.get('kind'), id: url.searchParams.get('id') }));
  if (parts[0] === 'system') return found(systemFixture());
  return found(entity(parts[0], parts.slice(1).join('/')));
}

/** A small, fixed set of projections for the map. Coverage answers are examples
 * supplied by the fixture, independent of the roles and of the other reads. */
export function actionFixture() {
  const revision = 7;
  const shared = { id: 'services', label: 'Shared services', kind: 'shared' };
  const core = { id: 'core', label: 'Station core', kind: 'shared' };
  const nfc = { serviceId: 'nfc', group: shared.id };
  const owner = { id: 'owner', how: 'default', pattern: '*' };
  const personal = { serviceId: 'notes', group: core.id, scope: 'person', roles: [] };
  const permissions = [
    { ...nfc, id: 'nfc.tags.map', label: 'Map a tag on a phone', limited: 1, extra: 2,
      roles: [owner, { id: 'mentor', how: 'inherited', from: 'reader', pattern: 'nfc.*' }],
      conditions: { callerKinds: ['device', 'account'], proof: ['device', 'session'], relationship: 'device-owner' } },
    { ...nfc, id: 'nfc.tags.read', label: 'See what a tag does', roles: [owner] },
    { ...nfc, id: 'nfc.tags.remove', label: 'Remove a tag', roles: [owner], exceptions: { allow: 0, deny: 1 } },
    { ...personal, id: 'notes.mine', label: 'Read private notes',
      conditions: { callerKinds: ['account'], relationship: 'subject', authority: 'admin', proof: ['session'] } },
    { ...personal, id: 'notes.receive', label: 'Receive a note',
      conditions: { callerKinds: ['service'], proof: ['service'] } },
    { ...personal, id: 'notes.secret', label: 'See a secret', roles: null, limited: null, exceptions: null },
  ].map(row => ({ scope: 'household', extra: 0, limited: 0, exceptions: { allow: 0, deny: 0 },
    conditions: { callerKinds: ['account'], proof: ['session'] }, ...row }));
  const variant = 'tags/one%2F~wide';
  const entries = [
    { id: variant, variant: 'wide', selector: { in: 'body', name: 'op', value: 'wide' }, operation: 'POST /api/v1/tags/:id', action: 'nfc.tags.map', alsoNeeds: ['nfc.tags.read'] },
    { id: 'tags~small', variant: 'small', selector: { in: 'body', name: 'op', value: 'small' }, operation: 'POST /api/v1/tags/:id', action: 'nfc.tags.map', alsoNeeds: ['nfc.tags.read'] },
    { id: 'tags.read', operation: 'GET /api/v1/tags/:id', action: 'nfc.tags.read' },
    { id: 'tags.cli', operation: 'tags list', channel: 'cli', action: 'nfc.tags.read' },
    { id: 'tags.job', operation: 'tags.sync', channel: 'job', action: 'nfc.tags.read' },
    { id: 'tags.ws', operation: 'tags:updated', channel: 'ws', action: 'nfc.tags.read' },
    { id: 'tags.page', operation: '/tags', name: 'Tags', channel: 'spa', action: 'nfc.tags.map' },
    { id: 'tags.open', operation: '/free', name: 'Welcome', channel: 'spa', access: 'public', action: 'nfc.tags.map' },
    { id: 'tags.closed', operation: '/closed', name: 'Closed', channel: 'spa', access: 'refused', action: 'nfc.tags.map' },
    { id: 'tags.self', operation: 'GET /api/v1/self', unchecked: true, action: null },
  ].map(row => ({ ...nfc, area: nfc.serviceId, channel: 'http', access: 'protected', ...row }));
  const tree = { policyRevision: revision, groups: [{ ...core, permissions: 3 }, { ...shared, permissions: 3 }], permissions };
  const model = { ...fixtureModel, policyRevision: revision, policySaved: true,
    counts: { permissions: 6, apis: 7, views: 3, roles: 4, people: 1, screens: 1, services: 1 }, invalid: 0,
    index: { roles: ['owner', 'mentor', 'reader', 'empty'].map(id => ({ id })),
      people: [{ id: 'lee' }], screens: [{ id: 'hall', label: 'Hall' }], services: [{ id: 'mail', label: 'Mail' }] } };
  const coverage = ({ kind = 'person', id = 'lee', target = null } = {}) => {
    const statuses = [
      target ? { status: target.id === 'a' ? 'covered' : 'not_covered' }
        : { status: 'depends', limits: [{ kind: 'target', type: 'device', only: [{ id: 'a', label: 'Phone A' }] }] },
      { status: 'covered' }, { status: 'not_covered', reason: 'explicit_denial' }, { status: 'not_covered' },
      { status: 'depends', limits: [{ kind: 'proof', anyOf: ['service', 'session'] }] },
      { status: 'unknown', reason: 'policy_unavailable' },
    ];
    return { kind, id, target: target && { ...target, verified: true }, policyRevision: revision,
      permissions: permissions.map((row, index) => ({ id: row.id, ...statuses[index] })),
      operations: [{ id: variant, status: 'not_covered', missing: ['nfc.tags.read'] }] };
  };
  const read = path => {
    const url = new URL(path, 'http://station.invalid');
    const params = Object.fromEntries(url.searchParams);
    const [resource, kind, id] = url.pathname.split('/').slice(5).map(decodeURIComponent);
    if (resource === 'model') return model;
    if (resource === 'permission-tree') return tree;
    if (resource === 'operation-tree') {
      const items = entries.filter(row => row.channel === params.channel && (!params.group || row.group === params.group));
      if (params.rows) return { total: items.length, items };
      const groups = tree.groups.flatMap(group => {
        const rows = items.filter(row => row.group === group.id);
        if (!rows.length) return [];
        const services = [...new Set(rows.map(row => row.area))].map(id => ({
          id, operations: rows.filter(row => row.area === id).length,
        }));
        return [{ ...group, operations: rows.length, services }];
      });
      return { total: items.length, groups };
    }
    if (resource === 'coverage') return coverage({ kind, id, target: params.targetId ? { type: params.targetType, id: params.targetId } : null });
    if (resource === 'permissions') return { ...permissions.find(row => row.id === kind), holders: { people: [], screens: [], services: [] } };
    if (resource === 'operations') return { ...entries.find(row => row.id === kind), callers: { people: [], screens: [], services: [] } };
    if (url.pathname === '/api/v1/admin/household') return { members: [{ username: 'lee', display_name: 'Lee' }] };
    return answer(path).body;
  };
  return { tree, model, entries, coverage, variant, read };
}
