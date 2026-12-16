import { describe, it, expect, vi } from 'vitest';
import express from 'express';
import request from 'supertest';
import { createHomeAssistantRouter } from './homeAssistantRouter.mjs';
import { createHomeAssistantAdminRouter } from './adminRouter.mjs';

const TOKEN = 'tok-1';
const PAIRING = { id: 'p1', label: 'HA' };

/** Both routers at one prefix, HA router first: the order bridgeRouter.mjs mounts them in. */
function app() {
  const store = {
    verify: vi.fn(async token => (token === TOKEN ? PAIRING : null)), touch: vi.fn(async () => {}),
    redeem: vi.fn(), list: vi.fn(async () => []), createCode: vi.fn(), revoke: vi.fn(async () => false),
  };
  const pairingsFor = () => store;
  const hub = { attach: vi.fn(), send: vi.fn(), isConnected: vi.fn(() => false), disconnect: vi.fn() };
  const bridge = { manifest: vi.fn(async () => ({ entities: [] })), state: vi.fn(), fireTrigger: vi.fn() };
  const exposure = {
    load: vi.fn(async () => ({ gates: [], triggers: [] })),
    save: vi.fn(async () => { throw Object.assign(new Error('bad'), { name: 'ValidationError', code: 'INVALID_EXPOSURE' }); }),
  };
  const a = express();
  a.use(express.json());
  a.use((req, _res, next) => {
    req.householdId = 'home';
    if (req.get('x-test-admin')) req.user = { sub: 'user_4', roles: ['admin'] };
    next();
  });
  const prefix = '/api/v1/home-assistant';
  a.use(prefix, createHomeAssistantRouter({ bridge, pairingsFor, hub, now: () => 1 }));
  a.use(prefix, createHomeAssistantAdminRouter({
    exposure, pairingsFor, hub, bridge, gates: { getCurrentGates: vi.fn(async () => ({ definitions: [] })) },
    listTriggers: () => [], listSubjects: () => [], now: () => 1,
  }));
  return { a, exposure, bridge };
}

describe('HA and admin routers on one mount', () => {
  it('a valid HA token without a session does not reach admin', async () => {
    const { a, exposure } = app();
    const r = await request(a).get('/api/v1/home-assistant/admin/exposure').set('Authorization', `Bearer ${TOKEN}`).expect(401);
    expect(r.body.code).toBe('ADMIN_REQUIRED');
    expect(exposure.load).not.toHaveBeenCalled();
  });

  it('an admin session without a token does not reach the HA routes', async () => {
    const { a, bridge } = app();
    const r = await request(a).get('/api/v1/home-assistant/manifest').set('x-test-admin', '1').expect(401);
    expect(r.body.code).toBe('HA_TOKEN_INVALID');
    expect(bridge.manifest).not.toHaveBeenCalled();
  });

  it('admin errors are answered by the admin router, in its own shape', async () => {
    const { a } = app();
    const r = await request(a).put('/api/v1/home-assistant/admin/exposure').set('x-test-admin', '1').send({}).expect(400);
    expect(r.body).toEqual({ error: 'bad', code: 'INVALID_EXPOSURE' });
  });
});
