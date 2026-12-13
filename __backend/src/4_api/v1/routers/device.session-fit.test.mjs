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

describe('PUT /device/:id/session/fit (how the picture meets the screen)', () => {
  it.each(['fit', 'zoom', 'fill'])('sends %s to the screen as the fit config setting', async (mode) => {
    const s = service();
    const res = await request(appWith(s)).put('/api/v1/device/office-tv/session/fit').send({ mode, commandId: 'c1' });
    expect(res.status).toBe(200);
    expect(s.config).toHaveBeenCalledWith('office-tv', { setting: 'fit', value: mode, commandId: 'c1' });
  });

  it.each([[{ mode: 'zoom' }], [{ mode: 'stretch', commandId: 'c1' }], [{ commandId: 'c1' }]])(
    'refuses %j before anything is sent', async (body) => {
      const s = service();
      const res = await request(appWith(s)).put('/api/v1/device/tv/session/fit').send(body);
      expect(res.status).toBe(400);
      expect(s.config).not.toHaveBeenCalled();
    });
});
