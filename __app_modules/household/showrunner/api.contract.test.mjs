import { observeOutcome } from '../../../tests/_lib/api-contract/observeOutcome.mjs';
import { mkdtempSync, mkdirSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import path from 'node:path';
import express from 'express';
import request from 'supertest';
import { expect, it, vi } from 'vitest';
import { NodeApplicationScheduler } from '#adapters/scheduling/NodeApplicationScheduler.mjs';
import { routerFixture } from '../../../tests/_lib/api-contract/routerFixture.mjs';
import { createShowrunner, signedInPerson } from './server/composition/showrunner.mjs';

const root = '/api/v1/showrunner';
const logger = { debug() {}, info() {}, warn() {}, error() {} };
const profiles = { member: { roles: ['parent'] }, owner: { type: 'owner' }, other: { roles: ['child'] }, admin: { roles: ['sysadmin'] } };

const SHOW = `
title: Winter show
date: 2026-12-24
rooms:
  piano: { label: Piano, device: piano-tablet, kind: piano }
  hall: { label: Hall, device: hall-tv, kind: screen, rest: art:winter }
scenes:
  - id: concert
    title: Concert
    type: performers
    room: piano
    performers: [{ person: other, piece: Jingle Bells, content: "files:jingle.musicxml" }]
  - { id: dinner, title: Dinner, type: ambient, room: hall, look: "art:winter" }
`;

/** The real module over stand-in devices: nothing here wakes or plays anything. */
function module({ show = SHOW, ...ports } = {}) {
  const directory = mkdtempSync(path.join(tmpdir(), 'showrunner-'));
  if (show) { mkdirSync(path.join(directory, 'shows')); writeFileSync(path.join(directory, 'shows', 'winter.yml'), show); }
  const sendCommand = vi.fn(async () => ({ ok: true }));
  const showrunner = createShowrunner({
    directory, householdId: 'home', userService: { getProfile: (id) => profiles[id] ?? null }, displayName: (_profile, id) => id, deviceKnown: () => true,
    contentCatalog: { resolve: async (ref) => ({ source: 'files', localId: ref }), findItem: async () => ({ item: { title: 'x' }, presence: 'found' }) },
    artService: { getPreset: async () => ({ kind: 'found', value: {} }) },
    sessions: { getSnapshot: () => null, transport: async () => ({ ok: true }), input: async () => ({ ok: true }) }, sendCommand,
    screen: { setOverride: async () => ({}), clearOverride() {} },
    tracker: { current: () => ({ scene: { kind: 'art', ref: 'art:winter', ready: true, paused: false }, lastSeen: Date.now() }) },
    wakeAndLoad: { execute: vi.fn() },
    fleet: { state: async () => ({ state: { power: { displays: { tv: 'on' } } } }), volume: async (_id, level) => ({ kind: 'ok', result: { ok: true }, level }), volumeState: async () => ({ kind: 'ok', result: { ok: true, level: 20 } }) },
    receivers: { isFresh: () => true, isWarm: () => true }, hasActiveCall: () => false, scheduler: new NodeApplicationScheduler(),
    publish() {}, newId: () => crypto.randomUUID(), logger, ...ports,
  });
  showrunner.stop();
  return { ...showrunner, sendCommand };
}

async function mounted() {
  let showrunner;
  const fixture = await routerFixture({ owner: '__app_modules/household/showrunner', count: 9, json: false, owned: () => true,
    mount: (app) => {
      showrunner = module(); // inside the capture, which notes the file each route comes from
      app.use(root, showrunner.router);
    } });
  return { ...fixture, sendCommand: showrunner.sendCommand };
}

const calls = [
  ['get', '/'], ['head', '/'], ['get', '/live'], ['head', '/live'],
  ['post', '/open', { showId: 'winter' }], ['post', '/scene', { sceneId: 'dinner', tapId: 'a' }],
  ['post', '/trigger', { sceneId: 'dinner', triggerId: 'look', tapId: 'b' }], ['post', '/control', { sceneId: 'dinner', action: 'volume', value: 30, tapId: 'c' }],
  ['post', '/end'],
];
const at = (route) => root + (route === '/' ? '' : route);
const send = (as, account, [method, route, body]) => { const call = as(account)[method](at(route)); return body ? call.send(body) : call; };

it('needs a signed-in caller with the grant, who may also run shows', async () => {
  const { as, grant, sendCommand, valid, compiled } = await mounted();
  const observe = ([method, route], scenario, response) => {
    const op = method.toUpperCase() + ' ' + at(route);
    return observeOutcome(compiled.operations.find(row => row.operation === op).operationId, scenario, response);
  };
  for (const call of calls) {
    expect(observe(call, 'invalid-context', await send(as, null, call)).status, 'signed out ' + call[1]).toBe(401);
    expect(observe(call, 'denied', await send(as, 'member', call)).status, 'no grant ' + call[1]).toBe(403);
  }
  for (const action of ['showrunner.read', 'showrunner.write']) for (const account of ['member', 'other', 'admin']) grant(action, account);
  for (const call of calls) for (const account of ['other', 'admin']) expect((await send(as, account, call)).status, account + ' ' + call[1]).toBe(403);
  expect(sendCommand).not.toHaveBeenCalled();
  for (const call of calls) {
    const response = observe(call, 'positive', await send(as, 'member', call));
    expect(response.status, call[1] + ' ' + JSON.stringify(response.body)).toBe(200);
    expect(response.headers['cache-control']).toContain('no-store');
    if (call[0] !== 'head') valid(call[0], at(call[1]), response);
    if (call[0] === 'post' && !['/open', '/end'].includes(call[1])) expect(response.body).toMatchObject({ ok: true, status: 'on', live: { sceneId: 'dinner' } });
  }
});

it('answers what it cannot do as declared', async () => {
  const { as, grant, valid, sendCommand } = await mounted();
  grant('showrunner.read'); grant('showrunner.write');
  const post = async (route, body, status) => { const response = await as('member').post(root + route).send(body); expect(response.status, route + JSON.stringify(body)).toBe(status); return valid('post', root + route, response); };
  await post('/open', {}, 400);
  await post('/open', { showId: '../state' }, 404);
  await post('/open', { showId: 'winter' }, 200);
  await post('/scene', { sceneId: 'dinner' }, 400);
  for (const rooms of [[], 'hall', ['']]) await post('/scene', { sceneId: 'dinner', tapId: 'r', rooms }, 400);
  await post('/scene', { sceneId: 'nowhere', tapId: 'a' }, 404);
  await post('/trigger', { sceneId: 'concert', triggerId: 'p0.solo', tapId: 'b' }, 404);
  for (const body of [{ action: 'explode' }, { action: 'volume' }, { action: 'volume', value: 101 }, { action: 'volume', value: '5' }]) await post('/control', { sceneId: 'dinner', tapId: 'c', ...body }, 400);
  sendCommand.mockResolvedValue({ ok: false, code: 'DEVICE_REFUSED', error: 'Timeout waiting for ack' });
  expect(await post('/scene', { sceneId: 'concert', tapId: 'd' }, 200)).toMatchObject({ ok: false, status: 'failed', reason: 'The piano tablet is not answering. Is it on?', live: { sceneId: null } });
  sendCommand.mockResolvedValue({ ok: true });
  await post('/scene', { sceneId: 'concert', tapId: 'e' }, 200);
  expect(await post('/trigger', { sceneId: 'concert', triggerId: 'p0.announce', tapId: 'f' }, 200)).toMatchObject({ ok: true, live: { rooms: { piano: { now: { triggerId: 'p0.announce' } } } } });
  expect(sendCommand).toHaveBeenLastCalledWith('piano-tablet', 'stage', { action: 'up-next', userId: 'other', piece: 'Jingle Bells' }, expect.any(String));
});

it('takes the older sign-in, and nobody for being at home or for holding a device', async () => {
  const app = express();
  app.use((req, _res, next) => { Object.assign(req, JSON.parse(req.get('X-Who') ?? '{}')); next(); });
  app.use(root, module({ show: null }).router);
  const ask = async (who) => (await request(app).get(root).set('X-Who', JSON.stringify(who))).status;
  expect(await ask({ user: { sub: 'member', hid: 'home' } })).toBe(200);
  expect(await ask({ user: { sub: 'other', hid: 'home' } })).toBe(403);
  expect(await ask({ user: { sub: 'member', hid: 'elsewhere' } })).toBe(401);
  expect(await ask({ roles: ['sysadmin'] })).toBe(401);
  expect(await ask({ authIdentity: { householdId: 'home', actor: { kind: 'device', id: 'member' } }, user: { sub: 'member', hid: 'home' } })).toBe(401);
  expect(signedInPerson({ authIdentity: { householdId: 'home', actor: { kind: 'account', id: 'account-1' }, membership: { personId: 'person-1', storageKey: 'member' } } }, 'home')).toBe('member');
});


it.each(['session', 'grant', 'role'])('rechecks a phone’s %s after the screen answers its power check', async revoked => {
  const app = express();
  const power = Promise.withResolvers();
  const state = vi.fn(() => power.promise);
  let allowed = true;
  const identity = { householdId: 'home', actor: { kind: 'account', id: 'operator' },
    membership: { storageKey: 'member' }, session: { id: 's1' } };
  const { service, router, sendCommand } = module({
    userService: { getProfile: () => allowed || revoked !== 'role' ? profiles.member : profiles.other },
    fleet: { state, volumeState: async () => null },
    scopedAuth: { routes: { isCurrent: () => true },
      sessionStore: { resolve: () => allowed || revoked !== 'session' },
      accessService: { authorize: async () => ({ effect: allowed || revoked !== 'grant' ? 'allow' : 'deny' }) } },
  });
  app.use(root, (req, _res, next) => { req.authIdentity = identity; next(); }, router);
  await service.open('winter');
  const response = request(app).post(root + '/scene').send({ sceneId: 'dinner', tapId: 'first' }).then(result => result);
  await vi.waitFor(() => expect(state).toHaveBeenCalledOnce());
  allowed = false;
  power.resolve({});
  expect((await response).status).toBe(403);
  expect(sendCommand).not.toHaveBeenCalled();
  expect((await service.live()).sceneId).toBeNull();
});

// One installation, two households: scoped sign-in is on for `scoped-home`
// only. The household still on the older sign-in keeps its admin.
it('asks for a scoped session only in a household where scoped sign-in is on', async () => {
  const authorize = vi.fn(async () => ({ effect: 'allow' }));
  const resolve = vi.fn(() => true);
  const scopedAuth = { routes: { enabledFor: req => req.householdId === 'scoped-home', isCurrent: () => true },
    sessionStore: { resolve }, accessService: { authorize } };
  const serve = (householdId) => {
    const { router } = module({ householdId, scopedAuth });
    return async (identity, call = ['get', '/']) => {
      const app = express();
      app.use(root, (req, _res, next) => { Object.assign(req, { householdId }, identity); next(); }, router);
      return (await request(app)[call[0]](root + call[1]).send(call[2])).status;
    };
  };
  const tap = ['post', '/open', { showId: 'winter' }];

  const older = serve('older-home');
  expect(await older({ user: { sub: 'member', hid: 'older-home' } })).toBe(200);
  expect(await older({ user: { sub: 'member', hid: 'older-home' } }, tap)).toBe(200);
  expect(await older({ user: { sub: 'member', hid: 'older-home', exp: 1 } })).toBe(403);
  expect(await older({ user: { sub: 'other', hid: 'older-home' } })).toBe(403);
  expect(resolve).not.toHaveBeenCalled();
  expect(authorize).not.toHaveBeenCalled();

  const scoped = serve('scoped-home');
  const account = { householdId: 'scoped-home', actor: { kind: 'account', id: 'account-1' },
    membership: { storageKey: 'member' }, session: { id: 's1' } };
  expect(await scoped({ user: { sub: 'member', hid: 'scoped-home' } })).toBe(403);
  expect(await scoped({ authIdentity: account })).toBe(200);
  expect(await scoped({ authIdentity: account }, tap)).toBe(200);
  expect(resolve).toHaveBeenCalledWith({ householdId: 'scoped-home', accountId: 'account-1', sid: 's1' });
  expect(authorize).toHaveBeenCalled();
  expect(await scoped({ authIdentity: { ...account, session: undefined } })).toBe(403);
});
