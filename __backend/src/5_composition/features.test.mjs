// @vitest-environment node
import { mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import express from 'express';
import request from 'supertest';
import { expect, it } from 'vitest';
import { featureGate } from '#api/middleware/featureGate.mjs';
import { createAdminFeaturesRouter } from '#api/v1/routers/admin/features.mjs';
import { FEATURES } from './featureCatalog.mjs';
import { createFeatures, createFeaturePermissions } from './features.mjs';
import { readBaseline } from '../../../scripts/access/contract-baseline.mjs';

const logger = { info() {}, error() {}, warn() {} };

it('turns an app off through Admin, refuses its API, and turns it back on', async ({ onTestFinished }) => {
  const root = mkdtempSync(join(tmpdir(), 'features-'));
  onTestFinished(() => rmSync(root, { recursive: true, force: true }));
  const configService = { getDefaultHouseholdId: () => 'sample', getHouseholdPath: file => join(root, file) };
  const features = createFeatures({ configService, logger });
  const app = express().use(express.json()).use('/api/v1', featureGate({ features }));
  app.use('/api/v1/admin/features', createAdminFeaturesRouter({ features, permissionsOf: createFeaturePermissions({ logger }) }));
  app.get('/api/v1/feed/headlines', (_req, res) => res.json({ ok: true }));
  app.get('/api/v1/context', (req, res) => res.json(req.featuresOff));

  const listed = (await request(app).get('/api/v1/admin/features').expect(200)).body.features;
  expect(listed.every(({ on }) => on)).toBe(true);
  expect(listed.find(({ id }) => id === 'feed').permissions.length).toBeGreaterThan(0);
  await request(app).get('/api/v1/feed/headlines').expect(200);

  await request(app).put('/api/v1/admin/features/feed').send({ on: false }).expect(200);
  const refused = await request(app).get('/api/v1/feed/headlines').expect(404);
  expect(refused.body).toEqual({ code: 'feature_off', feature: 'feed', error: 'Feed is turned off in this household.' });
  expect((await request(app).get('/api/v1/context')).body).toMatchObject([{ id: 'feed', pages: ['/feed'] }]);
  expect(createFeatures({ configService, logger }).isOn('feed')).toBe(false);

  await request(app).put('/api/v1/admin/features/feed').send({ on: true }).expect(200);
  await request(app).get('/api/v1/feed/headlines').expect(200);
  await request(app).put('/api/v1/admin/features/unknown').send({ on: false }).expect(404);
  await request(app).put('/api/v1/admin/features/feed').send({}).expect(400);

  writeFileSync(join(root, 'features.yml'), 'off: [broken');
  await request(app).get('/api/v1/admin/features').expect(503);
  await request(app).get('/api/v1/feed/headlines').expect(200);
});

// Mounted only with a photo library, which the contract capture runs without.
const UNDECLARED = new Set(['weekly-review']);

it('names real API paths and permission groups, each in one switch', () => {
  const { permissions } = readBaseline();
  const services = new Set(permissions.map(({ serviceId }) => serviceId));
  const paths = permissions.flatMap(({ operations = [] }) => operations).filter(({ channel }) => channel === 'http')
    .map(({ operation }) => operation.split(' ')[1]);
  const seen = new Set();
  for (const { id, api, services: covered } of FEATURES) {
    for (const prefix of api) {
      expect(seen.has(prefix), prefix).toBe(false);
      seen.add(prefix);
      if (!UNDECLARED.has(prefix)) expect(paths.some(path => path.startsWith(`/api/v1/${prefix}`)), `${id}: ${prefix}`).toBe(true);
    }
    for (const service of covered) expect(services.has(service), `${id}: ${service}`).toBe(true);
  }
  expect(new Set(FEATURES.map(({ id }) => id)).size).toBe(FEATURES.length);
  // Turning these off would lock the household out of its own switches.
  for (const path of ['admin', 'auth', 'device', 'play', 'supervision']) expect(seen.has(path)).toBe(false);
});
