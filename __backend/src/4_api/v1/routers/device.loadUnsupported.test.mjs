import express from 'express';
import request from 'supertest';
import { describe, expect, it, vi } from 'vitest';
import { createDeviceRouter } from './device.mjs';

function appWith(result) {
  const dispatchService = {
    configured: () => true, logLoadStart: vi.fn(), checkInput: () => ({ ok: true }), load: vi.fn().mockResolvedValue(result),
  };
  const app = express();
  app.use(express.json());
  app.use('/api/v1/device', createDeviceRouter({ dispatchService }));
  return { app, dispatchService };
}

describe('GET /api/v1/device/:id/load: the capability gate for a load', () => {
  it('answers 422 UNSUPPORTED, with the code and the words, when the receiver does not take the load', async () => {
    const { app } = appWith({ ok: false, failedStep: 'load', code: 'UNSUPPORTED', error: 'This device does not take load "add"' });
    const response = await request(app).get('/api/v1/device/tv/load?play=plex:1');
    expect(response.status).toBe(422);
    expect(response.body).toMatchObject({ ok: false, code: 'UNSUPPORTED', failedStep: 'load', error: 'This device does not take load "add"' });
  });

  it('keeps every other failed load a 200 with ok:false (the phone reads the body)', async () => {
    const { app } = appWith({ ok: false, failedStep: 'load', error: 'Screen not connected' });
    const response = await request(app).get('/api/v1/device/tv/load?play=plex:1');
    expect(response.status).toBe(200);
    expect(response.body).toMatchObject({ ok: false, failedStep: 'load' });
  });
});
