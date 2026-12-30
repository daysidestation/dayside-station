import { describe, expect, it } from 'vitest';
import { changedPermissionFields, checkApiContracts, checkReviewedBaseline, gapKey } from './check-api-contracts.mjs';
import { compileContracts } from '#composition/access/contractCatalog.mjs';
import { ActionCatalog } from '#apps/auth/ActionCatalog.mjs';
import { validateApiDocument, validateApiPayload } from '#composition/access/openApiValidation.mjs';
import { checkSurfaceCoverage, inventoryCatalog } from '#composition/access/surfaceCatalog.mjs';
import { inventory as normalizeInventory } from './api-inventory.mjs';

const owner = '__capabilities/fixture';
const row = { owner, surfaceId: 'fixture', channel: 'job', operation: 'fixture.inspect', variant: '', action: 'fixture.read', source: 'fixture.mjs', observed: true };
const declaration = { ...row, access: 'protected', operationId: 'fixture.inspect', resolver: 'fixture' };
const permission = { id: row.action, label: 'Fixture permission', serviceId: 'fixture', resourceType: 'fixture', scope: 'household', defaultRoles: ['admin'], effects: ['read'], sensitive: false, authority: null,
  operations: [{ surfaceId: row.surfaceId, channel: row.channel, operation: row.operation, variant: '', operationId: declaration.operationId }] };
const fixture = () => ({ inventory: { rows: [{ ...row }], issues: [], bindings: [{ ...declaration }] },
  compiled: { operations: [{ ...declaration }], permissions: [structuredClone(permission)], issues: [] }, baseline: { gaps: [], permissions: [structuredClone(permission)] }, mode: 'ci' });

describe('reviewed permission fields used by the checker and baseline writer', () => {
  it.each([
    [{ serviceId: 'new' }, ['serviceId']],
    [{ owner, sharedWith: ['frontend'] }, ['owner', 'sharedWith']],
    [{ owner, browserEntryOwners: ['frontend'] }, ['browserEntryOwners', 'owner']],
    [{ defaultRoles: ['member'] }, ['defaultRoles']],
    [{ operations: [{ ...permission.operations[0], variant: 'another' }] }, ['operations']],
  ])('finds the changed fields for %j in either direction', (changes, fields) => {
    const next = { ...permission, ...changes };
    expect(changedPermissionFields(permission, next).sort()).toEqual(fields);
    expect(changedPermissionFields(next, permission).sort()).toEqual(fields);
    expect(checkReviewedBaseline({ baseline: fixture().baseline, permissions: [next] }).issues)
      .toContainEqual(expect.objectContaining({ code: 'unreviewed-permission-change' }));
  });
  it('normalizes grant lists and ignores the declaration source', () => {
    expect(changedPermissionFields({ ...permission, defaultRoles: ['owner', 'admin'] },
      { ...permission, defaultRoles: ['admin', 'owner'], source: 'file.yml' })).toEqual([]);
  });
  it('does not take a new label for a policy change', () => {
    const next = { ...permission, label: 'Another name' };
    expect(changedPermissionFields(permission, next)).toEqual([]);
    expect(checkReviewedBaseline({ baseline: fixture().baseline, permissions: [next] }).issues).toEqual([]);
  });
});

function validManifest() {
  const { owner: _owner, source: _source, observed: _observed, resolver: _resolver, ...operation } = declaration;
  const { operations: _operations, ...p } = permission;
  return { owner, version: 1, operations: [operation], permissions: [{ ...p, resolver: 'fixture', callerKinds: ['account'], surfaces: ['browser'], proof: ['session'] }] };
}

function compiledFixture(manifest) {
  const input = fixture();
  input.compiled = compileContracts({ catalog: new ActionCatalog(), manifests: [manifest], rows: input.inventory.rows, resolvers: { fixture: () => {} } });
  expect(input.compiled.issues).toEqual([]);
  input.inventory.bindings = structuredClone(input.compiled.operations);
  input.baseline.permissions = structuredClone(input.compiled.permissions);
  expect(checkApiContracts(input).exitCode).toBe(0);
  return input;
}


describe('reviewed baseline without inventory', () => {
  it.each([
    ['a new action', { id: 'admin.enter' }],
    ['a browser reference', { operations: [...permission.operations, { channel: 'browser', operation: '/admin', owner }] }],
    ['a browser entry owner', { browserEntryOwners: [owner] }],
    ['a widened default grant', { defaultRoles: ['admin', 'member'] }],
  ])('requires review for %s', (_, change) => {
    const current = { ...permission, ...change };
    const { issues } = checkReviewedBaseline({ permissions: [current], baseline: fixture().baseline });
    expect(issues).toEqual([expect.objectContaining({ code: 'unreviewed-permission-change', action: current.id })]);
  });

  it('accepts reviewed changes, narrowed defaults and removed actions', () => {
    const current = { ...permission, defaultRoles: [], scope: 'person' };
    const baseline = { permissions: [current, { ...permission, id: 'removed' }] };
    expect(checkReviewedBaseline({ permissions: [current], baseline, previousBaseline: fixture().baseline }).issues).toEqual([]);
  });

  it('rejects increased and new allowances without inferring retirement', () => {
    const first = { key: ['opaque'], count: 1 };
    const second = { key: ['unmapped'], count: 1 };
    const baseline = { gaps: [{ ...first, count: 2 }, second] };
    const { issues } = checkReviewedBaseline({ permissions: [], baseline, previousBaseline: { gaps: [first] } });
    expect(issues.map(issue => issue.code)).toEqual(['baseline-expanded', 'baseline-expanded']);
    expect(checkReviewedBaseline({ permissions: [], baseline }).issues).toEqual([]);
  });

  it('rejects invalid synthetic role inheritance', () => {
    const { baseline, compiled } = fixture();
    const syntheticRoles = [{ id: 'fixture', name: 'Fixture', direct: [], parents: ['dangling'] }];
    const { issues } = checkReviewedBaseline({ permissions: compiled.permissions, baseline, syntheticRoles });
    expect(issues).toEqual([expect.objectContaining({ code: 'invalid-role' })]);
  });
});

describe('contract drift', () => {
  it('does not take a skipped owner test for a passed one', () => {
    const files = [owner + '/api.contract.test.mjs'];
    const run = (result, mode = 'ci') => checkApiContracts({ ...fixture(), mode, tests: { [owner]: { files, passed: 3, failed: 0, pending: 0, ...result } } });
    expect(run({}).exitCode).toBe(0);
    for (const result of [{ pending: 1 }, { failed: 1 }, { passed: 0 }]) {
      const checked = run(result);
      expect(checked.exitCode).toBe(1);
      expect(checked.issues.filter(issue => issue.code === 'integration-tests')).toEqual([expect.objectContaining({ owner, source: files[0] })]);
    }
    const local = run({ pending: 1 }, 'local');
    expect(local.exitCode).toBe(0);
    expect(local.issues.map(issue => issue.code)).toContain('integration-tests');
  });

  it('accepts a clean fixture and identifies a new operation and selector separately', () => {
    const input = fixture();
    expect(checkApiContracts(input).exitCode).toBe(0);
    input.inventory.rows.push({ ...row, operation: 'fixture.new' }, { ...row, variant: 'new' });
    const drift = checkApiContracts(input);
    expect(drift.exitCode).toBe(1);
    expect(drift.issues.filter(issue => issue.code === 'missing-declaration')).toEqual(expect.arrayContaining([
      expect.objectContaining({ operation: 'fixture.new', source: row.source }),
      expect.objectContaining({ operation: row.operation, variant: 'new', source: row.source }),
    ]));
    expect(checkApiContracts({ ...input, mode: 'local' }).exitCode).toBe(0);
  });

  it('reports a declaration that a fully configured installation never mounts', () => {
    const manifest = validManifest();
    manifest.operations.push({ ...manifest.operations[0], operation: 'fixture.gone', operationId: 'fixture.gone', installed: 'when-configured' });
    const input = fixture();
    input.compiled = compileContracts({ catalog: new ActionCatalog(), manifests: [manifest], rows: input.inventory.rows,
      resolvers: { fixture: () => {} }, absent: 'skip' });
    input.inventory.bindings = structuredClone(input.compiled.operations);
    input.baseline.permissions = structuredClone(input.compiled.permissions);
    const { issues, exitCode } = checkApiContracts(input);
    expect(exitCode).toBe(1);
    expect(issues.filter(issue => issue.severity === 'error').map(({ code, operation }) => [code, operation]))
      .toEqual([['uncaptured-declaration', 'fixture.gone']]);
  });

  it('separately detects absent runtime bindings and orphan declarations', () => {
    const input = fixture();
    input.inventory.bindings = [];
    input.compiled.operations.push({ ...declaration, operation: 'fixture.orphan' });
    const drift = checkApiContracts(input);
    expect(drift.exitCode).toBe(1);
    expect(drift.issues.map(issue => issue.code)).toEqual(expect.arrayContaining(['missing-binding', 'orphan-declaration']));
  });

  it.each([
    ['scope', 'invalid_manifest', manifest => { delete manifest.permissions[0].scope; }],
    ['resolver', 'missing_resolver', manifest => { manifest.permissions[0].resolver = 'absent'; }],
    ['defaultRoles', 'invalid_manifest', manifest => { manifest.permissions[0].defaultRoles = ['absent']; }],
    ['effects', 'invalid_manifest', manifest => { delete manifest.permissions[0].effects; }],
    ['unresolved', 'unresolved', manifest => { Object.assign(manifest.operations[0], { access: 'unresolved', action: null, reason: 'review' }); }],
  ])('rejects compiler validation failures for %s', (_field, code, mutate) => {
    const manifest = validManifest();
    const input = compiledFixture(manifest);
    mutate(manifest);
    input.compiled = compileContracts({ catalog: new ActionCatalog(), manifests: [manifest], rows: input.inventory.rows, resolvers: { fixture: () => {} } });
    expect(input.compiled.issues.map(issue => issue.code)).toContain(code);
    const drift = checkApiContracts(input);
    expect(drift.issues).toContainEqual(expect.objectContaining({ code, severity: 'error', owner }));
    expect(drift.exitCode).toBe(1);
  });

  it('reports a widened permission scope using two valid no-default declarations', () => {
    const manifest = validManifest();
    manifest.permissions[0].defaultRoles = [];
    const after = compiledFixture(manifest);
    manifest.permissions[0].scope = 'person';
    const before = compiledFixture(manifest);
    after.baseline.permissions = before.compiled.permissions;
    const widened = checkApiContracts(after);
    expect(widened.exitCode).toBe(1);
    expect(widened.reviewRequired).toBe(true);
    expect(widened.permissionDeltas).toContainEqual(expect.objectContaining({ id: permission.id, before: expect.objectContaining({ scope: 'person' }), after: expect.objectContaining({ scope: 'household' }), reviewRequired: true }));
    // A household permission is the owner's and the administrator's by membership, and no other role's.
    expect(widened.roleDeltas.map(row => row.role).sort()).toEqual(['admin', 'owner']);
  });

  it('reports a widened default role using valid household declarations', () => {
    const manifest = validManifest();
    manifest.permissions[0].defaultRoles = ['member'];
    const after = compiledFixture(manifest);
    manifest.permissions[0].defaultRoles = [];
    const before = compiledFixture(manifest);
    after.baseline.permissions = before.compiled.permissions;
    const widened = checkApiContracts(after);
    expect(widened.exitCode).toBe(1);
    expect(widened.reviewRequired).toBe(true);
    expect(widened.roleDeltas).toContainEqual(expect.objectContaining({ role: 'member', before: [], after: [expect.objectContaining({ scope: 'household', id: permission.id })], reviewRequired: true }));
  });
});

describe('request bodies without an example', () => {
  const http = { ...row, channel: 'http', operation: 'POST /fixture' };
  const document = (operationId, requestBody, components) => ({ openapi: '3.2.0', info: { title: 'Fixture', version: '1' }, ...(components && { components }),
    paths: { '/fixture': { post: { operationId, ...(requestBody && { requestBody }), responses: { 200: { description: 'OK' } } } } } });
  const run = (requestBody, { mode = 'ci', components, variants = [''], selector, alias } = {}) => {
    const input = fixture();
    const rows = variants.map(variant => ({ ...http, variant }));
    const declared = rows.map((one, index) => ({ ...declaration, ...one, operationId: 'fixture.post' + index,
      ...(selector && { selector: { in: 'body', name: selector, value: one.variant } }) }));
    input.inventory.rows.push(...rows);
    input.inventory.bindings.push(...declared);
    input.compiled.operations.push(...declared);
    for (const permissions of [input.compiled.permissions, input.baseline.permissions]) {
      permissions[0].operations.push(...declared.map(({ surfaceId, channel, operation, variant, operationId }) => ({ surfaceId, channel, operation, variant, operationId })));
    }
    input.compiled.openApi = document('fixture.post0', requestBody, components);
    if (alias) input.compiled.openApi.paths['/fixture/{id}'] = { post: { ...input.compiled.openApi.paths['/fixture'].post,
      operationId: 'fixture.post0.withId', 'x-dayside-iam': { registeredOperationId: 'fixture.post0' },
      parameters: [{ in: 'path', name: 'id', required: true, schema: { type: 'string' } }] } };
    const result = checkApiContracts({ ...input, mode });
    // The invented document is a valid one, so nothing else can be the reason.
    expect(result.issues.map(issue => issue.code)).not.toContain('invalid-openapi');
    return { ...result, named: result.issues.filter(issue => issue.code === 'missing-example') };
  };
  const json = value => ({ content: { 'application/json': { schema: { type: 'object' }, ...value } } });

  it.each(['ci', 'local'])('names each variant as a warning and never fails the check in %s mode', mode => {
    const result = run(json(), { mode, variants: ['map', 'remove'] });
    expect(result.named).toEqual(['map', 'remove'].map(variant => expect.objectContaining({
      owner, operation: http.operation, variant, source: http.source, severity: 'warning' })));
    expect(result.issues).toHaveLength(2);
    expect(result.exitCode).toBe(0);
  });

  it('still names the variants that a shared body shows no example of', () => {
    const variants = ['read', 'map', 'remove'];
    const names = body => run(body, { variants, selector: 'op', components: { examples: { Map: { value: { op: 'map' } } } } }).named.map(issue => issue.variant);
    expect(names(json({ examples: { read: { value: { op: 'read' } } } }))).toEqual(['map', 'remove']);
    expect(names(json({ example: { op: 'read' } }))).toEqual(['map', 'remove']);
    expect(names(json({ examples: { read: { value: { op: 'read' } }, map: { $ref: '#/components/examples/Map' } } }))).toEqual(['remove']);
    // Its name proves nothing. What it would send does.
    expect(names(json({ examples: Object.fromEntries(variants.map(name => [name, { value: { op: 'read' } }])) }))).toEqual(['map', 'remove']);
    expect(names(json({ examples: Object.fromEntries(variants.map(op => [op, { value: { op } }])) }))).toEqual([]);
  });

  it('names an operation with an optional path once', () => {
    expect(run(json(), { alias: true }).named).toHaveLength(1);
    expect(run(json({ example: {} }), { alias: true }).named).toEqual([]);
  });

  it('leaves a real failure in the same run a failure', () => {
    const input = fixture();
    input.inventory.rows.push({ ...http });
    input.compiled.openApi = document('fixture.inspect', json());
    const result = checkApiContracts(input);
    expect(result.exitCode).toBe(1);
    expect(result.issues.filter(issue => issue.severity === 'error').map(issue => issue.code)).toEqual(['missing-declaration']);
    expect(result.issues.map(issue => issue.code)).toContain('missing-example');
  });

  it('follows references to a body, and to an example inside it', () => {
    const components = { requestBodies: { Shown: json({ example: { op: 'map' } }), Bare: json() } };
    expect(run({ $ref: '#/components/requestBodies/Shown' }, { components }).named).toEqual([]);
    expect(run({ $ref: '#/components/requestBodies/Bare' }, { components }).named).toHaveLength(1);
    expect(run(json({ examples: { one: { $ref: '#/components/examples/One' } } }), { components: { examples: { One: { value: {} } } } }).named).toEqual([]);
  });

  it.each([
    ['no body', undefined],
    ['a false value as its example', json({ example: false })],
    ['an audio upload', { content: { 'audio/mp4': { schema: { type: 'string', format: 'binary' } } } }],
    ['a form upload', { content: { 'multipart/form-data': { schema: { type: 'object' } } } }],
    ['raw bytes', { content: { 'application/octet-stream': {} } }],
  ])('says nothing about %s', (_name, body) => {
    expect(run(body).named).toEqual([]);
  });
});

it('only permits exact reviewed legacy gaps and detects excess opaque observations', () => {
  const input = fixture();
  const missing = { ...row, operation: 'fixture.old' };
  input.inventory.rows.push(missing);
  const opaque = { code: 'opaque', channel: 'http', operation: '/old', source: 'fixture.mjs', reason: 'opaque_middleware' };
  input.inventory.issues.push(opaque);
  const first = checkApiContracts(input);
  input.baseline.gaps = first.issues.map(issue => ({ key: JSON.parse(gapKey(issue)), count: 1 }));
  expect(checkApiContracts(input).exitCode).toBe(0);
  expect(checkApiContracts({ ...input, previousBaseline: { ...input.baseline, gaps: [] } }).exitCode).toBe(1);
  input.inventory.issues.push(opaque);
  expect(checkApiContracts(input).exitCode).toBe(1);
  input.inventory.issues.pop();
  missing.variant = 'new';
  expect(checkApiContracts(input).exitCode).toBe(1);
});

it('requires retired legacy allowances to be removed and rejects reintroduction', () => {
  const input = fixture();
  const missing = { ...row, operation: 'fixture.old' };
  const opaque = { code: 'opaque', channel: 'http', operation: '/old', source: 'fixture.mjs', reason: 'opaque_middleware' };
  input.inventory.rows.push(missing);
  input.inventory.issues.push(opaque, opaque);
  const report = checkApiContracts(input);
  const missingIssue = report.issues.find(issue => issue.code === 'missing-declaration');
  const opaqueIssue = report.issues.find(issue => issue.code === 'opaque');
  const oldBaseline = { ...input.baseline, gaps: [
    { key: JSON.parse(gapKey(missingIssue)), count: 1 },
    { key: JSON.parse(gapKey(opaqueIssue)), count: 2 },
  ] };
  input.baseline = oldBaseline;
  expect(checkApiContracts(input).exitCode).toBe(0);
  input.inventory.rows.pop();
  input.inventory.issues.pop();
  const retired = checkApiContracts(input);
  expect(retired.exitCode).toBe(1);
  expect(retired.issues.filter(issue => issue.code === 'baseline-retired')).toHaveLength(2);
  expect(retired.retiredGaps.map(gap => [gap.before, gap.after])).toEqual(expect.arrayContaining([[1, 0], [2, 1]]));
  input.baseline = { ...oldBaseline, gaps: [{ key: JSON.parse(gapKey(opaqueIssue)), count: 1 }] };
  expect(checkApiContracts({ ...input, previousBaseline: oldBaseline }).exitCode).toBe(0);
  input.inventory.rows.push(missing);
  input.inventory.issues.push(opaque);
  const reintroduced = checkApiContracts(input);
  expect(reintroduced.exitCode).toBe(1);
  expect(reintroduced.issues.filter(issue => issue.severity === 'error').map(issue => issue.code)).toEqual(expect.arrayContaining(['missing-declaration', 'opaque']));
  expect(checkApiContracts({ ...input, baseline: oldBaseline, previousBaseline: input.baseline }).issues.map(issue => issue.code)).toContain('baseline-expanded');
});

it('validates OpenAPI 3.2, references and example bodies with the payload validator', () => {
  const input = fixture();
  input.compiled.openApi = { openapi: '3.2.0', info: { title: 'Fixture', version: '1' }, paths: { '/fixture': { post: {
    requestBody: { content: { 'application/json': { schema: { $ref: '#/components/schemas/Request' }, examples: { sample: { value: { count: 1 } } } } } },
    responses: { 200: { description: 'OK' } },
  } } }, components: { schemas: { Request: { type: 'object', required: ['count'], properties: { count: { type: 'integer' } } } } } };
  expect(checkApiContracts(input).exitCode).toBe(0);
  const media = input.compiled.openApi.paths['/fixture'].post.requestBody.content['application/json'];
  media.examples.sample.value.count = 'wrong';
  expect(checkApiContracts(input).issues.map(issue => issue.code)).toContain('invalid-example');
  expect(validateApiPayload(media.schema, media.examples.sample.value, input.compiled.openApi)).not.toEqual([]);
  media.schema.$ref = '#/components/schemas/Missing';
  expect(checkApiContracts(input).issues.map(issue => issue.code)).toContain('invalid-reference');
  input.compiled.openApi.info.version = 1;
  expect(checkApiContracts(input).issues.map(issue => issue.code)).toContain('invalid-openapi');
});

it('does not interpret example payload, enum, const or default properties as document structures', () => {
  const value = { schema: { type: 'literal' }, $ref: 'user-selected-item', examples: [{ $ref: 'a literal example' }] };
  const schema = { type: 'object', properties: { schema: { type: 'object' }, $ref: { type: 'string' }, examples: { type: 'array' } }, default: value, enum: [value], const: value };
  const document = { openapi: '3.2.0', info: { title: 'Fixture', version: '1' }, paths: { '/fixture': { post: {
    requestBody: { content: { 'application/json': { schema, examples: { direct: { value }, reused: { $ref: '#/components/examples/Literal' } } } } },
    responses: { 200: { description: 'OK' } },
  } } }, components: { examples: { Literal: { dataValue: value } }, schemas: { Unused: { type: 'string' } } } };
  expect(validateApiDocument(document)).toEqual([]);
  document.components.schemas.Unused.type = 'invalid-type';
  expect(validateApiDocument(document)).toContainEqual(expect.objectContaining({ code: 'invalid-payload-schema', location: '/components/schemas/Unused' }));
  document.components.schemas.Unused = { type: 'string', pattern: '[' };
  expect(validateApiDocument(document)).toContainEqual(expect.objectContaining({ code: 'invalid-payload-schema', location: '/components/schemas/Unused' }));
  document.components.schemas.Unused = { properties: { nested: { $ref: '#/components/schemas/Absent' } } };
  expect(validateApiDocument(document)).toContainEqual(expect.objectContaining({ code: 'invalid-reference', location: '/components/schemas/Unused/properties/nested' }));
});

it('validates every example with its document-local schema, including escaped locations and boolean schemas', () => {
  const document = {
    openapi: '3.2.0', info: { title: 'Fixture', version: '1' },
    paths: { '/space~/{id}': { post: {
      requestBody: { content: {
        'application/json': {
          schema: { $ref: '#/components/schemas/Request', unevaluatedProperties: false },
          example: { count: 'wrong', credential: '[redacted]' },
          examples: {
            valid: { value: { count: 1, credential: '[redacted]' } },
            invalid: { $ref: '#/components/examples/Bad' },
            invalidSibling: { value: { count: 2, credential: '[redacted]', extra: true } },
          },
        },
        'application/x-forbidden': { schema: false, example: 1 },
        'application/x-any': { schema: true, example: { $ref: 'literal' } },
        'application/x-invalid': { schema: { type: 'string', pattern: '[' }, example: 'x' },
        'application/x-missing': { schema: { $ref: '#/components/schemas/Absent' }, example: 1 },
        'application/x-async': { schema: { $async: true, type: 'integer' }, example: 'wrong' },
      } },
      responses: { 200: { description: 'OK' } },
    } } },
    components: {
      schemas: {
        Request: { type: 'object', required: ['count', 'credential'], properties: { count: { $ref: '#/components/schemas/Count' }, credential: { const: '[redacted]' } } },
        Count: { type: 'integer' },
        Invalid: { type: 'invalid-type' },
      },
      examples: { Bad: { dataValue: { count: 2, credential: 'unredacted' } } },
    },
  };
  // A whole-document validator and independent payload calls must agree on
  // each example. Multiple examples intentionally share a single schema.
  const original = structuredClone(document);
  const content = document.paths['/space~/{id}'].post.requestBody.content;
  const mediaLocation = '/paths/~1space~0~1{id}/post/requestBody/content/';
  const expected = Object.entries(content).flatMap(([name, media]) => {
    const location = mediaLocation + name.replaceAll('/', '~1');
    return [[media.example, location + '/example'], ...Object.entries(media.examples ?? {}).map(([key, example]) =>
      example.$ref ? [document.components.examples.Bad.dataValue, location + '/examples/' + key + '/dataValue']
        : [example.value, location + '/examples/' + key + '/value'])]
      .flatMap(([value, location]) => {
        const detail = validateApiPayload(media.schema, value, document);
        return detail.length ? [{ code: 'invalid-example', location, detail }] : [];
      });
  });
  const issues = validateApiDocument(document);
  expect(issues.filter(issue => issue.code === 'invalid-example')).toEqual(expected);
  expect(expected).toHaveLength(7);
  expect(issues.filter(issue => issue.code === 'invalid-payload-schema').map(issue => issue.location)).toEqual([
    mediaLocation + 'application~1x-invalid/schema',
    mediaLocation + 'application~1x-missing/schema',
    mediaLocation + 'application~1x-async/schema',
    '/components/schemas/Invalid',
  ]);
  expect(issues).toContainEqual(expect.objectContaining({ code: 'invalid-reference', detail: '#/components/schemas/Absent' }));
  expect(document).toEqual(original);
});

it.each([{ $id: 'urn:example:payload' }, { $anchor: 'payload' }])('validates attached schemas with %j in both contexts', identifier => {
  const schema = { ...identifier, type: 'string' };
  const media = { schema, example: 'ok' };
  const document = { openapi: '3.2.0', info: { title: 'Fixture', version: '1' }, paths: { '/space~/{id}': { post: {
    requestBody: { content: { 'application/json': media } },
    responses: { 200: { description: 'OK' } },
  } } } };
  expect(validateApiDocument(document)).toEqual([]);
  expect(validateApiPayload(schema, 'ok', document)).toEqual([]);
  media.example = 1;
  const detail = validateApiPayload(schema, media.example, document);
  expect(detail).toEqual([' must be string']);
  expect(validateApiDocument(document)).toEqual([{
    code: 'invalid-example', location: '/paths/~1space~0~1{id}/post/requestBody/content/application~1json/example', detail,
  }]);

  // A payload caller can also validate a nested schema taken directly from
  // an attached schema object.
  media.schema = { type: 'object', properties: { 'nested/~value': schema } };
  media.example = { 'nested/~value': 'ok' };
  expect(validateApiDocument(document)).toEqual([]);
  expect(validateApiPayload(schema, 'ok', document)).toEqual([]);
  expect(validateApiPayload(schema, 1, document)).toEqual(detail);

  const other = structuredClone(document);
  const otherSchema = other.paths['/space~/{id}'].post.requestBody.content['application/json'].schema.properties['nested/~value'];
  otherSchema.type = 'integer';
  expect(validateApiPayload(otherSchema, 1, other)).toEqual([]);
  expect(validateApiPayload(schema, 1, document)).toEqual(detail);
  schema.type = 'integer';
  expect(validateApiPayload(schema, 1, document)).toEqual([]);
});

it('uses fresh schema references on later validations, including after a document is edited', () => {
  const document = {
    openapi: '3.2.0', info: { title: 'Fixture', version: '1' },
    paths: { '/fixture': { get: { responses: { 200: { description: 'OK', content: {
      'application/json': { schema: { $ref: '#/components/schemas/Result' }, example: { value: 1 } },
    } } } } } },
    components: { schemas: { Result: { type: 'object', properties: { value: { type: 'integer' } } } } },
  };
  const other = structuredClone(document);
  other.components.schemas.Result.properties.value.type = 'string';
  expect(validateApiDocument(document)).toEqual([]);
  expect(validateApiDocument(other)).toEqual([expect.objectContaining({ code: 'invalid-example', detail: ['/value must be string'] })]);
  expect(validateApiDocument(document)).toEqual([]);
  document.components.schemas.Result.properties.value.type = 'boolean';
  expect(validateApiDocument(document)).toEqual([expect.objectContaining({ code: 'invalid-example', detail: ['/value must be boolean'] })]);
  expect(validateApiPayload(undefined, 1, document)).not.toEqual([]);
  expect(validateApiPayload(null, 1, document)).not.toEqual([]);
  expect(validateApiPayload({ $ref: '#/components/schemas/Result' }, { value: true }, document)).toEqual([]);
});

it('preserves fixed refusal registrations across compilation and serialized coverage', () => {
  const catalog = new ActionCatalog();
  const refusal = { surfaceId: 'fixed-refusal', channel: 'http', operation: '* /unavailable', owner: 'platform', kind: 'unavailable' };
  catalog.registerSurface(refusal);
  const mounted = [{ ...refusal, unavailable: true }];
  const capture = { mounted, opaque: [], registrations: JSON.parse(JSON.stringify(catalog.inventory())) };
  const inventory = normalizeInventory(capture);
  expect(compileContracts({ catalog, manifests: [], rows: inventory.rows }).issues).toEqual([]);
  const reconstructed = inventoryCatalog(JSON.parse(JSON.stringify(catalog.inventory())));
  expect(checkSurfaceCoverage({ catalog: reconstructed, mounted }).ok).toBe(true);
});

describe('installed caller eligibility', () => {
  const installed = callerKinds => {
    const manifest = validManifest();
    const definition = manifest.permissions[0];
    Object.assign(definition, { callerKinds, defaultRoles: [],
      proof: callerKinds.map(kind => kind === 'account' ? 'session' : kind) });
    const input = compiledFixture(manifest);
    input.inventory.actions = [new ActionCatalog([definition]).action(permission.id)];
    input.syntheticRoles = [
      { id: 'reader', name: 'Reader', direct: [], parents: [], patterns: ['fixture.*'] },
      { id: 'delegate', name: 'Delegate', direct: [], parents: ['reader'] },
      { id: 'fixed', name: 'Fixed', direct: [permission.id], parents: [] },
    ];
    return input;
  };

  it.each(['device', 'service'])('keeps a new %s grant visible without giving it to people', kind => {
    const input = installed([kind]);
    const report = checkApiContracts({ ...input, previousBaseline: { permissions: [] }, previousActions: [] });
    expect(report.exitCode).toBe(0);
    expect(report.permissionDeltas).toEqual([expect.objectContaining({ id: permission.id, reviewRequired: true })]);
    expect(report.roleDeltas.map(row => row.role)).toEqual(['fixed']);
    expect(checkApiContracts({ ...input, previousActions: input.inventory.actions }).roleDeltas).toEqual([]);
  });

  it.each(['device', 'service'])('tracks both directions of a %s eligibility change on the same ID', kind => {
    const restricted = installed([kind]);
    const mixed = installed(['account', 'device']);
    const compare = (before, after) => checkApiContracts({ ...after, previousBaseline: before.baseline,
      previousActions: before.inventory.actions });
    for (const [report, gain] of [[compare(restricted, mixed), true], [compare(mixed, restricted), false]]) {
      expect(report.exitCode).toBe(0);
      expect(report.permissionDeltas).toEqual([]);
      expect(report.reviewRequired).toBe(gain);
      expect(report.roleDeltas.map(row => row.role)).toEqual(['admin', 'delegate', 'owner', 'reader']);
      for (const delta of report.roleDeltas) {
        expect(delta.before.map(p => p.id)).toEqual(gain ? [] : [permission.id]);
        expect(delta.after.map(p => p.id)).toEqual(gain ? [permission.id] : []);
      }
    }
  });

  it('keeps historical uncertainty advisory in CI and still checks the current candidate', () => {
    const input = { ...installed(['account']), previousActions: [] };
    const report = checkApiContracts(input);
    expect(report).toMatchObject({ exitCode: 0, reviewRequired: true, roleDeltas: [], roleComparisonUnavailable: true });
    expect(report.issues).toContainEqual(expect.objectContaining({
      code: 'previous-role-comparison-unavailable', severity: 'warning',
    }));
    const added = checkApiContracts({ ...input, previousBaseline: { permissions: [] } });
    expect(added.permissionDeltas).toContainEqual(expect.objectContaining({ id: permission.id, reviewRequired: true }));
    const invalid = checkApiContracts({ ...input, inventory: { ...input.inventory, actions: [] },
      baseline: { permissions: [], gaps: [{ key: ['missing-declaration'], count: 1 }] }, previousBaseline: input.baseline });
    expect(invalid.exitCode).toBe(1);
    expect(invalid.issues.filter(issue => issue.severity === 'error').map(issue => issue.code)).toEqual(
      expect.arrayContaining(['role-comparison-unavailable', 'unreviewed-permission-change', 'baseline-expanded']));
    expect(checkApiContracts({ ...input, syntheticRoles: [{ id: 'invalid' }] }).exitCode).toBe(1);
  });

  it('reports an ordinary addition and refuses to guess missing installed eligibility', () => {
    const input = installed(['account']);
    const report = checkApiContracts({ ...input, previousBaseline: { permissions: [] }, previousActions: [] });
    expect(report.roleDeltas.map(row => row.role)).toEqual(['admin', 'delegate', 'fixed', 'owner', 'reader']);
    const result = checkApiContracts({ ...input, inventory: { ...input.inventory, actions: [] } });
    expect(result.issues).toContainEqual(expect.objectContaining({ code: 'role-comparison-unavailable', action: permission.id }));
    expect(result.exitCode).toBe(1);
    expect(result.roleDeltas).toEqual([]);
  });
});

it('reports inherited effective role changes for supplied synthetic definitions', () => {
  const input = fixture();
  const previous = { ...permission, defaultRoles: [] };
  input.previousBaseline = { ...input.baseline, permissions: [previous] };
  input.syntheticRoles = [
    { id: 'inherited-fixture', name: 'Inherited', direct: [], parents: ['admin'] },
    { id: 'fixed-fixture', name: 'Fixed', direct: [permission.id], parents: [] },
  ];
  const report = checkApiContracts(input);
  expect(report.roleDeltas).toContainEqual(expect.objectContaining({
    role: 'inherited-fixture', before: [], after: [expect.objectContaining({ id: permission.id })], reviewRequired: true,
  }));
  expect(report.roleDeltas.some(row => row.role === 'fixed-fixture')).toBe(false);
  input.syntheticRoles[0].parents = ['dangling'];
  expect(checkApiContracts(input).issues).toContainEqual(expect.objectContaining({ code: 'invalid-role', severity: 'error' }));
});

it('reports authority removal and inherited access against version-specific compiled metadata', () => {
  const restricted = validManifest();
  restricted.permissions[0].authority = 'owner';
  const before = compiledFixture(restricted);
  const ordinary = validManifest();
  ordinary.permissions[0].authority = null;
  const after = compiledFixture(ordinary);
  after.syntheticRoles = [{ id: 'delegate', name: 'Delegate', direct: [], parents: ['admin'] }];
  expect(before.compiled.permissions[0].authority).toBe('owner');
  expect(after.compiled.permissions[0].authority).toBeNull();
  after.baseline.permissions = before.compiled.permissions;
  const unreviewed = checkApiContracts(after);
  expect(unreviewed.exitCode).toBe(1);
  expect(unreviewed.issues).toContainEqual(expect.objectContaining({
    code: 'unreviewed-permission-change', action: permission.id, severity: 'error',
  }));
  expect(unreviewed.permissionDeltas).toContainEqual(expect.objectContaining({
    id: permission.id, before: expect.objectContaining({ authority: 'owner' }),
    after: expect.objectContaining({ authority: null }), reviewRequired: true,
  }));
  expect(unreviewed.roleDeltas).toContainEqual(expect.objectContaining({
    role: 'delegate', before: [], after: [expect.objectContaining({ id: permission.id, authority: null })], reviewRequired: true,
  }));
  const reviewed = checkApiContracts({ ...after, baseline: { ...after.baseline, permissions: after.compiled.permissions },
    previousBaseline: after.baseline });
  expect(reviewed.exitCode).toBe(0);
  expect(reviewed.reviewRequired).toBe(true);
  expect(reviewed.roleDeltas).toEqual(unreviewed.roleDeltas);
});

it('treats missing historical authority conservatively during baseline migration', () => {
  const input = compiledFixture(validManifest());
  const oldPermission = { ...input.compiled.permissions[0] };
  delete oldPermission.authority;
  input.syntheticRoles = [{ id: 'delegate', name: 'Delegate', direct: [], parents: ['admin'] }];
  const historical = { ...input.baseline, permissions: [oldPermission] };
  const report = checkApiContracts({ ...input, previousBaseline: historical });
  expect(report.exitCode).toBe(0);
  expect(report.permissionDeltas).toContainEqual(expect.objectContaining({
    id: permission.id, before: expect.objectContaining({ authority: 'unknown' }),
    after: expect.objectContaining({ authority: null }), reviewRequired: true,
  }));
  expect(report.roleDeltas).toContainEqual(expect.objectContaining({
    role: 'delegate', before: [], after: [expect.objectContaining({ id: permission.id })], reviewRequired: true,
  }));
  expect(checkApiContracts({ ...input, baseline: historical }).exitCode).toBe(1);
  input.compiled.permissions = [oldPermission];
  expect(checkApiContracts(input).issues).toContainEqual(expect.objectContaining({
    code: 'invalid-authority', severity: 'error', action: permission.id,
  }));
});

it('checks reviewed registered dispatch independently of the installed contract DTO', () => {
  const key = { surfaceId: 'fixture', channel: 'http', operation: 'POST /fixture/write', variant: '' };
  const policy = { scope: 'household', callerKinds: ['account'], surfaces: ['browser'], proof: ['session'] };
  const catalog = new ActionCatalog([{ id: 'fixture.write', ...policy }]);
  catalog.registerSurface({ ...key, owner: 'fixture', action: 'fixture.write', kind: 'command', effectTarget: 'fixture.target' });
  const mounted = [{ ...key, source: '__backend/fixture.mjs', sourceOwner: '__backend', mountedBinding: catalog.inventory().surfaces[0] }];
  const rows = normalizeInventory({ mounted, registrations: catalog.inventory() }).rows;
  const manifest = { version: 1, owner: '__backend', permissions: [{ id: 'fixture.write', ...policy,
    resolver: 'registered.dispatch', resourceType: 'fixture', label: 'Fixture permission', serviceId: 'fixture', effects: ['write'], defaultRoles: [], sensitive: false }],
  operations: [{ ...key, action: 'fixture.write', operationId: 'fixture.write', access: 'protected',
    registeredDispatch: { owner: 'fixture', kind: 'command', effectTarget: 'fixture.target' },
    http: { security: [{ session: [] }], responses: { 200: { description: 'OK' } } } }] };
  const compiled = compileContracts({ catalog, manifests: [manifest], rows });
  expect(compiled.issues).toEqual([]);
  const capture = JSON.parse(JSON.stringify({ mounted, registrations: catalog.inventory() }));
  const normalized = normalizeInventory(capture);
  const input = { inventory: { ...normalized, bindings: capture.registrations.contracts,
    registeredSurfaces: capture.registrations.surfaces }, compiled, baseline: { permissions: compiled.permissions }, mode: 'ci' };
  expect(checkApiContracts(input).exitCode).toBe(0);
  const duplicate = structuredClone(capture);
  duplicate.registrations.contracts.push(duplicate.registrations.contracts[0]);
  expect(normalizeInventory(duplicate).issues).toContainEqual(expect.objectContaining({ code: 'duplicate', operation: key.operation }));
  const repeated = structuredClone(input.inventory);
  repeated.bindings.push(repeated.bindings[0]);
  expect(checkApiContracts({ ...input, inventory: repeated }).issues)
    .toContainEqual(expect.objectContaining({ code: 'duplicate', severity: 'error', operation: key.operation }));
  for (const tamper of [
    inventory => { inventory.registeredSurfaces = []; },
    inventory => { inventory.registeredSurfaces.push(inventory.registeredSurfaces[0]); },
    inventory => { inventory.registeredSurfaces[0].effectTarget = 'fixture.other'; },
    inventory => { inventory.registeredSurfaces[0].action = 'fixture.other'; },
    inventory => { inventory.registeredSurfaces[0].owner = 'other'; },
    inventory => { inventory.rows[0].registeredBinding = undefined; },
    inventory => { inventory.rows[0].mountedBinding = undefined; },
  ]) {
    const damaged = structuredClone(input.inventory);
    tamper(damaged);
    const result = checkApiContracts({ ...input, inventory: damaged });
    expect(result.issues).toContainEqual(expect.objectContaining({ code: 'invalid_registered_dispatch', severity: 'error', operation: key.operation }));
  }
  const counterfeit = structuredClone(capture);
  counterfeit.registrations.surfaces = [];
  expect(checkSurfaceCoverage({ catalog: inventoryCatalog(counterfeit.registrations), mounted }).ok).toBe(false);
  const damaged = structuredClone(rows);
  damaged[0].registeredBinding.effectTarget = 'fixture.drift';
  expect(compileContracts({ catalog, manifests: [manifest], rows: damaged }).issues).toContainEqual(expect.objectContaining({ code: 'invalid_registered_dispatch' }));
});

it('rejects HEAD payloads on direct successes and referenced errors, including default responses', () => {
  const body = { description: 'Text', content: { 'text/plain': { schema: { type: 'string' } } } };
  const responses = { 200: body, default: { $ref: '#/components/responses/Failure' } };
  const document = { openapi: '3.2.0', info: { title: 'Fixture', version: '1' },
    paths: { '/test': { head: { responses } } }, components: { responses: { Failure: body } } };
  expect(validateApiDocument(document)).toEqual(['200', 'default'].map(code =>
    ({ code: 'head-response-content', location: '/paths/~1test/head/responses/' + code })));
  delete body.content;
  expect(validateApiDocument(document)).toEqual([]);
});
