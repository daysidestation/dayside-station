import { it, expect } from 'vitest';
import express from 'express';
import { ActionCatalog } from '#apps/auth/ActionCatalog.mjs';
import { captureExpressAssembly } from '#composition/access/httpSurfaceCapture.mjs';
import { registerHttpSelectors } from '#system/http/inspectableRouterMount.mjs';
import { createDeviceRouter } from '#api/v1/routers/device.mjs';
import request from 'supertest';
import { inventory } from './api-inventory.mjs';

it('preserves aliases and flags unowned commands', async () => {
  const catalog = new ActionCatalog();
  const capture = await captureExpressAssembly({ Router: express.Router, catalog, assemble() {
    const child = express.Router();
    child.get('/tags', (_req, res) => res.end());
    const handlers = { map: (_req, res) => res.end(), remove: (_req, res) => res.end() };
    child.post('/dispatch', express.json(), (req, res) => handlers[req.body.op](req, res));
    registerHttpSelectors(child, '/dispatch', 'POST', handlers);
    return express.Router().use('/a', child).use('/b', child)
      .use('/opaque', (_req, res) => res.end());
  } });
  const { rows, issues } = inventory(capture);
  expect(rows.map(r => r.operation)).toEqual(expect.arrayContaining(['GET /a/tags','GET /b/tags']));
  expect(issues.map(i => i.code)).toEqual(expect.arrayContaining(['unmapped','opaque']));
  expect(rows.filter(r => r.operation === 'POST /a/dispatch').map(r => r.variant).sort())
    .toEqual(['map', 'remove']);
  expect(rows.find(r => r.operation === 'GET /a/tags').source).toBe('scripts/access/api-inventory.test.mjs');
});

it('joins by variant, retains stale registrations and reports duplicate and missing owners', () => {
  const base = { surfaceId: 'probe', channel: 'http', operation: 'POST /items', source: 'probe.mjs' };
  const mount = { ...base, variant: 'map' };
  const { rows, issues } = inventory({ mounted: [mount, mount, { ...base, variant: 'remove' }], opaque: [], registrations: { surfaces: [
    { ...base, variant: 'map', owner: 'probe', action: 'item.map' },
    { ...base, variant: 'old', owner: 'probe', action: 'item.old' },
  ] } });
  expect(rows.map(({ variant, action, observed }) => [variant, action, observed])).toEqual([['map', 'item.map', true], ['old', 'item.old', false], ['remove', null, true]]);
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

it('captures actual NFC handler selectors and joins distinct registrations for one URL', async () => {
  const operation = 'POST /api/v1/device/:deviceId/nfc/admin';
  const base = { surfaceId: 'device', channel: 'http', operation, owner: '__capabilities/device-dispatch', kind: 'command' };
  // The contract compiler supplies variant registrations in addition to the
  // runtime ActionCatalog parent registration.
  const catalog = { inventory: () => ({ actions: [], projections: [], surfaces: [
    { ...base, action: 'nfc.parent' },
    { ...base, variant: 'map', action: 'nfc.map' },
    { ...base, variant: 'read', action: 'nfc.read' },
    { ...base, variant: 'remove', action: 'nfc.remove' },
    { ...base, variant: 'retired', action: 'nfc.retired' },
  ] }) };
  const commands = [];
  const capture = await captureExpressAssembly({ Router: express.Router, catalog, assemble() {
    return express().use(express.json()).use('/api/v1/device', createDeviceRouter({
      phoneInbox: { serves: () => true, authorize: () => ({ ok: true }) },
      phoneNfcAdmin: { handle: async input => { commands.push(input.op); return { status: input.op }; } },
    }));
  } });
  const { rows, issues } = inventory(capture);
  expect(rows.filter(row => row.operation === operation).map(row => [row.variant, row.action])).toEqual([
    ['', 'nfc.parent'], ['map', 'nfc.map'], ['read','nfc.read'], ['remove', 'nfc.remove'], ['retired', 'nfc.retired'],
  ]);
  expect(issues.filter(issue => issue.operation === operation)).toEqual([
    expect.objectContaining({ code: 'unmounted' }),
  ]);
  expect(capture.opaque).not.toContainEqual(expect.objectContaining({ parentPath: '/api/v1/device/:deviceId/nfc/admin', reason: 'ambiguous_registration' }));
  for (const op of ['map','read', 'remove']) await request(capture.result).post('/api/v1/device/phone/nfc/admin').send({ op }).expect(200);
  for (const op of ['retired', 'constructor', '__proto__']) await request(capture.result).post('/api/v1/device/phone/nfc/admin').send({ op }).expect(400);
  expect(commands).toEqual(['map','read', 'remove']);
});

it('reports unresolved source audit counts even when a mounted suffix matches and retains USE deltas', () => {
  const result = inventory({ mounted: [{ channel: 'http', surfaceId: 'probe', operation: 'GET /a/items' }], registrations: { surfaces: [] }, sourceAudit: {
    added: [{ route: 'GET /items', count: 2 }, { route: 'USE /nested', count: 1 }],
  } });
  expect(result.issues).toEqual(expect.arrayContaining([
    expect.objectContaining({ code: 'source-unverified', operation: 'GET /items', count: 2 }),
    expect.objectContaining({ code: 'source-unverified', operation: 'USE /nested', count: 1 }),
  ]));
});

it.each(['', 'map'])('reports a live dispatcher registered as unavailable (variant %j)', async unavailableVariant => {
  const operation = 'POST /api/v1/device/:deviceId/nfc/admin';
  const path = operation.slice('POST '.length);
  const base = { surfaceId: 'device', channel: 'http', operation, owner: '__capabilities/device-dispatch' };
  const catalog = { inventory: () => ({ actions: [], projections: [], surfaces: ['', 'map', 'remove'].map(variant => ({
    ...base, variant, kind: variant === unavailableVariant ? 'unavailable' : 'command',
    action: variant === unavailableVariant ? null : 'nfc.change',
  })) }) };
  const capture = await captureExpressAssembly({ Router: express.Router, catalog, assemble() {
    return express.Router().use('/api/v1/device', createDeviceRouter({
      phoneInbox: { serves: () => true, authorize: () => ({ ok: true }) },
      phoneNfcAdmin: { handle: async input => ({ status: input.op }) },
    }));
  } });
  expect(capture.opaque).toContainEqual({ channel: 'http', parentPath: path, reason: 'unavailable_handler_unverified' });
  expect(capture.mounted.find(row => row.operation === operation && row.variant === unavailableVariant)).not.toHaveProperty('unavailable', true);
  expect(inventory(capture).issues).toContainEqual(expect.objectContaining({ code: 'opaque', operation: path }));
});
