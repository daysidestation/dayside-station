// A move (the phone's Move): the routes it is made of carry its keys to the screens
// (shared/contracts/media/move.mjs). The queue and transport routes copy only the
// keys they know, so the move keys are named there; /load passes its query whole.
import express from 'express';
import request from 'supertest';
import { describe, expect, it, vi } from 'vitest';
import { createDeviceRouter } from './device.mjs';
import { DeviceSessionApiService } from '../../../3_applications/devices/services/DeviceSessionApiService.mjs';
import { SessionControlService } from '../../../3_applications/devices/services/SessionControlService.mjs';
import { buildCommandEnvelope, validateCommandEnvelope } from '#shared-contracts/media/envelopes.mjs';

const ok = () => vi.fn().mockResolvedValue({ ok: true, commandId: 'c1' });
const service = () => ({ configured: () => true, transport: ok(), queue: ok(), config: ok(), session: ok() });
const appWith = (deps) => {
  const app = express();
  app.use(express.json());
  app.use('/api/v1/device', createDeviceRouter(deps));
  return app;
};

describe('a move through the device routes', () => {
  it('GET /load passes moveId and the source through to the dispatch', async () => {
    const dispatchService = {
      logLoadStart: vi.fn(), configured: () => true, checkInput: () => ({ ok: true }),
      load: vi.fn().mockResolvedValue({ ok: true }),
    };
    await request(appWith({ dispatchService }))
      .get('/api/v1/device/tablet/load?play=youtube:V-pMq-Grr0A&startSeconds=1426.3&moveId=mv-42&moveFrom=office-tv&moveFromName=Office%20TV')
      .expect(200);
    expect(dispatchService.load).toHaveBeenCalledWith('tablet', expect.objectContaining({
      play: 'youtube:V-pMq-Grr0A', startSeconds: '1426.3', moveId: 'mv-42', moveFrom: 'office-tv', moveFromName: 'Office TV',
    }), { sendKind: 'home-automation' });
  });

  it('POST /session/queue/play-now carries the move keys in the queue params', async () => {
    const sessionService = service();
    await request(appWith({ sessionService }))
      .post('/api/v1/device/tablet/session/queue/play-now')
      .send({ contentId: 'plex:1', commandId: 'c1', moveId: 'mv-42', moveFrom: 'office-tv', other: 'dropped' })
      .expect(200);
    const params = sessionService.queue.mock.calls[0][2];
    expect(params).toMatchObject({ op: 'play-now', contentId: 'plex:1', moveId: 'mv-42', moveFrom: 'office-tv' });
    expect(params.other).toBeUndefined();
  });

  it('POST /session/transport carries a pause\'s move to the session service', async () => {
    const sessionService = service();
    await request(appWith({ sessionService }))
      .post('/api/v1/device/office-tv/session/transport')
      .send({ action: 'pause', commandId: 'c1', moveId: 'mv-42', moveTo: 'tablet', moveToName: 'Tablet' })
      .expect(200);
    expect(sessionService.transport).toHaveBeenCalledWith('office-tv', expect.objectContaining({
      action: 'pause', move: { moveId: 'mv-42', moveTo: 'tablet', moveToName: 'Tablet' },
    }));
  });

  it('a malformed moveId is dropped and the command runs as a plain one', async () => {
    const sessionService = service();
    await request(appWith({ sessionService }))
      .post('/api/v1/device/office-tv/session/transport')
      .send({ action: 'pause', commandId: 'c1', moveId: 'has spaces/and slashes', moveTo: 'tablet' })
      .expect(200);
    expect(sessionService.transport.mock.calls[0][1].move).toBeUndefined();
  });

  it('the session API puts the move keys on the transport envelope', () => {
    const sessions = { sendCommand: vi.fn().mockResolvedValue({ ok: true }) };
    const api = new DeviceSessionApiService({ sessionControl: sessions, logger: { info: vi.fn() } });
    api.transport('office-tv', { action: 'pause', commandId: 'c1', move: { moveId: 'mv-42', moveTo: 'tablet' } });
    expect(sessions.sendCommand).toHaveBeenCalledWith(expect.objectContaining({
      command: 'transport', params: { action: 'pause', moveId: 'mv-42', moveTo: 'tablet' },
    }));
  });

  it('the screen session control sends a valid transport envelope with the move keys', async () => {
    const transportGateway = {
      buildCommand: buildCommandEnvelope, validateCommand: validateCommandEnvelope,
      sendCommand: vi.fn(async (_target, envelope) => ({ ok: true, commandId: envelope.commandId })),
      waitForStateChange: vi.fn(),
    };
    const control = new SessionControlService({
      transportGateway, livenessService: { getLastSnapshot: () => null },
      clock: { now: () => 1_000 }, logger: { info: vi.fn(), warn: vi.fn() },
    });
    await expect(control.transport('office-tv', { action: 'pause', commandId: 'p1', move: { moveId: 'mv-42', moveTo: 'tablet' } }))
      .resolves.toMatchObject({ ok: true });
    expect(transportGateway.sendCommand.mock.calls[0][1].params).toEqual({ action: 'pause', moveId: 'mv-42', moveTo: 'tablet' });
  });
});
