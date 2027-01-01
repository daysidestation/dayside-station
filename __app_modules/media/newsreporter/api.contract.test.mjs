import { observeOutcome } from '../../../tests/_lib/api-contract/observeOutcome.mjs';
import { expect, it, vi } from 'vitest';
import { routerFixture } from '../../../tests/_lib/api-contract/routerFixture.mjs';
import { createNewsReporterRouter } from './server/api/newsreporter.mjs';
import { NewsReporterService } from './server/application/NewsReporterService.mjs';
import { harness } from './server/application/edition/fixtures/editionHarness.mjs';

const root = '/api/v1/newsreporter', one = root + '/:id', paper = root + '/office-paper', date = '2026-11-24';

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

it('writes and prints papers only for a caller holding the matching household grant', async () => {
  // The model, news sources and printers are the edition harness's fakes.
  const h = harness();
  const sink = { emit: vi.fn(async () => ({ status: 'ok' })) }, consolidator = { consolidate: vi.fn(async () => ({ sections: [{ title: 'Sample' }] })) };
  const reports = new NewsReporterService({ configProjection: { reporter: id => id === 'world-cup' ? { sources: [{ type: 'sample', id: 'wire' }], sinks: [{ type: 'printer' }] } : h.reporters[id] || null, timezone: () => 'UTC' },
    sourceRegistry: { create: () => ({ gather: async () => ({ items: [{ title: 'Sample' }] }) }) }, consolidator, sinkRegistry: { create: () => sink },
    history: { record: vi.fn() }, editionService: h.service, logger: h.logger, clock: { now: () => new Date(0) } });
  let reached = 0;
  const watch = service => new Proxy(service, { get: (target, name) => typeof target[name] === 'function' ? (...args) => { if (name !== 'handles') reached += 1; return target[name](...args); } : target[name] });
  const fixture = await routerFixture({ owner: '__app_modules/media/newsreporter', count: 13, owned: () => true,
    mount: app => app.use(root, createNewsReporterRouter({ newsReporterService: watch(reports), editionService: watch(h.service), logger: h.logger,
      reporterDirectory: watch({ list: () => [{ id: 'office-paper', kind: 'edition', title: 'Sample Paper', enabled: true }] }) })) });
  await exercise(fixture, [
    { op: `GET ${root}` },
    { op: `POST ${one}/compose`, url: paper + '/compose', body: { date } },
    { op: `GET ${one}/editions`, url: paper + '/editions?limit=5' },
    { op: `GET ${one}/editions/:date`, url: `${paper}/editions/${date}` },
    { op: `GET ${one}/editions/:date/image.png`, url: `${paper}/editions/${date}/image.png` },
    { op: `POST ${one}/deliver`, url: paper + '/deliver', body: { trigger: 'sample' } },
    { op: `GET ${one}/printers`, url: paper + '/printers' },
    { op: `POST ${one}/run`, url: root + '/world-cup/run', body: {} },
  ], () => reached);
  expect(h.printerRegistry.printer.print).toHaveBeenCalledOnce();
  expect(sink.emit).toHaveBeenCalledOnce();

  // The other outcomes are declared too.
  const outcome = async (path, body, status) => expect((await answer(fixture, { op: `POST ${one}/${path}`, url: `${path === 'run' && !body.paper ? root + '/world-cup' : paper}/${path}`, body })).body.status).toBe(status);
  await outcome('deliver', {}, 'already_delivered');
  await outcome('deliver', { date: '2026-11-20' }, 'expired');
  await outcome('compose', { dryRun: true }, 'composed');
  await outcome('run', { paper: true, dryRun: true }, 'composed');
  await outcome('run', { dryRun: true }, 'ok');
  consolidator.consolidate.mockResolvedValueOnce({ sections: [] });
  await outcome('run', {}, 'empty');
  consolidator.consolidate.mockRejectedValueOnce(new Error('Model unavailable'));
  await outcome('run', {}, 'error');
  h.printerRegistry.printer.print.mockResolvedValueOnce({ dispatched: false });
  await outcome('deliver', { force: true }, 'print_failed');
  h.aiGateway.chatStructured.mockRejectedValue(new Error('Model unavailable'));
  await outcome('compose', { date: '2026-11-25' }, 'failed');
  await outcome('deliver', { date: '2026-11-26' }, 'compose_failed');
  for (const call of [
    { op: `POST ${one}/run`, url: root + '/unknown/run', body: {}, status: 404 },
    { op: `POST ${one}/compose`, url: root + '/unknown/compose', body: {}, status: 404 },
    { op: `POST ${one}/compose`, url: paper + '/compose', body: { date: 'tomorrow' }, status: 400 },
    { op: `POST ${one}/deliver`, url: root + '/unknown/deliver', body: {}, status: 404 },
    { op: `POST ${one}/deliver`, url: paper + '/deliver', body: { date: 'tomorrow' }, status: 400 },
    { op: `GET ${one}/editions`, url: root + '/unknown/editions', status: 404 },
    { op: `GET ${one}/editions/:date`, url: paper + '/editions/tomorrow', status: 400 },
    { op: `GET ${one}/editions/:date`, url: paper + '/editions/2026-01-01', status: 404 },
    { op: `GET ${one}/editions/:date/image.png`, url: paper + '/editions/tomorrow/image.png', status: 400 },
    { op: `GET ${one}/editions/:date/image.png`, url: paper + '/editions/2026-01-01/image.png', status: 404 },
    { op: `GET ${one}/printers`, url: root + '/unknown/printers', status: 404 },
  ]) await answer(fixture, call);
});
