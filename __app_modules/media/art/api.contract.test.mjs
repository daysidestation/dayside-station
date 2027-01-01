import { observeOutcome } from '../../../tests/_lib/api-contract/observeOutcome.mjs';
import { mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { expect, it, onTestFinished, vi } from 'vitest';
import { routerFixture } from '../../../tests/_lib/api-contract/routerFixture.mjs';
import { createArtRouter } from './server/api/art.mjs';
import { createCanvasRouter } from './server/api/canvas.mjs';
import { createAdminArtRouter } from './server/api/admin/art.mjs';
import { AmbianceService } from './server/application/AmbianceService.mjs';
import { ArtPresetService } from './server/application/ArtPresetService.mjs';
import { AdminArtService } from './server/application/admin/AdminArtService.mjs';
import { CanvasService } from './server/application/canvas/services/CanvasService.mjs';
import { GetCanvasImage } from './server/application/canvas/usecases/GetCanvasImage.mjs';
import { FilesystemArtAdminRepository } from './server/adapters/admin/FilesystemArtAdminRepository.mjs';
import { FilesystemCanvasImageRepository } from './server/adapters/FilesystemCanvasImageRepository.mjs';
import { CanvasSelectionService } from './server/domain/CanvasSelectionService.mjs';

const art = '/api/v1/art', canvas = '/api/v1/canvas', works = '/api/v1/admin/art/works';
const logger = { debug() {}, info() {}, warn() {}, error() {} };
const isAdmin = action => action.startsWith('admin.') ? 'admin' : 'member';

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
  // An administrator holds every household permission by membership, without a grant.
  const automatic = account => account === 'admin';
  for (const call of all) {
    expect(observe(call, 'invalid-context', await send(as, null, call)).status, 'signed out ' + call.op).toBe(401);
    expect(observe(call, 'denied', await send(as, 'member', call)).status, 'no grant ' + call.op).toBe(403);
  }
  for (const held of actions) {
    grant(held, accountFor(held));
    for (const call of all.filter(call => action(call) !== held && !automatic(accountFor(held)))) expect((await send(as, accountFor(held), call)).status, held + ' ' + call.op).toBe(403);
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

it('shows and curates art only for a caller holding the matching household grant', async () => {
  const media = mkdtempSync(join(tmpdir(), 'art-contract-'));
  onTestFinished(() => rmSync(media, { recursive: true, force: true }));
  const work = join(media, 'img/art/classic/sample-landscape'), wall = join(media, 'canvas/landscapes');
  mkdirSync(work, { recursive: true });
  mkdirSync(wall, { recursive: true });
  writeFileSync(join(work, 'metadata.yaml'), 'title: Sample landscape\nwidth: 800\nheight: 600\n');
  writeFileSync(join(work, 'image.jpg'), 'image');
  writeFileSync(join(wall, 'sample.jpg'), 'image');

  const reviewed = { seasons: [], energy: 1, intensity: 1, narratives: ['garden'],
    review: { status: 'approved', profiles: ['calm-evening'], reviewer: 'reviewer', reviewedAt: '2026-01-01', reason: 'Calm', evidence: [{ kind: 'image', path: 'sample' }] } };
  const shown = { mode: 'single', matte: { base: '#444444' }, panels: [{ image: '/media/img/sample.jpg', meta: { title: 'Sample landscape' }, color: null }] };
  let presentable = true;
  const load = vi.fn(async () => ({ profiles: { 'calm-evening': { maxEnergy: 2, maxIntensity: 2 } }, tracks: { 'sample:track-1': reviewed }, artworks: { 'sample-landscape': reviewed } }));
  const record = vi.fn(async () => {}), selectFeatured = vi.fn(async () => shown), presets = vi.fn(async () => ({ collections: { landscapes: {} }, defaults: { mode: 'gallery' } }));
  const ambianceService = new AmbianceService({ catalog: { load }, random: () => 0, recencyStore: { load: async () => [], record }, logger, artworkSource: {
    resolveArtworks: async ids => Object.fromEntries(ids.map(id => [id, { id, kind: 'landscape' }])), verifyArtwork: async candidate => presentable ? candidate : null, presentArtwork: async () => shown } });
  const pictures = [{ id: 'canvas:landscapes/sample.jpg', title: 'Sample landscape', category: 'landscapes' }];
  const history = { getShownHistory: vi.fn(async () => []), recordShown: vi.fn(async () => {}) }, timers = { scheduleRotation: vi.fn(), cancelRotation: vi.fn(), resetTimer: vi.fn() };
  const canvasService = new CanvasService({ contentSources: [{ list: async () => pictures }], selectionService: new CanvasSelectionService(), scheduler: timers, historyStore: history,
    eventSource: { onMotionDetected() {}, onManualAdvance() {}, onContextTrigger() {} }, contextProvider: { getTimeSlot: () => 'day', getContext: vi.fn(async () => ({ filters: {}, options: { mode: 'sequential' } })) } });
  const images = new GetCanvasImage({ repository: new FilesystemCanvasImageRepository({ rootDir: join(media, 'canvas') }) }), image = vi.spyOn(images, 'execute');
  const repository = new FilesystemArtAdminRepository({ mediaPath: media, logger }), list = vi.spyOn(repository, 'listWorks'), patch = vi.spyOn(repository, 'patchWorkMetadata');
  const fixture = await routerFixture({ owner: '__app_modules/media/art', count: 19, owned: () => true, mount: app => {
    app.use(art, createArtRouter({ artService: new ArtPresetService({ catalog: { load: presets }, artSource: { selectFeatured } }), ambianceService, logger }));
    app.use(canvas, createCanvasRouter({ canvasService, getCanvasImage: images }));
    app.use('/api/v1/admin/art', createAdminArtRouter({ artService: new AdminArtService({ repository, logger }), logger }));
  } });
  const spies = [load, record, selectFeatured, presets, history.getShownHistory, history.recordShown, timers.scheduleRotation, timers.cancelRotation, image, list, patch];
  const reached = () => spies.reduce((sum, spy) => sum + spy.mock.calls.length, 0);
  const device = { deviceId: 'den-frame' }, profile = art + '/ambiance/calm-evening';

  // An administrator's action stays refused for a member who holds its grant.
  const curate = { op: `PATCH ${works}/*splat`, url: works + '/sample-landscape', body: { hidden: true } };
  fixture.grant('admin.art.read');
  fixture.grant('admin.art.write');
  expect((await send(fixture.as, 'member', { op: `GET ${works}` })).status).toBe(403);
  expect((await send(fixture.as, 'member', curate)).status).toBe(403);
  expect(readFileSync(join(work, 'metadata.yaml'), 'utf8')).not.toContain('hidden');

  await exercise(fixture, [
    { op: `GET ${art}/featured`, url: art + '/featured?collection=landscapes' },
    { op: `GET ${art}/preset/:key`, url: art + '/preset/landscapes' },
    { op: `GET ${art}/ambiance/:profile/tracks`, url: profile + '/tracks' },
    { op: `POST ${art}/ambiance/:profile/match`, url: profile + '/match', body: { trackId: 'sample:track-1' } },
    { op: `GET ${art}/ambiance/:profile/featured`, url: profile + '/featured' },
    { op: `GET ${canvas}/current`, url: canvas + '/current?deviceId=den-frame' },
    { op: `POST ${canvas}/next`, body: device },
    { op: `POST ${canvas}/rotation/start`, body: device },
    { op: `POST ${canvas}/rotation/stop`, body: device },
    { op: `GET ${canvas}/image/*splat`, url: canvas + '/image/landscapes/sample.jpg' },
    { op: `GET ${works}`, url: works + '?q=sample' },
    curate,
  ], reached, isAdmin);
  expect(readFileSync(join(work, 'metadata.yaml'), 'utf8')).toContain('hidden: true');
  expect(history.recordShown).toHaveBeenCalledWith(JSON.stringify(['home', 'den-frame']), pictures[0].id);

  const admin = [
    { op: `GET ${works}`, url: works + '?source=../../outside', status: 400 },
    { ...curate, body: { crop: { top: 95 } }, status: 400 },
    { ...curate, url: works + '/unknown', status: 404 },
  ];
  for (const call of admin) await answer(fixture, call, 'admin');
  expect((await answer(fixture, { op: `POST ${art}/ambiance/:profile/match`, url: profile + '/match', body: { trackId: 'unknown' } })).body.mode).toBe('neutral');
  presentable = false;
  selectFeatured.mockRejectedValueOnce(new Error('No pictures in the collection'));
  for (const call of [
    { op: `GET ${art}/featured`, status: 503 },
    { op: `GET ${art}/preset/:key`, url: art + '/preset/unknown', status: 404 },
    { op: `GET ${art}/ambiance/:profile/tracks`, url: art + '/ambiance/Not%20valid/tracks', status: 400 },
    { op: `GET ${art}/ambiance/:profile/tracks`, url: art + '/ambiance/unknown/tracks', status: 404 },
    { op: `POST ${art}/ambiance/:profile/match`, url: profile + '/match', body: {}, status: 400 },
    { op: `GET ${art}/ambiance/:profile/featured`, url: profile + '/featured', status: 404 },
    { op: `GET ${canvas}/current`, status: 400 },
    { op: `POST ${canvas}/next`, body: {}, status: 400 },
    { op: `GET ${canvas}/image/*splat`, url: canvas + '/image/unknown.jpg', status: 404 },
    { op: `GET ${canvas}/image/*splat`, url: canvas + '/image/..%2F..%2Foutside.jpg', status: 403 },
  ]) {
    const response = await answer(fixture, call);
    if (call.status === 503) observeOutcome('art.featured.get', 'unavailable', response);
  }
  load.mockRejectedValueOnce(new Error('Catalog unreadable'));
  observeOutcome('art.ambiance-tracks.get', 'unavailable',
    await answer(fixture, { op: `GET ${art}/ambiance/:profile/tracks`, url: profile + '/tracks', status: 503 }));
  pictures.length = 0;
  await answer(fixture, { op: `GET ${canvas}/current`, url: canvas + '/current?deviceId=den-frame', status: 404 });
  expect((await answer(fixture, { op: `POST ${canvas}/next`, body: device })).body).toBeNull();
});
