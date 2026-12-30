// tests/unit/suite/api/launch.test.mjs
import { describe, it, expect, vi, beforeEach } from 'vitest';
import express from 'express';
import request from 'supertest';
import { deviceResolver } from '#api/middleware/deviceResolver.mjs';
import { createLaunchRouter } from '#api/v1/routers/launch.mjs';

describe('POST /api/v1/launch', () => {
  let app;
  let mockLaunchService;

  beforeEach(() => {
    mockLaunchService = {
      launch: vi.fn().mockResolvedValue({
        success: true,
        contentId: 'retroarch:n64/mario-kart-64',
        targetDeviceId: 'shield-tv',
        title: 'Mario Kart 64'
      })
    };

    app = express();
    app.use(express.json());
    app.use('/api/v1/launch', createLaunchRouter({
      launchService: mockLaunchService,
      logger: { info: vi.fn(), error: vi.fn() }
    }));
  });

  it('returns 200 on successful launch', async () => {
    const res = await request(app)
      .post('/api/v1/launch')
      .send({ contentId: 'retroarch:n64/mario-kart-64', targetDeviceId: 'shield-tv' });

    expect(res.status).toBe(200);
    expect(res.body.success).toBe(true);
    expect(res.body.title).toBe('Mario Kart 64');
    expect(mockLaunchService.launch).toHaveBeenCalledWith({
      contentId: 'retroarch:n64/mario-kart-64',
      targetDeviceId: 'shield-tv',
      senderId: null
    });
  });

  it('returns 400 when contentId missing', async () => {
    const res = await request(app)
      .post('/api/v1/launch')
      .send({ targetDeviceId: 'shield-tv' });

    expect(res.status).toBe(400);
  });

  it('delegates a missing targetDeviceId so the service can auto-resolve it', async () => {
    const res = await request(app)
      .post('/api/v1/launch')
      .send({ contentId: 'retroarch:n64/mario-kart-64' });

    expect(res.status).toBe(200);
    expect(mockLaunchService.launch).toHaveBeenCalledWith({
      contentId: 'retroarch:n64/mario-kart-64',
      targetDeviceId: undefined,
      senderId: null
    });
  });
});

describe('GET /api/v1/launch/intent', () => {
  const mount = (launchService, deps = {}) => {
    const app = express();
    app.use(express.json(), deviceResolver(), (req, _res, next) => { if (req.get('x-signed-in')) req.user = { sub: req.get('x-signed-in') }; next(); });
    app.use('/api/v1/launch', createLaunchRouter({ launchService, ...deps, logger: { info: vi.fn(), error: vi.fn() } }));
    return app;
  };

  it('passes the calling kiosk (?device=) to the gate', async () => {
    const resolveIntent = vi.fn().mockResolvedValue({ target: 't/a', params: {} });
    const res = await request(mount({ resolveIntent })).get('/api/v1/launch/intent/retroarch:n64/mario-kart-64?device=livingroom-tv');
    expect(res.status).toBe(200);
    expect(resolveIntent).toHaveBeenCalledWith('retroarch:n64/mario-kart-64', undefined, { deviceId: 'livingroom-tv', senderId: null, orderId: null });
  });

  describe('who is asking', () => {
    const contentId = 'retroarch:n64/sample-game';
    const owners = { 'phone-a': 'adult-a', 'phone-c': 'child-a' };
    async function senders({ user = 'adult-a', from, device, target = 'den-tv' }) {
      const service = { launch: vi.fn().mockResolvedValue({ success: true }), resolveIntent: vi.fn().mockResolvedValue({ target: 't/a', params: {} }) };
      const app = mount(service, { ownerOfDevice: id => owners[id] ?? null });
      const headers = { 'x-signed-in': user, ...(from && { 'X-Dayside-Device': from }) };
      await request(app).post('/api/v1/launch').set(headers).send({ contentId, targetDeviceId: target, senderId: 'adult-b' });
      await request(app).get('/api/v1/launch/intent/' + contentId).query({ ...(device && { device }), senderId: 'adult-b' }).set(headers);
      return { launch: service.launch.mock.calls[0][0].senderId, intent: service.resolveIntent.mock.calls[0][2].senderId };
    }

    it('is the session on a person\'s own phone or computer', async () => {
      expect(await senders({ from: 'browser:abc' })).toEqual({ launch: 'adult-a', intent: null });
      expect(await senders({ from: 'fleet:phone-a', device: 'phone-a' })).toEqual({ launch: 'adult-a', intent: 'adult-a' });
    });
    it('is nobody known on a shared screen, whoever is signed in there', async () => {
      expect(await senders({ from: 'fleet:den-tv', device: 'den-tv' })).toEqual({ launch: null, intent: null });
      // The piano page names its tablet only in the question.
      expect((await senders({ from: 'browser:abc', device: 'den-tablet' })).intent).toBeNull();
    });
    it('is nobody known on somebody else\'s device, or when the page does not say where it runs', async () => {
      expect(await senders({ from: 'fleet:phone-c', device: 'phone-c' })).toEqual({ launch: null, intent: null });
      expect(await senders({ device: 'phone-a' })).toEqual({ launch: null, intent: null });
    });
  });

  it('passes on the order the screen was given', async () => {
    const resolveIntent = vi.fn().mockResolvedValue({ target: 't/a', params: {} });
    await request(mount({ resolveIntent })).get('/api/v1/launch/intent/retroarch:n64/sample-game?device=den-tablet&order=o1');
    expect(resolveIntent).toHaveBeenCalledWith('retroarch:n64/sample-game', undefined, { deviceId: 'den-tablet', senderId: null, orderId: 'o1' });
  });

  it('answers a gate refusal with 403, its code and reasons', async () => {
    const refusal = Object.assign(new Error('No game time on this screen yet'), { status: 403, code: 'PLAY_TIME_NEEDED', details: { reasons: ['no_play_time'] } });
    const res = await request(mount({ resolveIntent: vi.fn().mockRejectedValue(refusal) })).get('/api/v1/launch/intent/retroarch:n64/mario-kart-64');
    expect(res.status).toBe(403);
    expect(res.body).toEqual({ error: 'No game time on this screen yet', code: 'PLAY_TIME_NEEDED', details: { reasons: ['no_play_time'] } });
  });
});
