import express from 'express';
import request from 'supertest';
import { expect, it, vi } from 'vitest';
import { createFoundationActionCatalog } from '#apps/auth/ActionCatalog.mjs';
import { roomAccess } from '#api/middleware/screenIdentityResolver.mjs';
import { captureExpressAssembly } from '#composition/access/httpSurfaceCapture.mjs';
import * as sharedScreenPolicy from '#apps/auth/sharedScreen.mjs';

it('restricts emulator effects to a current station with explicit app and effect grants', async () => {
  const runtime = { catalog: createFoundationActionCatalog(), routes: { enabledFor: () => true } };
  const station = { kind: 'device', id: 'display', householdId: 'home', grants: [
    { action: 'room.view', scope: 'resource', resource: { type: 'app', id: 'emulator' } },
    { action: 'emulator.effect.write', scope: 'resource', resource: { type: 'effect', id: 'flash' } },
  ] };
  const verifyStation = vi.fn(async () => station);
  const effect = vi.fn();
  const stationOrigin = 'https://display.test';
  const { result } = await captureExpressAssembly({
    Router: express.Router, catalog: runtime.catalog, policyRuntime: () => ({ runtime, primary: 'home', enforce: true }),
    assemble() {
      const app = express();
      app.set('trust proxy', 'loopback');
      app.use((req, _res, next) => { req.householdId = 'home'; next(); });
      app.use('/api/v1', roomAccess({ sharedScreen: sharedScreenPolicy,
        scopedAuth: runtime, installationHousehold: 'home', registry: { verifyStation },
      }));
      app.post('/api/v1/emulator/effects/:effectId', (req, res) => {
        effect(req.screen.id, req.params.effectId);
        res.sendStatus(204);
      });
      return app;
    },
  });
  const call = id => request(result).post('/api/v1/emulator/effects/' + id)
    .set('Host', 'display.test').set('X-Forwarded-Proto', 'https')
    .set('Cookie', '__Host-dayside_station=test').set('Origin', stationOrigin);
  await call('flash').expect(204);
  await call('other').expect(403);
  await call('flash').set('Origin', 'https://other.test').expect(403);
  verifyStation.mockResolvedValueOnce(station).mockResolvedValueOnce(null);
  await call('flash').expect(403);
  station.grants.pop();
  await call('flash').expect(403);
  expect(effect.mock.calls).toEqual([['display', 'flash']]);
});
