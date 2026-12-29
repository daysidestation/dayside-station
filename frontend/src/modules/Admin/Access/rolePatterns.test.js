import { expect, it } from 'vitest';
import { blanketAt, draftOf, heldBy, narrowPattern, parsePattern, pathOf, patternCovers, patternLabel, reachable, sameHoldings, tickId, tickPath } from './rolePatterns.js';
import { buildPermissionTree } from './treeShapes.js';

const row = (id, serviceId, more = {}) => ({ id, serviceId, scope: 'household', effects: ['read'], sensitive: false, defaultRoles: ['admin'], ...more });
const ROWS = [
  row('school.read', 'school'), row('school.reports.read', 'school'), row('school.reports.write', 'school', { effects: ['read', 'write'], sensitive: true }),
  row('admin.shutdown.read', 'shutdown'), row('installation.shutdown.read', 'shutdown', { scope: 'system' }), row('cli.finance.accounts', 'finance', { scope: 'system' }),
  row('admin.enter', 'iam'), row('person.notes.read', 'notes', { scope: 'person' }), row('grants.change', 'iam', { authority: 'admin' }),
  row('household.assign', 'iam', { authority: 'owner' }), row('nfc.tags.read', 'nfc', { callerKinds: ['device'] }), row('otp.cards.enroll', 'otp', { effects: ['provision'] }),
].map(entry => ({ callerKinds: ['account'], ...entry }));

it('reads a permission’s path service first, as the server does', () => {
  expect(ROWS.map(pathOf)).toEqual(['school.read', 'school.reports.read', 'school.reports.write', 'shutdown.admin.read', 'shutdown.installation.read',
    'finance.cli.accounts', 'iam.admin.enter', 'notes.person.read', 'iam.grants.change', 'iam.household.assign', 'nfc.tags.read', 'otp.cards.enroll']);
  expect(pathOf({ id: 'a.b', serviceId: 'x', path: 'given.by.server' })).toBe('given.by.server');
});

it('covers what is on a pattern’s path and a person of the household can call, and nothing a role never holds', () => {
  const covered = pattern => ROWS.filter(entry => patternCovers(pattern, entry)).map(entry => entry.id);
  expect(covered('school.*')).toEqual(['school.read', 'school.reports.read', 'school.reports.write']);
  expect(covered('school.reports.*')).toEqual(['school.reports.read', 'school.reports.write']);
  expect(covered({ pattern: 'school.*', effects: ['read'] })).toEqual(['school.read', 'school.reports.read']);
  // A selection saved before patterns stays what it was: ordinary administrator defaults.
  expect(covered({ pattern: 'school.*', ordinary: true })).toEqual(['school.read', 'school.reports.read']);
  expect(covered('school.read')).toEqual(['school.read']);
  // The Admin console's own, the installation's, a person's records, the administration of access, what only a machine calls.
  expect(covered('shutdown.*')).toEqual([]);
  expect(covered('iam.*')).toEqual([]);
  expect(ROWS.filter(reachable).map(entry => entry.id)).toEqual(['school.read', 'school.reports.read', 'school.reports.write']);
  expect(patternLabel({ pattern: 'school.*', effects: ['read'], ordinary: true })).toBe('school.* (read; ordinary only)');
  expect(parsePattern('school.reports.*')).toMatchObject({ blanket: true, prefix: ['school', 'reports'] });
});

it('uses tree conditions for account reach and preserves named workload actions under a blanket', () => {
  const rows = [
    row('school.read', 'school', { conditions: { callerKinds: ['account', 'device'] } }),
    row('school.station-activity.write', 'school', { conditions: { callerKinds: ['device'] } }),
    row('archive.sync', 'archive', { conditions: { callerKinds: ['service'] } }),
  ];
  expect(rows.filter(reachable).map(entry => entry.id)).toEqual(['school.read']);
  const draft = tickPath({ direct: rows.map(entry => entry.id) }, 'school', true, rows);
  expect(draft.direct).toEqual(['school.station-activity.write', 'archive.sync']);
  expect(heldBy(draft, rows).get('school.station-activity.write')).toEqual({ named: true, by: null });
  expect([...heldBy({ patterns: ['*'] }, rows).keys()]).toEqual(['school.read']);
});

it('holds a pattern for a tick on a row, folds what was named under it in, and drops it all on the untick', () => {
  const start = { id: 'r', name: 'R', parents: [], direct: ['school.read'], patterns: [] };
  const whole = tickPath(start, 'school', true, ROWS);
  expect(whole).toMatchObject({ direct: [], patterns: ['school.*'] });
  expect(blanketAt(whole, 'school')).toBe('school.*');
  expect([...heldBy(whole, ROWS)]).toEqual([['school.read', { named: false, by: 'school.*' }], ['school.reports.read', { named: false, by: 'school.*' }],
    ['school.reports.write', { named: false, by: 'school.*' }]]);
  // A narrower pattern under a wider one is folded into it too.
  expect(tickPath(tickPath(start, 'school.reports', true, ROWS), 'school', true, ROWS).patterns).toEqual(['school.*']);
  expect(tickPath(whole, 'school', false, ROWS)).toMatchObject({ direct: [], patterns: [] });
  // One permission is named, and a name survives a pattern that cannot reach it.
  const named = tickId(start, 'admin.shutdown.read', true);
  expect(tickPath(named, 'shutdown', true, ROWS)).toMatchObject({ direct: ['school.read', 'admin.shutdown.read'], patterns: ['shutdown.*'] });
  expect(tickId(named, 'school.read', false).direct).toEqual(['admin.shutdown.read']);
  expect(narrowPattern(whole, 'school.*', true).patterns).toEqual([{ pattern: 'school.*', effects: ['read'] }]);
  expect(sameHoldings(start, { direct: ['school.read'], patterns: [] })).toBe(true);
  expect(sameHoldings(start, whole)).toBe(false);
});

it('turns a stored role’s older selections into the patterns the server now keeps for them', () => {
  expect(draftOf({ id: 'r', name: 'R', parents: [], direct: ['a.read'], selectors: [{ serviceId: 'school', effects: ['read'], includeFuture: true },
    { serviceId: 'media', effects: '*', includeFuture: true }, { serviceId: 'gone', effects: '*', includeFuture: false }], patterns: ['fitness.*'] }))
    .toEqual({ id: 'r', name: 'R', parents: [], direct: ['a.read'], patterns: ['fitness.*', { pattern: 'school.*', effects: ['read'], ordinary: true }, { pattern: 'media.*', ordinary: true }] });
});

it('files every permission under its path in the tree, so each row above one is a pattern', () => {
  const groups = [{ id: 'g', label: 'Group' }];
  const [group] = buildPermissionTree({ groups, permissions: ROWS.slice(0, 5).map(entry => ({ ...entry, group: 'g' })) });
  const paths = node => (node.leaf ? [] : [node.path, ...node.children.flatMap(paths)]);
  expect(paths(group)).toEqual(['', 'school', 'school.reports', 'shutdown']);
  // An id that does not start with its service is filed under the service all the same.
  const shutdown = group.children.find(node => node.path === 'shutdown');
  expect(shutdown.children.map(node => node.leaf.id)).toEqual(['admin.shutdown.read', 'installation.shutdown.read']);
});
