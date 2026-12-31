// @vitest-environment node
import express from 'express';
import request from 'supertest';
import { describe, expect, it, vi } from 'vitest';
import { createCameraRouter } from './camera.mjs';

const mount = (cameraService, cameraEvents = { received: vi.fn() }) => {
  const app = express();
  app.use(express.json());
  app.use('/camera', createCameraRouter({ cameraService, cameraEvents, logger: { info: vi.fn(), error: vi.fn() } }));
  return { app, cameraEvents };
};

describe('camera events and stream errors', () => {
  it('announces on the doorbell topic only', async () => {
    const { app, cameraEvents } = mount({ hasCamera: () => true });
    const refused = await request(app).post('/camera/front/event').send({ event: 'ring', topic: 'fitness.emergency.released' });
    expect(refused.status).toBe(400);
    expect(cameraEvents.received).not.toHaveBeenCalled();
    const accepted = await request(app).post('/camera/front/event').send({ event: 'ring' });
    expect(accepted.body.topic).toBe('doorbell');
    expect(cameraEvents.received).toHaveBeenCalledWith('front', 'doorbell', 'ring');
  });

  it('does not describe the server in a stream failure', async () => {
    const { app } = mount({ hasCamera: () => true, getLivePlaylist: async () => { throw new Error('missing /tmp/camera/front/stream.m3u8'); } });
    const response = await request(app).get('/camera/front/live/stream.m3u8');
    expect(response.status).toBe(502);
    expect(response.body).toEqual({ error: 'Failed to start stream', cameraId: 'front' });
  });
});
