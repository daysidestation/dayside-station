import { observeOutcome } from '../../../tests/_lib/api-contract/observeOutcome.mjs';
import express from 'express';
import request from 'supertest';
import { mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { Readable } from 'node:stream';
import { describe, expect, it, vi } from 'vitest';
import { InfrastructureError } from '#system/utils/errors/InfrastructureError.mjs';
import { captureExpressAssembly } from '#composition/access/httpSurfaceCapture.mjs';
import { ActionCatalog } from '#apps/auth/ActionCatalog.mjs';
import { personalBinding } from '#composition/access/personalDispatch.mjs';
import { policyForHttp } from '#composition/access/routerPolicies.mjs';
import { routerFixture } from '../../../tests/_lib/api-contract/routerFixture.mjs';
import { createIntakeRouter } from './server/api/intake.mjs';
import { createMediaHouseRouter } from './server/api/mediaHouse.mjs';
import { createPlaybackHubRouter } from './server/api/playbackHub.mjs';
import { YamlHubConfigDatastore } from './server/adapters/playback-hub/YamlHubConfigDatastore.mjs';
import { contentAgendaFixture } from '../../../tests/_lib/api-contract/contentAgendaFixture.mjs';
import { validateApiPayload } from '#composition/access/openApiValidation.mjs';

it('reconciles Media routes and checks mounted queue, filter worker, media source, and streaming boundaries', async () => {
  const { app, media, validate, compiled, member, grants, playbackDenied } = await contentAgendaFixture();
  const call = request(app);
  const auth = req => req.set('Authorization', 'Bearer verified');
  const queuePath = '/api/v1/media/queue/items';
  const body = { items: [{ contentId: 'plex:42', title: 'Morning' }], placement: 'end' };
  const added = await auth(call.post(queuePath)).send(body).expect(200);
  validate('post', 'media/queue/items', body, added);
  expect(added.body.queue.items[0]).toMatchObject({ queueId: 'q1', contentId: 'plex:42' });
  const before = structuredClone(media.effects);
  await call.post(queuePath).send(body).expect(403);
  await auth(call.post(queuePath + '?household=foreign')).send(body).expect(403);
  playbackDenied.add('plex:43');
  await auth(call.post(queuePath)).send({ items: [{ contentId: 'plex:43' }] }).expect(403);
  playbackDenied.clear();
  const writeIndex = grants.findIndex(grant => grant.action === 'media.write');
  const [writeGrant] = grants.splice(writeIndex, 1);
  // Without its grant an administrator still has the reviewed default. An
  // ordinary member has nothing left.
  const roles = member.roles;
  member.roles = ['member'];
  await auth(call.post(queuePath)).send(body).expect(403);
  member.roles = roles;
  grants.push(writeGrant);
  expect(media.effects).toEqual(before);
  const announce = { id: 'browser:den', name: 'Den', room: 'Den' };
  const announced = await auth(call.post('/api/v1/media/screens/announce')).send(announce).expect(200);
  validate('post', 'media/screens/announce', announce, announced);
  const screenBefore = media.screens();
  const announcement = compiled.openApi.paths['/api/v1/media/screens/announce'].post;
  expect.soft(announcement.requestBody.required).toBe(false);
  const unnamed = await auth(call.post('/api/v1/media/screens/announce')).set('X-Dayside-Device', 'browser:unnamed').expect(200);
  expect(unnamed.body).toEqual({ screen: null });
  validate('post', 'media/screens/announce', null, unnamed);
  const missingId = await auth(call.post('/api/v1/media/screens/announce')).expect(400);
  expect(missingId.body.code).toBe('INVALID_SCREEN_ID');
  expect.soft(announcement.responses['400']).toBeDefined();
  if (announcement.responses['400']) validate('post', 'media/screens/announce', null, missingId);
  expect(media.screens()).toEqual(screenBefore);
  await call.patch('/api/v1/media/screens/browser:den').send({ name: 'Unknown' }).expect(403);
  expect(media.screens()).toEqual(screenBefore);
  const duplicate = { id: 'browser:duplicate', name: 'Duplicate' };
  await auth(call.post('/api/v1/media/screens/announce')).send(duplicate).expect(200);
  const mergePath = '/api/v1/media/screens/browser:duplicate/merge';
  const mergeOperation = compiled.openApi.paths['/api/v1/media/screens/{id}/merge'].post;
  const mergeExample = mergeOperation.requestBody.content['application/json'].examples.sample.value;
  expect.soft(mergeOperation.parameters.find(p => p.name === 'id').example).not.toBe(mergeExample.into);
  const mergeBefore = media.screens();
  const confirmation = await auth(call.post(mergePath)).send({ into: 'browser:den' }).expect(409);
  expect(confirmation.body).toMatchObject({ code: 'CONFIRM_REQUIRED', fromId: 'browser:duplicate', intoId: 'browser:den', routines: [] });
  const selfMerge = await auth(call.post(mergePath)).send({ into: 'browser:duplicate', confirm: true }).expect(400);
  expect(selfMerge.body.code).toBe('INVALID_MERGE');
  const unknownMerge = await auth(call.post(mergePath)).send({ into: 'browser:missing', confirm: true }).expect(404);
  expect(unknownMerge.body.code).toBe('SCREEN_NOT_FOUND');
  for (const [response, body] of [[confirmation, { into: 'browser:den' }], [selfMerge, { into: 'browser:duplicate', confirm: true }], [unknownMerge, { into: 'browser:missing', confirm: true }]]) {
    expect.soft(mergeOperation.responses[response.status]).toBeDefined();
    if (mergeOperation.responses[response.status]) validate('post', 'media/screens/{id}/merge', body, response);
  }
  expect(media.screens()).toEqual(mergeBefore);
  const merged = await auth(call.post(mergePath)).send(mergeExample).expect(200);
  validate('post', 'media/screens/{id}/merge', mergeExample, merged);
  expect(merged.body.screen.id).toBe('browser:den');
  const original = await auth(call.post('/api/v1/media/screens')).send({ name: 'Guest' }).expect(201);
  validate('post', 'media/screens', { name: 'Guest' }, original);
  const originalId = original.body.screen.id;
  const retired = await auth(call.post('/api/v1/media/screens/' + originalId + '/retire')).expect(200);
  validate('post', 'media/screens/{id}/retire', null, retired);
  await auth(call.post('/api/v1/media/screens')).send({ name: 'Guest' }).expect(201);
  const restoreBefore = media.screens();
  const restore = await auth(call.post('/api/v1/media/screens/' + originalId + '/restore')).expect(409);
  expect(restore.body).toMatchObject({ code: 'NAME_TAKEN', name: 'Guest' });
  validate('post', 'media/screens/{id}/restore', null, restore);
  expect(media.screens()).toEqual(restoreBefore);
  const cleared = await auth(call.patch('/api/v1/media/screens/browser:den')).send({ room: null }).expect(200);
  validate('patch', 'media/screens/{id}', { room: null }, cleared);
  expect(cleared.body.screen.room).toBeNull();
  const unknown = await auth(call.get('/api/v1/media/screens/browser:unknown')).expect(404);
  const detailOperation = compiled.openApi.paths['/api/v1/media/screens/{id}'].get;
  expect.soft(detailOperation.responses['404']).toBeDefined();
  if (detailOperation.responses['404']) validate('get', 'media/screens/{id}', null, unknown);
  const invalidName = await auth(call.patch('/api/v1/media/screens/browser:den')).send({ name: '' }).expect(400);
  validate('patch', 'media/screens/{id}', { name: '' }, invalidName);
  for (const path of ['media/screens/browser:den/played-earlier', 'media/suggestions', 'media/picks', 'media/displays', 'media/displays/winter', 'media/display-tabs', 'media/displays/winter/settings', 'media/routines', 'media/routines/history', 'media/routines/flags', 'media/household/history', 'media/occasions']) {
    const unavailable = await auth(call.get('/api/v1/' + path)).expect(501);
    const template = path.replace('browser:den', '{id}').replace('displays/winter', 'displays/{id}');
    const op = compiled.openApi.paths['/api/v1/' + template].get;
    expect.soft(op.responses['501']).toBeDefined();
    if (op.responses['501']) validate('get', template, null, unavailable);
  }
  const source = { contentId: 'plex:42', deviceId: 'browser:den', origin: 'proxy' };
  const healed = await auth(call.post('/api/v1/media-source/check')).send(source).expect(200);
  validate('post', 'media-source/check', source, healed);
  expect(healed.body.steps.map(s => s.step)).toEqual(['plex-check', 'host-heal', 'plex-recheck']);
  expect(media.effects.heals).toEqual(['/synthetic/42.mp4']);
  await auth(call.post('/api/v1/media-source/check')).send(source).expect(200);
  const healCount = media.effects.heals.length;
  expect(healCount).toBe(1);
  await call.post('/api/v1/media-source/check').send(source).expect(401);
  expect(media.effects.heals).toHaveLength(healCount);
  const path = '/api/v1/content-filter/42/clips';
  const wanted = await auth(call.post(path + '/want')).expect(200);
  validate('post', 'content-filter/{ratingKey}/clips/want', null, wanted);
  const claim = { owner: 'worker-a' };
  const claimed = await auth(call.post('/api/v1/content-filter/clips/claim')).send(claim).expect(200);
  validate('post', 'content-filter/clips/claim', claim, claimed);
  const clip = Buffer.alloc(1000); clip.write('ftypisom', 4, 'latin1');
  const clipPath = path + '/5-9_85-116.mp4';
  const uploadOperation = compiled.openApi.paths['/api/v1/content-filter/{ratingKey}/clips/{name}'].put;
  expect.soft(uploadOperation.parameters.find(p => p.name === 'X-Clip-Owner').required).toBe(true);
  const missingOwner = await auth(call.put(clipPath)).set('Content-Type', 'video/mp4').send(clip).expect(400);
  validate('put', 'content-filter/{ratingKey}/clips/{name}', null, missingOwner);
  const peaks = { v: 1, start: 85, end: 116, rate: 200, peaks: 'AQID' };
  const absentClip = await auth(call.put(clipPath + '/peaks')).set('X-Clip-Owner', 'worker-a').send(peaks).expect(404);
  const peaksOperation = compiled.openApi.paths['/api/v1/content-filter/{ratingKey}/clips/{name}/peaks'].put;
  expect.soft(peaksOperation.responses['404']).toBeDefined();
  if (peaksOperation.responses['404']) validate('put', 'content-filter/{ratingKey}/clips/{name}/peaks', peaks, absentClip);
  await auth(call.put(clipPath)).set('X-Clip-Owner', 'worker-b').set('Content-Type', 'video/mp4').send(clip).expect(409);
  const uploaded = await auth(call.put(clipPath)).set('X-Clip-Owner', 'worker-a').set('Content-Type', 'video/mp4').send(clip).expect(200);
  validate('put', 'content-filter/{ratingKey}/clips/{name}', null, uploaded);
  const range = await auth(call.get(clipPath)).set('Range', 'bytes=0-99').expect(206);
  expect(range.headers['content-range']).toBe('bytes 0-99/1000');
  expect(range.headers['content-length']).toBe('100');
  const rangeOperation = compiled.openApi.paths['/api/v1/content-filter/{ratingKey}/clips/{name}'].get;
  expect.soft(rangeOperation.responses['206'].headers['Content-Length'].example).toBe(Number(range.headers['content-length']));
  const fractionalRate = { ...peaks, rate: 1.5 };
  const badPeaks = await auth(call.put(clipPath + '/peaks')).set('X-Clip-Owner', 'worker-a').send(fractionalRate).expect(400);
  validate('put', 'content-filter/{ratingKey}/clips/{name}/peaks', null, badPeaks);
  expect(validateApiPayload(peaksOperation.requestBody.content['application/json'].schema, fractionalRate, compiled.openApi)).not.toEqual([]);
  await auth(call.get(clipPath + '/peaks')).expect(404);
  const peaksSaved = await auth(call.put(clipPath + '/peaks')).set('X-Clip-Owner', 'worker-a').send(peaks).expect(200);
  validate('put', 'content-filter/{ratingKey}/clips/{name}/peaks', peaks, peaksSaved);
  const peaksRange = await auth(call.get(clipPath + '/peaks')).set('Range', 'bytes=0-19')
    .buffer(true).parse((res, done) => {
      const chunks = [];
      res.on('data', chunk => chunks.push(chunk));
      res.on('end', () => done(null, Buffer.concat(chunks)));
      res.on('error', done);
    }).expect(206);
  expect(peaksRange.headers['content-length']).toBe('20');
  expect(peaksRange.body).toEqual(Buffer.from(JSON.stringify(peaks).slice(0, 20)));
  const peaksDownload = compiled.openApi.paths['/api/v1/content-filter/{ratingKey}/clips/{name}/peaks'].get;
  expect.soft(peaksDownload.responses['206'].headers['Content-Range'].example).toBe(peaksRange.headers['content-range']);
  expect.soft(peaksDownload.responses['206'].headers['Content-Length']?.example).toBe(20);
  const flag = { span: [1, 2], verdict: 'redo', reason: 'timing', source: 'rehearsal', deviceId: 'browser:den' };
  const reviewBefore = media.review();
  member.roles = ['member'];
  await auth(call.put('/api/v1/content-filter/42/review/cue:va1')).send(flag).expect(403);
  expect(media.effects.verdicts).toEqual([]);
  expect(media.review()).toEqual(reviewBefore);
  member.roles = ['admin'];
  const verdict = await auth(call.put('/api/v1/content-filter/42/review/cue:va1')).send(flag).expect(200);
  validate('put', 'content-filter/{ratingKey}/review/{rowId}', flag, verdict);
  expect(media.effects.verdicts[0].by).toBe('p');
  expect(media.review().review['cue:va1']).toMatchObject({ by: 'p', verdict: 'redo', span: [1, 2] });
  const local = '/api/v1/local/stream/music/song.mp3';
  await auth(call.get(local)).set('Range', 'bytes=0-3').expect(206).expect('Content-Range', 'bytes 0-3/15');
  const head = await auth(call.head(local)).expect(200);
  expect(head.text).toBeUndefined();
  await auth(call.get('/api/v1/local/stream')).expect(400);
  await auth(call.get('/api/v1/stream/readalong/scripture')).expect(400);
  const lyric = await auth(call.get('/api/v1/track/lyrics/plex/42')).expect(200);
  validate('get', 'track/lyrics/{source}/{splat}', null, lyric);
  const prov = await auth(call.get('/api/v1/provenance/42')).expect(200);
  validate('get', 'provenance/{ratingKey}', null, prov);
  const opens = media.effects.resourceOpens;
  // A shared screen with the media area plays local files. It cannot operate the sources.
  await call.get(local).set('Host', 'station.example').set('X-Forwarded-Proto', 'https')
    .set('Cookie', '__Host-dayside_station=station-fixture').expect(200);
  expect(media.effects.resourceOpens).toBe(opens + 1);
  await call.post('/api/v1/media-source/check').set('Host', 'station.example').set('X-Forwarded-Proto', 'https')
    .set('Cookie', '__Host-dayside_station=station-fixture').send(source).expect(403);
  expect(media.effects.heals).toHaveLength(healCount);
  await call.get(local).expect(401);
  expect(media.effects.resourceOpens).toBe(opens + 1);
  const reindex = await auth(call.post('/api/v1/local/reindex')).expect(200);
  validate('post', 'local/reindex', null, reindex);
  expect(media.effects.rebuilds).toBe(1);
  grants.splice(grants.findIndex(g => g.action === 'local.write'), 1);
  member.roles = ['member'];
  await auth(call.post('/api/v1/local/reindex')).expect(403);
  member.roles = roles;
  expect(media.effects.rebuilds).toBe(1);
  const operation = compiled.openApi.paths[queuePath].post;
  expect(validateApiPayload(operation.requestBody.content['application/json'].schema, { items: 'bad' }, compiled.openApi)).not.toEqual([]);
  expect(validateApiPayload(operation.responses['200'].content['application/json'].schema, { added: [] }, compiled.openApi)).not.toEqual([]);
  const mediaPermissions = compiled.permissions.filter(p => p.operations.some(op => op.owner === '__app_modules/media/media-library' || op.operationId.startsWith('media.')));
  expect(mediaPermissions).toHaveLength(12);
  expect(mediaPermissions.filter(p => p.defaultRoles.length).map(p => p.id).sort()).toEqual(['content-filter.read', 'content-filter.write',
    'local.read', 'local.write', 'media-source.write', 'media.read', 'media.write', 'provenance.read', 'track.read']);
  expect(compiled.permissions.find(p => p.id === 'stream.read').sharedWith).toEqual(['__app_modules/media/media-library']);
  expect(compiled.openApi.paths['/api/v1/stream/ambient/{id}'].get['x-dayside-iam'].variants[''].permissionRef)
    .toEqual({ owner: '__capabilities/content-catalog', action: 'stream.read' });
}, 90000);

const owner = '__app_modules/media/media-library';
const quiet = { debug() {}, info() {}, warn() {}, error() {} };
const port = answer => ({ execute: vi.fn(async () => answer) });

/** Refuse each request to everyone but the holder of its permission, before any port runs. */
async function refuses(f, requests, ports) {
  const actions = [...new Set(requests.map(([action]) => action))];
  const untouched = () => { for (const spy of ports) expect(spy.execute).not.toHaveBeenCalled(); };
  for (const [action, method, path, body] of requests) {
    const send = who => f.as(who)[method](path).send(body);
    await send(null).expect(401);
    await send('member').expect(403);
    for (const other of actions.filter(id => id !== action)) f.grant(other);
    await send('member').expect(403);
    for (const other of actions) f.revoke(other);
    f.grant(action); f.state.current = false;
    await send('member').expect(403);
    f.state.current = true; f.revoke(action);
  }
  untouched();
}

it('separates listening to, playing on and setting up the speaker hub', async ({ onTestFinished }) => {
  const root = mkdtempSync(join(tmpdir(), 'playback-hub-contract-')), yamlPath = join(root, 'devices.yml');
  onTestFinished(() => rmSync(root, { recursive: true, force: true }));
  writeFileSync(yamlPath, `devices:
  - {slot: 1, color: red, mac: "AA:BB:CC:00:00:01", class: private}
scheduled:
  - {id: morning, time: "07:00", target: red, queue: "plex:123", days: all}
`);
  const config = await new YamlHubConfigDatastore({ yamlPath }).getConfig();
  const [device] = config.devices, [fire] = config.scheduledFires;
  const operations = { getHubStatus: port({ slots: [{ position: 1, color: 'red', volume: 40 }], fetchedAt: new Date(0) }), getHubConfig: port(config),
    sendHubCommand: port({ applied: ['red'], skipped: [] }), updateDeviceConfig: port(device), saveScheduledFire: port(fire), deleteScheduledFire: port(),
    fixHubSlot: port({ ok: true, code: 'reconnected', result: 'Reconnected' }), verifyAudioFlowing: port({ ok: true }) };
  const base = '/api/v1/playback-hub', play = { action: 'pause', target: 'red' }, plan = { time: '07:00', target: 'red', queue: 'plex:123' };
  const f = await routerFixture({ owner, partial: true, count: 12, owned: row => row.operation.includes(' ' + base),
    mount: app => app.use(base, createPlaybackHubRouter({ operations, logger: quiet })) });
  const [read, control, manage] = ['read', 'control', 'manage'].map(name => 'playback-hub.' + name);
  const requests = [[read, 'get', base + '/status'], [read, 'get', base + '/verify/red'], [control, 'post', base + '/command', play], [control, 'post', base + '/fix/red'],
    [manage, 'get', base + '/config'], [manage, 'patch', base + '/devices/red', { volume: { max: 60 } }], [manage, 'post', base + '/scheduled', plan],
    [manage, 'put', base + '/scheduled/morning', plan], [manage, 'delete', base + '/scheduled/morning']];
  await refuses(f, requests, Object.values(operations));
  const paths = Object.keys(f.compiled.openApi.paths);
  for (const [action, method, path, body] of requests) {
    f.grant(action);
    const response = await f.as('member')[method](path).send(body);
    const route = paths.find(name => new RegExp('^' + name.replace(/\{\w+\}/g, '[^/]+') + '$').test(path));
    if (method === 'delete') expect(response.status).toBe(204);
    else f.valid(method, route, response);
  }
  const answers = async (operation, [method, path, body], results) => {
    const route = paths.find(name => new RegExp('^' + name.replace(/\{\w+\}/g, '[^/]+') + '$').test(path));
    for (const [status, result] of results) {
      operation.execute.mockImplementationOnce(async () => { if (result instanceof Error) throw result; return result; });
      f.valid(method, route, await f.as('member')[method](path).send(body).expect(status));
    }
  };
  const named = (name, code) => Object.assign(new Error(name), { name, code });
  await answers(operations.sendHubCommand, ['post', base + '/command', play], [[409, { applied: [], skipped: [{ color: 'red', reason: 'not_playing' }] }],
    [502, { applied: [], skipped: [{ color: 'red', reason: 'unreachable' }] }], [502, new InfrastructureError('down', { code: 'HUB_UNREACHABLE' })],
    [504, new InfrastructureError('slow', { code: 'HUB_TIMEOUT' })], [400, named('ValidationError', 'INVALID_COMMAND')]]);
  await answers(operations.updateDeviceConfig, ['patch', base + '/devices/red', {}], [[404, named('EntityNotFoundError')], [422, named('DomainInvariantError')]]);
});

it('shows what is on display only to a caller who may read media, as declared', async () => {
  const title = { id: 'plex:42', title: 'Morning', type: 'movie', parentTitle: null, art: { url: null, shape: 'tall' } };
  const shelf = { id: 'winter', name: 'Winter', note: null, rows: 1, total: 1, titles: [title] };
  const displays = {
    page: vi.fn(async () => ({ date: '2026-01-01', pending: false, tab: 'main', tabs: [{ id: 'main', name: 'Main' }], displays: [shelf] })),
    display: vi.fn(async () => ({ ...shelf, rows: undefined, date: '2026-01-01', pending: false, order: 'm1x9.4', filledWith: ['Chosen titles'], skip: 0, take: 60 })),
  };
  const base = '/api/v1/media/displays';
  const f = await routerFixture({ owner, partial: true, count: 4, owned: row => row.operation.includes(' ' + base) && row.action === 'media.read' && !row.operation.endsWith('/settings'),
    mount: app => { const all = createMediaHouseRouter({ displays, householdExists: id => id === 'home', logger: quiet });
      const only = express.Router();
      only.stack = all.stack.filter(layer => !layer.route || layer.route.path.startsWith('/displays'));
      app.use('/api/v1/media', only); } });
  await refuses(f, [['media.read', 'get', base], ['media.read', 'get', base + '/winter']], [{ execute: displays.page }, { execute: displays.display }]);
  f.grant('media.read');
  f.valid('get', base, await f.as('member').get(base + '?tab=main').expect(200));
  f.valid('get', base + '/{id}', await f.as('member').get(base + '/winter').expect(200));
  f.valid('get', base + '/{id}', await f.as('member').get(base + '/winter?take=0').expect(400));
  displays.page.mockResolvedValueOnce({ date: '2026-01-01', pending: true, tab: null, tabs: [], displays: [] });
  f.valid('get', base, await f.as('member').get(base).expect(200));
  displays.display.mockResolvedValueOnce({ date: '2026-01-01', id: 'winter', pending: true });
  f.valid('get', base + '/{id}', await f.as('member').get(base + '/winter').expect(200));
  displays.display.mockRejectedValueOnce(Object.assign(new Error('changed'), { code: 'ORDER_CHANGED' }));
  f.valid('get', base + '/{id}', await f.as('member').get(base + '/winter?skip=60&order=m1x9.3').expect(409));
  displays.display.mockResolvedValueOnce(null);
  f.valid('get', base + '/{id}', await f.as('member').get(base + '/gone').expect(404));
});

it('lets a person arrange what is on display only with media.write, as declared', async () => {
  const when = { up: null, now: true, until: null, from: null };
  const title = { id: 'plex:42', title: 'Morning', type: 'movie', parentTitle: null, art: { url: null, shape: 'tall' } };
  const all = { date: '2026-01-01', pending: false, revision: 'h7', tabs: [{ id: 'main', name: 'Main', hidden: false, ...when, displays: ['winter'] }], displays: [{ id: 'winter', name: 'Winter', ...when, total: 1, titles: [title] }] };
  const one = { date: '2026-01-01', id: 'winter', pending: false, revision: 'h7', name: 'Winter', note: null, ...when, turn: 'weekly', rows: 1, tabs: ['main'],
    lines: [{ line: { type: 'list', id: 'plex:7' }, lists: [{ title: 'Winter films', type: 'collection' }], count: 1 }], pins: ['plex:42'], leaveOut: [title], total: 1, titles: [title] };
  const arrangement = { arrangement: vi.fn(async () => all), display: vi.fn(async () => one), saveTabs: vi.fn(async () => all), undo: vi.fn(async () => all),
    makeDisplay: vi.fn(async () => ({ ...one, empty: [0] })), saveDisplay: vi.fn(async () => ({ ...one, empty: [] })), removeDisplay: vi.fn(async () => all),
    tryLines: vi.fn(async () => ({ lines: [{ ...one.lines[0], titles: [title] }] })), filmLibraries: vi.fn(async () => ({ libraries: [{ library: 6, name: 'Films', ratings: ['G'] }] })) };
  const base = '/api/v1/media/', tabs = base + 'display-tabs', winter = base + 'displays/winter';
  const lines = base + 'display-lines', libraries = base + 'film-libraries';
  const f = await routerFixture({ owner, partial: true, count: 13,
    owned: row => [tabs, lines, libraries].some(path => row.operation.includes(' ' + path)) || (row.operation.includes(' ' + base + 'displays') && (row.action === 'media.write' || row.operation.endsWith('/settings'))),
    mount: app => { const router = createMediaHouseRouter({ displays: {}, arrangement, householdExists: id => id === 'home', logger: quiet });
      const only = express.Router();
      only.stack = router.stack.filter(layer => !layer.route || /^\/(display-tabs|display-lines|film-libraries)/.test(layer.route.path) || layer.route.path.endsWith('/settings')
        || (layer.route.path.startsWith('/displays') && !layer.route.methods.get));
      app.use(base.slice(0, -1), only); } });
  const requests = [['media.read', 'get', tabs], ['media.read', 'get', winter + '/settings'], ['media.write', 'put', tabs, { revision: 'h7', tabs: [{ id: 'main' }, { name: 'New' }] }],
    ['media.write', 'post', tabs + '/undo', { revision: 'h7' }], ['media.write', 'post', base + 'displays', { revision: 'h7', name: 'New', lines: [{ type: 'list', id: 'plex:7' }] }],
    ['media.write', 'put', winter, { revision: 'h7', up: { from: '11-15', to: 'epiphany' } }], ['media.write', 'delete', winter + '?revision=h7'],
    ['media.read', 'get', lines + '?lines=%5B%5D'], ['media.read', 'get', libraries]];
  await refuses(f, requests, Object.values(arrangement).map(execute => ({ execute })));
  const route = path => path.replace('winter', '{id}').replace(/\?.*/, '');
  for (const [action, method, path, body] of requests) {
    f.grant(action);
    f.valid(method, route(path), await f.as('member')[method](path).send(body).expect(path.endsWith('displays') ? 201 : 200), body);
  }
  arrangement.display.mockResolvedValueOnce({ date: '2026-01-01', id: 'winter', pending: true });
  f.grant('media.read');
  f.valid('get', route(winter) + '/settings', await f.as('member').get(winter + '/settings').expect(200));
  arrangement.display.mockResolvedValueOnce({ ...one, has: { 'plex:42': true, 'plex:43': false } });
  f.valid('get', route(winter) + '/settings', await f.as('member').get(winter + '/settings?has=%5B%22plex:42%22,%22plex:43%22%5D').expect(200));
  arrangement.arrangement.mockResolvedValueOnce({ ...all, displays: [{ ...all.displays[0], holds: true }] });
  f.valid('get', tabs, await f.as('member').get(tabs + '?title=plex:42').expect(200));
  arrangement.tryLines.mockRejectedValueOnce(Object.assign(new Error('refused'), { code: 'INVALID_LINE', details: { line: 0 } }));
  f.valid('get', lines, await f.as('member').get(lines).expect(400));
  arrangement.filmLibraries.mockRejectedValueOnce(Object.assign(new Error('refused'), { code: 'CANNOT_CHECK' }));
  f.valid('get', libraries, await f.as('member').get(libraries).expect(503));
  f.grant('media.write');
  for (const [status, code, details] of [[400, 'INVALID_LINE', { line: 0 }], [404, 'TAB_NOT_FOUND'], [409, 'ARRANGEMENT_CHANGED', { revision: 'h8', changed: [{ tab: 'main', name: 'Main', how: 'moved' }] }], [409, 'DISPLAYS_UNREADABLE'], [503, 'CANNOT_CHECK']]) {
    arrangement.saveDisplay.mockRejectedValueOnce(Object.assign(new Error('refused'), { code, details }));
    f.valid('put', route(winter), await f.as('member').put(winter).send({ revision: 'h7', name: 'New' }).expect(status));
  }
});

describe('a person\'s own displays', () => {
  const when = { up: null, now: true, until: null, from: null };
  const all = { date: '2026-01-01', pending: false, revision: 'h7', tabs: [{ id: 'main', name: 'Main', hidden: false, ...when, displays: ['~mine-1'] }, { id: '~mine-2', name: 'Mine', mine: true, hidden: false, ...when, displays: [] }],
    displays: [{ id: '~mine-1', name: 'To watch', ...when, total: 0, titles: [] }] };
  const one = { date: '2026-01-01', id: '~mine-1', pending: false, revision: 'h7', name: 'To watch', note: null, ...when, turn: 'never', rows: 1, tabs: ['main'], lines: [], pins: [], leaveOut: [], total: 0, titles: [] };
  const service = () => ({ arrangement: vi.fn(async () => all), display: vi.fn(async () => one), saveTabs: vi.fn(async () => all), undo: vi.fn(async () => all),
    makeDisplay: vi.fn(async () => ({ ...one, empty: [] })), saveDisplay: vi.fn(async () => ({ ...one, empty: [] })), removeDisplay: vi.fn(async () => all) });
  const base = '/api/v1/media/', tabs = base + 'my-display-tabs', at = base + 'my-displays';
  const requests = [['media.own.read', 'get', tabs], ['media.own.read', 'get', at + '/~mine-1/settings'], ['media.own.write', 'put', tabs, { revision: 'h7', tabs: [{ name: 'Mine' }] }],
    ['media.own.write', 'post', tabs + '/undo', { revision: 'h7' }], ['media.own.write', 'post', at, { revision: 'h7', name: 'To watch' }],
    ['media.own.write', 'put', at + '/~mine-1', { revision: 'h7', name: 'Later' }], ['media.own.write', 'delete', at + '/~mine-1?revision=h7']];
  const status = path => (path === at ? 201 : 200);
  const mount = ownArrangement => app => {
    const router = createMediaHouseRouter({ ownArrangement, personOf: req => req.user?.sub ?? null, householdExists: id => id === 'home', logger: quiet });
    const only = express.Router();
    only.stack = router.stack.filter(layer => !layer.route || layer.route.path.startsWith('/my-display'));
    app.use('/api/v1/media', only);
  };
  const whose = own => Object.values(own).flatMap(spy => spy.mock.calls.map(([{ person }]) => person));

  it('under Enforce: their own, with the permission; nobody else\'s, whatever is sent, and no administrator by role alone', async () => {
    const own = service();
    const f = await routerFixture({ owner, partial: true, count: 9, owned: row => row.operation.includes(' ' + base + 'my-display'), mount: mount(own) });
    await refuses(f, requests, Object.values(own).map(execute => ({ execute })));
    const route = path => path.replace('~mine-1', '{id}').replace(/\?.*/, '');
    for (const [action, method, path, body] of requests) {
      await f.as('admin')[method](path).send(body).expect(403);
      await f.as('owner')[method](path).send(body).expect(403);
      f.grant(action);
      f.valid(method, route(path), await f.as('member')[method](path).send(body).expect(status(path)), body);
      const named = path + (path.includes('?') ? '&' : '?');
      for (const field of ['userId', 'personId', 'user']) await f.as('member')[method](named + field + '=other').send(body).expect(403);
      if (body) await f.as('member')[method](path).send({ ...body, userId: 'other' }).expect(403);
    }
    expect(new Set(whose(own))).toEqual(new Set(['member']));
  });

  it('answers each of these routes by session, permission and what the service can do', async () => {
    const own = service();
    const f = await routerFixture({ owner, partial: true, count: 9, owned: row => row.operation.includes(' ' + base + 'my-display'), mount: mount(own) });
    const reads = ['arrangement', 'display'], writes = ['saveTabs', 'undo', 'makeDisplay', 'saveDisplay', 'removeDisplay'];
    const names = ['media.media.my.display.tabs', 'media.media.my.displays.id.settings', 'media.media.my.display.tabs.put',
      'media.media.my.display.tabs.undo.post', 'media.media.my.displays.post', 'media.media.my.displays.id.put', 'media.media.my.displays.id.delete'];
    const route = path => path.replace('~mine-1', '{id}').replace(/\?.*/, '');
    for (const [n, [action, verb, path, body]] of requests.entries()) {
      for (const method of n < reads.length ? ['get', 'head'] : [verb]) {
        const id = n < reads.length ? names[n] + '.' + method : names[n];
        const send = who => f.as(who)[method](path).send(body);
        f.revoke(action);
        observeOutcome(id, 'invalid-context', await send(null).expect(401));
        observeOutcome(id, 'denied', await send('member').expect(403));
        f.grant(action);
        observeOutcome(id, 'positive', await send('member').expect(status(path)));
        if (n < reads.length) continue;
        own[writes[n - reads.length]].mockRejectedValueOnce(Object.assign(new Error('refused'), { code: 'CANNOT_CHECK' }));
        f.valid(method, route(path), observeOutcome(id, 'unavailable', await send('member').expect(503)));
      }
    }
  });

  it('under Warn: a plain sign-in is enough, and nobody signed in is told so', async () => {
    const own = service();
    const catalog = new ActionCatalog([]);
    const { result } = await captureExpressAssembly({ Router: express.Router, catalog,
      policyRuntime: () => ({ runtime: { catalog }, primary: 'home', enforce: false }),
      assemble() {
        const app = express();
        app.use(express.json());
        app.use((req, _res, next) => { req.householdId = 'home'; if (req.get('X-Person')) req.user = { sub: req.get('X-Person'), roles: req.get('X-Person') === 'adult-a' ? ['admin'] : [] }; next(); });
        mount(own)(app);
        return app;
      } });
    for (const [, method, path, body] of requests) {
      expect((await request(result)[method](path).send(body).expect(409)).body.code).toBe('NOBODY_SIGNED_IN');
      await request(result)[method](path).set('X-Person', 'child-a').send(body).expect(status(path));
      // Another member named in the request changes nothing: it is still the caller's own.
      await request(result)[method](path + (path.includes('?') ? '&' : '?') + 'person=child-a').set('X-Person', 'adult-a').send({ ...body, person: 'child-a' }).expect(status(path));
    }
    expect(whose(own).filter((_, i) => i % 2 === 0)).toEqual(requests.map(() => 'child-a'));
    expect(whose(own).filter((_, i) => i % 2 === 1)).toEqual(requests.map(() => 'adult-a'));
  });

  it('binds these routes to the session\'s person, and no other route of media', () => {
    const bind = (method, path) => personalBinding(base + path, policyForHttp(method, base + path));
    for (const [method, path] of [['GET', 'my-display-tabs'], ['PUT', 'my-display-tabs'], ['POST', 'my-display-tabs/undo'], ['POST', 'my-displays'], ['GET', 'my-displays/:id/settings'], ['PUT', 'my-displays/:id'], ['DELETE', 'my-displays/:id']]) {
      expect(bind(method, path)({ user: { sub: 'adult-a' }, params: { id: 'x', userId: 'other' }, query: { person: 'other' }, body: { userId: 'other' } }), path).toBe('adult-a');
      expect(policyForHttp(method, base + path).id).toBe(method === 'GET' ? 'media.own.read' : 'media.own.write');
    }
    for (const [method, path] of [['GET', 'displays'], ['GET', 'displays/:id'], ['GET', 'display-tabs'], ['PUT', 'display-tabs'], ['POST', 'display-tabs/undo'], ['POST', 'displays'], ['PUT', 'displays/:id'], ['GET', 'queue'], ['GET', 'config']]) {
      expect(bind(method, path), path).toBe(false);
      expect(policyForHttp(method, base + path)).toMatchObject({ id: method === 'GET' ? 'media.read' : 'media.write', scope: 'household' });
    }
  });
});

it('lets a person follow a phone’s sound without letting them move or stop it', async () => {
  const session = { sourceId: 'sample-phone', sourceName: 'Sample phone', transport: 'playing', track: null, positionMs: 0, sampledAt: 0 };
  const sync = answer => ({ execute: vi.fn(() => answer) });
  const operations = { listIntakeSessions: sync([session]), getIntakeSession: sync(session), sendIntakeCommand: port(),
    openIntakeStream: { execute: vi.fn(async () => ({ stream: Readable.from([Buffer.from('sound')]), contentType: 'audio/mpeg' })) },
    moveIntakeSession: port({ ok: true, screen: 'den', previous: null }), stopIntakeSession: port({ paused: true, screen: 'den' }) };
  const base = '/api/v1/intake', one = base + '/sample-phone';
  const f = await routerFixture({ owner, partial: true, count: 9, owned: row => row.operation.includes(' ' + base),
    mount: app => app.use(base, createIntakeRouter({ operations, logger: quiet })) });
  const requests = [['intake.read', 'get', base], ['intake.read', 'get', one], ['intake.read', 'get', one + '/stream'],
    ['intake.control', 'post', one + '/command', { command: 'pause' }], ['intake.control', 'post', one + '/move', { screen: 'den' }], ['intake.control', 'post', one + '/stop']];
  await refuses(f, requests, Object.values(operations));
  const route = path => path.replace('sample-phone', '{id}');
  for (const [action, method, path, body] of requests) {
    f.grant(action);
    const response = await f.as('member')[method](path).send(body).expect(200);
    if (path.endsWith('/stream')) expect(response.type).toBe('audio/mpeg');
    else f.valid(method, route(path), response);
  }
  f.valid('get', base + '/{id}', await f.as('member').get(base + '/Not_Valid').expect(400));
  operations.getIntakeSession.execute.mockImplementationOnce(() => { throw Object.assign(new Error('gone'), { name: 'EntityNotFoundError' }); });
  f.valid('get', base + '/{id}', await f.as('member').get(one).expect(404));
  operations.moveIntakeSession.execute.mockResolvedValueOnce({ ok: false, screen: 'den', error: 'offline' });
  f.valid('post', base + '/{id}/move', await f.as('member').post(one + '/move').send({ screen: 'den' }).expect(502));
  delete operations.stopIntakeSession;
  f.valid('post', base + '/{id}/stop', await f.as('member').post(one + '/stop').expect(503));
});
