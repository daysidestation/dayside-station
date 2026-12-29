import { tmpdir } from 'node:os';
import { createTempDir, deleteDir, saveYamlToPathAtomic } from '#system/utils/FileIO.mjs';
import { DeviceScreens } from '#apps/devices/services/DeviceScreens.mjs';
import { createFoundationActionCatalog } from '#apps/auth/ActionCatalog.mjs';
import { expect, it, vi } from 'vitest';
import { activityDeviceResolver } from './modules/deviceLiveness.mjs';
import { createInstruct } from './instruct.mjs';
import { createShowrunner } from '../../../__app_modules/household/showrunner/server/composition/showrunner.mjs';

const householdId = 'sample';
const ctx = { householdId, endpointId: 'first', identity: { householdId, actor: { kind: 'account', id: 'parent' },
  membership: { householdId, personId: 'alex', accountId: 'parent', active: true, ageClass: 'adult', roles: ['admin'] },
  session: { id: 'session' }, evidence: [{ kind: 'session', ref: 'session', expiresAt: 100_000 }] } };

async function household({ onTestFinished }, kind = 'screen') {
  const directory = await createTempDir(tmpdir() + '/sample-presentation-');
  onTestFinished(() => deleteDir(directory));
  const state = { now: 1, valid: true, allowed: true, call: false, scene: { kind: 'home' }, alias: 'fleet:hall' };
  const scopedAuth = {
    catalog: createFoundationActionCatalog(),
    accessService: { authorize: async () => ({ effect: state.allowed ? 'allow' : 'deny', policyRevision: 1 }) },
    routes: { isCurrent: () => state.valid }, sessionStore: { resolve: () => true },
  };
  const resolveTarget = activityDeviceResolver({
    configService: { getDefaultHouseholdId: () => householdId },
    dataService: { household: { readStrictEntry: () => ({ value: { aliases: { 'screen:wall': { into: state.alias } } } }) } },
  });
  saveYamlToPathAtomic(directory + '/shows/sample.yml', {
    title: 'Sample show', rooms: { hall: { label: 'Hall', device: 'screen:wall', kind } },
    scenes: [{ id: 'welcome', title: 'Welcome', type: 'ambient', room: 'hall', ...(kind === 'screen' && { look: 'art:welcome' }) }],
  });
  const sendCommand = vi.fn(async (_device, command, params) => {
    if (command === 'display') state.scene = { kind: 'active', ready: true, ref: params.contentId };
    return { ok: true };
  });
  const input = vi.fn(async (_device, { action }) => {
    if (action === 'home') state.scene = { kind: 'home' };
    return { ok: true };
  });
  const screen = { setOverride: vi.fn(), clearOverride: vi.fn() };
  const power = vi.fn(async () => ({ state: { power: { displays: { tv: 'on' } } } }));
  const deviceScreens = new DeviceScreens({ list: () => [{ deviceId: 'hall', screens: [
    { id: 'main', page: 'hall' }, { id: 'side', page: 'hall-panel' },
  ] }] });
  const show = createShowrunner({ deviceScreens, directory, householdId, userService: { getProfile: () => ({ roles: ['parent'] }) },
    displayName: () => 'Alex', deviceKnown: device => ['hall', 'desk', 'hall-panel'].includes(device), resolveTarget, scopedAuth,
    contentCatalog: {}, artService: { getPreset: async () => ({ kind: 'found', value: {} }) },
    sessions: { getSnapshot: () => null, input }, sendCommand, screen,
    tracker: { current: () => ({ scene: state.scene, lastSeen: Date.now() }) },
    fleet: { state: power, volumeState: async () => ({ kind: 'ok', result: { ok: true, level: 30 } }) },
    receivers: { isFresh: () => true, isWarm: () => true }, hasActiveCall: () => state.call,
    scheduler: { every: () => () => {}, withDeadline: async p => p, wait: () => Promise.resolve() },
    publish: () => {}, newId: () => crypto.randomUUID(), logger: {} });
  onTestFinished(show.stop);
  const { sessions } = createInstruct({ scopedAuth, householdId, clock: () => state.now, presentation: show.presentation,
    schedule: () => () => {}, sessionPath: directory + '/sessions.json' });
  const { sessionId } = await sessions.openSession(ctx, { instructions: 'Read aloud', mode: 'instructor-led' });
  const { generation } = await sessions.acquire(ctx, sessionId);
  const target = { device: 'fleet:hall', kind };
  const acquire = (extra = {}) => sessions.acquireTarget(ctx, { sessionId, generation, target, slot: 'prompt', ...extra });
  await show.service.open('sample');
  const scene = (tapId, operatorId = 'one') => show.service.startScene({ sceneId: 'welcome', tapId, operatorId });
  return { scene, sessions, acquire, sessionId, generation, show: show.service, input, sendCommand, state, screen, power };
}

it('shares one installed endpoint between a live lesson and a show with two phones', async test => {
  const { scene, sessions, sessionId, generation, acquire, show, input, sendCommand, state } = await household(test);
  expect(sendCommand).not.toHaveBeenCalled();
  expect(await acquire({ generation: 'forged' })).toEqual({ status: 'denied' });
  expect(await acquire({ slot: 'other' })).toEqual({ status: 'denied' });
  expect(await acquire({ target: { device: 'unknown', kind: 'screen' } })).toEqual({ status: 'denied' });
  expect((await sessions.direct(ctx, { sessionId, generation, sequence: 1, id: 'tap', revision: 1, action: 'start' })).status).toBe('accepted');
  const first = await acquire();
  expect(first.owner).toBe(sessionId);
  expect(await sessions.present(first, { kind: 'look', content: 'art:lesson' })).toMatchObject({ confirmed: true });
  state.scene.app = { sessionId: 'private', title: 'Private lesson' };
  expect((await show.live()).rooms.hall.game).toBeNull();
  expect((await scene('first')).code).toBe('TARGET_BUSY');
  for (const action of ['rest', 'black', 'volume', 'up']) {
    expect((await show.control({ sceneId: 'welcome', action, tapId: action, operatorId: 'two' })).code).toBe('TARGET_BUSY');
  }
  await show.end();
  expect(input).not.toHaveBeenCalled();
  expect(sendCommand).toHaveBeenCalledOnce();
  expect(sessions.releaseTarget(first)).toBe(true);
  await show.open('sample');
  expect((await scene('start')).status).toBe('on');
  expect(sendCommand.mock.lastCall[0]).toBe('hall');
  expect((await show.control({ sceneId: 'welcome', action: 'up', tapId: 'other', operatorId: 'two' })).ok).toBe(true);
  expect(input.mock.lastCall[1]).toMatchObject({ action: 'navigate', direction: 'up' });
  expect(await acquire()).toEqual({ status: 'busy' });
  await show.end();
  const next = await acquire();
  expect(next.owner).toBe(sessionId);
  expect(sessions.releaseTarget(first)).toBe(false);
  expect(await sessions.observeTarget(first)).toBeNull();
  state.call = true;
  expect(await sessions.present(next, { kind: 'look', content: 'art:blocked' })).toMatchObject({ confirmed: false, code: 'IN_CALL' });
  expect(sendCommand).toHaveBeenCalledTimes(2);
});

it.for(['disconnect', 'expiry', 'takeover', 'revoked', 'moved'])('drops delayed lesson writes on %s', async (reason, test) => {
  const { sessions, sessionId, acquire, state, power, scene, sendCommand } = await household(test);
  const handle = await acquire({ target: { kind: 'screen', device: 'screen:wall' } });
  const pending = Promise.withResolvers();
  power.mockReturnValueOnce(pending.promise);
  const attempt = sessions.present(handle, { kind: 'look', content: 'art:old' });
  await vi.waitFor(() => expect(power).toHaveBeenCalledOnce());
  if (reason === 'disconnect') sessions.disconnect(ctx.endpointId);
  if (reason === 'expiry') state.now += 30_000;
  if (reason === 'takeover') await sessions.acquire({ ...ctx, endpointId: 'local' }, sessionId, true);
  if (reason === 'revoked') state.allowed = false;
  if (reason === 'moved') state.alias = 'fleet:desk';
  pending.resolve({});
  expect((await attempt).confirmed).toBe(false);
  expect(sendCommand).not.toHaveBeenCalled();
  expect(await sessions.observeTarget(handle)).toBeNull();
  state.alias = 'fleet:hall';
  expect((await scene('start')).ok).toBe(true);
  expect(sessions.releaseTarget(handle)).toBe(false);
});

it('an old tablet end acknowledgement never clears the new screen override', async test => {
  const { scene, show, screen, sendCommand, acquire, sessions } = await household(test, 'piano');
  expect((await scene('start')).ok).toBe(true);
  expect(await acquire()).toEqual({ status: 'busy' });
  const pending = Promise.withResolvers();
  sendCommand.mockReturnValueOnce(pending.promise);
  await show.end();
  await vi.waitFor(() => expect(sendCommand.mock.lastCall[2]).toEqual({ action: 'end' }));
  const handle = await acquire();
  expect((await sessions.present(handle, { kind: 'stop' })).confirmed).toBe(true);
  pending.resolve({ ok: true });
  await pending.promise;
  expect(screen.clearOverride).not.toHaveBeenCalled();
});

it('a refused first scene leaves the screen free and end sends no home command', async test => {
  const { scene, show, acquire, state, input, sendCommand } = await household(test);
  state.call = true;
  expect((await scene('blocked')).code).toBe('IN_CALL');
  state.call = false;
  expect((await acquire()).generation).toBeDefined();
  await show.end();
  expect(sendCommand).not.toHaveBeenCalled();
  expect(input).not.toHaveBeenCalled();
});

it('a show alias moving while the display wakes cannot send to either endpoint', async test => {
  const { scene, state, power, acquire, sendCommand } = await household(test);
  const pending = Promise.withResolvers();
  power.mockReturnValueOnce(pending.promise);
  const started = scene('old');
  await vi.waitFor(() => expect(power).toHaveBeenCalledOnce());
  state.alias = 'fleet:desk';
  pending.resolve({});
  expect((await started).code).toBe('SUPERSEDED');
  expect(sendCommand).not.toHaveBeenCalled();
  expect((await acquire()).generation).toBeDefined();
});

it('reserves the same main display as the loader for a secondary page alias', async test => {
  const { scene, acquire, sendCommand } = await household(test);
  const handle = await acquire({ target: { device: 'hall-panel', kind: 'screen' } });
  expect(handle.target.device).toBe('hall');
  expect((await scene('scene')).code).toBe('TARGET_BUSY');
  expect(sendCommand).not.toHaveBeenCalled();
});

it('releases a first claim when the queued authorization rejects', async test => {
  const { show, acquire, sendCommand } = await household(test);
  const guard = { current: () => true, authorized: vi.fn().mockResolvedValueOnce(true).mockRejectedValueOnce(new Error('IAM unavailable')) };
  const answer = await show.startScene({ sceneId: 'welcome', tapId: 'first', operatorId: 'one', guard });
  expect(answer).toMatchObject({ ok: false, code: 'INTERNAL' });
  expect(sendCommand).not.toHaveBeenCalled();
  expect((await acquire()).generation).toBeDefined();
});
