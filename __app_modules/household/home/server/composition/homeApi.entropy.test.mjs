import express from 'express';
import request from 'supertest';
import { expect, it, vi } from 'vitest';
import { createHomeAutomationApiRouter } from './homeApi.mjs';

const emptyReport = { items: [], summary: { green: 0, yellow: 0, red: 0 } };

it('reads only the signed-in member’s storage and returns no data for missing or unrelated identities', async () => {
  const getReport = vi.fn(async () => ({ items: [] }));
  const app = express();
  let identity;
  app.use((req, res, next) => {
    req.householdId = 'house';
    req.authIdentity = identity;
    next();
  });
  const router = createHomeAutomationApiRouter({
    householdId: 'house', adapters: {}, entropyService: { getReport },
    configService: { getHeadOfHousehold: () => 'head' },
  });
  for (const prefix of ['/home', '/home-automation']) {
    app.use(prefix, router);
    const path = prefix + '/entropy';
    identity = undefined;
    await request(app).get(path).expect('X-Entropy-Source', 'unavailable').expect(200, emptyReport);
    identity = { actor: { kind: 'account' }, householdId: 'house', membership: { storageKey: 'personal' } };
    await request(app).get(path + '?username=head').expect('Cache-Control', /private/).expect('X-Entropy-Source', 'personal').expect(200);
    identity.actor.kind = 'device';
    await request(app).head(path).expect('X-Entropy-Source', 'unavailable').expect(200);
    identity.actor.kind = 'account';
    identity.householdId = 'different';
    await request(app).get(path).expect('X-Entropy-Source', 'unavailable').expect(200, emptyReport);
  }
  expect(getReport.mock.calls).toEqual([['personal'], ['personal']]);
});

it('uses a verified legacy subject only outside isolated sessions and shared screens', async () => {
  const getReport = vi.fn(async () => ({ items: [] }));
  const app = express();
  const context = { user: { sub: 'legacy' } };
  app.use((req, res, next) => {
    Object.assign(req, context);
    next();
  });
  app.use(createHomeAutomationApiRouter({
    householdId: 'house', adapters: {}, entropyService: { getReport },
  }));
  await request(app).get('/entropy').expect('X-Entropy-Source', 'personal').expect(200);
  context.householdBinding = { isolated: true };
  await request(app).get('/entropy').expect('X-Entropy-Source', 'unavailable').expect(200, emptyReport);
  context.householdBinding = { isolated: false };
  context.screen = { id: 'wall' };
  await request(app).get('/entropy').expect('X-Entropy-Source', 'unavailable').expect(200, emptyReport);
  expect(getReport.mock.calls).toEqual([['legacy']]);
});
