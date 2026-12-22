import express from 'express';
import request from 'supertest';
import { expect, it, vi } from 'vitest';
import { createDeviceRouter, meetingBody } from './device.mjs';

it('refuses absent contracts and keeps invalid payloads out of generic errors', async () => {
  const join = vi.fn();
  const app = express().use(meetingBody, express.json());
  app.use('/api/v1/device', createDeviceRouter({ meetings: { join } }));
  const path = '/api/v1/device/tv/meetings/zoom';
  for (const raw of ['{"private":', JSON.stringify({ private: 'x'.repeat(4096) })]) {
    const res = await request(app).post(path).type('json').send(raw).expect(400);
    expect(res.text).not.toContain('private');
    expect(res.headers['cache-control']).toContain('no-store');
  }
  await request(app).post(path).send({ url:'https://zoom.us/j/123456789', dispatchId:'abc' }).expect(403);
  expect(join).not.toHaveBeenCalled();
});
