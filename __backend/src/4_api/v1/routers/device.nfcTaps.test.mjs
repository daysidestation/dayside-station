import express from 'express';
import request from 'supertest';
import { describe, expect, it, vi } from 'vitest';
import { createDeviceRouter } from './device.mjs';
import { PhoneInboxService } from '#apps/devices/services/PhoneInboxService.mjs';
import { NodeApplicationScheduler } from '#adapters/scheduling/NodeApplicationScheduler.mjs';

function setup({ answer = { ok: true, status: 'triggered', label: 'TV: ambience', response: { attention: 'heads-up', title: 'TV: ambience' } }, allowNoToken = true, wired = true } = {}) {
  const phoneInbox = new PhoneInboxService({ scheduler: new NodeApplicationScheduler(), logger: {} });
  phoneInbox.connect({
    serves: (id) => id === 'phone', publish: () => {},
    authorize: (id, token) => (id === 'phone' && token === 't' ? true : 'wrong_token'),
    allowUnauthenticated: () => allowNoToken,
  });
  const phoneNfcTaps = { handleTap: vi.fn().mockResolvedValue(answer) };
  const app = express();
  app.use(express.json());
  app.use('/api/v1/device', createDeviceRouter({ phoneInbox, phoneNfcTaps: wired ? phoneNfcTaps : null }));
  return { app, phoneNfcTaps };
}

const TAP = { tapId: 'b5e0c1f2-0000-4000-8000-000000000001', uid: '04:A1:B2:C3:D4:E5:F6', at: '2026-12-07T18:30:01-08:00', lockState: 'unlocked', proof: null };
const post = (app, body = TAP, token = 't') => {
  const r = request(app).post('/api/v1/device/phone/nfc/taps').send(body);
  return token ? r.set('Authorization', `Bearer ${token}`) : r;
};

describe('POST /device/:id/nfc/taps', () => {
  it('hands the tap to the ingress as this device and answers its result', async () => {
    const { app, phoneNfcTaps } = setup();
    const res = await post(app);
    expect(res.status).toBe(200);
    expect(res.body).toEqual({ ok: true, status: 'triggered', label: 'TV: ambience', response: { attention: 'heads-up', title: 'TV: ambience' } });
    expect(phoneNfcTaps.handleTap).toHaveBeenCalledWith({ deviceId: 'phone', uid: TAP.uid, tapId: TAP.tapId, lockState: 'unlocked', proof: null });
  });

  it('never passes a user the body names: the ingress takes the device owner', async () => {
    const { app, phoneNfcTaps } = setup();
    await post(app, { ...TAP, userId: 'user_3', actor: { userId: 'user_3' } });
    const arg = phoneNfcTaps.handleTap.mock.calls[0][0];
    expect(arg).not.toHaveProperty('userId');
    expect(arg).not.toHaveProperty('actor');
  });

  it('a wrong token is 401 and nothing is handled', async () => {
    const { app, phoneNfcTaps } = setup();
    const res = await post(app, TAP, 'nope');
    expect(res.status).toBe(401);
    expect(res.body.details).toEqual(['wrong_token']);
    expect(phoneNfcTaps.handleTap).not.toHaveBeenCalled();
  });

  it('no token is 401 even where the inbox lets a tokenless poll in', async () => {
    const { app, phoneNfcTaps } = setup({ allowNoToken: true });
    const res = await post(app, TAP, null);
    expect(res.status).toBe(401);
    expect(phoneNfcTaps.handleTap).not.toHaveBeenCalled();
  });

  it('a device the inbox does not serve is 404', async () => {
    const { app } = setup();
    expect((await request(app).post('/api/v1/device/livingroom-tv/nfc/taps').set('Authorization', 'Bearer t').send(TAP)).status).toBe(404);
  });

  it('CONFIRMATION_REQUIRED is 428 with the challenge', async () => {
    const challenge = { id: 'c-1', nonce: 'n', expiresAt: '2026-12-07T18:32:01.000Z' };
    const { app } = setup({ answer: { ok: false, status: 'CONFIRMATION_REQUIRED', code: 'CONFIRMATION_REQUIRED', challenge } });
    const res = await post(app);
    expect(res.status).toBe(428);
    expect(res.body).toMatchObject({ ok: false, code: 'CONFIRMATION_REQUIRED', challenge });
  });

  it('a refused proof is 401 with device trust\'s code', async () => {
    const { app } = setup({ answer: { ok: false, status: 'PROOF_REFUSED', code: 'NONCE_USED' } });
    const res = await post(app, { ...TAP, proof: { keyId: 'bio-1', nonceId: 'c-1', signedAt: 'x', signature: 'y' } });
    expect(res.status).toBe(401);
    expect(res.body.code).toBe('NONCE_USED');
  });

  it('a malformed tap is 400', async () => {
    const { app } = setup({ answer: { ok: false, status: 'BAD_REQUEST', code: 'BAD_REQUEST', message: 'uid must be the tag id' } });
    const res = await post(app, { ...TAP, uid: '' });
    expect(res.status).toBe(400);
  });

  it('a refusal the phone shows (not now, unknown) is 200', async () => {
    const { app } = setup({ answer: { ok: false, status: 'CONDITION_NOT_MET', response: { title: 'not now' } } });
    expect((await post(app)).status).toBe(200);
  });

  it('is 503 before the ingress is wired', async () => {
    const { app } = setup({ wired: false });
    expect((await post(app)).status).toBe(503);
  });
});

describe('POST /device/:id/nfc/admin selector', () => {
  it('dispatches map and remove only after phone authentication', async () => {
    const phoneNfcAdmin = { handle: vi.fn(async ({ op }) => ({ ok: true, status: op === 'map' ? 'mapped' : 'removed' })) };
    const phoneInbox = { serves: () => true, authorize: (_id, token) => ({ ok: token === 'Bearer t' }) };
    const app = express().use(express.json()).use('/api/v1/device', createDeviceRouter({ phoneInbox, phoneNfcAdmin }));
    const send = (op, token = 't') => request(app).post('/api/v1/device/phone/nfc/admin')
      .set('Authorization', `Bearer ${token}`).send({ op, userId: 'forged' });
    await send('map', 'wrong').expect(401);
    await send('constructor').expect(400);
    await send('unknown').expect(400);
    expect(phoneNfcAdmin.handle).not.toHaveBeenCalled();
    await send('read').expect(200);
    await send('map').expect(200, { ok: true, status: 'mapped' });
    await send('remove').expect(200, { ok: true, status: 'removed' });
    expect(phoneNfcAdmin.handle.mock.calls.map(([input]) => input.op)).toEqual(['read','map', 'remove']);
    expect(phoneNfcAdmin.handle.mock.calls[0][0]).not.toHaveProperty('userId');
  });
});
