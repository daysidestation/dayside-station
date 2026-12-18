import express from 'express';
import request from 'supertest';
import { describe, it, expect, vi } from 'vitest';
import { createMixRouter } from './mixRouter.mjs';

const VIEW = { deviceId: 'screen-a', revision: 1, channels: { master: { level: 70, muted: false } } };

function app(overrides = {}) {
  const deps = {
    getDeviceMix: vi.fn(async ({ deviceId }) => (deviceId === 'screen-a' ? { ok: true, view: VIEW } : { ok: false, code: 'DEVICE_NOT_FOUND' })),
    applyMixCommand: vi.fn(async () => ({ ok: true, appliedAs: { channel: 'master', level: 75, muted: false, revision: 2 } })),
    seedDeviceMix: vi.fn(async () => ({ ok: true, seeded: true, view: VIEW })),
    declareSurface: vi.fn(async () => ({ ok: true, view: VIEW })),
    setContentTrim: vi.fn(async ({ selector, db }) => ({ ok: true, selector, db, previous: -19.1, view: VIEW })),
    ...overrides,
  };
  const a = express();
  a.use(express.json());
  a.use('/api/v1/device', createMixRouter(deps));
  return { a, deps };
}

describe('mix router', () => {
  it('GET answers the view, or 404', async () => {
    const { a } = app();
    const ok = await request(a).get('/api/v1/device/screen-a/mix');
    expect(ok.status).toBe(200);
    expect(ok.body).toEqual(VIEW);
    const missing = await request(a).get('/api/v1/device/screen-z/mix');
    expect(missing.status).toBe(404);
    expect(missing.body).toMatchObject({ ok: false, code: 'DEVICE_NOT_FOUND' });
  });

  it('GET of a device with no mix answers 404 NO_MIX', async () => {
    const { a } = app({ getDeviceMix: vi.fn(async () => ({ ok: false, code: 'NO_MIX' })) });
    const r = await request(a).get('/api/v1/device/speaker-a/mix');
    expect(r.status).toBe(404);
    expect(r.body).toMatchObject({ ok: false, code: 'NO_MIX', error: 'This device has no sound mix' });
  });

  it('PUT applies with origin remote by default and passes the revision', async () => {
    const { a, deps } = app();
    const r = await request(a).put('/api/v1/device/screen-a/mix').send({ channel: 'master', step: 1, revision: 1 });
    expect(r.status).toBe(200);
    expect(r.body).toEqual({ ok: true, appliedAs: { channel: 'master', level: 75, muted: false, revision: 2 } });
    expect(deps.applyMixCommand).toHaveBeenCalledWith({ deviceId: 'screen-a', value: { channel: 'master', step: 1 }, origin: 'remote', revision: 1 });
  });

  it('PUT passes a commandId so a retry applies once', async () => {
    const { a, deps } = app();
    await request(a).put('/api/v1/device/screen-a/mix').send({ channel: 'master', step: 1, commandId: 'c9' });
    expect(deps.applyMixCommand).toHaveBeenCalledWith({ deviceId: 'screen-a', value: { channel: 'master', step: 1 }, origin: 'remote', commandId: 'c9' });
    const bad = await request(a).put('/api/v1/device/screen-a/mix').send({ channel: 'master', step: 1, commandId: 7 });
    expect(bad.status).toBe(400);
  });

  it('PUT passes a named origin', async () => {
    const { a, deps } = app();
    await request(a).put('/api/v1/device/screen-a/mix').send({ channel: 'master', toggleMute: true, origin: 'local-key' });
    expect(deps.applyMixCommand).toHaveBeenCalledWith({ deviceId: 'screen-a', value: { channel: 'master', toggleMute: true }, origin: 'local-key' });
  });

  it.each([
    ['DEVICE_NOT_FOUND', 404],
    ['NO_MIX', 404],
    ['MIX_LOCKED', 409],
    ['UNKNOWN_CHANNEL', 422],
    ['CHANNEL_NOT_DECLARED', 422],
    ['INVALID_VALUE', 400],
  ])('PUT maps %s to %i', async (code, status) => {
    const { a } = app({ applyMixCommand: vi.fn(async () => ({ ok: false, code })) });
    const r = await request(a).put('/api/v1/device/screen-a/mix').send({ channel: 'master', step: 1 });
    expect(r.status).toBe(status);
    expect(r.body).toMatchObject({ ok: false, code });
  });

  it('PUT refuses a bad origin, a bad revision and a value that does nothing', async () => {
    const { a, deps } = app();
    for (const body of [
      { channel: 'master', step: 1, origin: 'bogus' },
      { channel: 'master', step: 1, origin: 'system' },     // only the server speaks as the system
      { channel: 'master', step: 1, origin: 'migration' },  // migration is POST …/import

      { channel: 'master', step: 1, revision: -1 },
      { channel: 'music' },
      { channel: 'music', level: 60, step: 1 },
    ]) {
      const r = await request(a).put('/api/v1/device/screen-a/mix').send(body);
      expect(r.status).toBe(400);
      expect(r.body.code).toBe('INVALID_VALUE');
    }
    expect(deps.applyMixCommand).not.toHaveBeenCalled();
  });

  it('POST import seeds', async () => {
    const { a, deps } = app();
    const r = await request(a).post('/api/v1/device/screen-a/mix/import').send({ channels: { master: { level: 40, muted: false } }, contentTrims: { 'plex:1': -2 } });
    expect(r.status).toBe(200);
    expect(r.body).toMatchObject({ ok: true, seeded: true });
    expect(deps.seedDeviceMix).toHaveBeenCalledWith({ deviceId: 'screen-a', channels: { master: { level: 40, muted: false } }, contentTrims: { 'plex:1': -2 } });
    expect((await request(a).post('/api/v1/device/screen-a/mix/import').send({ channels: [1] })).status).toBe(400);
    const nf = app({ seedDeviceMix: vi.fn(async () => ({ ok: false, code: 'DEVICE_NOT_FOUND' })) });
    expect((await request(nf.a).post('/api/v1/device/screen-z/mix/import').send({})).status).toBe(404);
  });

  it('POST import passes a version and what it replaces; a bad version or replaces is INVALID_VALUE', async () => {
    const { a, deps } = app();
    const body = {
      version: 2, channels: { video: { level: 90 } }, contentTrims: { 'plex:1': -2 },
      replaces: { channels: { video: [{ level: 10 }, { level: 70 }] }, contentTrims: { 'plex:1': [12] } },
    };
    expect((await request(a).post('/api/v1/device/screen-a/mix/import').send(body)).status).toBe(200);
    expect(deps.seedDeviceMix).toHaveBeenCalledWith({ deviceId: 'screen-a', ...body });
    for (const bad of [{ version: 0 }, { version: 1.5 }, { version: '2' }, { replaces: [] }, { replaces: { channels: [] } }, { replaces: { contentTrims: { a: 1 } } }]) {
      const r = await request(a).post('/api/v1/device/screen-a/mix/import').send({ channels: {}, contentTrims: {}, ...bad });
      expect(r.status, JSON.stringify(bad)).toBe(400);
    }
  });

  it('PUT surface declares', async () => {
    const { a, deps } = app();
    const r = await request(a).put('/api/v1/device/screen-a/mix/surface').send({ app: 'app-a', channels: ['video'] });
    expect(r.status).toBe(200);
    expect(r.body).toEqual(VIEW);
    expect(deps.declareSurface).toHaveBeenCalledWith({ deviceId: 'screen-a', app: 'app-a', channels: ['video'] });
    expect((await request(a).put('/api/v1/device/screen-a/mix/surface').send({ channels: ['video'] })).status).toBe(400);
    expect((await request(a).put('/api/v1/device/screen-a/mix/surface').send({ app: 'app-a', channels: 'video' })).status).toBe(400);
  });
  it('PUT content-trim sets one content trim (origin local-touch by default) and answers the view', async () => {
    const { a, deps } = app();
    const r = await request(a).put('/api/v1/device/screen-a/mix/content-trim').send({ selector: 'plex:show:9', db: 1.5 });
    expect(r.status).toBe(200);
    expect(r.body).toEqual({ ok: true, selector: 'plex:show:9', db: 1.5, previous: -19.1, view: VIEW });
    expect(deps.setContentTrim).toHaveBeenCalledWith({ deviceId: 'screen-a', selector: 'plex:show:9', db: 1.5, origin: 'local-touch' });
    for (const bad of [{ db: 1 }, { selector: '', db: 1 }, { selector: 'x', db: 'loud' }, { selector: 'x' }, { selector: 'x', db: 1, origin: 'system' }]) {
      const res = await request(a).put('/api/v1/device/screen-a/mix/content-trim').send(bad);
      expect(res.status, JSON.stringify(bad)).toBe(400);
    }
    const nf = app({ setContentTrim: vi.fn(async () => ({ ok: false, code: 'NO_MIX' })) });
    expect((await request(nf.a).put('/api/v1/device/speaker-a/mix/content-trim').send({ selector: 'x', db: 0 })).status).toBe(404);
  });
});
