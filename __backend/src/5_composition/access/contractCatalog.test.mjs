import { execFileSync } from 'node:child_process';
import { describe, expect, it } from 'vitest';
import { ActionCatalog } from '#apps/auth/ActionCatalog.mjs';
import { loadContractManifests } from '#system/config/apiContractLoader.mjs';
import { expandRoleGrants } from '../../../../__capabilities/iam/server/domain/roleGrants.mjs';
import { resolveGrants } from '../../../../__capabilities/iam/server/domain/resolveGrants.mjs';
import { compileContracts } from './contractCatalog.mjs';
import { expandContractManifest } from './contractManifest.mjs';
import { inventory } from '../../../../scripts/access/api-inventory.mjs';

const owner = '__capabilities/device-dispatch';
const operation = 'POST /api/v1/device/:deviceId/nfc/admin';
const parent = { surfaceId: 'http.device', channel: 'http', operation };
const constraints = { callerKinds: ['account'], surfaces: ['browser'], proof: ['session'] };
const permission = (id, effects = ['write'], serviceId = 'nfc') => ({
  id, label: 'Fixture ' + id, serviceId, resourceType: 'device', scope: 'household', defaultRoles: [],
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
const rows = inventory({
  mounted: [{ ...parent, variants: ['map', 'remove'], sourceOwner: '__backend' }],
  registrations: { surfaces: [{ ...parent, owner: 'device', variant: '', action: 'device.manage.write' }] },
}).rows;
const mountedRows = mounted => inventory({ mounted, registrations: { surfaces: [] } }).rows;
const catalogWithParent = () => {
  const catalog = new ActionCatalog([{ id: 'device.manage.write', scope: 'household', ...constraints }]);
  catalog.registerSurface({ ...parent, owner: 'device', action: 'device.manage.write', kind: 'command', effectTarget: 'device' });
  return catalog;
};

describe('contract compiler', () => {
  it('accepts the reviewed tag lookup condition only on the phone tap and only for its declared read', () => {
    const [source] = loadContractManifests([owner]);
    const tap = source.operations.find(row => row.operationId === 'nfc.taps');
    const conditions = { 'nfc.tags.read': 'tag_lookup' };
    expect(tap).toMatchObject({ action: 'nfc.taps.submit', additionalActions: ['nfc.tags.read'], additionalActionConditions: conditions });
    expect(expandContractManifest(source).errors).toEqual([]);
    const plain = { ...tap };
    delete plain.additionalActionConditions;
    const check = (row, manifestOwner = owner) => expandContractManifest({ ...source, owner: manifestOwner, operations: [row] }).errors;
    expect(check(plain)).toEqual([]);
    for (const additionalActionConditions of [null, [], {}, 'tag_lookup', { 'nfc.tags.read': true },
      { 'nfc.tags.read': 'tag_look_up' }, { 'nfc.tags.write': 'tag_lookup' }, { ...conditions, other: 'tag_lookup' }]) {
      expect(check({ ...tap, additionalActionConditions })).not.toEqual([]);
    }
    for (const change of [{ additionalActions: ['nfc.tags.map'] }, { operationId: 'nfc.admin' }, { action: 'nfc.tags.map' },
      { surfaceId: 'http.household' }, { operation: 'POST /api/v1/device/:deviceId/nfc/admin' },
      { variant: 'lookup', selector: { in: 'body', name: 'op', value: 'lookup' } }]) {
      expect(check({ ...tap, ...change })).not.toEqual([]);
    }
    const missing = { ...tap };
    delete missing.additionalActions;
    expect(check(missing)).not.toEqual([]);
    expect(check(tap, '__backend')).not.toEqual([]);
    expect(check({ ...plain, additionalActionCondition: conditions })).not.toEqual([]);
  });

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
    const result = compileContracts({ catalog, manifests: [declarations], rows: mountedRows(operations), resolvers });
    expect(result.issues).toEqual([]);
    expect(catalog.permissions().filter(p => p.effects.length === 1 && p.effects.includes('read')).map(p => [p.serviceId, p.id]))
      .toEqual([['nfc', 'nfc.inspect'], ['school', 'school.progress']]);
    expect(result.openApi.paths['/seen'].get['x-dayside-iam'].variants[''].effects).toEqual(['read', 'write']);
    delete permissions[0].effects;
    const invalid = compileContracts({ catalog, manifests: [declarations], rows: mountedRows(operations), resolvers });
    expect(invalid.issues.map(issue => issue.code)).toContain('invalid_manifest');
    permissions[0].effects = ['read'];
    Object.assign(operations[1], { access: 'unresolved', action: null, reason: 'pending review' });
    expect(compileContracts({ catalog, manifests: [declarations], rows: mountedRows(operations), resolvers }).issues.map(issue => issue.code)).toContain('unresolved');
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
      example: { op: 'map', token: 'synthetic-canary', unrelated: 'fixture', schema: 'literal', $ref: 'literal-user-input' },
    };
  }
  const compiled = compileContracts({ catalog, manifests: [declaration], rows: [...rows, ...mountedRows([declaration.operations.at(-1)])], resolvers });
  expect(compiled.issues).toEqual([]);
  expect(catalog.permissions().find(p => p.id === 'nfc.task').operations[0].channel).toBe('job');
  expect(catalog.contractOperation(declaration.operations.at(-1)).action).toBe('nfc.task');
  expect(catalog.surface({ ...parent, operation: 'POST /retired' })).toBeNull();
  expect(Object.keys(compiled.openApi.paths)).toEqual(['/api/v1/device/{deviceId}/nfc/admin']);
  expect(compiled.openApi.paths['/api/v1/device/{deviceId}/nfc/admin'].post.requestBody.content['application/json'])
    .toEqual({ schema: { $ref: '#/components/schemas/Selection' }, example: { op: 'map', token: '[redacted]', unrelated: 'fixture', schema: 'literal', $ref: 'literal-user-input' } });
});

it('restricts owner loading to the installed repository', () => {
  expect(loadContractManifests([])).toEqual([]);
  for (const owner of ['../outside', '__capabilities/../../outside', '/tmp/outside']) {
    expect(() => loadContractManifests([owner])).toThrow('Invalid contract owner path');
  }
});

it('requires independent mounted observations even when stale registrations have matching actions', () => {
  const catalog = catalogWithParent();
  const retired = { ...parent, operation: 'POST /retired', owner: 'device', action: 'device.manage.write', kind: 'command', effectTarget: 'device' };
  catalog.registerSurface(retired);
  const mounted = [
    { ...parent, variants: ['map'] },
  ];
  const { rows } = inventory({ mounted, registrations: { surfaces: [
    ...catalog.inventory().surfaces,
    { ...parent, variant: 'remove', owner: 'device', action: 'nfc.remove' },
  ] } });
  const stale = rows.find(row => row.variant === 'remove');
  expect(stale.observed).toBe(false);
  const failed = compileContracts({ catalog, manifests: [manifest()], rows, resolvers });
  expect(failed.issues.map(i => i.code)).toEqual(expect.arrayContaining(['unobserved_operation', 'variant_coverage']));
  expect(catalog.openApi()).toBeNull();
  const oldFormatRows = rows.map(({ observed, ...row }) => row);
  expect(compileContracts({ catalog, manifests: [manifest()], rows: oldFormatRows, resolvers }).issues.map(i => i.code))
    .toContain('unobserved_operation');

  const declaration = manifest();
  declaration.permissions.pop();
  declaration.operations.pop();
  const valid = compileContracts({ catalog, manifests: [declaration], rows, resolvers });
  expect(valid.issues).toEqual([]);
  expect(catalog.surface(parent).action).toBe('device.manage.write');
  expect(catalog.surface(retired)).toBeNull();
  expect(catalog.contractOperation({ ...parent, variant: 'remove' })).toBeNull();
});

it('redacts sensitive named examples, header and cookie examples without removing usable example objects', () => {
  const declaration = manifest();
  declaration.components = { examples: {
    tokenExample: { summary: 'Token example', value: 'canary-named-secret' },
    payload: { value: { op: 'map', proof: 'canary-component-proof' } },
    sharedScalar: { value: 'canary-referenced-secret' },
    harmless: { value: { op: 'remove' } },
  } };
  for (const row of declaration.operations) {
    row.http.requestBody.content['application/json'].examples = {
      secretExample: { dataValue: 'canary-media-secret' },
      harmlessExample: { value: { op: 'map' } },
    };
    row.http.parameters = [
      { name: 'X-Device-Token', in: 'header', schema: { type: 'string', examples: ['canary-schema-token'] }, example: 'canary-header-token' },
      { name: 'dayside_session', in: 'cookie', schema: { type: 'string' }, examples: {
        inline: { value: 'canary-cookie-session' },
        referenced: { $ref: '#/components/examples/sharedScalar' },
      } },
      { name: 'mode', in: 'query', schema: { type: 'string' }, example: 'fixture-mode' },
    ];
  }
  const compiled = compileContracts({ catalog: catalogWithParent(), manifests: [declaration], rows, resolvers });
  expect(compiled.issues).toEqual([]);
  expect(JSON.stringify(compiled.openApi)).not.toContain('canary-');
  expect(compiled.openApi.components.examples).toEqual({
    tokenExample: { summary: 'Token example', value: '[redacted]' },
    payload: { value: { op: 'map', proof: '[redacted]' } },
    sharedScalar: { value: '[redacted]' },
    harmless: { value: { op: 'remove' } },
  });
  const post = compiled.openApi.paths['/api/v1/device/{deviceId}/nfc/admin'].post;
  expect(post.requestBody.content['application/json'].examples).toEqual({
    secretExample: { dataValue: '[redacted]' }, harmlessExample: { value: { op: 'map' } },
  });
  const parameters = post.parameters;
  expect(parameters[0].example).toBe('[redacted]');
  expect(parameters[0].schema.examples).toEqual(['[redacted]']);
  expect(parameters[1].examples.inline.value).toBe('[redacted]');
  expect(parameters[1].examples.referenced.$ref).toBe('#/components/examples/sharedScalar');
  expect(parameters[2].example).toBe('fixture-mode');
});

it('rejects contracts for observed middleware effects until their terminal dispatch is integrated', () => {
  const catalog = catalogWithParent();
  const mounted = [{ ...parent, variants: ['map', 'remove'], sourceOwner: '__backend', unboundTerminal: true }];
  const capture = { mounted, registrations: { surfaces: [] } };
  const rows = inventory(capture).rows;
  expect(rows.every(row => row.unboundTerminal)).toBe(true);
  const result = compileContracts({ catalog, manifests: [manifest()], rows, resolvers });
  expect(result.issues.filter(issue => issue.code === 'unbound_terminal_dispatch')).toHaveLength(2);
  expect(result.openApi).toBeNull();
  expect(catalog.contractOperation({ ...parent, variant: 'map' })).toBeNull();
});

it('expands explicit HTTP method and path groups before validating declarations', () => {
  const defaults = { surfaceId: 'http.fixture', channel: 'http', variant: '', action: null,
    access: 'refused', reason: 'Fixture refusal', http: { responses: { 403: { description: 'Refused' } } } };
  const paths = [{ path: '/fixture', id: 'fixture.base' }, { path: '/fixture/*splat', id: 'fixture.nested' }];
  const methods = ['GET', 'POST'];
  const group = { defaults, methods, paths };
  const declaration = { version: 1, owner, permissions: [], operations: [], operationGroups: [group] };
  const expanded = methods.flatMap(method => paths.map(({ path, id }) => ({ ...defaults,
    operation: `${method} ${path}`, operationId: `${id}.${method.toLowerCase()}` })));
  const inputs = { rows: mountedRows(expanded), resolvers };
  const compile = manifest => compileContracts({ ...inputs, catalog: new ActionCatalog(), manifests: [manifest] });
  const result = compile(declaration);
  expect(result.issues).toEqual([]);
  expect(result).toMatchObject(compile({ ...declaration, operationGroups: [], operations: expanded }));
  for (const mutate of [
    m => { m.operationGroups[0].methods.push('GET'); },
    m => { m.operationGroups[0].paths.push(paths[0]); },
    m => { m.operationGroups[0].methods = ['*']; },
    m => { m.operationGroups[0].paths[0].path = '/fixture/**'; },
    m => { m.operationGroups[0].defaults.operation = 'GET /other'; },
    m => { m.operationGroups[0].defaults.action = 'some.action'; },
    m => { m.operationGroups[0].extra = true; },
    m => { m.operations.push(expanded[0]); },
  ]) {
    const bad = structuredClone(declaration);
    mutate(bad);
    expect(compile(bad).issues.length).toBeGreaterThan(0);
  }
});

it('requires distinct documentation for both URL shapes of an optional trailing splat', () => {
  const operation = { surfaceId: 'http.fixture', channel: 'http', operation: 'GET /fixture{/*splat}',
    variant: '', action: null, access: 'refused', reason: 'Fixture refusal', operationId: 'fixture.nested',
    http: { responses: { 403: { description: 'Refused' } }, optionalPath: {
      operationId: 'fixture.empty', description: 'Empty URL', responses: { 403: { description: 'Refused' } },
    } } };
  const source = { version: 1, owner, permissions: [], operations: [operation] };
  const compile = declaration => compileContracts({ catalog: new ActionCatalog(), manifests: [declaration], rows: mountedRows([operation]) });
  const result = compile(source);
  expect(result.issues).toEqual([]);
  expect(result.operations).toHaveLength(1);
  expect(result.openApi.paths['/fixture'].get.parameters).toEqual([]);
  expect(result.openApi.paths['/fixture/{splat}'].get.parameters).toContainEqual(
    { name: 'splat', in: 'path', required: true, schema: { type: 'string' } });
  const named = structuredClone(source);
  named.operations[0].operation = 'GET /fixture/:id{/:modifiers}';
  const namedResult = compileContracts({ catalog: new ActionCatalog(), manifests: [named], rows: mountedRows(named.operations) });
  expect(namedResult.issues).toEqual([]);
  expect(namedResult.operations).toHaveLength(1);
  expect(namedResult.openApi.paths['/fixture/{id}'].get.parameters.map(p => p.name)).toEqual(['id']);
  expect(namedResult.openApi.paths['/fixture/{id}/{modifiers}'].get.parameters.map(p => p.name)).toEqual(['id', 'modifiers']);
  const missing = structuredClone(source);
  delete missing.operations[0].http.optionalPath;
  expect(compile(missing).issues.map(issue => issue.code)).toContain('invalid_optional_path');
  const duplicate = structuredClone(source);
  duplicate.operations[0].http.optionalPath.operationId = operation.operationId;
  expect(compile(duplicate).issues.map(issue => issue.code)).toContain('duplicate');
  for (const inject of [
    http => { http['x-dayside-iam'] = { registeredOperationId: 'fixture.other' }; },
    http => { http.optionalPath.registeredOperationId = 'fixture.other'; },
  ]) {
    const tampered = structuredClone(source);
    inject(tampered.operations[0].http);
    expect(compile(tampered).issues.map(issue => issue.code)).toContain('invalid_manifest');
  }
});

it('retains a mounted refusal after its legacy registration is retired', () => {
  const selector = { surfaceId: 'http.fixture', channel: 'http', operation: 'GET /refused' };
  const rows = inventory({ mounted: [{ ...selector, unavailable: true }], registrations: { surfaces: [] } }).rows;
  const declaration = { ...selector, operationId: 'fixture.refused', variant: '', action: null,
    access: 'public', reason: 'Incorrect public claim', http: { responses: { 200: { description: 'OK' } } } };
  const result = compileContracts({ catalog: new ActionCatalog(), rows,
    manifests: [{ version: 1, owner, permissions: [], operations: [declaration] }] });
  expect(result.issues.map(issue => issue.code)).toContain('invalid_refusal');
});

it('redacts credential-shaped example values without redacting unrelated bodies on session routes', () => {
  const declaration = manifest();
  const original = declaration.operations.filter(row => row.channel === 'http');
  const sessionParent = { ...parent, operation: 'POST /api/v1/device/:deviceId/token/sessions' };
  const catalog = catalogWithParent();
  catalog.registerSurface({ ...sessionParent, owner: 'device', action: 'device.manage.write', kind: 'command', effectTarget: 'device' });
  for (const row of original) {
    row.operation = sessionParent.operation;
    row.http.requestBody.content['application/json'].schema.properties['/token'] = { type: 'string', example: 'canary-schema-slash' };
    row.http.requestBody.content['application/json'].example = {
      op: 'map', unrelated: 'visible', session: { token: 'canary-secret' }, sessionId: 'canary-session', '/token': 'canary-slash',
    };
  }
  const observed = rows.map(row => ({ ...row, operation: sessionParent.operation }));
  const compiled = compileContracts({ catalog, manifests: [declaration], rows: observed, resolvers });
  expect(compiled.issues).toEqual([]);
  const payload = compiled.openApi.paths['/api/v1/device/{deviceId}/token/sessions'].post.requestBody.content['application/json'].example;
  expect(payload).toEqual({ op: 'map', unrelated: 'visible', session: {}, sessionId: '[redacted]', '/token': '[redacted]' });
  expect(compiled.openApi.paths['/api/v1/device/{deviceId}/token/sessions'].post.requestBody.content['application/json'].schema.properties['/token'].example).toBe('[redacted]');
  expect(JSON.stringify(compiled.openApi)).not.toContain('canary-');
});

it('leaves out what an installation does not mount, and reports it unless the declaration expects that', () => {
  const extra = { surfaceId: 'http.hub', channel: 'http', operation: 'GET /api/v1/hub/status', variant: '', action: 'hub.read',
    operationId: 'hub.status', access: 'protected', http: { security: [{ session: [] }], responses: { 200: { description: 'OK' } } } };
  const declare = fields => ({ ...manifest(), permissions: [...manifest().permissions, permission('hub.read', ['read'], 'hub')],
    operations: [...manifest().operations, { ...extra, ...fields }] });
  const compile = (fields, options) => compileContracts({ catalog: catalogWithParent(), manifests: [declare(fields)], rows, resolvers, ...options });
  expect(compile({}).issues.map(row => row.code)).toContain('unobserved_operation');
  for (const result of [compile({ installed: 'when-configured' }), compile({}, { absent: 'skip' })]) {
    expect(result.issues).toEqual([]);
    expect(result.absent).toEqual([{ owner, channel: 'http', operation: extra.operation, variant: '' }]);
    expect(result.permissions.map(row => row.id).sort()).toEqual(['nfc.map', 'nfc.remove']);
    expect(result.openApi.paths['/api/v1/hub/status']).toBeUndefined();
  }
  // A permission another mounted operation still uses stays.
  const shared = compileContracts({ catalog: catalogWithParent(), rows, resolvers, manifests: [{ ...manifest(),
    operations: [...manifest().operations, { ...extra, action: 'nfc.map', installed: 'when-configured' }] }] });
  expect(shared.issues).toEqual([]);
  expect(shared.permissions.map(row => row.id).sort()).toEqual(['nfc.map', 'nfc.remove']);
});

describe('permission labels', () => {
  const compile = declaration => {
    const catalog = catalogWithParent();
    return { catalog, result: compileContracts({ catalog, manifests: [declaration], rows, resolvers }) };
  };
  const owners = execFileSync('git', ['ls-files', '--', ':(glob)**/api.contract.yml'], { encoding: 'utf8' })
    .trim().split('\n').map(file => file.replace('/api.contract.yml', ''));
  const everyPermission = loadContractManifests(owners).flatMap(row => row.permissions);
  const withoutLabel = ({ label: _label, ...permission }) => permission;

  it('refuses a permission without a label and names it', () => {
    const declaration = manifest();
    delete declaration.permissions[1].label;
    const { catalog, result } = compile(declaration);
    expect(result.issues.map(issue => issue.code)).toContain('invalid_manifest');
    expect(JSON.stringify(result.issues)).toContain("nfc.remove");
    expect(JSON.stringify(result.issues)).toContain("must have required property 'label'");
    expect(JSON.stringify(result.issues)).not.toContain('nfc.map');
    expect(catalog.permissions()).toEqual([]);
  });

  it.each(['ab', 'x'.repeat(61), 7])('refuses the label %j', label => {
    const declaration = manifest();
    declaration.permissions[0].label = label;
    expect(compile(declaration).result.issues.map(issue => issue.code)).toContain('invalid_manifest');
  });

  it('returns the label and changes nothing else in the catalog', () => {
    const renamed = manifest();
    renamed.permissions.forEach(row => { row.label = 'Another name for ' + row.id; });
    const [first, second] = [compile(manifest()), compile(renamed)];
    expect([...first.result.issues, ...second.result.issues]).toEqual([]);
    expect(first.catalog.permissions().map(row => row.label)).toEqual(['Fixture nfc.map', 'Fixture nfc.remove']);
    expect(second.catalog.permissions().map(row => row.label)).toEqual(['Another name for nfc.map', 'Another name for nfc.remove']);
    expect(second.catalog.permissions().map(withoutLabel)).toEqual(first.catalog.permissions().map(withoutLabel));
    expect(second.catalog.inventory()).toEqual(first.catalog.inventory());
    expect(second.catalog.openApi()).toEqual(first.catalog.openApi());
  });

  it('gives every real permission its own plain name', () => {
    expect(everyPermission.length).toBeGreaterThan(400);
    const names = new Map();
    for (const { id, label } of everyPermission) {
      const key = label.toLowerCase();
      expect(names.get(key), `${id} has the same label as ${names.get(key)}`).toBeUndefined();
      names.set(key, id);
      expect(label, id).toMatch(/^[A-Z].*[^.\s]$/);
      expect(label, id).not.toMatch(/\b(dispatch|resolver|router|endpoint|payload|CRUD)\b/i);
      expect(label, id).not.toContain(id);
    }
  });

  it('never influences an access decision', () => {
    const policy = { householdId: 'home', revision: 1, roles: [], groups: [], assignments: [], grants: [] };
    const decide = permissions => permissions.filter(row => row.scope === 'household').flatMap(row =>
      ['member', 'admin', 'owner'].map(role => {
        const ctx = { householdId: 'home', actor: { kind: 'account', id: role }, installationRoles: [],
          membership: { active: true, personId: role, accountId: role, householdId: 'home', roles: [role], groups: [] } };
        const resource = { type: row.resourceType, id: 'one', householdId: 'home' };
        const grants = expandRoleGrants(policy, permissions, ctx);
        return [row.id, role, resolveGrants(ctx, row, resource, policy, 'candidate', grants)];
      }));
    const rows = everyPermission.map(row => ({ authority: null, relationship: null, operations: [], ...row }));
    const decisions = decide(rows);
    expect(new Set(decisions.map(([, , decision]) => decision.effect))).toEqual(new Set(['allow', 'deny']));
    expect(decide(rows.map(withoutLabel))).toEqual(decisions);
    expect(decide(rows.map(row => ({ ...row, label: 'Changed ' + row.id })))).toEqual(decisions);
  });
});

it('keeps record sessions in an example that says they are data, and still redacts its secrets', () => {
  const declaration = manifest();
  const value = { sessionId: '20260101120000', session: { id: 'workout', token: 'canary-token' }, proof: 'canary-proof', note: 'Bearer canary' };
  for (const row of declaration.operations.filter(({ channel }) => channel === 'http')) {
    row.http.requestBody.content['application/json'].examples = {
      record: { 'x-session-is-data': true, value }, ordinary: { value },
    };
  }
  const compiled = compileContracts({ catalog: catalogWithParent(), manifests: [declaration], rows, resolvers });
  const { examples } = compiled.openApi.paths['/api/v1/device/{deviceId}/nfc/admin'].post.requestBody.content['application/json'];
  expect(examples.record.value).toEqual({
    sessionId: '20260101120000', session: { id: 'workout', token: '[redacted]' }, proof: '[redacted]', note: '[redacted]',
  });
  expect(examples.ordinary.value).toMatchObject({ sessionId: '[redacted]', session: {} });
  expect(JSON.stringify(compiled.openApi)).not.toContain('canary');
});

it('publishes only the synthetic station identifier and redacts other credential examples', () => {
  const declaration = manifest();
  for (const row of declaration.operations) {
    row.http.requestBody.content['application/json'].example = {
      credentialId: 'fixture-station', nested: { credentialId: 'fixture-station-other' }, credential: 'fixture-station',
    };
  }
  const compiled = compileContracts({ catalog: catalogWithParent(), manifests: [declaration], rows, resolvers });
  expect(compiled.issues).toEqual([]);
  expect(compiled.openApi.paths['/api/v1/device/{deviceId}/nfc/admin'].post.requestBody.content['application/json'].example)
    .toEqual({ credentialId: 'fixture-station', nested: { credentialId: '[redacted]' }, credential: '[redacted]' });
});
