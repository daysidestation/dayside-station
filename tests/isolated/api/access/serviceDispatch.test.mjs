import express from 'express';
import request from 'supertest';
import { expect, it, vi } from 'vitest';
import { AccessService } from '#apps/auth/AccessService.mjs';
import { createFoundationActionCatalog } from '#apps/auth/ActionCatalog.mjs';
import { createPrewarmRouter } from '#api/v1/routers/prewarm.mjs';
import { createClientLogRouter } from '#api/v1/routers/clientLog.mjs';
import { captureExpressAssembly } from '#composition/access/httpSurfaceCapture.mjs';
import { createHomebotRouter } from '../../../../__app_modules/household/homebot/server/api/homebot.mjs';
import { createFitnessRouter } from '../../../../__app_modules/wellness/fitness/server/api/fitness.mjs';
import { FitnessWebhookService } from '../../../../__app_modules/wellness/fitness/server/application/services/FitnessWebhookService.mjs';
import { StravaWebhookAdapter } from '../../../../__app_modules/wellness/fitness/server/adapters/strava/StravaWebhookAdapter.mjs';

async function fixture() {
  const catalog = createFoundationActionCatalog();
  const actor = { kind: 'service', id: 'agent' };
  const grants = [['client-log.write', 'log-sink', 'home'], ['homebot.read', 'bot', 'homebot']].map(([action, type, id]) =>
    ({ action, id: action, effect: 'allow', scope: 'resource', grantee: actor, resource: { type, id } }));
  const runtime = { catalog, routes: { enabledFor: () => true }, accessService: new AccessService({
    catalog, clock: Date.now, memberships: {}, policies: { read: () => ({ revision: 1, grants }) },
  }) };
  const logger = { info: vi.fn(), warn: vi.fn() };
  const ingest = vi.fn();
  const redeem = vi.fn().mockReturnValueOnce('urn:media');
  const adapter = new StravaWebhookAdapter({ verifyToken: 'challenge-secret', logger });
  const fitnessWebhookService = new FitnessWebhookService({ householdId: 'home', providerWebhookAdapters: { strava: adapter }, logger });
  const { result: app } = await captureExpressAssembly({
    Router: express.Router, catalog, policyRuntime: () => ({ runtime, primary: 'home', enforce: true }),
    assemble() {
      const app = express();
      app.use(express.json(), (req, res, next) => {
        req.householdId = req.get('test-household') || 'home';
        req.verifyWorkload = async () => req.get('authorization') === 'Bearer live'
          ? { ...actor, householdId: 'home', credentialId: 'key', version: 1, grants } : null;
        next();
      });
      app.use('/api/v1/prewarm', createPrewarmRouter({ prewarmService: { redeem } }));
      app.use('/api/v1/client-log', createClientLogRouter({ ingest, logger, checkDeviceToken: (id, token) => id === 'den' && (token === 'lost' ? 'device_lost' : token === 'own' || 'wrong_token') }));
      app.use('/api/v1/homebot', createHomebotRouter({ logger }));
      app.use('/api/v1/fitness', createFitnessRouter({ fitnessWebhookService, logger }));
      return app;
    },
  });
  return { app, logger, ingest, redeem };
}

it('retains one-use media redemption without consuming on HEAD or wrong household', async () => {
  const { app, redeem } = await fixture();
  const path = '/api/v1/prewarm/unique';
  await request(app).head(path).expect(405);
  await request(app).get(path).set('test-household', 'east').expect(403);
  expect(redeem).not.toHaveBeenCalled();
  await request(app).get(path).expect('Cache-Control', 'private, no-store').expect(200, { url: 'urn:media' });
  await request(app).get(path).expect(404);
});

it('checks typed primary service grants for client logs and bot health', async () => {
  const { app, ingest } = await fixture();
  const send = token => request(app).post('/api/v1/client-log').set('authorization', 'Bearer ' + token)
    .send({ events: [{ event: 'test' }] });
  await send('revoked').expect(403);
  await send('live').expect(202);
  await send('live').set('test-household', 'east').expect(403);
  expect(ingest).toHaveBeenCalledTimes(1);
  await request(app).get('/api/v1/homebot/health').expect(403);
  await request(app).get('/api/v1/homebot/health').set('authorization', 'Bearer live').expect(200);
});

it('takes logs from a household device that shows its own token', async () => {
  const { app, ingest } = await fixture();
  const send = (token, device = 'fleet:den') => request(app).post('/api/v1/client-log').set('X-Dayside-Device', device)
    .set('authorization', 'Bearer ' + token).send({ events: [{ event: 'test' }] });
  await send('own').expect(202);
  expect(ingest.mock.calls[0][0].events[0].context.device).toBe('fleet:den');
  await send('guess').expect(401);
  await send('own', 'fleet:hall').expect(401);
  await send('lost').expect(403, { code: 'device_lost' });
  // Not a device's token: a service's key, or a name without the fleet mark.
  await send('dlsc1~own').expect(403);
  await send('own', 'den').expect(403);
  await send('own').set('test-household', 'east').expect(403);
  await request(app).post('/api/v1/client-log').set('X-Dayside-Device', 'fleet:den').send({ events: [{ event: 'test' }] }).expect(403);
  expect(ingest).toHaveBeenCalledTimes(1);
});

it('checks challenge secret without logging it and blocks events missing the installed dispatcher', async () => {
  const { app, logger } = await fixture();
  const path = '/api/v1/fitness/provider/webhook';
  const query = { 'hub.mode': 'subscribe', 'hub.challenge': 'echo' };
  await request(app).get(path).query(query).expect(403);
  await request(app).get(path).query({ ...query, 'hub.verify_token': 'challenge-secret' }).expect(200, { 'hub.challenge': 'echo' });
  expect(JSON.stringify(logger.info.mock.calls)).not.toContain('challenge-secret');
  expect(new StravaWebhookAdapter({ logger }).handleChallenge(query).ok).toBe(false);
  await request(app).post(path).send({}).expect(503);
});
