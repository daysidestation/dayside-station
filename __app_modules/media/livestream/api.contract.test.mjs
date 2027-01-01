import { observeOutcome } from '../../../tests/_lib/api-contract/observeOutcome.mjs';
import { PassThrough } from 'node:stream';
import { expect, it, vi } from 'vitest';
import { errorHandlerMiddleware } from '#system/http/middleware/index.mjs';
import { routerFixture } from '../../../tests/_lib/api-contract/routerFixture.mjs';
import { createLivestreamRouter } from './server/api/livestream.mjs';
import { ChannelManager } from './server/application/ChannelManager.mjs';

const root = '/api/v1/livestream', one = root + '/:channel', den = root + '/den';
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

it('controls audio channels only for a caller holding the matching household grant', async () => {
  // The player is a spy: nothing is encoded or heard.
  const player = { dispose: vi.fn(), play: vi.fn(), stopSource: vi.fn(), playSilence: vi.fn(), playAmbientLoop: vi.fn(),
    openListener: vi.fn(onClose => { const audio = new PassThrough(); audio.on('close', onClose); audio.end('sound');
      return { clientId: 'listener-1', pipeTo: res => audio.pipe(res), close: () => audio.destroy() }; }) };
  const manager = new ChannelManager({ broadcastEvent: vi.fn(), createChannelRuntime: () => player, clock: () => new Date(0), random: () => 0,
    scheduler: { after: vi.fn() }, logger, loadDefinitions: () => [{ name: 'porch', description: 'Evening sounds' }], loadProgram: async path => {
      if (path !== 'bedtime.yml') throw new Error('No such program');
      return { start: 'ask', states: { ask: { then: { wait_for_input: {}, transitions: { a: 'story' } } }, story: { play: 'samples/story.mp3', then: 'stop' } } };
    } });
  manager.create('den');
  const calls = [];
  const watched = new Proxy(manager, { get: (target, name) => (...args) => { calls.push(name); return target[name](...args); } });
  const fixture = await routerFixture({ owner: '__app_modules/media/livestream', count: 17, owned: () => true, mount: app => {
    app.use(root, createLivestreamRouter({ channelManager: watched, logger }));
    app.use(errorHandlerMiddleware());
  } });
  player.playSilence.mockClear();
  await exercise(fixture, [
    { op: `GET ${root}/channels` },
    { op: `POST ${root}/channels`, body: { name: 'hall' }, status: 201 },
    { op: `GET ${one}`, url: den },
    { op: `PUT ${one}`, url: den, body: { bitrate: 128 } },
    { op: `GET ${one}/listen`, url: den + '/listen' },
    { op: `POST ${one}/queue`, url: den + '/queue', body: { files: ['samples/a.mp3', 'samples/b.mp3'] } },
    { op: `DELETE ${one}/queue/:index`, url: den + '/queue/0' },
    { op: `POST ${one}/skip`, url: den + '/skip' },
    { op: `POST ${one}/force`, url: den + '/force', body: { file: 'samples/c.mp3' } },
    { op: `POST ${one}/stop`, url: den + '/stop' },
    { op: `POST ${one}/program/start`, url: den + '/program/start', body: { program: 'bedtime' } },
    { op: `POST ${one}/input/:choice`, url: den + '/input/a' },
    { op: `POST ${one}/program/stop`, url: den + '/program/stop' },
    { op: `DELETE ${one}`, url: root + '/hall' },
  ], () => calls.length);
  expect(player.play.mock.calls).toEqual([['samples/b.mp3'], ['samples/c.mp3'], ['samples/story.mp3']]);

  const none = root + '/none';
  for (const call of [
    { op: `POST ${root}/channels`, body: {}, status: 400 },
    { op: `POST ${root}/channels`, body: { name: 'den' }, status: 409 },
    { op: `GET ${one}`, url: none, status: 404 },
    { op: `PUT ${one}`, url: none, body: {}, status: 404 },
    { op: `DELETE ${one}`, url: none, status: 404 },
    { op: `GET ${one}/listen`, url: none + '/listen', status: 404 },
    { op: `POST ${one}/queue`, url: den + '/queue', body: { files: [] }, status: 400 },
    { op: `POST ${one}/force`, url: den + '/force', body: {}, status: 400 },
    { op: `POST ${one}/program/start`, url: den + '/program/start', body: { program: 'unknown' }, status: 400 },
    { op: `POST ${one}/program/stop`, url: none + '/program/stop', status: 404 },
    { op: `POST ${one}/input/:choice`, url: den + '/input/x', status: 400 },
    { op: `POST ${one}/skip`, url: none + '/skip', status: 500 },
  ]) await answer(fixture, call);
});
