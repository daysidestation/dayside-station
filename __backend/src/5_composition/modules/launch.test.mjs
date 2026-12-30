import { randomUUID } from 'node:crypto';
import { readFileSync } from 'node:fs';
import express from 'express';
import request from 'supertest';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { deviceResolver } from '#api/middleware/deviceResolver.mjs';
import { unscopedHousehold } from '../../../../tests/isolated/api/access/_unscopedHousehold.mjs';
import { LaunchOrders } from '../../../../__capabilities/device-dispatch/server/application/LaunchOrders.mjs';
import { createGamePlayers } from './gamePlayers.mjs';
import { createLaunch } from './launch.mjs';

const app = readFileSync(new URL('../../app.mjs', import.meta.url), 'utf8');
const quiet = { info() {}, warn() {}, error() {}, debug() {}, child: () => quiet };

/** The text of the one `name({ ... })` call in app.mjs: its argument. */
function argumentOf(name) {
  expect(app.split(name + '({')).toHaveLength(2);
  const start = app.indexOf(name + '({') + name.length + 1;
  let depth = 0;
  for (let end = start; end < app.length; end += 1) {
    if (app[end] === '{') depth += 1;
    if (app[end] === '}' && (depth -= 1) === 0) return app.slice(start, end + 1);
  }
  throw new Error('no end');
}
/** That argument, built from these values of app.mjs. A name that is not among them throws. */
const evaluated = (name, values) => new Function(...Object.keys(values), `return (${argumentOf(name)});`)(...Object.values(values));

const contentId = 'retroarch:gb/sample-game';
const item = { title: 'Sample game', launchIntent: { target: 't/a', params: {} } };
const closed = { sunday: [] };

describe('the launch service, wired as app.mjs wires it', () => {
  let house, values, launched, server;
  beforeEach(() => {
    house = unscopedHousehold(null);
    // Only what the wiring may ask for; any other name fails.
    const configService = Object.assign(Object.create(house.configService), {
      reloadHouseholdAppConfig: vi.fn((id, name) => (id === 'home' && name === 'games' ? { schedule: closed } : null)),
      getHouseholdTimezone: vi.fn(() => 'UTC'),
      getDeviceConfig: id => ({
        'phone-a': { type: 'phone', owner: 'adult-b' }, 'inbox-a': { owner: 'adult-b', content_control: { provider: 'phone-inbox' } },
        'laptop-a': { type: 'computer', owner: 'adult-b' }, 'den-tv': {}, 'hall-tv': { type: 'shield-tv', owner: 'adult-b' },
      })[id] ?? null,
    });
    launched = vi.fn(async () => {});
    values = {
      householdId: 'home', configService, rootLogger: quiet, prepareLaunch: vi.fn(async () => {}),
      contentServices: { contentCatalog: { resolve: id => id, getItem: async () => item } },
      adbLauncher: { canLaunch: async () => true, launch: launched },
      parentalSupervision: { enabled: false },
      gamePlayers: createGamePlayers({ householdId: 'home', configService: house.configService, dataService: house.dataService }),
      arcadeGameSessionTracking: { recordLaunch: vi.fn(), checkEligibility: { execute: vi.fn(async () => ({ allowed: true, reasons: [] })) } },
      launchOrders: new LaunchOrders({ newId: randomUUID }),
    };
    const { router } = createLaunch(evaluated('createLaunch', values));
    server = express().use(express.json(), deviceResolver(), (req, _res, next) => {
      if (req.get('x-signed-in')) req.user = { sub: req.get('x-signed-in') };
      next();
    }, router);
  });
  afterEach(() => house.remove());

  const launch = (user, from = 'browser:abc') => request(server).post('/').set({ 'x-signed-in': user, 'X-Dayside-Device': from }).send({ contentId, targetDeviceId: 'den-tv' });
  const intent = query => request(server).get('/intent/' + contentId).query(query);

  it('lets a parent start a game outside the hours, from their own device, and asks the arcade in their name', async () => {
    expect((await launch('adult-b')).status).toBe(200);
    expect((await launch('adult-b', 'fleet:phone-a')).status).toBe(200);
    expect(launched).toHaveBeenCalledTimes(2);
    expect(values.arcadeGameSessionTracking.checkEligibility.execute).toHaveBeenCalledWith({ userId: 'adult-b', deviceId: 'den-tv', contentId });
  });

  it('knows an owned device by its kind: a phone or a computer, never a TV', async () => {
    const ask = async id => [(await launch('adult-b', 'fleet:' + id)).status, (await intent({ device: id }).set({ 'x-signed-in': 'adult-b', 'X-Dayside-Device': 'fleet:' + id })).status];
    for (const id of ['phone-a', 'inbox-a', 'laptop-a']) expect([id, ...await ask(id)]).toEqual([id, 200, 200]);
    expect(await ask('hall-tv')).toEqual([409, 409]);
  });

  it('finds the member behind the login name a device belongs to', async () => {
    const gamePlayers = { isParent: id => id === 'person-7', memberForLogin: name => (name === 'adult-b' ? 'person-7' : null) };
    const { router } = createLaunch(evaluated('createLaunch', { ...values, gamePlayers }));
    const scoped = express().use(express.json(), deviceResolver(), (req, _res, next) => { req.user = { sub: req.get('x-signed-in') }; next(); }, router);
    const from = user => request(scoped).post('/').set({ 'x-signed-in': user, 'X-Dayside-Device': 'fleet:phone-a' }).send({ contentId, targetDeviceId: 'den-tv' });
    expect((await from('person-7')).status).toBe(200);
    expect((await from('adult-b')).status).toBe(409);
  });

  it('binds a child, and a parent\'s session on a shared screen', async () => {
    for (const refused of [await launch('child-c'), await launch('adult-b', 'fleet:den-tv')]) {
      expect(refused).toMatchObject({ status: 409, body: { code: 'OUTSIDE_SCHEDULE' } });
    }
    expect(launched).not.toHaveBeenCalled();
  });

  it('a game opened by hand follows the play hours, but not for a parent on a device of their own', async () => {
    const { startCheck } = createLaunch(evaluated('createLaunch', values));
    const page = express().use(deviceResolver(), (req, _res, next) => { if (req.get('x-signed-in')) req.user = { sub: req.get('x-signed-in') }; next(); },
      (req, res) => startCheck(req, { contentId: 'arcade:gb/sample-game' }).then(() => res.send('yes'), error => res.status(error.status).json(error.code)));
    const open = async (user, from) => (await request(page).get('/').set({ ...(user && { 'x-signed-in': user }), ...(from && { 'X-Dayside-Device': from }) })).status;
    for (const [user, from] of [['adult-b', 'browser:abc'], ['adult-b', 'fleet:phone-a'], ['adult-b', 'fleet:laptop-a']]) expect([from, await open(user, from)]).toEqual([from, 200]);
    for (const [user, from] of [[null, 'fleet:den-tv'], ['adult-b', 'fleet:den-tv'], ['adult-b', 'fleet:hall-tv'], ['adult-b', null], ['child-c', 'browser:abc'], [null, 'browser:abc']]) {
      expect([user, from, await open(user, from)]).toEqual([user, from, 409]);
    }
    values.configService.reloadHouseholdAppConfig.mockReturnValue({});
    expect(await open(null, 'fleet:den-tv')).toBe(200);
  });

  it('gives the emulator that check, once it is there', () => {
    expect(argumentOf('createEmulatorRuntime')).toContain('startCheck: (req, start) => launch.startCheck(req, start),');
  });

  it('takes the sender of an order the client ingress gave out', async () => {
    const order = values.launchOrders.mint({ deviceId: 'den-tv', contentId, senderId: 'adult-b' });
    expect((await intent({ device: 'den-tv', order })).status).toBe(200);
    expect((await intent({ device: 'den-tv', order })).status).toBe(409);
  });

  it('tells the play meter who started a game, whichever way, and nobody for a sender it does not know', async () => {
    const { recordLaunch } = values.arcadeGameSessionTracking;
    const started = startedBy => [{ deviceId: 'den-tv', contentId: 'arcade:gb/sample-game', startedBy }];
    await launch('adult-b');
    const order = values.launchOrders.mint({ deviceId: 'den-tv', contentId, senderId: 'adult-b' });
    await intent({ device: 'den-tv', order });
    expect(recordLaunch.mock.calls).toEqual([started('adult-b'), started('adult-b')]);
    values.configService.reloadHouseholdAppConfig.mockReturnValue({});
    await intent({ device: 'den-tv' });
    await launch('adult-b', 'fleet:den-tv');
    expect(recordLaunch.mock.calls.slice(2)).toEqual([started(null), started(null)]);
  });

  it('tells the play meter nothing of a start that did not happen, or of something that is no game', async () => {
    await launch('child-c');
    launched.mockRejectedValueOnce(new Error('adb down'));
    await launch('adult-b');
    await request(server).post('/').set({ 'x-signed-in': 'adult-b', 'X-Dayside-Device': 'browser:abc' }).send({ contentId: 'app:sample', targetDeviceId: 'den-tv' });
    expect(launched).toHaveBeenCalledTimes(2);
    expect(values.arcadeGameSessionTracking.recordLaunch).not.toHaveBeenCalled();
  });

  it('under supervision its guard decides about the screen that will show the game', async () => {
    const authorize = async ({ deviceId }) => { throw Object.assign(new Error('blocked'), { code: `BLOCKED_ON_${deviceId}` }); };
    const parentalSupervision = { enabled: true, guard: { authorize }, resolveContext: async () => ({ deviceId: 'hall-tv' }) };
    const { launchService } = createLaunch(evaluated('createLaunch', { ...values, parentalSupervision }));
    await expect(launchService.authorizeStart({ contentId, deviceId: 'den-tv', accessContext: { deviceId: 'hall-tv' } }))
      .rejects.toMatchObject({ code: 'BLOCKED_ON_den-tv' });
  });
});

describe('what app.mjs gives the parts around it', () => {
  it('declares every name before the launch service is built', () => {
    const built = app.indexOf('createLaunch({');
    for (const name of ['launchOrders', 'gamePlayers', 'arcadeGameSessionTracking', 'adbLauncher', 'parentalSupervision', 'contentServices', 'prepareLaunch', 'rootLogger']) {
      const declared = app.search(new RegExp(`(?:const|let) (?:\\{[^}]*\\b)?${name}\\b`));
      expect([name, declared > 0 && declared < built]).toEqual([name, true]);
    }
  });

  it('mounts the routes', () => {
    expect(app).toContain(`const launch = createLaunch(${argumentOf('createLaunch')});\n  v1Routers.launch = launch.router;`);
  });

  it('shares one set of orders, and the one session reader, with the client ingress', () => {
    const orders = new LaunchOrders(evaluated('new LaunchOrders', { crypto, installationClock: { epoch: Date.now } }));
    expect(orders.mint({ deviceId: 'den-tv', contentId, senderId: 'adult-b' })).toEqual(expect.any(String));
    const ingress = argumentOf('registerClientIngress');
    expect(ingress).toMatch(/^\s*launchOrders,$/m);
    expect(ingress).toMatch(/^\s*signedIn,$/m);
    expect(app.indexOf('const signedIn =')).toBeLessThan(app.indexOf('registerClientIngress({'));
    expect(app.indexOf('const signedIn =')).toBeGreaterThan(0);
  });

  it('gives the arcade the household\'s timezone, its parents and who sent a game', () => {
    const arcade = argumentOf('createArcadeGameSessionTracking');
    expect(arcade).toContain('timezoneFor: () => configService.getHouseholdTimezone(householdId),');
    expect(arcade).toContain('isParent: gamePlayers.isParent,');
    const market = argumentOf('economyApi.market.bind');
    expect(market).toContain('arcadeParent: gamePlayers.isParent,');
    expect(app.indexOf('const gamePlayers =')).toBeLessThan(app.indexOf('economyApi.market.bind({'));
    expect(arcade).toContain('sendFor: emulatorRuntime.sentGames.sendFor,');
    expect(arcade).toContain('onClosed: emulatorRuntime.sentGames.close,');
    expect(app.indexOf('const emulatorRuntime =')).toBeLessThan(app.indexOf('createArcadeGameSessionTracking({'));
    expect(app.indexOf('const gamePlayers =')).toBeLessThan(app.indexOf('createArcadeGameSessionTracking({'));
  });
});
