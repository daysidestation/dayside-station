import { expect, it, vi } from 'vitest';
import { routerFixture } from '../../../tests/_lib/api-contract/routerFixture.mjs';
import { createHomelineRouter } from './server/api/homeline.mjs';
import { homelineCallKinds } from './server/composition.mjs';
import { CallLeaseService } from '../../../__capabilities/calling/server/application/CallLeaseService.mjs';

const calls = '/api/v1/homeline/calls', one = calls + '/:callId', join = '/api/v1/homeline/devices/:deviceId/join-active';
const logger = { debug() {}, info() {}, warn() {}, error() {} };

const template = path => path.replace(/:(\w+)/g, '{$1}').replace('*splat', '{splat}');
const send = (as, account, { op, url, body, set = {} }) => {
  const [method, path] = op.split(' ');
  const call = as(account)[method.toLowerCase()](url ?? path).set(set);
  return body === undefined ? call : call.send(body);
};
/** Send one allowed call and check what comes back against its declaration. */
async function answer({ as, valid, compiled }, call, account = 'member') {
  const [method, path] = call.op.split(' '), response = await send(as, account, call);
  expect(response.status, call.op + ' ' + JSON.stringify(response.body)).toBe(call.status ?? 200);
  const declared = compiled.openApi.paths[template(path)][method.toLowerCase()].responses[response.status];
  expect(declared, call.op + ' ' + response.status).toBeDefined();
  if (method === 'HEAD') expect(declared.content).toBeUndefined();
  else if (declared.content?.['application/json']) valid(method.toLowerCase(), template(path), response);
  else if (declared.content) expect(Object.keys(declared.content)).toContain(response.headers['content-type'].split(';')[0]);
  else expect(response.headers['content-type'] ?? '', call.op + ' has an undeclared body').not.toContain('json');
  return response;
}
/** Every operation refuses before it reaches a service, then answers as declared once its own action is granted. */
async function exercise(fixture, calls, reached, accountFor = () => 'member') {
  const { as, grant, revoke, state, compiled } = fixture;
  const all = calls.flatMap(call => call.op.startsWith('GET ') ? [call, { ...call, op: 'HEAD ' + call.op.slice(4) }] : [call]);
  expect(all.map(call => call.op).sort()).toEqual(compiled.operations.map(row => row.operation).sort());
  const action = call => compiled.operations.find(row => row.operation === call.op).action;
  const actions = [...new Set(all.map(action))];
  for (const call of all) {
    expect((await send(as, null, call)).status, 'signed out ' + call.op).toBe(401);
    expect((await send(as, accountFor(action(call)), call)).status, 'no grant ' + call.op).toBe(403);
  }
  for (const held of actions) {
    grant(held, accountFor(held));
    for (const call of all.filter(call => action(call) !== held)) expect((await send(as, accountFor(held), call)).status, held + ' ' + call.op).toBe(403);
    revoke(held, accountFor(held));
  }
  expect(reached()).toBe(0);
  for (const held of actions) grant(held, accountFor(held));
  for (const call of all) await answer(fixture, call, accountFor(action(call)));
  const before = reached();
  expect(before).toBeGreaterThan(0);
  state.current = false;
  for (const call of all) expect((await send(as, accountFor(action(call)), call)).status, 'ended ' + call.op).toBe(403);
  expect(reached()).toBe(before);
  state.current = true;
}

it('places and controls video calls only for a caller holding the household grant', async () => {
  // The TV and its wake path are spies: nothing turns on or rings.
  const tv = { getState: vi.fn(async () => ({ power: { state: 'off' }, content: null })), prepareForContent: vi.fn(async () => ({ ok: true, cameraAvailable: true })),
    loadContent: vi.fn(async () => ({ ok: true })), reboot: vi.fn(async () => ({ ok: true })), powerOff: vi.fn(async () => ({ ok: true })), powerOn: vi.fn(async () => ({ ok: true })) };
  const wake = vi.fn(async () => ({ ok: true, steps: { power: { ok: true } } }));
  let number = 0, home = true, mayCall = true;
  const next = kind => () => `${kind}-${++number}`;
  const leaseService = new CallLeaseService({ kinds: homelineCallKinds, deviceService: { get: id => id === 'den-tv' ? tv : null }, wakeAndLoadService: { execute: wake }, logger,
    clock: { now: () => 1 }, scheduler: { after: () => () => {}, wait: async () => {} },
    identityIssuer: { newCallId: () => 'call-' + ++number, newDispatchId: next('dispatch'), newTvPeerId: next('tv'), newCredential: next('credential') } });
  let reached = 0;
  const watched = new Proxy(leaseService, { get: (target, name) => (...args) => { reached += 1; return target[name](...args); } });
  const fixture = await routerFixture({ owner: '__app_modules/household/homeline', count: 6, owned: () => true, mount: app => {
    app.use((req, _res, following) => { req.isLocal = home; following(); });
    app.use('/api/v1/homeline', createHomelineRouter({ leaseService: watched, canCall: () => mayCall, logger }));
  } });
  const at = (id, verb, extra = {}) => ({ op: `POST ${one}/${verb}`, url: `${calls}/${id}/${verb}`, ...extra });
  const place = { op: `POST ${calls}`, body: { deviceId: 'den-tv', attemptId: 'attempt-1', phonePeerId: 'phone-1' }, status: 201 };
  const enter = { op: `POST ${join}`, url: '/api/v1/homeline/devices/den-tv/join-active', set: { 'X-Dayside-Device': 'fleet:den-tv' } };
  await exercise(fixture, [place, at('call-1', 'wake'), enter, at('call-1', 'resume'), at('call-1', 'recover', { body: { level: 'soft' } }), at('call-1', 'end', { body: { reason: 'hangup' } })], () => reached);
  expect(wake).toHaveBeenCalledOnce();
  expect(tv.powerOff).toHaveBeenCalledOnce();

  await answer(fixture, { ...enter, status: 204 });
  await answer(fixture, { ...enter, set: { 'X-Dayside-Device': 'fleet:hall-tv' }, status: 403 });
  const { callId } = (await answer(fixture, place)).body;
  await answer(fixture, { ...enter, body: { kind: 'call', callId: 'earlier', decline: true }, status: 204 });
  await answer(fixture, { ...enter, body: { kind: 'call', callId: 'earlier' }, status: 204 });
  await answer(fixture, { ...enter, body: { kind: 'call', callId } });
  expect((await answer(fixture, at(callId, 'resume'))).body.wasActive).toBe(false);
  // Another household member with the grant still cannot touch someone else's call.
  fixture.grant('homeline.write', 'other');
  for (const verb of ['wake', 'resume', 'recover', 'end']) await answer(fixture, at(callId, verb, { body: { level: 'soft' }, status: 404 }), 'other');
  const code = async (call, expected) => expect((await answer(fixture, call)).body.code).toBe(expected);
  await code({ ...place, status: 409 }, 'DEVICE_BUSY');
  await code({ ...place, body: { ...place.body, deviceId: 'unknown' }, status: 404 }, 'DEVICE_NOT_FOUND');
  await code({ ...place, body: {}, status: 400 }, 'INVALID_REQUEST');
  await code(at(callId, 'recover', { body: { level: 'full' }, status: 400 }), 'INVALID_RECOVERY_LEVEL');
  await code(at(callId, 'recover', { body: { level: 'hard' }, status: 409 }), 'HARD_RECOVERY_CONFIRMATION_REQUIRED');
  expect(tv.reboot).not.toHaveBeenCalled();
  tv.loadContent.mockResolvedValueOnce({ ok: false });
  await answer(fixture, at(callId, 'recover', { body: { level: 'soft' }, status: 502 }));
  wake.mockResolvedValueOnce({ ok: false, error: 'Power on failed' });
  await answer(fixture, at(callId, 'wake', { status: 502 }));
  await code(at(callId, 'wake', { status: 409 }), 'WAKE_ALREADY_DISPATCHED');
  mayCall = false;
  await code(at(callId, 'resume', { status: 403 }), 'CALL_FORBIDDEN');
  home = false;
  await code({ ...enter, status: 403 }, 'DEVICE_ID_MISMATCH');
});
