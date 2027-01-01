import { observeOutcome } from '../../../tests/_lib/api-contract/observeOutcome.mjs';
import { expect, it, vi } from 'vitest';
import { routerFixture } from '../../../tests/_lib/api-contract/routerFixture.mjs';
import { authenticate } from '../../../__capabilities/device-dispatch/server/application/guards/authenticate.mjs';
import { createDoNowRouter } from './server/api/donow.mjs';
import { DoNowService } from './server/application/DoNowService.mjs';
import { DoNowApprovals } from './server/application/DoNowApprovals.mjs';
import { PendingScreenLaunches } from './server/application/PendingScreenLaunches.mjs';

const root = '/api/v1/donow', settle = root + '/approvals/:id';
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
  const operation = call => compiled.operations.find(row => row.operation === call.op);
  const action = call => operation(call).action;
  const observe = (call, scenario, response) => observeOutcome(operation(call).operationId, scenario, response);
  const actions = [...new Set(all.map(action))];
  for (const call of all) {
    expect(observe(call, 'invalid-context', await send(as, null, call)).status, 'signed out ' + call.op).toBe(401);
    expect(observe(call, 'denied', await send(as, accountFor(action(call)), call)).status, 'no grant ' + call.op).toBe(403);
  }
  for (const held of actions) {
    grant(held, accountFor(held));
    for (const call of all.filter(call => action(call) !== held)) expect((await send(as, accountFor(held), call)).status, held + ' ' + call.op).toBe(403);
    revoke(held, accountFor(held));
  }
  expect(reached()).toBe(0);
  for (const held of actions) grant(held, accountFor(held));
  for (const call of all) observe(call, 'positive', await answer(fixture, call, accountFor(action(call))));
  const before = reached();
  expect(before).toBeGreaterThan(0);
  state.current = false;
  for (const call of all) expect((await send(as, accountFor(action(call)), call)).status, 'ended ' + call.op).toBe(403);
  expect(reached()).toBe(before);
  state.current = true;
}

it('starts activities only for a caller holding the matching household grant', async () => {
  // The screen, the store and the grown-up's notification are spies: nothing starts in the house.
  const pending = [], start = vi.fn(async () => ({ dispatched: true })), notify = vi.fn(async () => {}), list = vi.fn(async () => [...pending]);
  let occupancy = { state: 'idle', occupantId: null };
  const screen = { label: () => 'sample screen', validateAction: action => action?.open ? [] : ['An activity is required'], occupancy: async () => occupancy, dispatch: start };
  const datastore = { appendDispatch: vi.fn(async () => {}), listPending: list, findPending: async ({ ref }) => pending.find(row => row.ref === ref) ?? null,
    putPending: async row => { const at = pending.findIndex(old => old.id === row.id); if (at < 0) pending.push(row); else pending[at] = row; },
    removePending: async id => { pending.splice(pending.findIndex(row => row.id === id), 1); } };
  let number = 0;
  const clock = () => new Date('2026-01-01T12:00:00Z');
  const service = new DoNowService({ surfaces: new Map([['sample-screen', screen]]), datastore, notifier: { notify }, clock, newId: () => `request-${++number}`, logger });
  const surfaces = vi.spyOn(service, 'listSurfaces');
  const portalLaunches = new PendingScreenLaunches({ clock: () => 1, newId: () => 'launch-1' }), waiting = vi.spyOn(portalLaunches, 'pending');
  portalLaunches.record({ screenId: 'school-screen', learnerId: 'learner-1', target: { open: 'reading' } });
  const approvalToken = 'fixture-approval';
  const fixture = await routerFixture({ owner: '__app_modules/household/donow', count: 10, owned: () => true,
    mount: app => app.use(root, createDoNowRouter({ service, approvals: new DoNowApprovals({ service, datastore, notifier: { notify }, clock, logger }), portalLaunches, portalScreenId: 'school-screen', logger,
      expectedToken: approvalToken, authenticateApproval: authenticate })) });
  const { as, grant, revoke } = fixture;
  const ask = (ref, extra = {}) => ({ op: `POST ${root}/dispatch`, body: { surface: 'sample-screen', action: { open: 'reading' }, learnerId: 'learner-1', ref, ...extra } });
  const school = { 'X-Dayside-Device': 'fleet:school-screen' }, decide = (verb, id, token = approvalToken) => ({ op: `POST ${settle}/${verb}`, url: `${root}/approvals/${id}/${verb}`, body: { token } });
  await exercise(fixture, [
    ask('first'),
    { op: `GET ${root}/surfaces` },
    { op: `GET ${root}/portal/pending-launch`, set: school },
    { op: `POST ${root}/portal/launch-ack`, set: school, body: { launchId: 'launch-1' } },
    { op: `GET ${root}/approvals` },
    decide('approve', 'unknown'),
    decide('deny', 'unknown'),
  ], () => [start, notify, list, surfaces, waiting, datastore.appendDispatch].reduce((sum, spy) => sum + spy.mock.calls.length, 0));
  expect(start).toHaveBeenCalledOnce();

  // In use: a grown-up is asked, and only the approval token settles the request.
  occupancy = { state: 'active', occupantId: 'learner-2' };
  const decision = async (call, expected) => expect((await answer(fixture, call)).body.decision).toBe(expected);
  await decision(ask('second'), 'pending_approval');
  await decision(ask('third'), 'pending_approval');
  expect((await answer(fixture, { op: `GET ${root}/approvals` })).body.pending.map(row => row.id)).toEqual(['request-1', 'request-2']);
  expect((await answer(fixture, { ...decide('approve', 'request-1', 'wrong'), status: 401 })).body.code).toBe('AUTH_FAILED');
  await answer(fixture, { ...decide('deny', 'request-1', 'wrong'), status: 401 });
  // The approval token alone is not access.
  revoke('donow.write');
  await as('member').post(`${root}/approvals/request-1/approve`).send({ token: approvalToken }).expect(403);
  expect(start).toHaveBeenCalledOnce();
  grant('donow.write');
  await decision(decide('approve', 'request-1'), 'dispatched');
  await decision(decide('deny', 'request-2'), 'denied');
  expect(start).toHaveBeenCalledTimes(2);
  await decision(ask('fourth', { surface: 'unknown' }), 'failed');
  await decision(ask('fifth', { action: {} }), 'failed');

  // The school screen alone is told what it was sent.
  portalLaunches.record({ screenId: 'school-screen', learnerId: 'learner-1', target: { open: 'reading' } });
  const launch = set => answer(fixture, { op: `GET ${root}/portal/pending-launch`, set });
  expect((await launch({ 'X-Dayside-Device': 'fleet:den-tv' })).body).toEqual({ launch: null });
  expect((await launch(school)).body.launch.launchId).toBe('launch-1');
  expect((await answer(fixture, { op: `POST ${root}/portal/launch-ack`, body: { launchId: 'launch-1' } })).body).toEqual({ ok: false });
});
