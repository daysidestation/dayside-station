import { describe, expect, it } from 'vitest';
import { ActionCatalog } from '#apps/auth/ActionCatalog.mjs';
import { loadContractManifests } from '#system/config/apiContractLoader.mjs';
import { compileContracts } from './contractCatalog.mjs';

const owner = '__capabilities/device-dispatch';
const operation = 'POST /api/v1/device/:deviceId/nfc/admin';
const parent = { surfaceId: 'http.device', channel: 'http', operation };
const constraints = { callerKinds: ['account'], surfaces: ['browser'], proof: ['session'] };
const permission = (id, effects = ['write'], serviceId = 'nfc') => ({
  id, serviceId, resourceType: 'device', scope: 'household', defaultRoles: [],
  sensitive: false, resolver: 'device', effects, ...constraints,
});
const http = {
  security: [{ session: [] }],
  requestBody: { required: true, content: { 'application/json': { schema: {
    type: 'object', required: ['op'], properties: { op: { type: 'string', enum: ['map', 'remove'] } },
  } } } },
  responses: { 200: { description: 'OK', content: { 'application/json': { schema: { type: 'object' } } } } },
};
const variants = ['map', 'remove'].map(variant => ({
  ...parent, variant, action: 'nfc.' + variant, operationId: 'nfc.admin', access: 'protected',
  selector: { in: 'body', name: 'op', value: variant }, http,
}));
const resolvers = { device: () => ({ type: 'device', id: 'fixture', householdId: 'synthetic' }) };
const manifest = () => ({ version: 1, owner, permissions: ['map', 'remove'].map(v => permission('nfc.' + v)), operations: structuredClone(variants) });
const rows = [{ ...parent, owner: 'device', variant: '', action: 'device.manage.write' },
  ...variants.map(({ surfaceId, channel, operation, variant }) => ({ surfaceId, channel, operation, variant, owner: '__backend', action: null }))];
const catalogWithParent = () => {
  const catalog = new ActionCatalog([{ id: 'device.manage.write', scope: 'household', ...constraints }]);
  catalog.registerSurface({ ...parent, owner: 'device', action: 'device.manage.write', kind: 'command', effectTarget: 'device' });
  return catalog;
};

describe('contract compiler', () => {
  it('combines command variants once', () => {
    const catalog = catalogWithParent();
    const result = compileContracts({ catalog, manifests: [manifest()], rows, resolvers });
    expect(result.issues).toEqual([]);
    const { openApi } = result;
    const post = openApi.paths['/api/v1/device/{deviceId}/nfc/admin'].post;
    expect(openApi.openapi).toBe('3.2.0');
    expect(Object.keys(post['x-dayside-iam'].variants).sort()).toEqual(['map', 'remove']);
    expect(post.parameters).toContainEqual({ name: 'deviceId', in: 'path', required: true, schema: { type: 'string' } });
    expect(catalog.contractOperation({ ...parent, variant: 'map' }).action).toBe('nfc.map');
    expect(catalog.contractOperation({ ...parent, variant: 'remove' }).action).toBe('nfc.remove');
    expect(catalog.contractOperation({ ...parent, variant: 'unknown' })).toBeNull();
    expect(catalog.surface(parent).action).toBe('device.manage.write');
    expect(catalog.surface({ ...parent, variant: 'map' })).toBeNull();
    const snapshot = catalog.inventory();
    const reconstructed = new ActionCatalog(snapshot.actions);
    for (const projection of snapshot.projections) reconstructed.registerProjection(projection);
    for (const surface of snapshot.surfaces) reconstructed.registerSurface(surface);
    expect(reconstructed.surface(parent)).toEqual(catalog.surface(parent));
    expect(catalog.inventory().contracts.map(row => row.action)).toEqual(['nfc.map', 'nfc.remove']);
    expect(catalog.openApi()).toBe(openApi);
    expect(Object.isFrozen(catalog.permissions()[0].operations)).toBe(true);
    expect(Object.isFrozen(post['x-dayside-iam'].variants)).toBe(true);

    const bad = manifest();
    bad.operations.push(bad.operations[0]);
    bad.permissions[0].resolver = 'missing';
    const invalid = compileContracts({ catalog, manifests: [bad], rows, resolvers });
    expect(invalid.issues.map(i => i.code)).toEqual(expect.arrayContaining(['duplicate', 'missing_resolver']));
    expect(catalog.openApi()).toBe(openApi);
    expect(catalog.contractOperation({ ...parent, variant: 'map' }).action).toBe('nfc.map');
  });

  it('classifies by semantic effects across services independently of HTTP method', () => {
    const catalog = new ActionCatalog();
    const permissions = [
      permission('nfc.inspect', ['read']), permission('nfc.mutate', ['write']),
      permission('nfc.seen', ['read', 'write']), permission('school.progress', ['read'], 'school'),
    ];
    const operations = permissions.map((p, i) => ({
      surfaceId: 'http.fixture', channel: 'http', operation: ['POST /inspect', 'GET /mutate', 'GET /seen', 'GET /progress'][i],
      variant: '', action: p.id, operationId: p.id, access: 'protected',
      http: { security: [{ session: [] }], responses: { 200: { description: 'OK' } } },
    }));
    const declarations = { version: 1, owner, permissions, operations };
    const result = compileContracts({ catalog, manifests: [declarations], rows: operations, resolvers });
    expect(result.issues).toEqual([]);
    expect(catalog.permissions().filter(p => p.effects.length === 1 && p.effects.includes('read')).map(p => [p.serviceId, p.id]))
      .toEqual([['nfc', 'nfc.inspect'], ['school', 'school.progress']]);
    expect(result.openApi.paths['/seen'].get['x-dayside-iam'].variants[''].effects).toEqual(['read', 'write']);
    delete permissions[0].effects;
    const invalid = compileContracts({ catalog, manifests: [declarations], rows: operations, resolvers });
    expect(invalid.issues.map(issue => issue.code)).toContain('invalid_manifest');
    permissions[0].effects = ['read'];
    Object.assign(operations[1], { access: 'unresolved', action: null, reason: 'pending review' });
    expect(compileContracts({ catalog, manifests: [declarations], rows: operations, resolvers }).issues.map(issue => issue.code)).toContain('unresolved');
    expect(catalog.permissions()).toBe(result.permissions);
  });
});

it('rejects incomplete coverage, duplicate IDs, changed constraints and unsafe defaults atomically', () => {
  const catalog = catalogWithParent();
  const valid = manifest();
  const initial = compileContracts({ catalog, manifests: [valid], rows, resolvers });
  expect(initial.issues).toEqual([]);
  const cases = [
    [m => m.operations.pop(), 'variant_coverage'],
    [m => { m.operations[1].selector.value = 'map'; }, 'ambiguous_selector'],
    [m => { m.permissions[0].proof = ['device']; }, 'invalid_action_constraints'],
    [m => { m.permissions[0].defaultRoles = ['admin']; m.permissions[0].sensitive = true; }, 'invalid_default_roles'],
    [m => { m.permissions[0].defaultRoles = ['unknown']; }, 'invalid_manifest'],
    [m => { delete m.permissions[0].defaultRoles; }, 'invalid_manifest'],
    [m => { m.permissions[0].scope = 'resource'; }, 'invalid_manifest'],
    [m => { m.operations.push({ ...m.operations[0], operation: 'POST /alias' }); }, 'duplicate'],
    [m => { m.operations[0].http.responses[200] = { $ref: '#/components/responses/absent' }; }, 'invalid_reference'],
    [m => { m.operations[0].http.security = [{ misspelled: [] }]; }, 'invalid_security'],
  ];
  for (const [modify, issue] of cases) {
    const declaration = manifest();
    modify(declaration);
    const result = compileContracts({ catalog, manifests: [declaration], rows, resolvers });
    expect(result.issues.map(i => i.code)).toContain(issue);
    expect(catalog.permissions()).toBe(initial.permissions);
    expect(catalog.openApi()).toBe(initial.openApi);
  }
});

it('keeps non-HTTP operations in IAM and sanitizes HTTP examples while preserving schemas', () => {
  const catalog = catalogWithParent();
  catalog.registerSurface({ ...parent, operation: 'POST /retired', owner: 'device', action: 'device.manage.write', kind: 'command', effectTarget: 'device' });
  const declaration = manifest();
  declaration.permissions.push(permission('nfc.task', ['execute']));
  declaration.operations.push({
    surfaceId: 'jobs', channel: 'job', operation: 'nfc refresh', variant: '', action: 'nfc.task',
    operationId: 'nfc.refresh', access: 'protected',
  });
  declaration.components = { schemas: { Selection: structuredClone(http.requestBody.content['application/json'].schema) } };
  for (const row of declaration.operations.filter(row => row.channel === 'http')) {
    row.http.requestBody.content['application/json'] = {
      schema: { $ref: '#/components/schemas/Selection' },
      example: { op: 'map', token: 'synthetic-canary', unrelated: 'fixture' },
    };
  }
  const compiled = compileContracts({ catalog, manifests: [declaration], rows: [...rows, declaration.operations.at(-1)], resolvers });
  expect(compiled.issues).toEqual([]);
  expect(catalog.permissions().find(p => p.id === 'nfc.task').operations[0].channel).toBe('job');
  expect(catalog.contractOperation(declaration.operations.at(-1)).action).toBe('nfc.task');
  expect(catalog.surface({ ...parent, operation: 'POST /retired' })).toBeNull();
  expect(Object.keys(compiled.openApi.paths)).toEqual(['/api/v1/device/{deviceId}/nfc/admin']);
  expect(compiled.openApi.paths['/api/v1/device/{deviceId}/nfc/admin'].post.requestBody.content['application/json'])
    .toEqual({ schema: { $ref: '#/components/schemas/Selection' }, example: { op: 'map', token: '[redacted]', unrelated: 'fixture' } });
});

it('restricts owner loading to the installed repository', () => {
  expect(loadContractManifests([])).toEqual([]);
  for (const owner of ['../outside', '__capabilities/../../outside', '/tmp/outside']) {
    expect(() => loadContractManifests([owner])).toThrow('Invalid contract owner path');
  }
});
