// @vitest-environment node
import { describe, expect, it, vi } from 'vitest';
import express from 'express';
import { createScanPhoneRouter } from './scanPhone.mjs';
import { createApiRouter } from './api.mjs';
import { PhoneScanIngress } from '#apps/hardware/PhoneScanIngress.mjs';

const quiet = { info() {}, warn() {}, error() {}, debug() {} };
const DEVICES = {
  'phone-scanner': { type: 'barcode-scanner', transport: 'phone', owner: 'user_1', routes: ['content', 'nutribot'] },
};

async function serve({ user = null } = {}, fn) {
  const publisher = { publishScan: vi.fn() };
  const router = createScanPhoneRouter({
    householdId: 'home',
    phoneScanIngress: new PhoneScanIngress({ devices: () => DEVICES, publisher, logger: quiet }),
  });
  const app = express();
  app.use((req, _res, next) => { if (user) req.user = user; next(); });
  app.use('/api/v1', createApiRouter({
    safeConfig: {}, routers: { scanPhone: router }, logger: quiet,
  }));
  const server = app.listen(0);
  try {
    const { port } = server.address();
    const url = `http://127.0.0.1:${port}/api/v1/scan/phone`;
    const post = (body) => fetch(url, { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify(body) });
    return await fn({ post, get: () => fetch(url), publisher });
  } finally {
    server.close();
  }
}

const owner = { sub: 'user_1', hid: 'home' };

describe('/api/v1/scan/phone', () => {
  it('accepts a scan from the owner of a phone scanner with 202 and the event id', async () => {
    await serve({ user: owner }, async ({ post, publisher }) => {
      const res = await post({ code: 'go:living-room:plex:594036', scanId: 'b3c1-uuid', route: 'content', format: 'qr_code' });
      expect(res.status).toBe(202);
      expect(await res.json()).toEqual({ ok: true, eventId: 'b3c1-uuid', device: 'phone-scanner' });
      expect(publisher.publishScan).toHaveBeenCalledWith({ device: 'phone-scanner', route: 'content', code: 'go:living-room:plex:594036', eventId: 'b3c1-uuid' });
    });
  });

  it('tells the page which routes the scanner allows', async () => {
    await serve({ user: owner }, async ({ get }) => {
      const res = await get();
      expect(res.status).toBe(200);
      expect(await res.json()).toEqual({ ok: true, device: 'phone-scanner', routes: ['content', 'nutribot'] });
    });
  });

  it('answers 401 with no user, or a user of another household', async () => {
    for (const user of [null, { sub: 'user_1', hid: 'elsewhere' }]) {
      await serve({ user }, async ({ post, get, publisher }) => {
        expect((await post({ code: 'x', scanId: 's' })).status).toBe(401);
        expect((await get()).status).toBe(401);
        expect(publisher.publishScan).not.toHaveBeenCalled();
      });
    }
  });

  it('answers 403 NO_SCANNER_FOR_USER and ROUTE_NOT_ALLOWED, 400 BAD_REQUEST', async () => {
    await serve({ user: { sub: 'user_2', hid: 'home' } }, async ({ post, get }) => {
      const res = await post({ code: 'x', scanId: 's' });
      expect(res.status).toBe(403);
      expect(await res.json()).toMatchObject({ code: 'NO_SCANNER_FOR_USER' });
      expect((await get()).status).toBe(403);
    });
    await serve({ user: owner }, async ({ post, publisher }) => {
      const route = await post({ code: 'x', scanId: 's', route: 'garage' });
      expect(route.status).toBe(403);
      expect(await route.json()).toMatchObject({ code: 'ROUTE_NOT_ALLOWED' });
      const long = await post({ code: 'x'.repeat(513), scanId: 's' });
      expect(long.status).toBe(400);
      expect(await long.json()).toMatchObject({ code: 'BAD_REQUEST' });
      expect((await post({ code: 'a\u0007b', scanId: 's' })).status).toBe(400);
      expect(publisher.publishScan).not.toHaveBeenCalled();
    });
  });
});
