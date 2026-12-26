import { existsSync, mkdtempSync, readFileSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import yaml from 'js-yaml';
import { afterEach, beforeEach, expect, it, vi } from 'vitest';
import { routerFixture } from '../../tests/_lib/api-contract/routerFixture.mjs';
import { createHomeAssistantBridgeModule } from './server/composition.mjs';

const base = '/api/v1/home-assistant', admin = base + '/admin';
const exposed = { gates: [{ id: 'chores.done', subject: { kind: 'learner', id: 'learner-1' }, name: 'Chores done' }],
  triggers: [{ location: 'den', type: 'nfc', value: '04a1', name: 'Story card', inbound: true }, { location: 'den', type: 'nfc', value: '04b2', name: 'Song card', outbound: true, inbound: false }] };
const logger = { debug() {}, info() {}, warn() {}, error() {} };
let root;
beforeEach(() => { root = mkdtempSync(join(tmpdir(), 'ha-contract-')); });
afterEach(() => { rmSync(root, { recursive: true, force: true }); });

/** The real bridge over files in a temp folder. `press` stands in for the trigger dispatcher that acts in the home. */
const mounted = async () => {
  const file = join(root, 'home-assistant-bridge.yml'), press = vi.fn(async () => ({ ok: true })), clock = { t: 1_000_000 };
  const gates = vi.fn(async () => ({ currentRevision: 1, definitions: [{ id: 'chores.done', subjectKinds: ['learner'] }], items: [{ evaluation: { gateId: 'chores.done', subject: { kind: 'learner', id: 'learner-1' }, state: 'satisfied', reasons: [], period: { kind: 'local_day', id: 'd', startsAt: 0, endsAt: 10_000_000 }, validUntil: null, householdRevision: 1 } }] }));
  const read = vi.fn(() => existsSync(file) ? yaml.load(readFileSync(file, 'utf8')) : null);
  let bridge;
  const fixture = await routerFixture({ owner: '__capabilities/home-assistant-bridge', count: 19, owned: row => row.surfaceId === 'http.home-assistant',
    people: { owner: ['owner'], admin: ['admin'], member: ['member'], other: ['member'] },
    mount: app => {
      // Sign-in resolves these roles from the membership.
      app.use((req, _res, next) => { if (req.authIdentity) req.roles = req.authIdentity.membership.roles; next(); });
      bridge = createHomeAssistantBridgeModule({ householdId: 'home', logger, clock: { now: () => clock.t },
        configService: { reloadHouseholdAppConfig: read, getHouseholdAppConfigPath: () => file, getHouseholdPath: (relative, household) => join(root, household, relative), getAllHouseholdIds: () => ['home'] },
        eventBus: { subscribe: () => () => {}, subscribePattern: () => () => {} }, stateGates: { getCurrentGates: gates, listSubjects: async () => [{ kind: 'learner', id: 'learner-1' }] },
        triggerDispatchService: { handleEvent: press }, getTriggerConfig: () => ({ nfc: { locations: { den: {} }, tags: { '04a1': { global: { note: 'Story' } } } } }),
        scheduler: { after: () => () => {}, every: () => () => {}, withDeadline: work => work } });
      app.use(base, bridge.router);
    } });
  const pairing = async () => {
    fixture.grant('admin.home-assistant.write', 'admin');
    const { body: { code } } = await fixture.as('admin').post(admin + '/pairings/code').expect(200);
    const { body } = await fixture.as(null).post(base + '/pair').send({ code, label: 'Fixture' }).expect(200);
    return { id: body.pairingId, by: request => request.set('Authorization', 'Bearer ' + body.token) };
  };
  return { ...fixture, bridge, press, gates, read, clock, file, pairing };
};

it('lets a granted household owner read the bridge administration data', async () => {
  const { as, grant } = await mounted();
  grant('admin.home-assistant.read', 'owner');
  await as('owner').get(admin + '/exposure').expect(200);
});

it('lets only an administrator holding the read grant see what is exposed and paired', async () => {
  const { as, grant, valid, state, read, gates, pairing } = await mounted();
  const reads = ['exposure', 'candidates', 'preview', 'pairings'].map(name => admin + '/' + name);
  for (const path of reads) await as(null).get(path).expect(401);
  grant('admin.home-assistant.read', 'member');
  grant('admin.home-assistant.write', 'admin');
  for (const path of reads) {
    await as('member').get(path).expect(403);
    await as('admin').get(path).expect(403);
  }
  expect(read).not.toHaveBeenCalled();
  expect(gates).not.toHaveBeenCalled();
  await pairing();
  await as('admin').put(admin + '/exposure').send(exposed).expect(200);
  grant('admin.home-assistant.read', 'admin');
  for (const path of reads) {
    const { length } = Object.keys(valid('get', path, await as('admin').get(path).expect(200)));
    expect(length).toBeGreaterThan(0);
    await as('admin').head(path).expect(200);
  }
  gates.mockRejectedValue(Object.assign(new Error('no policy'), { code: 'POLICY_UNAVAILABLE', status: 503 }));
  expect(valid('get', admin + '/candidates', await as('admin').get(admin + '/candidates').expect(200)).errors).toHaveLength(1);
  valid('get', admin + '/preview', await as('admin').get(admin + '/preview').expect(503));
  state.current = false;
  for (const path of reads) await as('admin').get(path).expect(403);
});

it('lets only an administrator holding the write grant change exposure and pairings', async () => {
  const { as, grant, valid, state, file, pairing } = await mounted();
  const save = caller => caller.put(admin + '/exposure').send(exposed), code = caller => caller.post(admin + '/pairings/code'), drop = (caller, id = 'x') => caller.delete(admin + '/pairings/' + id);
  for (const change of [save, code, drop]) await change(as(null)).expect(401);
  grant('admin.home-assistant.write', 'member');
  grant('admin.home-assistant.read', 'admin');
  for (const change of [save, code, drop]) {
    await change(as('member')).expect(403);
    await change(as('admin')).expect(403);
  }
  expect(existsSync(file)).toBe(false);
  grant('admin.home-assistant.write', 'admin');
  expect(valid('put', admin + '/exposure', await save(as('admin')).expect(200)).triggers).toHaveLength(2);
  valid('put', admin + '/exposure', await as('admin').put(admin + '/exposure').send({ triggers: [{ location: 'den' }] }).expect(400));
  valid('post', admin + '/pairings/code', await code(as('admin')).expect(200));
  const paired = await pairing();
  await paired.by(as(null).get(base + '/manifest')).expect(200);
  await drop(as('admin'), paired.id).expect(204);
  // A revoked pairing stops working at once.
  await paired.by(as(null).get(base + '/manifest')).expect(401);
  valid('delete', admin + '/pairings/{id}', await drop(as('admin'), paired.id).expect(404));
  state.current = false;
  for (const change of [save, code, drop]) await change(as('admin')).expect(403);
});

// No saved grant applies below: the pairing credential is the authority.
it('pairs only with a current code, five tries a minute', async () => {
  const { as, grant, valid, clock, pairing } = await mounted();
  const pair = (body, caller = as(null)) => caller.post(base + '/pair').send(body);
  grant('home-assistant.write', 'owner');
  await pair({ code: 'WRONG' }, as('owner')).expect(403);
  valid('post', base + '/pair', await pair({ code: 'WRONG' }).expect(401));
  await pairing();
  grant('admin.home-assistant.write', 'admin');
  const { body: { code } } = await as('admin').post(admin + '/pairings/code').expect(200);
  valid('post', base + '/pair', await pair({ code }).expect(200));
  // A code works once.
  await pair({ code }).expect(401);
  await pair({ code }).expect(401);
  valid('post', base + '/pair', await pair({ code }).expect(429));
  clock.t += 60_000;
  await pair({ code }).expect(401);
});

it('shows exposed entities only to a paired Home Assistant', async () => {
  const { as, grant, valid, compiled, bridge, gates, pairing } = await mounted();
  const reads = ['/manifest', '/state', '/stream'].map(name => base + name);
  grant('home-assistant.read', 'owner');
  for (const path of reads) {
    await as(null).get(path).expect(401);
    await as(null).get(path).set('Authorization', 'Bearer other').expect(401);
    await as('owner').get(path).expect(403);
  }
  expect(gates).not.toHaveBeenCalled();
  const { by, id } = await pairing();
  await as('admin').put(admin + '/exposure').send(exposed).expect(200);
  expect(valid('get', base + '/manifest', await by(as(null).get(base + '/manifest')).expect(200)).entities).toHaveLength(3);
  expect(Object.values(valid('get', base + '/state', await by(as(null).get(base + '/state')).expect(200)).entities)[0].on).toBe(true);
  valid('get', base + '/state', await as(null).get(base + '/state').expect(401));
  for (const path of reads) await by(as(null).head(path)).expect(200);
  gates.mockRejectedValueOnce(Object.assign(new Error('no policy'), { code: 'POLICY_UNAVAILABLE', status: 503 }));
  valid('get', base + '/state', await by(as(null).get(base + '/state')).expect(503));
  // A live credential must not work beside a signed-in account.
  await by(as('owner').get(base + '/state')).expect(403);
  const streaming = by(as(null).get(base + '/stream')).then(response => response);
  await vi.waitFor(() => expect(bridge.hub.isConnected(id)).toBe(true));
  bridge.dispose();
  const stream = await streaming;
  expect(stream.status).toBe(200);
  expect(stream.headers['content-type']).toMatch(/^text\/event-stream/);
  expect(compiled.openApi.paths[base + '/stream'].get.responses[200].content).toHaveProperty(['text/event-stream']);
  expect(stream.text).toMatch(/event: hello\n/);
});

it('presses a trigger only for a paired Home Assistant and only when it is exposed for pressing', async () => {
  const { as, grant, valid, press, clock, pairing } = await mounted();
  const { by } = await pairing();
  await as('admin').put(admin + '/exposure').send(exposed).expect(200);
  const { body: { entities } } = await by(as(null).get(base + '/manifest')).expect(200);
  const at = platform => base + '/triggers/' + encodeURIComponent(entities.find(row => row.platform === platform).uniqueId), route = base + '/triggers/{uniqueId}';
  await as(null).post(at('button')).expect(401);
  grant('home-assistant.write', 'owner');
  await as('owner').post(at('button')).expect(403);
  await by(as(null).post(at('event'))).expect(403);
  valid('post', route, await by(as(null).post(base + '/triggers/missing')).expect(404));
  expect(press).not.toHaveBeenCalled();
  valid('post', route, await by(as(null).post(at('button'))).expect(202));
  valid('post', route, await by(as(null).post(at('button'))).expect(429));
  expect(press).toHaveBeenCalledTimes(1);
  clock.t += 2_000;
  await by(as(null).post(at('button'))).expect(202);
  expect(press).toHaveBeenCalledTimes(2);
});
