import { describe, expect, it, vi } from 'vitest';
import express from 'express';
import request from 'supertest';
import { DeviceSessionApiService } from './DeviceSessionApiService.mjs';
import { RoutingSessionControl } from './RoutingSessionControl.mjs';
import { createDeviceRouter } from '../../../4_api/v1/routers/device.mjs';

const logger = { debug: vi.fn(), info: vi.fn() };

// The router is given this API service in production, not SessionControlService:
// a reading command must reach reading() through it.
describe('DeviceSessionApiService.reading', () => {
  it('passes a command to the session control and the router answers through it', async () => {
    const sessionControl = { reading: vi.fn(async (_d, { commandId }) => ({ ok: true, commandId })) };
    const sessionService = new DeviceSessionApiService({ sessionControl, logger });
    const app = express(); app.use(express.json());
    app.use('/api/v1/device', createDeviceRouter({ sessionService }));
    const res = await request(app).post('/api/v1/device/office-tv/reading').send({ action: 'turn', to: 'next', commandId: 'r1' });
    expect(res.status).toBe(200);
    expect(sessionControl.reading).toHaveBeenCalledWith('office-tv', { action: 'turn', to: 'next', commandId: 'r1', origin: undefined });
  });

  it('GET session gives the place in the document, from a screen and from a native player', async () => {
    const reading = { page: 126, pages: [126, 127], pageCount: 128, range: [125, 128], zoom: 1, fit: 'page', layout: 'double' };
    const snapshot = { sessionId: 's1', state: 'paused', currentItem: { contentId: 'komga:b', format: 'readable_paged' }, position: 0,
      queue: { items: [], currentIndex: -1, upNextCount: 0 }, config: { shuffle: false, repeat: 'off', shader: null, volume: 50 },
      meta: { ownerId: 'tv', updatedAt: '2026-01-01T00:00:00Z' }, reading };
    const screen = { sessionControl: { getSnapshot: () => ({ snapshot, online: true, lastSeenAt: null }) } };
    const native = { sessionControl: { getSnapshot: () => null }, activityService: { nativePlayback: () => ({ session: snapshot, observedAt: 1 }) } };
    for (const deps of [screen, native]) {
      const app = express();
      app.use('/api/v1/device', createDeviceRouter({ sessionService: new DeviceSessionApiService({ ...deps, logger }) }));
      const response = await request(app).get('/api/v1/device/tv/session').expect(200);
      expect(response.body.reading).toEqual(reading);
    }
  });

  it('falls back to sendCommand with a reading envelope', async () => {
    const sessionControl = { sendCommand: vi.fn(async (e) => ({ ok: true, commandId: e.commandId })) };
    const api = new DeviceSessionApiService({ sessionControl, logger });
    await api.reading('tv', { action: 'goTo', page: 4, commandId: 'r2', origin: { kind: 'device', id: 'fleet:phone' } });
    expect(sessionControl.sendCommand).toHaveBeenCalledWith({ targetDevice: 'tv', command: 'reading', commandId: 'r2',
      params: { action: 'goTo', page: 4 }, origin: { kind: 'device', id: 'fleet:phone' } });
  });

  it('a speaker refuses a reading command in its own words; a screen gets it', async () => {
    const screens = { sendCommand: vi.fn(), getSnapshot: vi.fn(), reading: vi.fn(async (_d, { commandId }) => ({ ok: true, commandId })) };
    const speakers = { sendCommand: vi.fn(async ({ commandId }) => ({ ok: false, code: 'UNSUPPORTED', error: "A speaker can't do that.", commandId })) };
    const api = new DeviceSessionApiService({ sessionControl: new RoutingSessionControl({ screens, speakers }), logger });
    await expect(api.reading('speaker-grey', { action: 'close', commandId: 'r3' })).resolves.toMatchObject({ ok: false, code: 'UNSUPPORTED' });
    expect(speakers.sendCommand).toHaveBeenCalledWith({ targetDevice: 'speaker-grey', command: 'reading', commandId: 'r3', params: { action: 'close' } });
    expect(screens.reading).not.toHaveBeenCalled();
    await expect(api.reading('office-tv', { action: 'close', commandId: 'r4' })).resolves.toMatchObject({ ok: true });
    expect(screens.reading).toHaveBeenCalledWith('office-tv', { action: 'close', commandId: 'r4', origin: undefined });
  });
});
