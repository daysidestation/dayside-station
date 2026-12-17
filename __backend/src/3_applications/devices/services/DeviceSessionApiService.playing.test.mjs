import { describe, expect, it } from 'vitest';
import express from 'express';
import request from 'supertest';
import { DeviceSessionApiService } from './DeviceSessionApiService.mjs';
import { RoutingSessionControl } from './RoutingSessionControl.mjs';
import { createDeviceRouter } from '../../../4_api/v1/routers/device.mjs';

const cache = {
  'livingroom-tv': { online: true, snapshot: { state: 'playing' } },
  'office-tv': { online: true, snapshot: { state: 'paused' } },
  'garage-tv': { online: false, snapshot: { state: 'playing' } },
  'speaker-blue': { online: true, snapshot: { state: 'buffering' } },
  'kitchen': { online: true, snapshot: { state: 'idle' } },
};
const screens = { getSnapshot: (id) => cache[id] ?? null, knownDeviceIds: () => Object.keys(cache) };

describe('DeviceSessionApiService.playing', () => {
  it('counts the online devices playing or buffering, not paused, idle or offline ones', () => {
    const service = new DeviceSessionApiService({ sessionControl: new RoutingSessionControl({ screens }) });
    expect(service.playing()).toEqual(['livingroom-tv', 'speaker-blue']);
  });

  it('is empty when the session control keeps no cache of ids', () => {
    const service = new DeviceSessionApiService({ sessionControl: { getSnapshot: () => null } });
    expect(service.playing()).toEqual([]);
  });

  it('GET /api/v1/device/playing answers the count and the ids, not a device named "playing"', async () => {
    const sessionService = new DeviceSessionApiService({ sessionControl: new RoutingSessionControl({ screens }) });
    const app = express(); app.use(express.json());
    app.use('/api/v1/device', createDeviceRouter({ sessionService }));
    const res = await request(app).get('/api/v1/device/playing');
    expect(res.status).toBe(200);
    expect(res.body).toEqual({ ok: true, count: 2, devices: ['livingroom-tv', 'speaker-blue'] });
  });
});
