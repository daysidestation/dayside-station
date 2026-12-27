import { expect, it } from 'vitest';
import { buildOperationTree, buildPermissionTree, effectsIn, openableKeys, shownRows, wordsOf } from './treeShapes.js';

const permission = (id, group, extra = {}) => ({ id, group, serviceId: id.split('.')[0], effects: ['read'], sensitive: false, defaultRoles: [], givenBy: [], operations: 1,
  holders: { people: 0, screens: 0, services: 0 }, ...extra });
const data = {
  groups: [{ id: 'wellness', label: 'Wellness', kind: 'apps', permissions: 6 }, { id: 'core', label: 'Station core', kind: 'shared', permissions: 2 }],
  permissions: [
    permission('fitness.sessions.read', 'wellness', { givenBy: ['owner', 'admin'], operations: 3 }),
    permission('fitness.sessions.write', 'wellness', { effects: ['read', 'write'], sensitive: true }),
    permission('fitness.sessions.write.all', 'wellness', { effects: ['write'] }),
    permission('fitness.zones.config.read', 'wellness'),
    permission('health.coach.plan.read', 'wellness', { givenBy: ['owner', 'admin', 'member'] }),
    permission('nutrition.log', 'wellness', { effects: ['execute'] }),
    permission('admin.config.read', 'core'),
    permission('admin.config.write', 'core', { effects: ['read', 'write', 'execute'] }),
  ],
};
it('puts the station and shared services first without hiding new domains or changing the answer', () => {
  const groups = Object.freeze(['games', 'beta', 'services', 'alpha', 'core', 'household'].map(id => ({ id, label: id })));
  const permissions = groups.map(group => permission(group.id + '.read', group.id));
  expect(buildPermissionTree({ groups, permissions }).map(node => node.key))
    .toEqual(['core', 'services', 'household', 'games', 'alpha', 'beta']);
  expect(groups[0].id).toBe('games');
  expect(buildPermissionTree({ groups, permissions }, ['alpha']).map(node => node.key)).toEqual(['alpha']);
});

const labels = nodes => nodes.map(node => (node.leaf ? node.leaf.id : [node.label, labels(node.children)]));

it('nests each group by the dotted parts of the id, folding a chain with no siblings into one row', () => {
  const tree = buildPermissionTree(data);
  expect(labels(tree)).toEqual([
    ['Station core', [['admin.config', ['admin.config.read', 'admin.config.write']]]],
    ['Wellness', [
      ['fitness', [
        ['sessions', ['fitness.sessions.read', ['write', ['fitness.sessions.write', 'fitness.sessions.write.all']]]],
        'fitness.zones.config.read',
      ]],
      'health.coach.plan.read',
      'nutrition.log',
    ]],
  ]);
  expect(tree[1].names).toEqual(['fitness', 'health.coach.plan.read', 'nutrition.log']);
});

it('counts what is under every node from the rows themselves, each effect by its own name', () => {
  const [core, wellness] = buildPermissionTree(data);
  expect(wellness.stats).toEqual({ permissions: 6, sensitive: 1, owner: 2, admin: 2, member: 1, operations: 8, effects: { read: 4, write: 2, execute: 1 } });
  expect(wellness.children[0].stats).toMatchObject({ permissions: 4, operations: 6, effects: { read: 3, write: 2 } });
  // Only an effect that occurs under a node is counted there.
  expect(wellness.children[0].stats.effects).not.toHaveProperty('execute');
  expect(core.stats).toMatchObject({ permissions: 2, sensitive: 0, effects: { read: 2, write: 1, execute: 1 } });
});

it('names the effects a tree has, in the order the access matrix reads them', () => {
  expect(effectsIn(buildPermissionTree(data))).toEqual(['read', 'write', 'execute']);
  const odd = { groups: data.groups, permissions: [permission('a.b', 'core', { effects: ['provision', 'clock', 'zeta', 'inject', 'read', 'impersonate'] })] };
  expect(effectsIn(buildPermissionTree(odd))).toEqual(['read', 'impersonate', 'inject', 'clock', 'provision', 'zeta']);
  expect(effectsIn(buildPermissionTree(data, ['zones']))).toEqual(['read']);
});

it('filters by the words a row shows, not by its service or its default roles', () => {
  const odd = { groups: data.groups, permissions: [permission('arcade.grants.read', 'core', { serviceId: 'arcade-game-sessions', defaultRoles: ['admin'] })] };
  expect(buildPermissionTree(odd, ['sessions'])).toEqual([]);
  expect(buildPermissionTree(odd, ['admin'])).toEqual([]);
  expect(buildPermissionTree(odd, ['grants', 'read'])).toHaveLength(1);
});

it('keeps only what matches every word, with the nodes above it and counts of what is kept', () => {
  const tree = buildPermissionTree(data, wordsOf(' Sessions write '));
  expect(labels(tree)).toEqual([['Wellness', [['fitness.sessions.write', ['fitness.sessions.write', 'fitness.sessions.write.all']]]]]);
  expect(tree[0].stats.permissions).toBe(2);
  // A group's name, an effect, a default role and the word sensitive are all words to find by.
  expect(buildPermissionTree(data, ['wellness'])[0].stats.permissions).toBe(6);
  expect(buildPermissionTree(data, ['sensitive']).map(group => group.stats.permissions)).toEqual([1]);
  expect(buildPermissionTree(data, ['execute']).map(group => group.stats.permissions)).toEqual([1, 1]);
  expect(buildPermissionTree(data, ['nothing-has-this'])).toEqual([]);
});

it('gives every node a key of its own, and says which open', () => {
  const tree = buildPermissionTree(data);
  const keys = openableKeys(tree);
  expect(keys).toEqual(['core', 'core/admin.config', 'wellness', 'wellness/fitness', 'wellness/fitness.sessions', 'wellness/fitness.sessions.write']);
  const every = [];
  const walk = nodes => nodes.forEach(node => { every.push(node.key); if (!node.leaf) walk(node.children); });
  walk(tree);
  expect(new Set(every).size).toBe(every.length);
  expect(shownRows(tree, new Set())).toBe(2);
  expect(shownRows(tree, new Set(['wellness']))).toBe(5);
  expect(shownRows(tree, new Set(keys))).toBe(6 + 8);
});

const op = (id, operation, channel = 'http') => ({ id, operation, channel, action: null, access: 'protected' });
it('files a service\'s operations by path prefix, and keeps a short list flat', () => {
  const few = [op('a', 'GET /api/v1/thing/b'), op('b', 'POST /api/v1/thing/a/:id'), op('c', 'GET /api/v1/thing/a')];
  expect(buildOperationTree(few, 'x').map(node => node.leaf.operation)).toEqual(['GET /api/v1/thing/a', 'POST /api/v1/thing/a/:id', 'GET /api/v1/thing/b']);
  const many = [
    ...Array.from({ length: 9 }, (_, index) => op(`s${index}`, `GET /api/v1/thing/sessions/part${index}`)),
    ...Array.from({ length: 4 }, (_, index) => op(`z${index}`, `GET /api/v1/thing/zones/deep/part${index}`)),
    op('lone-a', 'GET /api/v1/thing/alone/a'), op('lone-b', 'GET /api/v1/thing/alone/b'),
    ...Array.from({ length: 9 }, (_, index) => op(`r${index}`, `GET /api/v1/thing/reports/year/part${index}`)),
    op('r-top', 'GET /api/v1/thing/reports/summary'),
    op('top', 'GET /api/v1/thing'),
  ];
  const tree = buildOperationTree(many, 'x');
  expect(tree.map(node => (node.leaf ? node.leaf.operation : [node.label, node.stats.permissions, node.children.map(child => (child.leaf ? 'row' : child.label))])))
    .toEqual([
      'GET /api/v1/thing',
      // Two operations under a prefix are listed without a row for the prefix.
      'GET /api/v1/thing/alone/a', 'GET /api/v1/thing/alone/b',
      ['/thing/reports', 10, ['row', '/thing/reports/year']],
      ['/thing/sessions', 9, Array(9).fill('row')],
      ['/thing/zones/deep', 4, ['row', 'row', 'row', 'row']],
    ]);
  expect(new Set(openableKeys(tree)).size).toBe(4);
  expect(tree.reduce((sum, node) => sum + (node.leaf ? 1 : node.stats.permissions), 0)).toBe(many.length);
});

it('files commands by their words and jobs by their name', () => {
  const commands = Array.from({ length: 10 }, (_, index) => op(`c${index}`, `dscli ${index < 5 ? 'health' : 'fleet'} run${index}`, 'cli'));
  expect(buildOperationTree(commands, 'x').map(node => [node.label, node.stats.permissions])).toEqual([['fleet', 5], ['health', 5]]);
  const jobs = Array.from({ length: 10 }, (_, index) => op(`j${index}`, index < 9 ? `fitness:sweep${index}` : 'ambient', 'job'));
  expect(buildOperationTree(jobs, 'x').map(node => (node.leaf ? node.leaf.operation : [node.label, node.stats.permissions]))).toEqual(['ambient', ['fitness', 9]]);
});

it('gives no figure for a built-in role when what the roles give could not be read', () => {
  const unread = { groups: data.groups, permissions: data.permissions.map(row => ({ ...row, givenBy: null })) };
  const wellness = buildPermissionTree(unread).find(group => group.key === 'wellness');
  expect(wellness.stats).toMatchObject({ permissions: 6, owner: null, admin: null, member: null });
  expect(wellness.children[0].stats.owner).toBeNull();
});
