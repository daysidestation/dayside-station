import { observeOutcome } from '../../_lib/api-contract/observeOutcome.mjs';
import express from 'express';
import request from 'supertest';
import { expect, it, vi } from 'vitest';
import { createTestRouter } from '#api/v1/routers/test.mjs';
import { createServerRequestHandler } from '#api/serverRequestHandler.mjs';
import { ActionCatalog } from '#apps/auth/ActionCatalog.mjs';
import { compileContracts } from '#composition/access/contractCatalog.mjs';
import { expandContractManifest } from '#composition/access/contractManifest.mjs';
import { validateApiDocument, validateApiPayload } from '#composition/access/openApiValidation.mjs';
import { loadContractManifests } from '#system/config/apiContractLoader.mjs';

// Each case walks real files or compiles the contract: on a busy host that can exceed the default limit.
vi.setConfig({ testTimeout: 120_000 });

const any = 'x-dayside-any-method';

function compile(edit = operations => operations) {
  const { declaration } = expandContractManifest(loadContractManifests(['__backend'])[0]);
  const operations = edit(structuredClone(declaration.operations.filter(row => (row.surfaceId === 'http.platform' && !row.operation.includes('/api/v1/auth/')) || row.operation.includes('/api/v1/test/'))));
  return compileContracts({ catalog: new ActionCatalog([]), manifests: [{ version: 1, owner: '__backend', permissions: [], operations }],
    rows: operations.map(row => ({ ...row, observed: true })) });
}

it('publishes the health, version and test-control answers with no permission', async () => {
  const compiled = compile();
  expect(compiled.issues).toEqual([]);
  expect(validateApiDocument(compiled.openApi)).toEqual([]);
  expect(compiled.permissions).toEqual([]);
  expect(compiled.operations).toHaveLength(7);
  const edge = request(createServerRequestHandler({ app: (_req, res) => { res.statusCode = 404; res.end(); }, clock: () => 1, uptime: () => 2 }));
  for (const path of ['/healthz', '/api/v1/health/live']) {
    const { schema } = compiled.openApi.paths[path][any].responses[200].content['application/json'];
    for (const method of ['get', 'post', 'delete']) {
      expect(validateApiPayload(schema, (await edge[method](path).expect(200)).body, compiled.openApi)).toEqual([]);
    }
  }
  const app = request(express().use('/api/v1/test', createTestRouter()));
  for (const method of ['get', 'post', 'put', 'delete']) observeOutcome('platform.test.refused', 'refused', await app[method]('/api/v1/test/anything').expect(403));
  expect(compiled.openApi.paths['/api/v1/test/{splat}'][any]['x-dayside-iam'].variants[''].access).toBe('refused');
});

it('refuses to publish a protected operation for every method', () => {
  const { issues } = compile(operations => operations.map(row => row.operation === '* /healthz'
    ? { ...row, access: 'protected', action: 'platform.read', reason: undefined } : row));
  expect(issues.map(row => row.code)).toContain('invalid_http_operation');
});
