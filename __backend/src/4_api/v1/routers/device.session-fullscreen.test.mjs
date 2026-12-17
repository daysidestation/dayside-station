import express from 'express';
import request from 'supertest';
import { describe, expect, it, vi } from 'vitest';
import { createDeviceRouter } from './device.mjs';

function appWith(sessionService) {
  const app = express();
  app.use(express.json());
  app.use('/api/v1/device', createDeviceRouter({ sessionService }));
  return app;
}

const service = () => ({ configured: () => true, config: vi.fn().mockResolvedValue({ ok: true, commandId: 'c1' }) });

describe('PUT /device/:id/session/fullscreen (a screen\'s own fullscreen, e.g. the garage player)', () => {
  it.each([true, false])('sends on=%s to the screen as the fullscreen config setting', async (on) => {
    const s = service();
    const res = await request(appWith(s)).put('/api/v1/device/garage-tv/session/fullscreen').send({ on, commandId: 'c1' });
    expect(res.status).toBe(200);
    expect(s.config).toHaveBeenCalledWith('garage-tv', { setting: 'fullscreen', value: on, commandId: 'c1' });
  });

  it.each([[{ on: true }], [{ on: 'yes', commandId: 'c1' }], [{ commandId: 'c1' }]])(
    'refuses %j before anything is sent', async (body) => {
      const s = service();
      const res = await request(appWith(s)).put('/api/v1/device/tv/session/fullscreen').send(body);
      expect(res.status).toBe(400);
      expect(s.config).not.toHaveBeenCalled();
    });
});
