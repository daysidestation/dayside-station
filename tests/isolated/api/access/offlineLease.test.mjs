import express from 'express';
import request from 'supertest';
import { describe, expect, it } from 'vitest';
import { OFFLINE_LEASE_DEFAULT_DAYS, offlineLeaseMs, phoneOfflineBinding } from '#api/v1/routers/device.mjs';

const DAY = 24 * 60 * 60 * 1000;

describe('offline lease length', () => {
  it('is 30 days when the household sets nothing', () => {
    expect(OFFLINE_LEASE_DEFAULT_DAYS).toBe(30);
    expect(offlineLeaseMs(undefined)).toBe(30 * DAY);
  });

  it('follows the household setting, down to an hour and up to a year', () => {
    expect(offlineLeaseMs(7)).toBe(7 * DAY);
    expect(offlineLeaseMs(0.5)).toBe(12 * 60 * 60 * 1000);
    expect(offlineLeaseMs(365)).toBe(365 * DAY);
  });

  it('falls back to the default for a value that is not a usable number', () => {
    for (const bad of [0, -3, 366, NaN, Infinity, '7', null, true, {}]) {
      expect(offlineLeaseMs(bad)).toBe(30 * DAY);
    }
  });
});

describe('POST offline-binding', () => {
  const phone = {
    kind: 'device', id: 'phone', credentialId: 'phone', bindingRevision: 1,
    owner: { householdId: 'home', personId: 'owner', accountId: 'owner' },
  };
  const registry = { verify: async ({ credential }) => (credential === 'good' ? phone : null) };
  const serve = options => {
    const app = express().set('trust proxy', true);
    app.post('/:deviceId', (req, res, next) => { req.householdId = 'home'; next(); }, phoneOfflineBinding(registry, options));
    return () => request(app).post('/phone').set('X-Forwarded-Proto', 'https').set('Authorization', 'Bearer good');
  };
  const days = body => (body.until - Date.now()) / DAY;

  it('leases 30 days with no setting', async () => {
    const { body } = await serve()().expect(200);
    expect(days(body)).toBeGreaterThan(29.99);
    expect(days(body)).toBeLessThanOrEqual(30);
  });

  it('asks for that phone\'s setting on every request, so a change needs no restart', async () => {
    let setting = 7;
    const asked = [];
    const post = serve({ leaseDays: id => { asked.push(id); return setting; } });
    expect(Math.round(days((await post().expect(200)).body))).toBe(7);
    setting = 90;
    expect(Math.round(days((await post().expect(200)).body))).toBe(90);
    expect(asked).toEqual(['phone', 'phone']);
  });

  it('still refuses a phone whose credential is not accepted', async () => {
    const app = express().set('trust proxy', true);
    app.post('/:deviceId', (req, res, next) => { req.householdId = 'home'; next(); }, phoneOfflineBinding(registry, { leaseDays: () => 90 }));
    await request(app).post('/phone').set('X-Forwarded-Proto', 'https').set('Authorization', 'Bearer bad').expect(401);
  });
});
