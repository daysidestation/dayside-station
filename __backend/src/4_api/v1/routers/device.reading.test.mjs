import express from 'express';
import request from 'supertest';
import { describe, expect, it, vi } from 'vitest';
import { createDeviceRouter } from './device.mjs';

function appWith(sessionService, deviceHeader) {
  const app = express();
  app.use(express.json());
  if (deviceHeader) app.use((req, _res, next) => { req.deviceId = deviceHeader; req.deviceIdSource = 'header'; next(); });
  app.use('/api/v1/device', createDeviceRouter({ sessionService }));
  return app;
}

const service = (result = { ok: true, commandId: 'c1' }) => ({ configured: () => true, reading: vi.fn().mockResolvedValue(result), input: vi.fn().mockResolvedValue(result) });
const post = (app, body, id = 'tv') => request(app).post(`/api/v1/device/${id}/reading`).send(body);

describe('POST /device/:id/reading (a command for the document on a screen)', () => {
  it('routes a page turn to reading() with the caller as origin', async () => {
    const s = service();
    const res = await post(appWith(s, 'fleet:phone'), { action: 'turn', to: 'next', commandId: 'c1', origin: { kind: 'device', name: 'Phone' } }, 'office-tv');
    expect(res.status).toBe(200);
    expect(res.body).toEqual({ ok: true, commandId: 'c1' });
    expect(s.reading).toHaveBeenCalledWith('office-tv', {
      action: 'turn', to: 'next', commandId: 'c1', origin: { kind: 'device', id: 'fleet:phone', name: 'Phone' },
    });
  });

  it.each([
    [{ action: 'turn', to: 'prev' }], [{ action: 'goTo', page: 12 }], [{ action: 'zoom', to: 'reset' }], [{ action: 'fit', to: 'width' }],
    [{ action: 'pan', direction: 'down' }], [{ action: 'view', page: 48, zoom: 2.35, x: 0.25, y: 0.6 }], [{ action: 'layout', to: 'double' }], [{ action: 'close' }],
  ])('accepts %j and sends only the command fields', async (command) => {
    const s = service();
    const res = await post(appWith(s), { ...command, commandId: 'c1', stray: 'x' });
    expect(res.status).toBe(200);
    expect(s.reading).toHaveBeenCalledWith('tv', { ...command, commandId: 'c1', origin: undefined });
  });

  it('refuses a missing commandId', async () => {
    const s = service();
    const res = await post(appWith(s), { action: 'close' });
    expect(res.status).toBe(400);
    expect(res.body).toEqual({ ok: false, error: 'commandId required (non-empty string)' });
    expect(s.reading).not.toHaveBeenCalled();
  });

  it('refuses a turn with no `to`, in the contract\'s words', async () => {
    const s = service();
    const res = await post(appWith(s), { action: 'turn', commandId: 'c1' });
    expect(res.status).toBe(400);
    expect(res.body).toEqual({ ok: false, error: 'to: required for turn (next, prev)' });
    expect(s.reading).not.toHaveBeenCalled();
  });

  it.each([[{ action: 'flip' }], [{ action: 'goTo', page: 0 }], [{ action: 'pan', direction: 'sideways' }], [{}]])(
    'refuses %j before anything is sent', async (command) => {
      const s = service();
      expect((await post(appWith(s), { ...command, commandId: 'c1' })).status).toBe(400);
      expect(s.reading).not.toHaveBeenCalled();
    });

  it('answers an offline screen, a missing ack and an unadvertised word with the bodies /input gives', async () => {
    for (const result of [
      { ok: false, code: 'DEVICE_OFFLINE', error: 'Device offline', lastKnown: { state: 'idle' } },
      { ok: false, code: 'DEVICE_REFUSED', error: 'Timeout waiting for ack' },
      { ok: false, code: 'UNSUPPORTED', error: 'This device does not take reading "zoom"' },
      { ok: false, code: 'NO_RECEIVER', error: 'No command handler is mounted on this device' },
    ]) {
      const app = appWith(service(result));
      const reading = await post(app, { action: 'zoom', to: 'in', commandId: 'c1' });
      const press = await request(app).post('/api/v1/device/tv/input').send({ action: 'select', commandId: 'c1' });
      expect(reading.status).toBe({ DEVICE_OFFLINE: 409, DEVICE_REFUSED: 502, UNSUPPORTED: 422, NO_RECEIVER: 409 }[result.code]);
      expect([reading.status, reading.body]).toEqual([press.status, press.body]);
    }
  });

  it('answers 501 when session control is not configured', async () => {
    const res = await post(appWith({ configured: () => false }), { action: 'close', commandId: 'c1' });
    expect(res.status).toBe(501);
  });
});
