import { observeOutcome } from '../../../tests/_lib/api-contract/observeOutcome.mjs';
import { expect, it, vi } from 'vitest';
import { routerFixture } from '../../../tests/_lib/api-contract/routerFixture.mjs';
import { createEinkRouter } from './server/api/eink.mjs';
import { EinkPanelService } from './server/application/eink/EinkPanelService.mjs';
import { Sha1ContentFingerprint } from './server/adapters/eink/Sha1ContentFingerprint.mjs';

const one = '/api/v1/eink/:id', hall = '/api/v1/eink/hall-panel', none = '/api/v1/eink/unknown';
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

it('serves and turns paper panels only for a caller holding the household grant', async () => {
  const views = ['photo', 'weather'].map(id => ({ id, layout: { children: [] } }));
  const store = { getPanel: vi.fn(id => id === 'hall-panel' ? { content: { views }, buttons: {} } : null), getTelemetry: vi.fn(() => ({})), saveTelemetry: vi.fn() };
  const sources = { resolve: vi.fn(async () => ({})) }, renderer = { version: 'sample', render: vi.fn(async () => Buffer.from('picture')) };
  const einkPanelService = new EinkPanelService({ panelStore: store, dataSourceGateway: sources, panelRenderer: renderer, fingerprint: new Sha1ContentFingerprint(),
    clock: () => new Date('2026-01-01T12:00:00Z'), logger });
  const fixture = await routerFixture({ owner: '__app_modules/household/screens', count: 8, owned: () => true,
    mount: app => app.use('/api/v1/eink', createEinkRouter({ einkPanelService, logger })) });
  const spies = [store.getPanel, store.getTelemetry, store.saveTelemetry, sources.resolve, renderer.render];
  await exercise(fixture, [
    { op: `GET ${one}/config`, url: hall + '/config?bat=3900&rssi=-60&wake=timer' },
    { op: `GET ${one}/panel`, url: hall + '/panel' },
    { op: `GET ${one}/status`, url: hall + '/status' },
    { op: `GET ${one}/action/:action`, url: hall + '/action/next' },
  ], () => spies.reduce((sum, spy) => sum + spy.mock.calls.length, 0));

  // What the read permission's write effect stands for: the poll stores telemetry, and GET and HEAD both turn the view.
  expect(store.saveTelemetry).toHaveBeenLastCalledWith({ 'hall-panel': expect.objectContaining({ bat: 3900, wake: 'timer' }) });
  const shown = async () => /image_hash=(\w+)/.exec((await fixture.as('member').get(hall + '/config').expect(200)).text)[1];
  const before = await shown();
  await fixture.as('member').head(hall + '/action/next').expect(200);
  expect(await shown()).not.toBe(before);
  expect((await answer(fixture, { op: `GET ${one}/action/:action`, url: hall + '/action/refresh' })).body).toMatchObject({ view: 'weather', refreshNonce: 1 });
  expect((await answer(fixture, { op: `GET ${one}/status`, url: none + '/status' })).body).toEqual({ id: 'unknown', reported: false });
  for (const path of ['config', 'panel']) await answer(fixture, { op: `GET ${one}/${path}`, url: `${none}/${path}`, status: 404 });
  await answer(fixture, { op: `GET ${one}/action/:action`, url: none + '/action/next', status: 404 });
});
