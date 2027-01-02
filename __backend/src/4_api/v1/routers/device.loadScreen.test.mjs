/** `screen` on the load route, and who a send is from. */
import express from 'express';
import request from 'supertest';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import { DeviceContentDispatchService } from '#apps/devices/services/DeviceContentDispatchService.mjs';
import { DispatchIdempotencyService } from '#apps/devices/services/DispatchIdempotencyService.mjs';
import { createIdleSessionSnapshot } from '#shared-contracts/media/shapes.mjs';
import { createDeviceRouter } from './device.mjs';

const logger = { info() {}, warn() {}, error() {}, debug() {} };
const snapshot = createIdleSessionSnapshot({ sessionId: 's', ownerId: 'phone', now: new Date(0) });
let answer, execute, from, sender, http;

beforeEach(() => {
  answer = { ok: true }; from = {}; sender = null;
  execute = vi.fn(async () => answer);
  const app = express();
  app.use(express.json(), (req, _res, next) => { Object.assign(req, from); next(); });
  app.use('/device', createDeviceRouter({ logger, senderOf: () => sender, dispatchService: new DeviceContentDispatchService({
    wakeAndLoad: { execute }, configuration: { device: () => null }, logger, idempotency: new DispatchIdempotencyService({ clock: Date, logger }) }) }));
  http = request(app);
});
const sent = () => ({ query: execute.mock.calls.at(-1)[1], options: execute.mock.calls.at(-1)[2] });

describe('GET load', () => {
  it('hands the screen to the station and not to the player', async () => {
    await http.get('/device/den/load?play=plex:1&screen=wall');
    expect(sent().query).toEqual({ play: 'plex:1' });
    expect(sent().options).toMatchObject({ screen: 'wall' });
    await http.get('/device/den/load?play=plex:1');
    expect(sent().options).not.toHaveProperty('screen');
  });

  it.each([
    ['an app that names its device', () => { from = { deviceId: 'browser:x', deviceIdSource: 'header' }; }, 'person'],
    ['somebody signed in', () => { from = { user: { sub: 'member' } }; }, 'person'],
    ['a known sender', () => { sender = 'member'; }, 'person'],
    ['a caller that says nothing', () => {}, 'home-automation'],
  ])('takes %s for who they are', async (_, arrive, kind) => {
    arrive();
    await http.get('/device/den/load?play=plex:1');
    expect(sent().options.sendKind).toBe(kind);
  });

  it.each([['SCREEN_UNKNOWN', 400], ['SCREEN_HELD', 409], ['OTHER_SCREEN_ON', 409]])('answers %s with %i and its words', async (code, status) => {
    answer = { ok: false, failedStep: 'load', code, error: 'Why not' };
    const { status: got, body } = await http.get('/device/den/load?play=plex:1&screen=wall');
    expect([got, body]).toEqual([status, { ...answer, message: 'Why not' }]);
  });

  it('answers 200 with ok false for a screen that did not come on, as for any power step', async () => {
    answer = { ok: false, failedStep: 'power', code: 'SCREEN_NOT_ON', screen: { id: 'wall', name: 'Wall' }, otherScreens: [{ id: 'desk', name: 'Desk' }] };
    const { status, body } = await http.get('/device/den/load?play=plex:1');
    expect([status, body]).toEqual([200, answer]);
  });
});

describe('POST load', () => {
  const adopt = body => http.post('/device/den/load').send({ mode: 'adopt', snapshot, ...body });
  it('takes a screen, and a repeat for another screen is not the same request', async () => {
    expect((await adopt({ dispatchId: 'a', screen: 'wall' })).status).toBe(200);
    expect(sent().options).toMatchObject({ screen: 'wall', sendKind: 'home-automation' });
    expect((await adopt({ dispatchId: 'a', screen: 'desk' })).status).toBe(409);
    expect(execute).toHaveBeenCalledTimes(1);
  });
  it.each([['SCREEN_UNKNOWN', 400], ['SCREEN_HELD', 409], ['SCREEN_NOT_ON', 502]])('answers %s with %i', async (code, status) => {
    answer = { ok: false, failedStep: 'load', code, error: 'Why not' };
    expect((await adopt({ dispatchId: code })).status).toBe(status);
  });
});
