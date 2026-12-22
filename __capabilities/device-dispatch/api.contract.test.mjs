import { expect, it, vi } from 'vitest';
import { routerFixture } from '../../tests/_lib/api-contract/routerFixture.mjs';
import { createVerifiedDispatch } from '#composition/access/verifiedDispatch.mjs';
import { createTriggerRouter } from './server/api/trigger.mjs';
import { dispatchSideEffect, TriggerSideEffectExecutor } from './server/application/sideEffectHandlers.mjs';
import { TriggerDispatchService } from './server/application/TriggerDispatchService.mjs';
import { VoiceTriggerService } from './server/application/VoiceTriggerService.mjs';

const base = '/api/v1/trigger', logger = { debug() {}, info() {}, warn() {}, error() {} };
const state = base + '/den/state/on', note = base + '/den/nfc/04a1b2c3/note', voice = base + '/den/voice', confirm = voice + '/confirm', effect = base + '/side-effect';
const fire = base + '/{location}/{type}/{value}', noteRoute = fire + '/note', voiceRoute = base + '/{location}/voice', confirmRoute = voiceRoute + '/confirm';
const spoken = { transcript: 'play music' }, screenOff = { behavior: 'tv-off', location: 'den', deviceId: 'screen-1' };

/** The real router and trigger services. Everything that would reach a device, a home or a file is a spy. */
const mounted = async ({ workloads = false } = {}) => {
  const ports = { activateScene: vi.fn(async () => ({ ok: true })), setNfcNote: vi.fn(async () => ({ created: false })), turnOff: vi.fn(async () => ({ ok: true })),
    match: vi.fn(async ({ transcript }) => transcript === 'play music' ? { command: 'play_music', via: 'exact', confidence: null, reason: null }
      : transcript === 'some tunes' ? { command: 'play_music', via: 'model', confidence: 0.8, reason: null } : { command: null, reason: 'low-confidence' }), broadcast: vi.fn() };
  const config = {
    state: { locations: { den: { target: 'screen-1', auth_token: null, states: { on: { action: 'scene', scene: 'scene.example' }, odd: { action: 'unheard-of' } } }, locked: { target: 'screen-1', auth_token: 'example', states: {} } } },
    nfc: { locations: { den: { target: 'screen-1', auth_token: null } }, tags: {} },
    voice: { locations: { den: { target: 'screen-1', auth_token: null, routing: { mode: 'confirm' }, commands: { play_music: { description: 'Play music', action: 'scene', scene: 'scene.example' } } } } },
  };
  let count = 0;
  const id = () => 'id-' + ++count;
  const triggerDispatchService = new TriggerDispatchService({ config, createDispatchId: id, scheduler: { after: vi.fn() }, debounceWindowMs: 30_000,
    contentIdResolver: { resolve: () => null }, wakeAndLoadService: { execute: vi.fn() }, broadcast: ports.broadcast, tagWriter: { setNfcNote: ports.setNfcNote }, logger,
    actuationGateway: { activateScene: ports.activateScene, clearDevice: vi.fn(), openDevice: vi.fn(), invokeHomeAction: vi.fn(), sendTransport: vi.fn(), runScript: vi.fn(), sendNotification: vi.fn() } });
  const fixture = await routerFixture({ owner: '__capabilities/device-dispatch', count: 6, partial: true, owned: row => row.surfaceId === 'http.trigger',
    mount(app) {
      if (workloads) {
        const dispatchVerified = createVerifiedDispatch({ householdId: 'home', enrollment: () => null, runAuthorized: async (_command, run) => run() });
        // The installed resolver answers null for a request with no device or service credential.
        app.use((req, _res, next) => { Object.assign(req, { verifyWorkload: async () => null, dispatchVerified, dispatchHouseholdId: 'home' }); next(); });
      }
      app.use(base, createTriggerRouter({ triggerDispatchService, logger,
        voiceTriggerService: new VoiceTriggerService({ config, triggerDispatchService, matcher: { match: ports.match }, createProposalId: id, logger }),
        sideEffectExecutor: new TriggerSideEffectExecutor({ dispatch: request => dispatchSideEffect(request, { tvControlAdapter: { turnOff: ports.turnOff } }) }) }));
    } });
  return { ...fixture, ports };
};
const untouched = ports => { for (const port of Object.values(ports)) expect(port).not.toHaveBeenCalled(); };
const writes = [['put', note, { note: 'Example card' }], ['post', voice, spoken], ['post', confirm, { proposal: 'id-1' }], ['post', effect, screenOff]];

it('fires a trigger on GET and HEAD only with the read grant', async () => {
  const { as, grant, valid, state: session, ports } = await mounted();
  const member = as('member');
  for (const method of ['get', 'head']) {
    await as(null)[method](state).expect(401);
    await member[method](state).expect(403);
  }
  grant('trigger.write');
  await member.get(state).expect(403);
  await member.head(state).expect(403);
  untouched(ports);
  grant('trigger.read');
  expect(valid('get', fire, await member.get(state).query({ dryRun: '1' }).expect(200)).dryRun).toBe(true);
  expect(ports.activateScene).not.toHaveBeenCalled();
  // HEAD runs the action as GET does.
  await member.head(state).expect(200);
  expect(ports.activateScene).toHaveBeenCalledTimes(1);
  expect(valid('get', fire, await member.get(state).expect(200)).debounced).toBe(true);
  valid('get', fire, await member.get(base + '/den/smell/on').expect(400));
  valid('get', fire, await member.get(base + '/den/state/odd').expect(400));
  valid('get', fire, await member.get(base + '/attic/state/on').expect(404));
  valid('get', fire, await member.get(base + '/den/state/off').expect(404));
  await member.get(base + '/locked/state/on').expect(401);
  session.current = false;
  ports.activateScene.mockClear();
  await member.get(state).expect(403);
  await member.head(state).expect(403);
  expect(ports.activateScene).not.toHaveBeenCalled();
});

it('returns the full result of a trigger that ran or failed', async () => {
  const { as, grant, valid, ports } = await mounted();
  grant('trigger.read');
  ports.activateScene.mockRejectedValueOnce(new Error('The home did not answer'));
  expect(valid('get', fire, await as('member').get(state).expect(502)).code).toBe('DISPATCH_FAILED');
  expect(valid('get', fire, await as('member').get(state).expect(200)).dispatch).toEqual({ ok: true });
  expect(ports.activateScene).toHaveBeenLastCalledWith('scene.example');
});

it('names tags, runs spoken commands and side effects only with the write grant', async () => {
  const { as, grant, valid, state: session, ports } = await mounted();
  const member = as('member');
  for (const [method, path, sent] of writes) {
    await as(null)[method](path).send(sent).expect(401);
    await member[method](path).send(sent).expect(403);
  }
  grant('trigger.read');
  for (const [method, path, sent] of writes) await member[method](path).send(sent).expect(403);
  untouched(ports);
  grant('trigger.write');

  expect(valid('put', noteRoute, await member.put(note).send({ note: 'Example card' }).expect(200)).created).toBe(false);
  expect(ports.setNfcNote).toHaveBeenCalledTimes(1);
  valid('put', noteRoute, await member.put(note).send({}).expect(400));
  valid('put', noteRoute, await member.put(base + '/attic/nfc/04a1b2c3/note').send({ note: 'Example card' }).expect(404));
  ports.setNfcNote.mockRejectedValueOnce(new Error('Write failed'));
  valid('put', noteRoute, await member.put(note).send({ note: 'Example card' }).expect(500));

  ports.activateScene.mockRejectedValueOnce(new Error('The home did not answer'));
  valid('post', voiceRoute, await member.post(voice).send(spoken).expect(502));
  valid('post', voiceRoute, await member.post(voice).send(spoken).query({ dryRun: '1' }).expect(200));
  ports.activateScene.mockClear();
  const proposed = valid('post', voiceRoute, await member.post(voice).send({ transcript: 'some tunes' }).expect(200)).proposal;
  expect(proposed.command).toBe('play_music');
  expect(ports.activateScene).not.toHaveBeenCalled();
  expect(valid('post', confirmRoute, await member.post(confirm).send({ proposal: proposed.id }).expect(200)).voice.proposalId).toBe(proposed.id);
  expect(ports.activateScene).toHaveBeenCalledTimes(1);
  valid('post', confirmRoute, await member.post(confirm).send({ proposal: proposed.id }).expect(410));
  valid('post', confirmRoute, await member.post(base + '/attic/voice/confirm').send({ proposal: 'id-1' }).expect(404));
  valid('post', voiceRoute, await member.post(voice).send({}).expect(400));
  valid('post', voiceRoute, await member.post(voice).send({ transcript: 'mumble' }).expect(404));

  expect(valid('post', effect, await member.post(effect).send({ ...screenOff, markerId: 'marker-1' }).expect(200)).behavior).toBe('tv-off');
  expect(valid('post', effect, await member.post(effect).send({ ...screenOff, markerId: 'marker-1' }).expect(200)).deduped).toBe(true);
  expect(ports.turnOff).toHaveBeenCalledTimes(1);
  valid('post', effect, await member.post(effect).send({}).expect(400));
  valid('post', effect, await member.post(effect).send({ behavior: 'unheard-of' }).expect(400));
  ports.turnOff.mockRejectedValueOnce(new Error('The screen did not answer'));
  valid('post', effect, await member.post(effect).send(screenOff).expect(502));

  session.current = false;
  for (const port of Object.values(ports)) port.mockClear();
  for (const [method, path, sent] of writes) await member[method](path).send(sent).expect(403);
  untouched(ports);
});

it('refuses a granted account when the installed workload check is present', async () => {
  const { as, grant, ports } = await mounted({ workloads: true });
  grant('trigger.read');
  grant('trigger.write');
  expect((await as('member').get(state).query({ scan_id: 'scan-1' }).expect(403)).body.code).toBe('AUTHORIZE_DENIED');
  for (const [method, path, sent] of writes) {
    const response = await as('member')[method](path).set('Idempotency-Key', 'try-1').send({ ...sent, markerId: 'marker-1' }).expect(403);
    expect(response.body.code).toBe('AUTHORIZE_DENIED');
  }
  untouched(ports);
});
