import { expect, it } from 'vitest';
import { createAccessModel } from '../../__capabilities/iam/server/public.mjs';
import { ActionCatalog } from '#apps/auth/ActionCatalog.mjs';
import { adminOperations, publishedHttp, publishedNonHttp } from '#composition/access/catalogEvidence.mjs';
import { joinAssemblies, withAssemblies } from './preflight/assemblies.mjs';
import { reconcile } from './reconcile-inventory.mjs';

function fixture() {
  const revision = 'a'.repeat(40);
  const owner = '__backend';
  const route = { channel: 'http', operation: 'POST /fixture', operationId: 'fixture', surfaceId: 'web', owner, access: 'protected' };
  const operations = [
    ...['read', 'map'].map(variant => ({ ...route, variant, action: 'fixture.' + variant, selector: { in: 'body', name: 'op', value: variant } })),
    { ...route, operation: 'HEAD /alias', operationId: 'alias', access: 'public', installed: 'when-configured' },
    { ...route, operation: 'GET /single', operationId: 'single', access: 'refused' },
    ...['ws', 'job', 'cli', 'spa'].map(channel => ({ ...route, channel, operation: channel, operationId: channel, action: 'use' })),
  ];
  const manifests = [{ owner, operations }];
  const admin = adminOperations(createAccessModel({ manifests, unchecked: { operations: ['POST /fixture'], routes: 1 } }));
  function capture(name) {
    const single = name === 'single';
    const selected = operations.filter(row => single === (row.operationId === 'single') && (!row.installed || name === 'configured'));
    const contracts = name === 'disabled' ? [] : selected;
    const mounted = single ? selected : [{ ...route, operation: 'POST /relative', mountedOperation: route.operation, variants: ['read', 'map'] },
      ...selected.filter(row => !row.variant)];
    const paths = {};
    for (const row of contracts.filter(row => row.channel === 'http')) {
      const [method, path] = row.operation.split(' ');
      const item = paths[path] ??= {};
      const entry = item[method.toLowerCase()] ??= { operationId: row.operationId, 'x-dayside-iam': { variants: {} } };
      entry['x-dayside-iam'].variants[row.variant ?? ''] = row;
    }
    const catalog = new ActionCatalog();
    const primary = contracts.filter(row => row.channel !== 'http');
    catalog.installContracts({ actions: [], operations: contracts, legacy: [], permissions: [
      { id: 'use', operations: primary },
      { id: 'extra', operations: primary.map(row => ({ ...row, conditional: true })) },
    ] });
    return structuredClone({ mounted, publishedNonHttp: publishedNonHttp(catalog), opaque: [], revision, capturedAt: '2026-01-01T00:00:00Z', admin: single ? undefined : admin,
      published: publishedHttp({ paths }), registrations: { surfaces: [], contracts, actions: [] } });
  }
  const captures = Object.fromEntries(['disabled', 'starter', 'reviewed', 'configured', 'single'].map(name => [name, capture(name)]));
  return { revision, captures, manifests, previous: structuredClone(manifests), baseline: { revision: 'b'.repeat(40), counts: { [owner]: operations.length } } };
}

it('preserves aliases, both selectors and HEAD, separating conditional installation, unchecked routes and access', () => {
  const input = fixture();
  const { assemblies } = joinAssemblies(input.captures);
  const result = reconcile(input);
  expect(result.differences).toEqual([]);
  expect(result.complete).toBe(true);
  const rows = withAssemblies(input.manifests[0].operations, assemblies);
  expect(rows.slice(0, 2).map(row => row.assemblies)).toEqual(Array(2).fill(['disabled', 'starter', 'reviewed', 'configured']));
  expect(withAssemblies([{ ...rows[0], surfaceId: 'other' }], assemblies)[0].assemblies).toEqual([]);
  expect(result.rows[0]).toMatchObject({ id: 'fixture~read', access: 'protected', assemblies: { starter: { admin: 'unchecked' } } });
  expect(result.rows[1].id).toBe('fixture~map');
  expect(result.rows[2]).toMatchObject({ access: 'public', conditional: true, assemblies: {
    starter: { installation: 'absent' }, configured: { installation: 'mounted', published: ['alias'] },
  } });
  expect(result.rows[3]).toMatchObject({ access: 'refused', assemblies: { single: { installation: 'mounted' } } });
});

it.each([
  ['missing-required-mount', input => input.captures.disabled.mounted[0].variants.shift()],
  ['missing-publication', input => input.captures.starter.publishedNonHttp.shift()],
  ['undeclared-publication', input => input.captures.reviewed.publishedNonHttp.push({ channel: 'cli', operation: 'extra' })],
  ['publication-mismatch', input => { input.captures.configured.publishedNonHttp[0].operationId = 'wrong'; }],
  ['incomplete-capture', input => { delete input.captures.reviewed.publishedNonHttp; }],
  ['invalid-manifest', input => { input.manifests[0].invalid = true; }],
  ['opaque', input => input.captures.starter.opaque.push({ channel: 'http' })],
  ['incomplete-capture', input => { delete input.captures.reviewed; }],
  ['incomplete-capture', input => { input.captures.starter.revision = 'wrong'; }],
  ['missing-publication', input => input.captures.configured.published.shift()],
  ['undeclared-publication', input => input.captures.reviewed.published.push({ operationId: 'extra' })],
  ['publication-mismatch', input => { input.captures.configured.published[0].selector.name = 'wrong'; }],
  ['missing-admin', input => input.captures.disabled.admin.rows.pop()],
  ['undeclared-admin', input => input.captures.starter.admin.rows.push({ id: 'unknown' })],
  ['missing-binding', input => input.captures.configured.registrations.contracts.shift()],
  ['undeclared-mount', input => input.captures.reviewed.mounted[0].variants.push('extra')],
  ['uncaptured-declaration', input => { input.captures.configured.mounted.splice(1, 1); }],
  ['missing-required-mount', input => {
    const report = input.captures.starter;
    report.mounted[0].variants.shift();
    report.registrations.contracts.shift();
    report.published.shift();
  }],
  ['unknown-history', input => { delete input.previous; }],
])('fails incomplete comparisons with %s', (cause, corrupt) => {
  const input = fixture();
  corrupt(input);
  const report = reconcile(input);
  expect(report.complete).toBe(false);
  expect(report.differences).toContainEqual(expect.objectContaining({ cause, owner: expect.any(String), next: expect.any(String) }));
});

it('marks malformed rows invalid even if expansion did not mark the whole manifest', () => {
  const input = fixture();
  input.manifests[0].operations[0].access = 'unresolved';
  expect(reconcile(input).rows[0].validity).toBe('invalid');
});

it('uses the dispatch lookup for views with no permission', () => {
  const catalog = new ActionCatalog();
  const operations = ['refused', 'public'].map(access => ({
    channel: 'spa', operation: '/' + access, operationId: 'view.' + access, access, surfaceId: 'view',
  }));
  catalog.installContracts({ actions: [], operations, legacy: [], permissions: [] });
  expect(publishedNonHttp(catalog)).toEqual(operations.map(row => ({ ...row, source: 'contractOperation' })));
  catalog.contractOperation = () => null;
  expect(publishedNonHttp(catalog)).toEqual([]);
});

it('requires the catalog route only when contracts are enabled', () => {
  const input = fixture();
  const owner = '__capabilities/iam';
  const route = { owner, surfaceId: 'http.access', channel: 'http', operation: 'GET /api/v1/admin/access/catalog',
    operationId: 'iam.catalog.list', access: 'protected', action: 'catalog.read' };
  input.manifests.push({ owner, operations: [route] });
  for (const [name, report] of Object.entries(input.captures)) {
    if (name === 'single') continue;
    report.admin.rows.push({ ...route, id: route.operationId });
    if (name === 'disabled') continue;
    report.mounted.push(route);
    report.registrations.contracts.push(route);
    report.published.push({ ...route, method: 'GET', path: '/api/v1/admin/access/catalog' });
  }
  expect(reconcile(input).differences).toEqual([]);
  input.captures.disabled.mounted.push(route);
  expect(reconcile(input).differences).toContainEqual(expect.objectContaining({ cause: 'unexpected-catalog-mount' }));
});

it.each(['POST /relative', 'POST /fixture'])('distinguishes a legacy registration at %s from an explicit parent mount', operation => {
  const input = fixture();
  const { disabled } = input.captures;
  const parent = { surfaceId: 'web', channel: 'http', operation, action: 'legacy', owner: '__backend' };
  disabled.registrations.surfaces.push(parent);
  const concrete = { ...parent, operation: 'POST /fixture' };
  expect(reconcile(input).differences).toEqual([]);
  const membership = () => withAssemblies([concrete], joinAssemblies(input.captures).assemblies)[0].assemblies;
  expect(membership()).toEqual([]);
  disabled.mounted.push(concrete);
  expect(membership()).toEqual(['disabled']);
  expect(reconcile(input).differences).toContainEqual(expect.objectContaining({
    assembly: 'disabled', cause: 'undeclared-mount', operation: concrete.operation, variant: '',
  }));
  disabled.mounted[0].variants.push('');
  expect(reconcile(input).differences).toContainEqual(expect.objectContaining({ assembly: 'disabled', cause: 'duplicate' }));
});
