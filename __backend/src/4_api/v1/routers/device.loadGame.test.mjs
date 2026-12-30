import express from 'express';
import request from 'supertest';
import { describe, expect, it, vi } from 'vitest';
import { DeviceContentDispatchService } from '#apps/devices/services/DeviceContentDispatchService.mjs';
import { createDeviceRouter } from './device.mjs';
import { createSenderOf } from './launch.mjs';

const GAME = 'display=retroarch:gb/sample-game';

/** The router as it is composed, with who signed in and which device the request names. */
function appWith({ result = { ok: true }, user = 'adult-a', header = 'browser:0123456789abcdef', openAtHome } = {}) {
  const execute = vi.fn().mockResolvedValue(result);
  const dispatchService = new DeviceContentDispatchService({ wakeAndLoad: { execute }, configuration: { device: () => null }, logger: {} });
  const app = express();
  app.use((req, _res, next) => {
    if (user) req.user = { sub: user };
    if (openAtHome !== undefined) req.openAtHome = openAtHome;
    if (header) Object.assign(req, { deviceId: header, deviceIdSource: 'header' });
    next();
  });
  app.use('/api/v1/device', createDeviceRouter({ dispatchService, senderOf: createSenderOf((id) => (id === 'phone-a' ? 'adult-a' : null)) }));
  return { execute, load: (query) => request(app).get('/api/v1/device/tv/load?' + query) };
}

describe('GET /api/v1/device/:id/load: a game', () => {
  it('passes the player and the start, and who sends it apart from them', async () => {
    const { load, execute } = appWith();
    expect((await load(GAME + '&player=child-a&start=new')).status).toBe(200);
    expect(execute).toHaveBeenCalledWith('tv', { display: 'retroarch:gb/sample-game', player: 'child-a', start: 'new' }, expect.objectContaining({ senderId: 'adult-a' }));
  });

  it('nobody can say in the request who they are', async () => {
    const { load, execute } = appWith({ user: null });
    await load(GAME + '&senderId=adult-a');
    expect(execute.mock.calls[0][2]).not.toHaveProperty('senderId');
  });

  it.each([
    ['a phone of their own', { header: 'fleet:phone-a' }, 'adult-a'],
    ['a shared screen, whoever is signed in there', { header: 'fleet:tv' }, undefined],
    ['a page that does not say where it runs', { header: null }, undefined],
    ['a signed device', { user: null, header: 'fleet:tv' }, undefined],
  ])('the sender on %s', async (_name, who, sender) => {
    const { load, execute } = appWith(who);
    await load(GAME);
    expect(execute.mock.calls[0][2].senderId).toBe(sender);
  });

  it.each([
    ['somebody signed in on a shared screen, at home', { header: 'fleet:tv', openAtHome: true }, { account: 'adult-a', atHome: true }],
    ['nobody signed in, at home', { user: null, openAtHome: true }, { account: null, atHome: true }],
    ['nobody signed in, elsewhere', { user: null, openAtHome: false }, { account: null, atHome: false }],
    ['nobody signed in, under Enforce, where nobody says who is at home', { user: null }, { account: null, atHome: false }],
  ])('says who asks: %s', async (_name, who, asker) => {
    const { load, execute } = appWith(who);
    await load(GAME + '&player=child-a&atHome=1');
    expect(execute.mock.calls[0][2].asker).toEqual(asker);
  });

  it.each([
    ['PLAYER_UNKNOWN', 400], ['BAD_START', 400],
    ['PLAYER_NOT_YOURS', 409], ['GAME_OWNED', 409], ['GAME_OPENING', 409], ['PLAY_TIME_NEEDED', 409], ['NOT_ELIGIBLE', 409],
    ['OUTSIDE_SCHEDULE', 409], ['SCHEDULE_UNREADABLE', 409], ['SUPERVISION_APPROVAL_REQUIRED', 409],
    ['UNSUPPORTED', 422], ['CONTENT_NOT_FOUND', 422],
  ])('%s is answered with %i, and the words', async (code, status) => {
    const { load } = appWith({ result: { ok: false, failedStep: 'load', code, error: 'the words' } });
    const response = await load(GAME);
    expect(response.status).toBe(status);
    expect(response.body).toMatchObject({ ok: false, code, error: 'the words' });
    // An app installed before games could be sent shows a refusal's `message`, and reads any other 409 as "is off".
    expect(response.body.message).toBe(status === 422 ? undefined : 'the words');
  });
});
