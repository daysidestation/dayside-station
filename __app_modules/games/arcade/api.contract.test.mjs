import { observeOutcome } from '../../../tests/_lib/api-contract/observeOutcome.mjs';
import { expect, it, vi } from 'vitest';
import { routerFixture } from '../../../tests/_lib/api-contract/routerFixture.mjs';
import { createArcadeBluetoothRouter } from './server/api/arcadeBluetooth.mjs';
import { createArcadeGameSessionsRouter } from './server/api/arcadeGameSessions.mjs';
import { ArcadeBluetoothService } from './server/application/services/ArcadeBluetoothService.mjs';
import { CheckArcadeGameEligibility } from './server/application/usecases/CheckArcadeGameEligibility.mjs';
import { GrantArcadeGameTime } from './server/application/usecases/GrantArcadeGameTime.mjs';
import { RecordArcadeGameObservation } from './server/application/usecases/RecordArcadeGameObservation.mjs';
import { SummariseArcadeGameUsage } from './server/application/usecases/SummariseArcadeGameUsage.mjs';
import { choosePlacement, parseBezel } from './server/domain/value-objects/OverlayPlacement.mjs';

const bluetooth = '/api/v1/arcade-bluetooth';
const play = '/api/v1/arcade-game-sessions';
const logger = { debug() {}, info() {}, warn() {}, error() {} };
const address = 'AA:BB:CC:DD:EE:FF';
const since = '2030-01-01T00:00:00.000Z';
const observation = { state: 'playing', loaded: true, loadId: 'load-1', observedAt: '2030-01-05T18:00:00.000Z', content: { contentId: 'arcade:example/quest', title: 'Example Quest' } };
const report = { deviceId: 'den-tv', surface: 'browser-emulator', userId: 'member', observation };

/** The controller bridge, the play records and the granted time are memory only. */
async function arcade() {
  const adapter = {
    state: vi.fn(async () => ({ ok: true, adapter: { supported: true, enabled: true, discovering: false }, devices: [], pairing: null, capabilities: { input: true } })),
    command: vi.fn(async () => ({ ok: true, accepted: true })),
  };
  const devices = { 'den-tv': { bluetooth_bridge: { url: 'http://bridge.example', pairing: { steps: ['Hold the pair button'] } } }, bare: {} };
  const recorded = new Map();
  const all = () => [...recorded.values()];
  const sessions = {
    save: vi.fn(async session => { recorded.set(session.id, session); }),
    findOpenForDevice: async id => all().find(row => row.deviceId === id && !row.isEnded()) ?? null,
    listOpen: vi.fn(async () => all().filter(row => !row.isEnded())),
    listForDeviceSince: vi.fn(async id => all().filter(row => row.deviceId === id)),
    listSince: vi.fn(async () => all()),
  };
  const entries = new Map([['member', [{ at: since, deltaMs: 60000, by: null, reason: null }]], ['other', [{ at: since, deltaMs: 120000, by: null, reason: null }]]]);
  const grantLedger = {
    forUserOn: vi.fn(async id => ({ grantedMs: (entries.get(id) ?? []).reduce((sum, row) => sum + row.deltaMs, 0), entries: entries.get(id) ?? [] })),
    append: vi.fn(async (id, _day, row) => { entries.set(id, [...entries.get(id) ?? [], { at: since, ...row }]); }),
  };
  const bezel = parseBezel({ screen: [0.1, 0, 0.7, 1], zones: [{ name: 'right', box: [0.8, 0, 0.2, 1] }] });
  let made = 0;
  const fixture = await routerFixture({ owner: '__app_modules/games/arcade', count: 22, json: true,
    owned: row => row.operation.includes(' ' + bluetooth) || row.operation.includes(' ' + play),
    mount: app => {
      app.use(bluetooth, createArcadeBluetoothRouter({ logger, service: new ArcadeBluetoothService({ deviceFor: id => devices[id] ?? null, adapterFor: () => adapter, logger }) }));
      app.use(play, createArcadeGameSessionsRouter({ logger, sessions, grantLedger,
        recordObservation: new RecordArcadeGameObservation({ sessions, newSessionId: () => 'play-' + ++made, trustedGapMs: 90000, logger }),
        trackers: [{ getHealth: () => [{ deviceId: 'den-tv', lastTickAt: null, lastState: null, degraded: false, lastError: null, consecutiveErrors: 0, consecutiveUnrecordable: 0, unrecordable: false }] }],
        sessionMonitor: { getHealth: () => ({ running: true, staleAfterMs: 1000, intervalMs: 500, lastSweepAt: null, lastErrorAt: null, lastError: null, lostCount: 0 }) },
        grantArcadeGameTime: new GrantArcadeGameTime({ ledger: grantLedger, logger }),
        checkEligibility: new CheckArcadeGameEligibility({ isBlocked: id => id === 'bare', logger }),
        summariseArcadeGameUsage: new SummariseArcadeGameUsage({ sessions, logger }),
        placements: () => ({ gb: { label: 'Handheld', source: bezel.source, screen: bezel.screen, zones: bezel.zones, placement: choosePlacement(bezel) } }) }));
    } });
  return { ...fixture, adapter, sessions, grantLedger };
}

it('lets a grant holder see a controller bridge without letting them drive it', async () => {
  const { as, grant, valid, state, adapter } = await arcade();
  const member = as('member'), one = bluetooth + '/{deviceId}';
  const commands = [['/connect', '/{action}', { address, profile: 'input' }], ['/scan/stop', '/scan/stop', {}]];
  observeOutcome('arcade-bluetooth.deviceId.get', 'invalid-context', await as(null).get(bluetooth + '/den-tv').expect(401));
  observeOutcome('arcade-bluetooth.deviceId.get', 'denied', await member.get(bluetooth + '/den-tv').expect(403));
  await member.head(bluetooth + '/den-tv').expect(403);
  expect(adapter.state).not.toHaveBeenCalled();
  grant('arcade-bluetooth.read');
  expect(valid('get', one, observeOutcome('arcade-bluetooth.deviceId.get', 'positive', await member.get(bluetooth + '/den-tv').expect(200))).guide.steps).toEqual(['Hold the pair button']);
  await member.head(bluetooth + '/den-tv').expect(200);
  valid('get', one, await member.get(bluetooth + '/unknown').expect(404));
  valid('get', one, observeOutcome('arcade-bluetooth.deviceId.get', 'unavailable', await member.get(bluetooth + '/bare').expect(503)));
  for (const [path, , input] of commands) {
    await as(null).post(bluetooth + '/den-tv' + path).send(input).expect(401);
    await member.post(bluetooth + '/den-tv' + path).send(input).expect(403);
  }
  expect(adapter.command).not.toHaveBeenCalled();
  grant('arcade-bluetooth.write');
  for (const [path, route, input] of commands) valid('post', one + route, await member.post(bluetooth + '/den-tv' + path).send(input).expect(202));
  expect(adapter.command.mock.calls).toEqual([['connect', { address, profile: 'input' }], ['scan/stop', {}]]);
  valid('post', one + '/{action}', await member.post(bluetooth + '/den-tv/power').send({}).expect(400));
  for (const status of [409, 501, 502, 504]) {
    adapter.command.mockRejectedValueOnce(Object.assign(new Error('Refused'), { status }));
    valid('post', one + '/{action}', await member.post(bluetooth + '/den-tv/scan').send({}).expect(status));
  }
  state.current = false;
  adapter.command.mockClear();
  await member.post(bluetooth + '/den-tv/scan').send({}).expect(403);
  await member.get(bluetooth + '/den-tv').expect(403);
  expect(adapter.command).not.toHaveBeenCalled();
});

it('keeps recording play separate from reading household play records', async () => {
  const { as, grant, revoke, valid, state, sessions } = await arcade();
  const member = as('member');
  const reads = [['/open', '/open'], ['/devices/den-tv', '/devices/{deviceId}'], ['/devices/den-tv/history?since=' + since, '/devices/{deviceId}/history'], ['/health', '/health'],
    ['/placement', '/placement'], ['/placement?system=gb', '/placement'], ['/usage?since=' + since, '/usage'], ['/eligibility?deviceId=den-tv', '/eligibility']];
  await as(null).post(play + '/observations').send(report).expect(401);
  await member.post(play + '/observations').send(report).expect(403);
  for (const [path] of reads) {
    await as(null).get(play + path).expect(401);
    await member.get(play + path).expect(403);
    await member.head(play + path).expect(403);
  }
  expect(sessions.save).not.toHaveBeenCalled();
  expect(sessions.listSince).not.toHaveBeenCalled();
  grant('arcade-game-sessions.write');
  expect(valid('post', play + '/observations', await member.post(play + '/observations').send(report).expect(200))).toMatchObject({ sessionId: 'play-1', started: true });
  valid('post', play + '/observations', await member.post(play + '/observations').send({}).expect(400));
  await member.get(play + '/open').expect(403);
  revoke('arcade-game-sessions.write');
  grant('arcade-game-sessions.read');
  for (const [path, route] of reads) {
    valid('get', play + route, await member.get(play + path).expect(200));
    await member.head(play + path).expect(200);
  }
  expect((await member.get(play + '/usage')).body.byUser).toEqual([{ key: 'member', playedMs: 0, sessions: 1 }]);
  expect((await member.get(play + '/devices/den-tv')).body.session.id).toBe('play-1');
  expect((await member.get(play + '/eligibility?deviceId=bare')).body.allowed).toBe(false);
  valid('get', play + '/devices/{deviceId}/history', await member.get(play + '/devices/den-tv/history?since=never').expect(400));
  valid('get', play + '/usage', await member.get(play + '/usage?since=never').expect(400));
  valid('get', play + '/placement', await member.get(play + '/placement?system=none').expect(404));
  sessions.listOpen.mockRejectedValueOnce(new Error('unreadable'));
  valid('get', play + '/open', await member.get(play + '/open').expect(500));
  sessions.save.mockClear();
  await member.post(play + '/observations').send(report).expect(403);
  state.current = false;
  await member.get(play + '/usage').expect(403);
  expect(sessions.save).not.toHaveBeenCalled();
});

it('shows granted play time only to its owner', async () => {
  const { as, grant, valid, state, grantLedger } = await arcade();
  const member = as('member'), route = play + '/grants/{userId}';
  await as(null).get(play + '/grants/member').expect(401);
  await member.get(play + '/grants/member').expect(403);
  grant('arcade-game-sessions.read');
  await member.get(play + '/grants/member').expect(403);
  expect(grantLedger.forUserOn).not.toHaveBeenCalled();
  grant('arcade.grants.read');
  grant('arcade.grants.read', 'admin');
  expect(valid('get', route, await member.get(play + '/grants/member?on=2030-01-05').expect(200)).grantedMs).toBe(60000);
  await member.head(play + '/grants/member').expect(200);
  grantLedger.forUserOn.mockClear();
  // Another member's record stays closed, to an administrator holding the same grant as well.
  expect((await member.get(play + '/grants/other').expect(403)).text).not.toContain('120000');
  await member.get(play + '/grants/member?userId=other').expect(403);
  await as('admin').get(play + '/grants/member').expect(403);
  state.current = false;
  await member.get(play + '/grants/member').expect(403);
  expect(grantLedger.forUserOn).not.toHaveBeenCalled();
});

it('lets only an administrator grant play time', async () => {
  const { as, grant, valid, state, grantLedger } = await arcade();
  const route = play + '/grants', input = { userId: 'member', minutes: 30, on: '2030-01-05' };
  const admin = as('admin');
  await as(null).post(route).send(input).expect(401);
  await admin.post(route).send(input).expect(403);
  grant('arcade.issue.write');
  grant('arcade-game-sessions.write', 'admin');
  await as('member').post(route).send(input).expect(403);
  await admin.post(route).send(input).expect(403);
  grant('arcade.issue.write', 'admin');
  await admin.post(route).send({ ...input, userId: 'stranger' }).expect(403);
  await admin.post(route).send({ ...input, by: 'member' }).expect(403);
  expect(grantLedger.append).not.toHaveBeenCalled();
  expect(valid('post', route, await admin.post(route).send(input).expect(200))).toMatchObject({ grantedMs: 1860000, changedMs: 1800000 });
  expect(grantLedger.append).toHaveBeenCalledTimes(1);
  valid('post', route, await admin.post(route).send({ ...input, minutes: 'many' }).expect(400));
  state.current = false;
  await admin.post(route).send(input).expect(403);
  expect(grantLedger.append).toHaveBeenCalledTimes(1);
});
