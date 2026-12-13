// @vitest-environment node
import { describe, it, expect, vi } from 'vitest';
import express from 'express';
import request from 'supertest';
import { createPianoRouter } from './piano.mjs';
import { withPianoRouterServices } from '../../../../../tests/_lib/pianoRouterDeps.mjs';

const silentLogger = { info() {}, warn() {}, error() {}, debug() {} };
const state = { ok: true, phase: 'recovering', rung: 1, action: 'a2dpReconnect', steps: [{ rung: 1, action: 'a2dpReconnect', startedAt: 5, ok: null, error: null }], lastResult: null };

function appWith(pianoSpeakerRepair) {
  const app = express();
  app.use(express.json());
  app.use('/api/v1/piano', createPianoRouter(withPianoRouterServices({
    pianoContainer: { isCourseServiceConfigured: () => false },
    pianoSpeakerRepair,
    logger: silentLogger,
  })));
  return app;
}

describe('piano router: /speaker/repair', () => {
  it('POST starts the repair and answers 202 with the episode', async () => {
    const start = vi.fn(async () => ({ ok: true, episode: state }));
    const res = await request(appWith({ start, state: vi.fn() })).post('/api/v1/piano/speaker/repair').send({ deviceId: 'yellow-room-tablet' });
    expect(res.status).toBe(202);
    expect(res.body).toEqual({ ok: true, episode: state });
    expect(start).toHaveBeenCalledWith('yellow-room-tablet');
  });

  it('POST answers 409 busy with the running episode', async () => {
    const start = async () => ({ ok: false, code: 'busy', episode: state });
    const res = await request(appWith({ start, state: vi.fn() })).post('/api/v1/piano/speaker/repair').send({ deviceId: 'yellow-room-tablet' });
    expect(res.status).toBe(409);
    expect(res.body).toEqual({ ok: false, code: 'busy', episode: state });
  });

  it('POST validates deviceId at the boundary and never calls the supervisor', async () => {
    const start = vi.fn();
    const app = appWith({ start, state: vi.fn() });
    for (const body of [{}, { deviceId: '' }, { deviceId: 7 }, { deviceId: '../etc' }, { deviceId: 'a b' }, { deviceId: 'x'.repeat(65) }, { deviceId: { $ne: 1 } }]) {
      const res = await request(app).post('/api/v1/piano/speaker/repair').send(body);
      expect(res.status, JSON.stringify(body)).toBe(400);
      expect(res.body.code).toBe('invalid_device');
    }
    expect(start).not.toHaveBeenCalled();
  });

  it('answers 404 for a device the supervisor does not watch and 503 with no supervisor', async () => {
    const unknown = appWith({ start: async () => ({ ok: false, code: 'unknown_device' }), state: () => ({ ok: false, code: 'unknown_device' }) });
    expect((await request(unknown).post('/api/v1/piano/speaker/repair').send({ deviceId: 'other' })).status).toBe(404);
    expect((await request(unknown).get('/api/v1/piano/speaker/repair?deviceId=other')).status).toBe(404);
    const none = appWith(null);
    expect((await request(none).post('/api/v1/piano/speaker/repair').send({ deviceId: 'a' })).status).toBe(503);
    expect((await request(none).get('/api/v1/piano/speaker/repair?deviceId=a')).status).toBe(503);
    const unavailable = appWith({ start: async () => ({ ok: false, code: 'unavailable' }), state: () => ({ ok: false, code: 'unavailable' }) });
    const res = await request(unavailable).get('/api/v1/piano/speaker/repair?deviceId=a');
    expect(res.status).toBe(503);
    expect(res.body).toEqual({ ok: false, code: 'unavailable' });
  });

  it('GET returns the repair state for a deviceId', async () => {
    const read = vi.fn(() => state);
    const res = await request(appWith({ start: vi.fn(), state: read })).get('/api/v1/piano/speaker/repair?deviceId=yellow-room-tablet');
    expect(res.status).toBe(200);
    expect(res.body).toEqual(state);
    expect(read).toHaveBeenCalledWith('yellow-room-tablet');
  });

  it('GET validates deviceId', async () => {
    const app = appWith({ start: vi.fn(), state: vi.fn() });
    expect((await request(app).get('/api/v1/piano/speaker/repair')).status).toBe(400);
    expect((await request(app).get('/api/v1/piano/speaker/repair?deviceId=../x')).status).toBe(400);
    expect((await request(app).get('/api/v1/piano/speaker/repair?deviceId=a&deviceId=b')).status).toBe(400);
  });
});
