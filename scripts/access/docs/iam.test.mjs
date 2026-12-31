// @vitest-environment node
import { beforeAll, expect, test } from 'vitest';
import { AccessService } from '#apps/auth/AccessService.mjs';
import { readContractManifests } from '#composition/access/accessModelSources.mjs';
import { permissionMatrix } from '../permission-matrix.mjs';
import { decisionParity } from '../decision-parity.mjs';
import { project } from './project.mjs';
import { iamGraph } from './iam.mjs';

const map = 'nfc.household~map';
const manifests = readContractManifests();
const owner = manifests.find(m => m.owner === '__capabilities/device-dispatch');
function published(id) {
  const row = structuredClone(owner.operations.find(r => r.operationId + (r.variant ? '~' + r.variant : '') === id));
  // Phone-only IAM fixtures have no published selector contracts.
  if (!row.variant) {
    row.http.requestBody.content['application/json'] = { schema: { type: 'object' } };
    row.http.responses = { 200: { description: 'Success' } };
  } else {
    row.http.requestBody.content['application/json'] = { schema: {
      type: 'object', required: ['op'], properties: { op: { const: row.variant } },
    } };
    row.http.responses = { 200: { description: 'Success', 'x-variants': [row.variant] } };
  }
  return project([{ ...row, id, owner: owner.owner, publication: { visibility: 'published' },
    stability: 'experimental', sandbox: { support: 'simulated', adapter: 'nfc' },
    documentation: { group: 'Devices', resource: 'tags', title: 'Tags', summary: 'Manage tags' } }], [id]);
}

const household = owner.operations.filter(row => row.operationId === 'nfc.household').map(row => ({
  ...row, owner: owner.owner, id: row.operationId + '~' + row.variant,
  ...(row.variant === 'remove' ? {} : { publication: { visibility: 'published' } }),
}));
const publicMap = project(household, [map, 'nfc.household~read']).filter(row => row.id === map);
let matrix, parity;
const json = value => JSON.parse(JSON.stringify(value));
beforeAll(async () => {
  matrix = json(permissionMatrix(manifests));
  parity = json(await decisionParity(manifests));
}, 120000);

test("retains read as a separate map prerequisite", async () => {
  expect(iamGraph(publicMap, matrix, parity).byOperation['nfc.household~map'].actions).toEqual(['nfc.household.map','nfc.household.read'])
})

test('links shipped defaults and independent Admin entry without copying grants or private evidence', () => {
  const graph = iamGraph(publicMap, { ...matrix, grants: ['PRIVATE_CANARY'] }, parity);
  expect(graph.byOperation[map]).toMatchObject({ entryGates: ['admin.enter'], caller: ['account'],
    proof: ['session'], authority: 'admin', scope: 'household', effects: ['write'],
    resource: 'nfc.tags', roleDefaults: ['admin', 'owner'] });
  expect(graph.byResource['nfc.tags'].operations).toEqual([map]);
  for (const id of ['nfc.household.map', 'nfc.household.read', 'admin.enter']) {
    expect(graph.byAction[id]).toMatchObject({ operations: [map], resources: ['nfc.tags'],
      roleDefaults: ['admin', 'owner'], inheritedBy: [], configuration: expect.stringContaining('Admin') });
    expect(graph.byRole.admin.actions).toContain(id);
    expect(graph.byResource['nfc.tags'].actions).toContain(id);
  }
  expect(graph.byRole.owner).toMatchObject({ label: 'Shipped default', operations: [map] });
  expect(JSON.stringify(graph)).not.toMatch(/PRIVATE_CANARY|fixture|wildcard|policyRevision|origin|grants|nfc.household~read/);
});

test('keeps tag lookup conditional and leaves out hidden operations', () => {
  const graph = iamGraph(published('nfc.taps'), matrix, parity);
  expect(graph.byOperation['nfc.taps'].conditions).toEqual({ 'nfc.tags.read': 'tag_lookup' });
  expect(Object.keys(graph.byOperation)).toEqual(['nfc.taps']);
});

test('a write selection allows mapping alone but fails the required household read', async () => {
  const graph = iamGraph(publicMap, matrix, parity);
  const actor = { kind: 'account', id: 'actor' };
  const policy = { householdId: 'fixture', revision: 7, grants: [],
    roles: [{ id: 'write', name: 'write', patterns: [{ pattern: '*', effects: ['write'] }], direct: [], parents: [] }],
    assignments: [{ id: 'assignment', subject: actor, roleId: 'write', resource: null }] };
  const service = new AccessService({ audit: () => true, clock: () => 1,
    catalog: { action: id => matrix.permissions.find(p => p.id === id), permissions: () => matrix.permissions },
    policies: { read: () => policy }, memberships: { forAccount: () => ({ accountId: actor.id,
      personId: 'self', active: true, ageClass: 'adult', roles: ['member'], householdId: 'fixture' }) } });
  const ctx = { actor, surface: 'browser', evidence: [{ kind: 'session', expiresAt: 10 }], householdId: 'fixture' };
  const outcomes = await Promise.all(graph.byOperation[map].actions.map(id =>
    service.authorize(ctx, id, { type: 'household', id: 'target', householdId: 'fixture' })));
  expect(outcomes.map(d => d.effect)).toEqual(['allow', 'deny']);
});

test('rejects stale permission, identity and prerequisite evidence', () => {
  const change = values => matrix.permissions.map(p => p.id === 'nfc.household.read' ? { ...p, ...values } : p);
  for (const values of [{ proof: [] }, { callerKinds: ['device'] }, { authority: null }, { scope: 'system' },
    { effects: ['write'] }, { selected: { 'inherit-admin': true } }, { path: 'PRIVATE_CANARY' }]) {
    expect(() => iamGraph(publicMap, { ...matrix, permissions: change(values) }, parity)).toThrow();
  }
  for (const patch of [{ action: 'admin.enter' }, { additionalActions: [] }, { publication: {} }, { access: 'public' }]) {
    expect(() => iamGraph([{ ...publicMap[0], ...patch }], matrix, parity)).toThrow();
  }
});

test('rejects missing, contradictory or unverified synthetic decisions', () => {
  const comparison = parity.comparisons.find(c => c.id === map);
  const result = parity.results.find(r => r.testId === map + '/wildcard-member');
  const replace = patch => parity.results.map(r => r === result ? { ...r, ...patch } : r);
  for (const patch of [{ issues: [{}] }, { comparisons: [] }, { results: [] }, { results: replace({ actual: 'allow' }) },
    { results: replace({ blocker: null }) }, { results: replace({ checks: result.checks.slice(1) }) },
    { results: replace({ joint: { status: 'covered' } }) },
    ...[{ context: {} }, { enforcement: {} }, { status: 'mismatch' }].map(change => ({
      comparisons: parity.comparisons.map(c => c === comparison ? { ...c, observations:
        [{ ...c.observations[0], ...change }, ...c.observations.slice(1)] } : c),
    }))]) expect(() => iamGraph(publicMap, matrix, { ...parity, ...patch })).toThrow();
});

test('accepts upstream decision and inheritance evidence across the declared protected inventory', () => {
  const rows = manifests.flatMap(m => m.operations.filter(r => r.access === 'protected').map(r => ({
    ...r, owner: m.owner, id: r.operationId + (r.variant ? '~' + r.variant : ''),
    publication: { visibility: 'published' }, documentation: { resource: 'synthetic' },
  })));
  const graph = iamGraph(rows, matrix, parity);
  expect(Object.keys(graph.byOperation)).toHaveLength(rows.length);
  expect(graph.byAction['nfc.tags.read'].inheritedBy).toContain('admin');
});

test('rejects an HTTP security claim that conflicts with the owner declaration', () => {
  const rows = structuredClone(publicMap);
  rows[0].http.security = [{ device: [] }];
  expect(() => iamGraph(rows, matrix, parity)).toThrow();
});

function changedCheck(testId, action, patch) {
  return { ...parity, results: parity.results.map(result => result.testId !== testId ? result : {
    ...result, checks: result.checks.map(check => check.id === action ? patch(check) : check),
  }) };
}

test('requires the current policy revision on the independent Admin denial', () => {
  for (const policyRevision of [parity.policyRevision - 1, null]) {
    const stale = changedCheck(map + '/wildcard-member', 'admin.enter', check => ({
      ...check, policyRevision, enforcement: { ...check.enforcement, policyRevision },
    }));
    expect(() => iamGraph(publicMap, matrix, stale)).toThrow();
  }
});

test.each(['self', 'other'])('requires inherited role provenance even for target %s', target => {
  const rows = published('nfc.admin~map');
  expect(JSON.stringify(iamGraph(rows, matrix, parity))).not.toContain('"inherited"');
  for (const roles of [undefined, [], ['admin'], ['inherited', 'admin']]) {
    const changed = changedCheck('nfc.admin~map/inherited-' + target, 'nfc.tags.read', check => ({ ...check, roles }));
    expect(() => iamGraph(rows, matrix, changed)).toThrow();
  }
});
