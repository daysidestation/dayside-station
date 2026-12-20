import { it, expect } from 'vitest';
import express from 'express';
import { ActionCatalog } from '#apps/auth/ActionCatalog.mjs';
import { captureExpressAssembly } from '#composition/access/httpSurfaceCapture.mjs';
import { registerHttpSelectors } from '#system/http/inspectableRouterMount.mjs';
import { responseHandlers } from '../../__capabilities/device-dispatch/server/application/responseHandlers.mjs';
import { inventory } from './api-inventory.mjs';

it('preserves aliases and flags unowned commands', async () => {
  const catalog = new ActionCatalog();
  const capture = await captureExpressAssembly({ Router: express.Router, catalog, assemble() {
    const child = express.Router();
    child.get('/tags', (_req, res) => res.end());
    child.post('/dispatch', (_req, res) => res.end());
    registerHttpSelectors(child, '/dispatch', 'POST', responseHandlers);
    return express.Router().use('/a', child).use('/b', child)
      .use('/opaque', (_req, res) => res.end());
  } });
  const { rows, issues } = inventory(capture);
  expect(rows.map(r => r.operation)).toEqual(expect.arrayContaining(['GET /a/tags','GET /b/tags']));
  expect(issues.map(i => i.code)).toEqual(expect.arrayContaining(['unmapped','opaque']));
  expect(rows.filter(r => r.operation === 'POST /a/dispatch').map(r => r.variant).sort())
    .toEqual(Object.keys(responseHandlers).sort());
  expect(rows.find(r => r.operation === 'GET /a/tags').source).toBe('scripts/access/api-inventory.test.mjs');
});

it('joins by variant, retains stale registrations and reports duplicate and missing owners', () => {
  const base = { surfaceId: 'probe', channel: 'http', operation: 'POST /items', source: 'probe.mjs' };
  const mount = { ...base, variant: 'map' };
  const { rows, issues } = inventory({ mounted: [mount, mount, { ...base, variant: 'remove' }], opaque: [], registrations: { surfaces: [
    { ...base, variant: 'map', owner: 'probe', action: 'item.map' },
    { ...base, variant: 'old', owner: 'probe', action: 'item.old' },
  ] } });
  expect(rows.map(({ variant, action }) => [variant, action])).toEqual([['map', 'item.map'], ['old', 'item.old'], ['remove', null]]);
  expect(issues.map(i => i.code)).toEqual(expect.arrayContaining(['duplicate', 'missing-owner', 'unmapped', 'unmounted']));
  expect(() => inventory({ mounted: [], registrations: { surfaces: [] } })).toThrow(/empty/i);
});

it('keeps the mounted path distinct from a legacy unprefixed registration', async () => {
  const catalog = new ActionCatalog([{ id: 'probe.write', scope: 'household', callerKinds: ['account'], surfaces: ['browser'], proof: ['session'] }]);
  catalog.registerSurface({ surfaceId: 'probe', channel: 'http', operation: 'POST /tags', action: 'probe.write', owner: 'probe', kind: 'command', effectTarget: 'tag' });
  const capture = await captureExpressAssembly({ Router: express.Router, catalog, assemble() {
    const child = express.Router().post('/tags', (_req, res) => res.end());
    return express.Router().use('/api/v1', child).use('/other', child);
  } });
  const { rows, issues } = inventory({ ...capture, sourceAudit: { added: [{ route: 'POST /missing', count: 1 }] } });
  expect(rows.map(row => [row.operation, row.action])).toEqual([
    ['POST /api/v1/tags', null], ['POST /other/tags', null], ['POST /tags', 'probe.write'],
  ]);
  expect(issues).toEqual(expect.arrayContaining([
    expect.objectContaining({ code: 'unmounted', operation: 'POST /tags' }),
    expect.objectContaining({ code: 'source-unmounted', operation: 'POST /missing' }),
  ]));
});
