import { describe, expect, it } from 'vitest';
import { checkApiContracts, gapKey } from './check-api-contracts.mjs';
import { compileContracts } from '#composition/access/contractCatalog.mjs';
import { ActionCatalog } from '#apps/auth/ActionCatalog.mjs';
import { validateApiPayload } from '#composition/access/openApiValidation.mjs';
import { checkSurfaceCoverage, inventoryCatalog } from '#composition/access/surfaceCatalog.mjs';
import { inventory as normalizeInventory } from './api-inventory.mjs';

const owner = '__capabilities/fixture';
const row = { owner, surfaceId: 'fixture', channel: 'job', operation: 'fixture.inspect', variant: '', action: 'fixture.read', source: 'fixture.mjs', observed: true };
const declaration = { ...row, access: 'protected', operationId: 'fixture.inspect', resolver: 'fixture' };
const permission = { id: row.action, serviceId: 'fixture', resourceType: 'fixture', scope: 'household', defaultRoles: ['admin'], effects: ['read'], sensitive: false,
  operations: [{ surfaceId: row.surfaceId, channel: row.channel, operation: row.operation, variant: '', operationId: declaration.operationId }] };
const fixture = () => ({ inventory: { rows: [{ ...row }], issues: [], bindings: [{ ...declaration }] },
  compiled: { operations: [{ ...declaration }], permissions: [structuredClone(permission)], issues: [] }, baseline: { gaps: [], permissions: [structuredClone(permission)] }, mode: 'ci' });

describe('contract drift', () => {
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

  it('separately detects absent runtime bindings and orphan declarations', () => {
    const input = fixture();
    input.inventory.bindings = [];
    input.compiled.operations.push({ ...declaration, operation: 'fixture.orphan' });
    const drift = checkApiContracts(input);
    expect(drift.exitCode).toBe(1);
    expect(drift.issues.map(issue => issue.code)).toEqual(expect.arrayContaining(['missing-binding', 'orphan-declaration']));
  });

  it.each(['scope', 'resolver', 'defaultRoles', 'effects', 'unresolved'])('rejects compiler validation failures for %s', field => {
    const input = fixture();
    const { owner: _owner, source: _source, observed: _observed, resolver: _resolver, ...operation } = declaration;
    const { operations: _operations, ...p } = permission;
    const manifest = { owner, version: 1, operations: [operation], permissions: [{ ...p, resolver: 'fixture', callerKinds: ['account'], surfaces: ['browser'], proof: ['session'] }] };
    if (field === 'scope') delete manifest.permissions[0].scope;
    if (field === 'resolver') manifest.permissions[0].resolver = 'absent';
    if (field === 'defaultRoles') manifest.permissions[0].defaultRoles = ['absent'];
    if (field === 'effects') delete manifest.permissions[0].effects;
    if (field === 'unresolved') Object.assign(manifest.operations[0], { access: 'unresolved', action: null, reason: 'review' });
    input.compiled = compileContracts({ catalog: new ActionCatalog(), manifests: [manifest], rows: input.inventory.rows, resolvers: { fixture: () => {} } });
    expect(checkApiContracts(input).exitCode).toBe(1);
  });

  it('reports widening with before and after effective role permissions', () => {
    const input = fixture();
    input.baseline.permissions[0].scope = 'person';
    const widened = checkApiContracts(input);
    expect(widened.reviewRequired).toBe(true);
    expect(widened.roleDeltas).toContainEqual(expect.objectContaining({ role: 'admin', before: [expect.objectContaining({ scope: 'person' })], after: [expect.objectContaining({ scope: 'household' })], reviewRequired: true }));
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
