import { observeOutcome } from '../../../tests/_lib/api-contract/observeOutcome.mjs';
import { Readable } from 'node:stream';
import request from 'supertest';
import { expect, it, vi } from 'vitest';
import { routerFixture } from '../../../tests/_lib/api-contract/routerFixture.mjs';
import { sharedExtras } from './server/application/sharedDetails.mjs';
import { createShareRouter } from './server/api/share.mjs';
import { ShareRouter } from './server/application/ShareRouter.mjs';
import { ShareGateway } from './server/application/ShareGateway.mjs';
import { createShareQuickInputs } from './server/application/shareQuickInputs.mjs';
import { sharePolicy } from './server/domain/sharePolicy.mjs';

const root = '/api/v1/share', job = 's00000000000a', list = 'pl-0a1b2c3d';
const logger = { debug() {}, info() {}, warn() {}, error() {} };
const link = 'https://video.example/a';

async function share() {
  const ledgers = new Map(), summary = { kind: 'video', provider: 'example', jobId: job, target: 'den-tv' };
  const described = { kind: 'video', provider: 'example', title: 'Garden tour', channel: 'Example', thumbnail: null, durationSec: 90 };
  const picture = async id => id === job ? { contentType: 'image/jpeg', body: Buffer.from('picture') } : null;
  // A stand-in for the player: nothing is fetched, woken or played.
  const handler = { kind: 'media', matches: url => url.startsWith('https://video.example/'),
    preview: vi.fn(async () => described),
    accept: vi.fn(({ target }) => ({ ...summary, target })),
    status: vi.fn(async id => id === job ? { id, state: 'downloading', progress: 0.4, title: 'Garden tour', failure: null } : null),
    retry: vi.fn(async (id, { target }) => {
      const reason = { s0000000000e1: 'stale', s0000000000e2: 'too_many', s0000000000e3: 'unplayable', s0000000000e5: 'no_target' }[id];
      if (reason) return { ok: false, reason };
      return id === job ? { ok: true, summary: { ...summary, target: target ?? 'den-tv', reused: false, previousJobId: id } } : null;
    }),
    thumbnail: vi.fn(picture),
    media: vi.fn(async id => id === job ? { size: 10, mimeType: 'video/mp4', open: (part = { start: 0, end: 9 }) => Readable.from([Buffer.from('0123456789'.slice(part.start, part.end + 1))]) } : null),
    playlistStatus: vi.fn(id => id === list ? { id, kind: 'playlist', title: 'Garden', count: 1, items: [{ index: 0, contentId: `share:${list}:0`, title: 'Garden tour', jobId: job }] } : null),
    playlistItem: vi.fn((id, index) => id === list && index < 2 ? index ? { jobId: null, index, count: 2, unavailable: true, unavailableIds: ['example:clip-2'] } : { jobId: job, index, count: 2 } : null),
    playlistItemJobId: vi.fn((id, index) => id === list && index === 0 ? job : null),
    playlistThumbnail: vi.fn(async (id, index) => id === list && index === 0 ? picture(job) : null) };
  const notes = { id: 'notes', label: 'Notes', accepts: () => true, deliver: vi.fn(async () => ({ ok: true })) };
  const gateway = new ShareGateway({ destinations: [notes], labels: { notes: 'Notes' }, fallback: null, logger });
  const policy = { ...sharePolicy({ default_target: 'den-tv', targets: { 'den-tv': { label: 'Den' }, 'hall-tv': { label: 'Hall' } } }), destinations: [{ id: 'notes', label: 'Notes' }] };
  const router = new ShareRouter({ handlers: [handler], gateway, logger });
  const endpoints = createShareQuickInputs({ router, policy, timezone: () => 'UTC', logger, deviceConfig: key => key === 'phone' ? { quick_input: { share: ['sample-user'] } } : null,
    ledgerStore: { read: user => structuredClone(ledgers.get(user) ?? null), write: (user, data) => { ledgers.set(user, structuredClone(data)); return true; } } });
  const sorter = { sort: vi.fn(async () => 'food') };
  let app;
  const fixture = await routerFixture({ owner: '__app_modules/household/share', count: 25, json: false, owned: () => true, mount: mounted => {
    app = mounted;
    app.use(root, createShareRouter({ sharedExtras, endpoints, policy, router, sorter, logger }));
  } });
  const ports = Object.values(handler).filter(port => port.mock).concat(notes.deliver, sorter.sort);
  const withOptions = account => ({ ...fixture.as(account), options: path => account ? request(app).options(path).set('X-Fixture-Account', account) : request(app).options(path) });
  return { ...fixture, as: withOptions, handler, notes, ledgers, app, reached: () => ports.reduce((sum, port) => sum + port.mock.calls.length, 0) };
}

let sent = 0;
const text = (path, body = link, set = {}) => ({ op: `POST ${root}${path === '/text' ? path : '/to/:target/text'}`, url: `${root}${path}?user=sample-user`, body,
  set: { 'Content-Type': 'text/plain', 'X-Dayside-Device': 'fleet:phone', 'X-Dayside-Input-Id': 'input_' + ++sent, ...set } });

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
  for (const call of all) {
    const response = await answer(fixture, call, accountFor(action(call)));
    // Both OPTIONS requests are refused even with the grant.
    if (!call.op.startsWith('OPTIONS ')) observe(call, 'positive', response);
  }
  const before = reached();
  expect(before).toBeGreaterThan(0);
  state.current = false;
  for (const call of all) expect((await send(as, accountFor(action(call)), call)).status, 'ended ' + call.op).toBe(403);
  expect(reached()).toBe(before);
  state.current = true;
}

it('takes and shows shares only for a caller holding the matching household grant', async () => {
  const fixture = await share(), { handler, reached } = fixture;
  await exercise(fixture, [
    { op: `GET ${root}/preview`, url: root + '/preview?url=' + encodeURIComponent(link) },
    { op: `POST ${root}/preview`, body: { url: link } },
    { op: `GET ${root}/targets` },
    { op: `POST ${root}/sort`, body: { text: 'Two eggs' } },
    { op: `POST ${root}/link`, body: { url: link, target: 'den-tv' } },
    text('/text'),
    { op: `OPTIONS ${root}/text`, status: 403 },
    text('/to/hall-tv/text'),
    { op: `OPTIONS ${root}/to/:target/text`, url: root + '/to/hall-tv/text', status: 403 },
    { op: `GET ${root}/jobs/:id`, url: `${root}/jobs/${job}` },
    { op: `POST ${root}/jobs/:id/retry`, url: `${root}/jobs/${job}/retry`, body: { target: 'hall-tv' } },
    { op: `GET ${root}/jobs/:id/thumbnail`, url: `${root}/jobs/${job}/thumbnail` },
    { op: `GET ${root}/jobs/:id/media`, url: `${root}/jobs/${job}/media` },
    { op: `GET ${root}/playlists/:pl`, url: `${root}/playlists/${list}` },
    { op: `POST ${root}/playlists/:pl/items/:i/job`, url: `${root}/playlists/${list}/items/0/job` },
    { op: `GET ${root}/playlists/:pl/items/:i/media`, url: `${root}/playlists/${list}/items/0/media` },
    { op: `GET ${root}/playlists/:pl/items/:i/thumbnail`, url: `${root}/playlists/${list}/items/0/thumbnail` },
  ], reached);
  expect(handler.accept.mock.calls.map(([asked]) => asked.target)).toEqual(['den-tv', 'den-tv', 'hall-tv']);
});

it('answers refused and unusable shares as declared', async () => {
  const fixture = await share();
  fixture.grant('share.read');
  fixture.grant('share.write');
  const post = (path, body, status) => ({ op: `POST ${root}${path}`, body, status }), retry = (id, status, body = {}) => ({ op: `POST ${root}/jobs/:id/retry`, url: `${root}/jobs/${id}/retry`, body, status });
  const plain = { 'Content-Type': 'text/plain' };
  for (const call of [
    post('/preview', {}, 400), post('/preview', { text: '1' }, 200), { ...post('/preview', 'x', 415), set: plain },
    post('/sort', {}, 400), post('/sort', { text: 'x'.repeat(16385) }, 400), { ...post('/sort', 'x', 415), set: plain },
    post('/link', { url: link, target: 'constructor' }, 400), { ...post('/link', 'x', 415), set: plain }, post('/link', { url: 'https://elsewhere.example/a', target: 'den-tv' }, 422),
    retry('unknown', 400), retry('s00000000000b', 404), retry('s0000000000e1', 404), retry('s0000000000e2', 429), retry('s0000000000e3', 409), retry('s0000000000e5', 400), { ...retry(job, 415, 'x'), set: plain },
    ...['', '/thumbnail', '/media'].flatMap(part => [['unknown', 400], ['s00000000000b', 404]].map(([id, status]) => ({ op: `GET ${root}/jobs/:id${part}`, url: `${root}/jobs/${id}${part}`, status }))),
    { op: `GET ${root}/jobs/:id/media`, url: `${root}/jobs/${job}/media`, set: { Range: 'bytes=2-4' }, status: 206 },
    { op: `GET ${root}/playlists/:pl`, url: root + '/playlists/unknown', status: 400 }, { op: `GET ${root}/playlists/:pl`, url: root + '/playlists/pl-00000000', status: 404 },
    ...['thumbnail', 'media'].flatMap(part => [['x', 400], ['1', 404]].map(([index, status]) => ({ op: `GET ${root}/playlists/:pl/items/:i/${part}`, url: `${root}/playlists/${list}/items/${index}/${part}`, status }))),
    ...[['0/job?contentId=!', 400], ['1/job', 200], ['5/job', 404]].map(([rest, status]) => ({ op: `POST ${root}/playlists/:pl/items/:i/job`, url: `${root}/playlists/${list}/items/${rest}`, status })),
    text('/to/notes/text', 'Water the garden'),
    { ...text('/text', link, { 'X-Dayside-Input-Id': 'not valid' }), status: 400 },
    { ...text('/text', link, { 'X-Dayside-Device': 'fleet:unknown' }), status: 403 },
    { ...text('/text', link, { Origin: 'https://elsewhere.example' }), status: 403 },
    { ...text('/text', 'x'.repeat(17000)), status: 413 },
    { ...text('/text', '{}', { 'Content-Type': 'application/json' }), status: 415 },
    { ...text('/text', 'No link here'), status: 422 },
  ]) await answer(fixture, call);
  fixture.notes.deliver.mockResolvedValueOnce({ ok: false, reason: 'unavailable' });
  observeOutcome('share.to-text.post', 'unavailable',
    await answer(fixture, { ...text('/to/notes/text', 'Water the garden'), status: 503 }));
  const twice = text('/text');
  expect((await answer(fixture, twice)).body.duplicate).toBe(false);
  expect((await answer(fixture, twice)).body.duplicate).toBe(true);
  for (let asked = 0; asked < 60; asked += 1) await fixture.as('member').post(`${root}/playlists/${list}/items/${asked % 2}/job`);
  await answer(fixture, { op: `POST ${root}/playlists/:pl/items/:i/job`, url: `${root}/playlists/${list}/items/0/job`, status: 429 });
});

it('finds each configured target by name and nothing else', async () => {
  const fixture = await share(), { handler, notes, reached, as } = fixture;
  fixture.grant('share.write');
  for (const target of ['den-tv', 'hall-tv', 'phone', 'Hall-TV']) await answer(fixture, text(`/to/${target}/text`));
  expect(handler.accept.mock.calls.map(([asked]) => asked.target)).toEqual(['den-tv', 'hall-tv', 'phone', 'hall-tv']);
  await answer(fixture, text('/to/notes/text', 'Water the garden'));
  expect(notes.deliver).toHaveBeenCalledOnce();
  const before = reached();
  for (const target of ['unknown', 'constructor', '__proto__', 'toString', 'hall%2Dtv']) {
    const path = `/to/${target}/text`;
    for (const response of [await send(as, 'member', text(path)), await as('member').options(root + path)]) {
      expect(response.status, target).toBe(404);
      expect(response.headers.allow).toBeUndefined();
      expect(response.body.error).toBeUndefined();
    }
  }
  expect(reached()).toBe(before);
});
