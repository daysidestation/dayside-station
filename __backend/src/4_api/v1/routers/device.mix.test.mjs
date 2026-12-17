import express from 'express';
import request from 'supertest';
import { describe, expect, it, vi } from 'vitest';
import { createDeviceRouter } from './device.mjs';

const APPLIED = { channel: 'music', level: 65, muted: false, revision: 4 };

function appWith(sessionResult, { withMix = true } = {}) {
  const sessionService = { configured: () => true, config: vi.fn().mockResolvedValue(sessionResult) };
  const audioMix = withMix ? {
    router: express.Router(),
    applyMixCommand: vi.fn().mockResolvedValue({ ok: true, appliedAs: APPLIED }),
  } : null;
  const app = express();
  app.use(express.json());
  app.use('/api/v1/device', createDeviceRouter({ sessionService, audioMix }));
  return { app, sessionService, audioMix };
}

describe('PUT /device/:id/session/mix (a phone moves one channel)', () => {
  it('sends config mix to the screen and answers its ack', async () => {
    const { app, sessionService, audioMix } = appWith({ ok: true, commandId: 'c1', appliedAs: APPLIED });
    const res = await request(app).put('/api/v1/device/screen-a/session/mix').send({ commandId: 'c1', channel: 'music', step: 1 });
    expect(res.status).toBe(200);
    expect(res.body).toMatchObject({ ok: true, appliedAs: APPLIED });
    expect(sessionService.config).toHaveBeenCalledWith('screen-a', expect.objectContaining({ setting: 'mix', value: { channel: 'music', step: 1 }, commandId: 'c1' }));
    expect(audioMix.applyMixCommand).not.toHaveBeenCalled();
  });

  it('an offline screen is written directly, once, as a remote change', async () => {
    const { app, audioMix } = appWith({ ok: false, code: 'DEVICE_OFFLINE', error: 'offline' });
    const res = await request(app).put('/api/v1/device/screen-a/session/mix').send({ commandId: 'c1', channel: 'music', step: 1 });
    expect(res.status).toBe(200);
    expect(res.body).toEqual({ ok: true, appliedAs: APPLIED, offline: true });
    expect(audioMix.applyMixCommand).toHaveBeenCalledTimes(1);
    // the commandId goes along, so a retried step is applied once
    expect(audioMix.applyMixCommand).toHaveBeenCalledWith({ deviceId: 'screen-a', value: { channel: 'music', step: 1 }, origin: 'remote', commandId: 'c1' });
  });

  it('an offline write that is refused answers the refusal', async () => {
    const { app, audioMix } = appWith({ ok: false, code: 'DEVICE_OFFLINE', error: 'offline' });
    audioMix.applyMixCommand.mockResolvedValue({ ok: false, code: 'MIX_LOCKED' });
    const res = await request(app).put('/api/v1/device/screen-a/session/mix').send({ commandId: 'c1', channel: 'master', step: 1 });
    expect(res.status).toBe(409);
    expect(res.body.code).toBe('MIX_LOCKED');
  });

  it('an ack timeout is a 502 and never falls back (a step must not apply twice)', async () => {
    const { app, audioMix } = appWith({ ok: false, code: 'TIMEOUT', error: 'no ack' });
    const res = await request(app).put('/api/v1/device/screen-a/session/mix').send({ commandId: 'c1', channel: 'music', step: 1 });
    expect(res.status).toBe(502);
    expect(audioMix.applyMixCommand).not.toHaveBeenCalled();
  });

  it('without the mix module an offline screen answers 409 as before', async () => {
    const { app } = appWith({ ok: false, code: 'DEVICE_OFFLINE', error: 'offline' }, { withMix: false });
    expect((await request(app).put('/api/v1/device/screen-a/session/mix').send({ commandId: 'c1', channel: 'music', step: 1 })).status).toBe(409);
  });

  it('refuses a missing commandId or a value that does nothing', async () => {
    const { app, sessionService } = appWith({ ok: true });
    expect((await request(app).put('/api/v1/device/screen-a/session/mix').send({ channel: 'music', step: 1 })).status).toBe(400);
    const bad = await request(app).put('/api/v1/device/screen-a/session/mix').send({ commandId: 'c1', channel: 'music' });
    expect(bad.status).toBe(400);
    expect(bad.body.code).toBe('INVALID_VALUE');
    expect(sessionService.config).not.toHaveBeenCalled();
  });

  it('mounts the mix routes', async () => {
    const sessionService = { configured: () => true, config: vi.fn() };
    const router = express.Router();
    router.get('/:deviceId/mix', (req, res) => res.json({ deviceId: req.params.deviceId }));
    const app = express();
    app.use('/api/v1/device', createDeviceRouter({ sessionService, audioMix: { router, applyMixCommand: vi.fn() } }));
    const res = await request(app).get('/api/v1/device/screen-a/mix');
    expect(res.status).toBe(200);
    expect(res.body).toEqual({ deviceId: 'screen-a' });
  });
});
