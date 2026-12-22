// @vitest-environment node
import express from 'express';
import { describe, expect, it } from 'vitest';
import request from '../../../../../tests/_lib/memory-http/request.mjs';
import { createDeviceRouter } from './device.mjs';
import { DeviceSessionApiService } from '#apps/devices/services/DeviceSessionApiService.mjs';

const logger = { info() {}, warn() {}, error() {}, debug() {} };
const showing = (state, title = 'Forza') => ({ online: true, snapshot: { state, currentItem: { contentId: 'plex:7', title }, queue: { items: [] } } });
const idle = { online: true, snapshot: { state: 'idle', currentItem: null, queue: { items: [] } } };

function setup(snapshot) {
  const calls = [];
  const dispatchService = { configured: () => true, checkInput: () => ({ ok: true }), logLoadStart() {},
    load: async (deviceId, query) => { calls.push(query); return { ok: true, deviceId }; } };
  const sessionService = new DeviceSessionApiService({ sessionControl: { getSnapshot: () => snapshot }, logger });
  const app = express();
  app.use('/api/v1/device', createDeviceRouter({ dispatchService, sessionService }));
  return { app, calls };
}

describe('"Replace it?": a load that asks before it interrupts', () => {
  it.each(['playing', 'paused', 'buffering'])('a screen %s something answers 409 SCREEN_BUSY with what, and loads nothing', async (state) => {
    const { app, calls } = setup(showing(state));
    const res = await request(app).get('/api/v1/device/garage/load?play=plex:42&ifBusy=ask');
    expect(res.status).toBe(409);
    expect(res.body).toMatchObject({ ok: false, code: 'SCREEN_BUSY', deviceId: 'garage', showing: { title: 'Forza', state, contentId: 'plex:7' } });
    expect(calls).toHaveLength(0);
  });

  it('once the person says replace, it loads, and the words never reach the player', async () => {
    const { app, calls } = setup(showing('playing'));
    await request(app).get('/api/v1/device/garage/load?play=plex:42&ifBusy=ask&replaceOk=1').expect(200);
    expect(calls).toHaveLength(1);
    expect(calls[0]).toMatchObject({ play: 'plex:42' });
    expect(calls[0]).not.toHaveProperty('ifBusy');
    expect(calls[0]).not.toHaveProperty('replaceOk');
  });

  it('an idle, asleep or unheard screen loads at once', async () => {
    for (const snapshot of [idle, null, { online: false, snapshot: showing('playing').snapshot }]) {
      const { app, calls } = setup(snapshot);
      await request(app).get('/api/v1/device/garage/load?play=plex:42&ifBusy=ask').expect(200);
      expect(calls).toHaveLength(1);
    }
  });

  it('a caller that does not ask (Home Assistant, an older phone) still replaces without a word', async () => {
    const { app, calls } = setup(showing('playing'));
    await request(app).get('/api/v1/device/garage/load?play=plex:42').expect(200);
    expect(calls).toHaveLength(1);
  });
});
