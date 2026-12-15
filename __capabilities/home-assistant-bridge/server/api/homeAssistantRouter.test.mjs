import { describe, it, expect, vi } from 'vitest';
import express from 'express';
import request from 'supertest';
import { createHomeAssistantRouter } from './homeAssistantRouter.mjs';

const TOKEN = 'tok-1';
const PAIRING = { id: 'p1', label: 'Home Assistant', createdAt: 1, lastSeenAt: null };

function named(name, message, extra = {}) {
  return Object.assign(new Error(message), { name, ...extra });
}

function emptyStore() {
  return { verify: vi.fn(async () => null), touch: vi.fn(async () => {}), redeem: vi.fn(async () => { throw named('AuthorizationError', 'Pairing code is not valid', { code: 'PAIRING_CODE_INVALID' }); }) };
}

function make({ bridge = {}, pairings = {}, hub = {}, clock = { t: 1_000_000 }, logger = undefined } = {}) {
  const stores = {
    home: {
      verify: vi.fn(async token => (token === TOKEN ? PAIRING : null)),
      touch: vi.fn(async () => {}),
      redeem: vi.fn(async ({ code }) => {
        if (code !== 'GOOD') throw named('AuthorizationError', 'Pairing code is not valid', { code: 'PAIRING_CODE_INVALID' });
        return { token: TOKEN, pairingId: 'p1' };
      }),
      ...pairings,
    },
  };
  const deps = {
    bridge: {
      manifest: vi.fn(async hid => ({ hid, gates: [], triggers: [] })),
      state: vi.fn(async hid => ({ hid, gates: {} })),
      fireTrigger: vi.fn(async () => ({ accepted: true })),
      ...bridge,
    },
    pairingsFor: vi.fn(hid => stores[hid] ?? (stores[hid] = emptyStore())),
    hub: {
      attach: vi.fn((res) => { res.status(200).end(); return () => {}; }),
      ...hub,
    },
    now: () => clock.t,
    ...(logger ? { logger } : {}),
  };
  const app = express();
  app.use(express.json());
  app.use((req, _res, next) => { req.householdId = req.get('x-test-hid') ?? 'home'; next(); });
  app.use(createHomeAssistantRouter(deps));
  deps.pairings = stores.home;
  return { app, deps, clock, stores };
}
const auth = { Authorization: `Bearer ${TOKEN}` };

describe('HA router: bearer auth', () => {
  it('answers 401 HA_TOKEN_INVALID without a token, and with a token verify refuses', async () => {
    const { app, deps } = make();
    const none = await request(app).get('/manifest').expect(401);
    expect(none.body).toEqual({ error: expect.any(String), code: 'HA_TOKEN_INVALID' });
    const bad = await request(app).get('/state').set('Authorization', 'Bearer nope').expect(401);
    expect(bad.body.code).toBe('HA_TOKEN_INVALID');
    expect(deps.bridge.manifest).not.toHaveBeenCalled();
    expect(deps.bridge.state).not.toHaveBeenCalled();
  });

  it('verifies a token only against the request household\'s pairings', async () => {
    const { app, deps, stores } = make();
    const r = await request(app).get('/manifest').set(auth).set('x-test-hid', 'home2').expect(401);
    expect(r.body.code).toBe('HA_TOKEN_INVALID');
    expect(deps.pairingsFor).toHaveBeenCalledWith('home2');
    expect(stores.home.verify).not.toHaveBeenCalled();
    expect(deps.bridge.manifest).not.toHaveBeenCalled();
  });

  it('touches the pairing at most once a minute', async () => {
    const { app, deps, clock } = make();
    await request(app).get('/manifest').set(auth).expect(200);
    await request(app).get('/manifest').set(auth).expect(200);
    expect(deps.pairings.touch).toHaveBeenCalledTimes(1);
    expect(deps.pairings.touch).toHaveBeenCalledWith('p1', 1_000_000);
    clock.t += 60_000;
    await request(app).get('/state').set(auth).expect(200);
    expect(deps.pairings.touch).toHaveBeenCalledTimes(2);
  });

  it('still answers when touch fails', async () => {
    const { app } = make({ pairings: { touch: vi.fn(async () => { throw new Error('disk'); }) } });
    await request(app).get('/manifest').set(auth).expect(200);
  });
});

describe('HA router: reads', () => {
  it('returns the bridge manifest and state for the household', async () => {
    const { app, deps } = make();
    const m = await request(app).get('/manifest').set(auth).expect(200);
    expect(m.body).toEqual({ hid: 'home', gates: [], triggers: [] });
    const s = await request(app).get('/state').set(auth).expect(200);
    expect(s.body).toEqual({ hid: 'home', gates: {} });
    expect(deps.bridge.manifest).toHaveBeenCalledWith('home');
    expect(deps.bridge.state).toHaveBeenCalledWith('home');
  });

  it('answers an unavailable state-gates policy as an expected 503, logged without a stack', async () => {
    const unavailable = named('StateGatesApplicationError', 'State Gates policy is unavailable', { code: 'POLICY_UNAVAILABLE', status: 503 });
    const logger = { warn: vi.fn(), error: vi.fn() };
    const { app } = make({ logger, bridge: { state: vi.fn(async () => { throw unavailable; }), manifest: vi.fn(async () => { throw unavailable; }) } });
    for (const route of ['/state', '/manifest']) {
      const r = await request(app).get(route).set(auth).expect(503);
      expect(r.body).toEqual({ error: 'State Gates policy is unavailable', code: 'POLICY_UNAVAILABLE' });
    }
    expect(logger.warn).toHaveBeenCalledWith('home-assistant.state-gates.unavailable', { householdId: 'home', path: '/state', code: 'POLICY_UNAVAILABLE' });
    expect(logger.warn.mock.calls[0][1]).not.toHaveProperty('stack');
  });

  it('attaches the stream with the household, pairing and Last-Event-ID', async () => {
    const { app, deps } = make();
    await request(app).get('/stream').set(auth).set('Last-Event-ID', 'E.4').expect(200);
    expect(deps.hub.attach).toHaveBeenCalledWith(expect.anything(), { hid: 'home', pairingId: 'p1', lastEventId: 'E.4' });
  });
});

describe('HA router: presses', () => {
  it('passes the uniqueId through and answers 202', async () => {
    const { app, deps } = make();
    const r = await request(app).post('/triggers/trigger__livingroom__nfc__04a1').set(auth).expect(202);
    expect(r.body).toEqual({ accepted: true });
    expect(deps.bridge.fireTrigger).toHaveBeenCalledWith('home', 'trigger__livingroom__nfc__04a1');
  });

  it('answers 429 with Retry-After in whole seconds when the bridge rate-limits', async () => {
    const limited = named('RateLimitError', 'Trigger was pressed less than 2 s ago', { code: 'TRIGGER_RATE_LIMITED', retryAfterMs: 1_200 });
    const { app } = make({ bridge: { fireTrigger: vi.fn(async () => { throw limited; }) } });
    const r = await request(app).post('/triggers/x').set(auth).expect(429);
    expect(r.headers['retry-after']).toBe('2');
    expect(r.body).toEqual({ error: limited.message, code: 'TRIGGER_RATE_LIMITED' });
  });

  it('passes 404 and 403 from the bridge through', async () => {
    const notExposed = named('NotFoundError', 'Trigger is not exposed', { code: 'TRIGGER_NOT_EXPOSED' });
    const notInbound = named('AuthorizationError', 'Trigger does not accept presses', { code: 'TRIGGER_NOT_INBOUND' });
    const fire = vi.fn().mockRejectedValueOnce(notExposed).mockRejectedValueOnce(notInbound);
    const { app } = make({ bridge: { fireTrigger: fire } });
    expect((await request(app).post('/triggers/x').set(auth).expect(404)).body.code).toBe('TRIGGER_NOT_EXPOSED');
    expect((await request(app).post('/triggers/x').set(auth).expect(403)).body.code).toBe('TRIGGER_NOT_INBOUND');
  });

  it('refuses a press without a token', async () => {
    const { app, deps } = make();
    await request(app).post('/triggers/x').expect(401);
    expect(deps.bridge.fireTrigger).not.toHaveBeenCalled();
  });
});

describe('HA router: pairing', () => {
  it('redeems a code for a token without a bearer', async () => {
    const { app, deps } = make();
    const r = await request(app).post('/pair').send({ code: 'GOOD', label: 'Home Assistant' }).expect(200);
    expect(r.body).toEqual({ token: TOKEN, pairingId: 'p1' });
    expect(deps.pairings.redeem).toHaveBeenCalledWith({ code: 'GOOD', label: 'Home Assistant', now: 1_000_000 });
  });

  it('redeems into the request household\'s pairings', async () => {
    const { app, stores } = make();
    await request(app).post('/pair').set('x-test-hid', 'home2').send({ code: 'GOOD', label: 'x' }).expect(401);
    expect(stores.home2.redeem).toHaveBeenCalledTimes(1);
    expect(stores.home.redeem).not.toHaveBeenCalled();
  });

  it('answers 401 on a bad code', async () => {
    const { app } = make();
    const r = await request(app).post('/pair').send({ code: 'BAD', label: 'x' }).expect(401);
    expect(r.body.code).toBe('PAIRING_CODE_INVALID');
  });

  it('answers 429 to a sixth attempt within a minute, and lets attempts through again after', async () => {
    const { app, deps, clock } = make();
    for (let i = 0; i < 5; i += 1) await request(app).post('/pair').send({ code: 'BAD', label: 'x' }).expect(401);
    const r = await request(app).post('/pair').send({ code: 'GOOD', label: 'x' }).expect(429);
    expect(r.body.code).toBe('PAIRING_RATE_LIMITED');
    expect(Number(r.headers['retry-after'])).toBeGreaterThan(0);
    expect(deps.pairings.redeem).toHaveBeenCalledTimes(5);
    clock.t += 60_000;
    await request(app).post('/pair').send({ code: 'GOOD', label: 'x' }).expect(200);
  });
});

describe('HA router: hardening', () => {
  it('refuses /stream without a token or with a bad one, and attaches nothing', async () => {
    const { app, deps } = make();
    expect((await request(app).get('/stream').expect(401)).body.code).toBe('HA_TOKEN_INVALID');
    await request(app).get('/stream').set('Authorization', 'Bearer nope').expect(401);
    expect(deps.hub.attach).not.toHaveBeenCalled();
  });

  // The scheme match is case-insensitive (RFC 7235); the token is one run of non-space characters.
  it('reads only a well-formed Bearer header, in any case', async () => {
    const { app } = make();
    for (const header of ['Bearer', 'Bearer ', 'Basic xyz', `Basic ${TOKEN}`, `Bearer ${TOKEN} extra`]) {
      expect((await request(app).get('/manifest').set('Authorization', header).expect(401)).body.code).toBe('HA_TOKEN_INVALID');
    }
    await request(app).get('/manifest').set('Authorization', `bearer ${TOKEN}`).expect(200);
  });

  it('answers HEAD /stream with 200 and attaches nothing, still behind the token', async () => {
    const { app, deps } = make();
    await request(app).head('/stream').set(auth).expect(200);
    await request(app).head('/stream').expect(401);
    expect(deps.hub.attach).not.toHaveBeenCalled();
  });

  it('fails closed with 400 HOUSEHOLD_REQUIRED when no household is resolved', async () => {
    const { app, deps } = make();
    expect((await request(app).get('/manifest').set(auth).set('x-test-hid', '').expect(400)).body.code).toBe('HOUSEHOLD_REQUIRED');
    expect((await request(app).post('/pair').set('x-test-hid', '').send({ code: 'GOOD' }).expect(400)).body.code).toBe('HOUSEHOLD_REQUIRED');
    expect(deps.pairingsFor).not.toHaveBeenCalled();
  });

  it('passes the label to redeem only when it is non-empty text', async () => {
    const { app, deps } = make();
    await request(app).post('/pair').send({ code: 'GOOD', label: '' }).expect(200);
    await request(app).post('/pair').send({ code: 'GOOD', label: { x: 1 } }).expect(200);
    await request(app).post('/pair').send({ code: 'GOOD', label: 'Lake house HA' }).expect(200);
    expect(deps.pairings.redeem.mock.calls.map(([arg]) => arg.label)).toEqual([undefined, undefined, 'Lake house HA']);
  });

  it('answers 400 to a ValidationError from the bridge', async () => {
    const bad = named('ValidationError', 'gates[0].name is required', { code: 'INVALID_EXPOSURE' });
    const { app } = make({ bridge: { manifest: vi.fn(async () => { throw bad; }) } });
    expect((await request(app).get('/manifest').set(auth).expect(400)).body).toEqual({ error: bad.message, code: 'INVALID_EXPOSURE' });
  });
});
