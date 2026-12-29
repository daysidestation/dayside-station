import { expect, it } from 'vitest';
import { buildActionCatalog, selectActionRows, projectCoverage, summarizeGroup } from './actionCatalog.js';

const groups = [
  { id: 'learning', label: 'Learning' },
  { id: 'services', label: 'Shared services' },
  { id: 'core', label: 'Station core' },
];
const permissions = [
  { id: 'school.read', path: 'school.read', group: 'learning', label: 'Read books', roles: [{ id: 'tutor' }] },
  { id: 'admin.enter', group: 'core', label: 'Enter Admin' },
  { id: 'school.read.more', group: 'learning', label: 'More books', extra: 2 },
];
const protectedRow = { group: 'learning', area: 'school', channel: 'http', action: 'school.read', access: 'protected' };
const operations = [
  { ...protectedRow, id: 'books/raw~wide', operation: 'GET /api/v1/books', alsoNeeds: ['admin.enter', 'admin.enter'] },
  { ...protectedRow, id: 'books/raw~small', operation: 'GET /api/v1/books' },
  { ...protectedRow, id: 'updates', channel: 'ws', operation: 'school:updates', unchecked: true },
  { ...protectedRow, id: 'export', channel: 'cli', operation: 'school export' },
  { ...protectedRow, id: 'nightly', channel: 'job', operation: 'school:nightly' },
  { ...protectedRow, id: 'browse', channel: 'spa', operation: '/school/books', name: 'Library' },
  { ...protectedRow, id: 'welcome', channel: 'spa', operation: '/welcome', access: 'public' },
  { ...protectedRow, id: 'blocked', channel: 'spa', operation: '/blocked', access: 'refused' },
  { ...protectedRow, id: 'ping', access: 'public', action: null, operation: 'GET /ping' },
  { ...protectedRow, id: 'lock', access: 'refused', operation: 'GET /lock' },
  { ...protectedRow, id: 'self', action: null, unchecked: true, operation: 'POST /proof' },
  { ...protectedRow, id: 'missing', action: 'absent', operation: 'GET /missing' },
  { ...protectedRow, id: 'broken', access: 'invalid', invalid: true, operation: 'GET /broken' },
];
const catalog = buildActionCatalog({ permissions, groups, operations: [...operations, operations[0]] });
const ids = rows => rows.map(row => row.id);
const select = filters => {
  const { actions, pages, operations } = selectActionRows(catalog, filters);
  return { actions: ids(actions), pages: ids(pages), operations: ids(operations) };
};
const list = (actions = [], pages = [], operations = []) => ({ actions, pages, operations });

it('indexes each exact variant once and keeps all original fields and secondary links', () => {
  expect(catalog.groups.map(group => group.label).slice(0, 2)).toEqual(['Station core', 'Shared services']);
  expect(catalog.permissions).toEqual(permissions);
  expect(catalog.operations).toEqual(operations);
  expect(catalog.byPermission.get('school.read')).toBe(permissions[0]);
  expect(catalog.byOperation.get('books/raw~wide')).toBe(operations[0]);
  expect(catalog.uses.get('school.read')).toEqual(operations.slice(0, 6));
  expect(catalog.uses.get('admin.enter')).toEqual([]);
  expect(catalog.alsoNeededFor.get('admin.enter')).toEqual([operations[0]]);
  expect(catalog.alsoNeededFor.get('school.read')).toEqual([]);
});

it('lists each permission and standalone operation, retaining self-check and missing-rule markers', () => {
  expect(select({})).toEqual(list(ids(permissions), [], ['ping', 'lock', 'self', 'missing', 'broken']));
  expect(select({ show: 'uncovered' })).toEqual(list(['school.read'], [], ['self']));
  expect(select({ show: 'refused' })).toEqual(list([], ['blocked'], ['lock']));
});

it.each([
  ['http', ['books/raw~wide', 'books/raw~small', 'ping', 'lock', 'self', 'missing', 'broken']],
  ['live', ['updates']], ['command', ['export']], ['job', ['nightly']],
])('selects only the %s API channel', (type, expected) => {
  expect(select({ mode: 'apis', type })).toEqual(list([], [], expected));
});

it('uses declared page access even where the entry names a technical permission', () => {
  expect(select({ mode: 'pages' })).toEqual(list([], ['browse', 'welcome', 'blocked']));
  expect(select({ mode: 'pages', show: 'open' })).toEqual(list([], ['welcome']));
  expect(select({ mode: 'pages', show: 'refused' })).toEqual(list([], ['blocked']));
  expect(select({ mode: 'pages', scope: 'school.read' })).toEqual(list([], ['browse']));
});

it('searches names, exact IDs, variants and addresses across groups without role names', () => {
  expect(select({ q: 'school.read' })).toEqual(list(['school.read']));
  expect(select({ q: 'books/raw~wide' })).toEqual(list(['school.read']));
  expect(select({ q: 'books' })).toEqual(list(['school.read', 'school.read.more'], ['browse']));
  expect(select({ q: 'LiBrArY', group: 'core' })).toEqual(list([], ['browse']));
  expect(select({ q: 'get /books' })).toEqual(list(['school.read']));
  expect(select({ q: 'tutor' })).toEqual(list());
  expect(select({ q: 'welcome' })).toEqual(list([], ['welcome']));
  expect(select({ q: 'GET', mode: 'apis', type: 'live', at: 'core', show: 'uncovered' })).toEqual(list());
  expect(select({ q: 'school.read', mode: 'apis' })).toEqual(list([], [], ['books/raw~wide', 'books/raw~small']));
});

it('resolves a shared permission and operation ID in All and APIs', () => {
  const q = 'tablet.escape.request';
  const permission = { id: q, label: 'Request an escape', group: 'core' };
  const operation = { ...protectedRow, group: 'core', id: q, action: q, operation: 'POST /escape' };
  const other = { ...operation, id: 'tablet.escape.retry' };
  const catalog = buildActionCatalog({ groups, permissions: [permission], operations: [operation, other] });
  const all = selectActionRows(catalog, { q });
  expect(all.actions).toEqual([permission]);
  expect([...all.matchingUses]).toEqual([operation, other]);
  expect(selectActionRows(catalog, { q, mode: 'apis' }).operations).toEqual([operation]);
});

it('includes extra counts known only to the tree and filters by both kinds of use', () => {
  expect(select({ extra: true })).toEqual(list(['school.read', 'school.read.more']));
  expect(select({ mode: 'apis', scope: 'admin.enter', extra: true })).toEqual(list([], [], ['books/raw~wide']));
  expect(select({ mode: 'apis', scope: 'school.read', extra: true })).toEqual(list([], [], ['books/raw~wide']));
});

it('honors group, dotted permission path and operation area branches alongside other filters', () => {
  expect(select({ at: 'core' })).toEqual(list(['admin.enter']));
  expect(select({ at: 'learning/school.read', q: 'more' })).toEqual(list(['school.read.more']));
  expect(select({ at: 'learning/school', q: 'books/raw~wide' })).toEqual(list(['school.read']));
  expect(select({ mode: 'apis', at: 'learning/school', q: 'GET', show: 'open' })).toEqual(list([], [], ['ping']));
  expect(select({ mode: 'apis', at: 'learning/other' })).toEqual(list());
});

it('keeps a matching protected use when its area differs from the primary permission path', () => {
  const entry = { ...operations[0], area: 'library' };
  const catalog = buildActionCatalog({ groups, permissions, operations: [entry] });
  const rows = selectActionRows(catalog, { at: 'learning/library', q: entry.id });
  expect(rows.actions).toEqual([permissions[0]]);
});

it.each(['execute', 'sensitive'])('retains the legacy permission search for %s', q => {
  const row = { ...permissions[0], effects: ['execute'], sensitive: true };
  const catalog = buildActionCatalog({ groups, permissions: [row, permissions[1]] });
  expect(selectActionRows(catalog, { q }).actions).toEqual([row]);
});

const selection = { kind: 'person', id: 'p', target: { type: 'device', id: 'a' } };
const answer = {
  ...selection, target: { ...selection.target, verified: true }, policyRevision: 4,
  permissions: [
    { id: 'school.read', status: 'covered' },
    { id: 'admin.enter', status: 'not_covered', reason: 'explicit_denial' },
    { id: 'school.read.more', status: 'depends', limits: [{ kind: 'owner', of: 'own' }] },
  ],
  operations: [{ id: 'books/raw~wide', status: 'not_covered', missing: ['admin.enter'] }],
};
const unknown = { status: 'unknown' };

it('returns exact server rows, giving an operation override precedence over its primary', () => {
  const coverage = projectCoverage(answer, selection, 4);
  expect(coverage.permission('school.read.more')).toBe(answer.permissions[2]);
  expect(coverage.operation(operations[0])).toBe(answer.operations[0]);
  expect(coverage.operation(operations[1])).toBe(answer.permissions[0]);
  expect(coverage.permission('missing')).toEqual(unknown);
  for (const row of operations.slice(6)) expect(coverage.operation(row)).toEqual(unknown);
});

it('preserves an unknown or covered override even when a primary has a different outcome', () => {
  const overrides = [
    { id: 'updates', status: 'unknown', reason: 'pairings_unavailable' },
    { id: 'export', status: 'covered' },
  ];
  const coverage = projectCoverage({ ...answer, operations: overrides }, selection, 4);
  expect(coverage.operation(operations[2])).toBe(overrides[0]);
  expect(coverage.operation({ ...operations[3], action: 'admin.enter' })).toBe(overrides[1]);
});

it.each([
  ['missing answer', null],
  ['missing revision', { ...answer, policyRevision: undefined }],
  ['wrong revision', { ...answer, policyRevision: 3 }],
  ['other kind', { ...answer, kind: 'screen' }],
  ['other caller', { ...answer, id: 'other' }],
  ['no target', { ...answer, target: null }],
  ['different target', { ...answer, target: { ...answer.target, id: 'b' } }],
  ['different type', { ...answer, target: { ...answer.target, type: 'screen' } }],
  ['malformed verification', { ...answer, target: { ...answer.target, verified: 'true' } }],
  ['missing permissions', { ...answer, permissions: null }],
  ['missing overrides', { ...answer, operations: null }],
  ['malformed override', { ...answer, operations: [{ id: 'books/raw~wide', status: 'granted' }] }],
  ['contradictory grant', { ...answer, operations: [{ id: 'books/raw~wide', status: 'covered', missing: ['admin.enter'] }] }],
  ['malformed grant prerequisite', { ...answer, operations: [{ id: 'books/raw~wide', status: 'covered', missing: { id: 'admin.enter' } }] }],
  ['malformed grant limit', { ...answer, operations: [{ id: 'books/raw~wide', status: 'covered', limits: { kind: 'proof' } }] }],
  ['malformed denial prerequisite', { ...answer, operations: [{ id: 'books/raw~wide', status: 'not_covered', missing: [null] }] }],
  ['missing limits', { ...answer, operations: [{ id: 'books/raw~wide', status: 'depends' }] }],
  ['invalid limits', { ...answer, operations: [{ id: 'books/raw~wide', status: 'depends', limits: [{}] }] }],
  ['missing reason', { ...answer, operations: [{ id: 'books/raw~wide', status: 'unknown' }] }],
  ['duplicate permission', { ...answer, permissions: [...answer.permissions, answer.permissions[0]] }],
  ['partial list', { ...answer, counts: { covered: 2, depends: 1, unknown: 0, not_covered: 1 } }],
])('keeps results unknown for a %s', (_label, data) => {
  const coverage = projectCoverage(data, selection, 4);
  expect(coverage.permission('school.read')).toEqual(unknown);
  expect(coverage.operation(operations[0])).toEqual(unknown);
  expect(coverage.operation(operations[1])).toEqual(unknown);
});

it('does not widen a malformed selection or accept absent revisions as equal', () => {
  const data = { ...answer, target: null, policyRevision: 0 };
  const subject = { ...selection, target: null };
  expect(projectCoverage(data, subject, 0).permission('school.read')).toBe(answer.permissions[0]);
  expect(projectCoverage(data, { ...subject, target: {} }, 0).permission('school.read')).toEqual(unknown);
  expect(projectCoverage(data, { ...subject, kind: 'role' }, 0).permission('school.read')).toEqual(unknown);
  expect(projectCoverage({ ...data, policyRevision: null }, subject, null).permission('school.read')).toEqual(unknown);
  expect(projectCoverage({ ...data, kind: 'role' }, { ...subject, kind: 'role' }, 0).permission('school.read')).toEqual(unknown);
});

it('counts each permission and role once, independently of the selected caller’s outcome', () => {
  const callbacks = {
    rolesOf: row => row.id === 'school.read' ? [...row.roles, ...row.roles] : [{ id: 'tutor' }, { id: 'owner' }],
    statusOf: row => projectCoverage(answer, selection, 4).permission(row.id).status,
    extraOf: row => row.extra > 0,
  };
  expect(summarizeGroup([...permissions, permissions[0]], callbacks)).toEqual({
    total: 3, roles: [{ id: 'tutor', count: 3 }, { id: 'owner', count: 2 }], unknownRoles: 0, extra: 1,
    covered: 1, depends: 1, unknown: 0, notCovered: 1,
  });
  expect(summarizeGroup(permissions, { ...callbacks, rolesOf: () => null, statusOf: () => 'unknown' }))
    .toMatchObject({ roles: null, unknownRoles: 3, unknown: 3 });
});
