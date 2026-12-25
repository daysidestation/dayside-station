import express from 'express';
import { expect, it } from 'vitest';
import request from '../../../_lib/memory-http/request.mjs';
import { bindNfcDispatch, createDeviceRouter } from '#api/v1/routers/device.mjs';

function routeFixture(fault) {
  const calls = [], logs = [];
  const service = (name, result) => (...args) => {
    calls.push([name, ...args]);
    return fault === 'unavailable' ? { ok: false, reason: 'unavailable' } : result;
  };
  const app = express();
  app.use(express.json(), (req, res, next) => {
    req.householdId = 'h';
    req.socket.encrypted = fault !== 'plain-http';
    req.logger = Object.fromEntries(['error','warn','info','debug'].map(level => [level, (...args) => logs.push(args)]));
    bindNfcDispatch(req, (_, effect) => effect());
    next();
  });
  const otpRegistry = {
    verify: ({ credential, usage, originHouseholdId }) => credential === 'token' && usage === 'tablet-escape'
      && originHouseholdId === 'h' ? {
        kind: 'device', id: fault === 'other-device' ? 'u' : 't', householdId: 'h', credentialId: 't-key',
        grants: [{ effect: 'allow', scope: 'resource', action: fault === 'no-grant' ? 'otp.cards.enroll' : 'tablet.escape.request',
          resource: { type: 'device', id: fault === 'other-resource' ? 'u' : 't' } }],
      } : null,
  };
  app.use('/api/v1/device', createDeviceRouter({ otpRegistry,
    approverUnlocks: fault === 'missing' ? null : { verifyEscape: service('verifyEscape', { ok: true }) },
    tabletEscape: { parentsFor: service('parentsFor', { parents: [] }), ask: service('ask', { requestId: 'r', expiresAt: 123 }),
      take: service('take', { state: 'pending' }), cancel: service('cancel', { ok: true }) },
  }));
  const post = body => {
    const r = request(app).post('/api/v1/device/t/tablet-escape' + (fault === 'query' ? '?x=y' : ''));
    if (fault === 'origin') r.set('Origin', 'https://example.org');
    if (fault !== 'no-header') r.set('X-Dayside-Device', 'fleet:t');
    r.set('Authorization', fault === 'wrong-token' ? 'Bearer wrong' : 'Bearer token');
    return r.send(fault === 'extra-fields' ? { ...body, deviceId: 't' } : body);
  };
  return { post, calls, logs };
}

it.each([['plain-http',403],['wrong-token',401],['other-device',403],['no-grant',403],['other-resource',403],
  ['origin',403],['query',403],['extra-fields',400],['missing',503],['no-header',401]])('rejects %s', async (fault, status) => {
  const { post, calls } = routeFixture(fault);
  expect((await post({ op:'code', code:'012345' })).status).toBe(status);
  expect(calls).toHaveLength(0);
});
it.each([123456, '１２３４５６', '12345', '1234567', null])('rejects invalid code %s', async code => {
  const { post, calls } = routeFixture();
  expect((await post({ op:'code', code })).status).toBe(400);
  expect(calls).toHaveLength(0);
});
it.each([
  ['parents', {}, 'parentsFor', { parents: [] }],
  ['code', { code: '012345' }, 'verifyEscape', { ok: true }],
  ['ask', { approverId: 'p' }, 'ask', { requestId: 'r', expiresAt: 123 }],
  ['take', { requestId: 'r' }, 'take', { state: 'pending' }],
  ['cancel', { requestId: 'r' }, 'cancel', { ok: true }],
])('dispatches %s privately', async (op, input, method, expected) => {
  const { post, calls, logs } = routeFixture();
  const res = await post({ op, ...input });
  expect(res.status).toBe(200);
  expect(res.headers['cache-control']).toContain('no-store');
  expect(res.body).toEqual(expected);
  expect(calls).toEqual([[method, 'h', { deviceId: 't', ...input }]]);
  expect(JSON.stringify(logs)).not.toContain('012345');
});

it('fails closed when the code verifier is unavailable', async () => {
  const { post } = routeFixture('unavailable');
  expect((await post({ op: 'code', code: '012345' })).status).toBe(503);
});
