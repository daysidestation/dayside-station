import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { expect, it, vi } from 'vitest';
import { errorHandlerMiddleware } from '#system/http/middleware/index.mjs';
import { normalizeQualityLadder } from '#shared/contracts/media/qualityLadder.mjs';
import { observeOutcome } from '../../tests/_lib/api-contract/observeOutcome.mjs';
import { routerFixture } from '../../tests/_lib/api-contract/routerFixture.mjs';
import { ContentAccessService } from '../content-catalog/server/application/ContentAccessService.mjs';
import { createPlayRouter } from './server/api/play.mjs';
import { createQueueRouter } from './server/api/queue.mjs';
import { createPlaybackSettingsRouter } from './server/api/playbackSettings.mjs';
import { createPlaybackOutcomesRouter } from './server/api/playbackOutcomes.mjs';
import { PlaybackReadService } from './server/application/services/PlaybackReadService.mjs';
import { PlayResponseService } from './server/application/services/PlayResponseService.mjs';
import { QueuePresentationService } from './server/application/QueuePresentationService.mjs';
import { RecordPlaybackProgress } from './server/application/usecases/RecordPlaybackProgress.mjs';
import { RecordPlaybackOutcome } from './server/application/usecases/RecordPlaybackOutcome.mjs';
import { ResolvePlaybackSettings } from './server/application/usecases/ResolvePlaybackSettings.mjs';
import { RecordPlaybackChoice } from './server/application/usecases/RecordPlaybackChoice.mjs';
import { DecideQualityStep } from './server/application/usecases/DecideQualityStep.mjs';
import { YamlPlaybackPreferenceDatastore } from './server/adapters/persistence/YamlPlaybackPreferenceDatastore.mjs';
import { PlayerConfigContextPolicy } from './server/adapters/settings/PlayerConfigContextPolicy.mjs';
import { ConfigViewerDirectory } from './server/adapters/settings/ConfigViewerDirectory.mjs';
import { PlaybackRiskRepository } from './server/adapters/playback/PlaybackRiskRepository.mjs';
import { normalizeRiskMemory } from './server/domain/playback/decideStartRung.mjs';

const owner = '__capabilities/playback';
const api = '/api/v1';
const logger = { debug() {}, info() {}, warn() {}, error() {} };
const tour = { id: 'example:garden-tour', source: 'example', title: 'Garden tour', mediaType: 'audio', mediaUrl: '/api/v1/stream/example:garden-tour', duration: 90, resumable: true, metadata: { type: 'episode', parentId: 'garden' } };

async function setup(onTestFinished) {
  const root = mkdtempSync(join(tmpdir(), 'playback-contract-'));
  onTestFinished(() => rmSync(root, { recursive: true, force: true }));
  const items = { [tour.id]: tour };
  const resolver = { resolve: id => {
    const [source, ...rest] = String(id).split(':');
    return ['example', 'menu', 'text', 'plex'].includes(source) ? { source, localId: rest.join(':') } : null;
  } };
  const manifest = vi.fn(async (_source, id) => id === '1' ? { kind: 'found', url: 'http://media.example/stream.mpd' } : { kind: id === '2' ? 'unsupported' : id === '3' ? 'unconfigured' : 'not_found' });
  const getItem = vi.fn(async (resolution, id) => items[id ?? resolution.source + ':' + resolution.localId] ?? null);
  const listed = { 'menu:': [{ id: 'menu:music', title: 'Music' }], audio: [{ id: 'example:library', title: 'Audiobooks', metadata: { sectionId: 9 } }], 'text:poem': [{ id: 'text:poem/1' }] };
  const catalog = { getItem, playbackManifest: manifest, resolveSource: prefix => prefix === 'example' ? { source: prefix } : null, progressNamespace: async () => 'example', listNamespace: async () => null,
    describeItem: () => ({}), qualityOptions: async () => [{ id: 'auto' }, { id: '720' }, { id: '480' }], getList: vi.fn(async (_resolution, id) => listed[id] ?? null), resolvePlayables: async () => [tour],
    audioListSources: () => [{ id: 'menu:', title: 'Menus' }] };
  const progress = { findProgress: vi.fn(async () => null), saveProgress: vi.fn(async () => {}) };
  const reconcileOnPlay = vi.fn(async () => null);
  const playbackReadService = new PlaybackReadService({ contentIdResolver: resolver, contentCatalog: catalog, logger,
    playResponseService: new PlayResponseService({ mediaProgressMemory: progress, progressSyncService: { reconcileOnPlay }, progressSyncSources: new Set(['example']), logger }) });
  const earn = vi.fn(async () => {}), lessons = { record: vi.fn(() => ({ percent: 95, newlyCompleted: true })) }, progressRecorded = vi.fn();
  const recordPlaybackProgress = new RecordPlaybackProgress({ contentCatalog: catalog, mediaProgressMemory: progress, userVideoProgressStore: lessons, economyService: { earn },
    playbackPublications: { progressRecorded }, nowTimestamp: () => '2026-01-02 09:00:00', logger });
  const contentAccessService = new ContentAccessService({ contentIdResolver: resolver, contentCatalog: catalog, queueService: { resolveQueue: async rows => rows }, logger,
    audioListConfig: () => ({ browse: [{ id: 'menu:music', title: 'Music' }], library_kinds: { Audiobooks: 'books' } }) });
  const configService = { getHouseholdAppConfig: () => null, getDeviceConfig: () => null };
  const preferences = new YamlPlaybackPreferenceDatastore({ basePath: join(root, 'preferences') });
  const readPreferences = vi.spyOn(preferences, 'findPreferences'), savePreferences = vi.spyOn(preferences, 'savePreferences');
  const resolvePlaybackSettings = new ResolvePlaybackSettings({ contentCatalog: catalog, preferenceRepository: preferences, contextPolicy: new PlayerConfigContextPolicy({ configService, logger }), viewerDirectory: new ConfigViewerDirectory({ configService }), logger });
  const recordPlaybackOutcome = new RecordPlaybackOutcome({ riskRepository: new PlaybackRiskRepository({ filePath: join(root, 'risk.yml'), logger }), environmentVersion: 'fixture', policy: normalizeQualityLadder({ enabled: true }), riskMemory: normalizeRiskMemory({ scope: 'display' }), logger });
  const outcome = vi.spyOn(recordPlaybackOutcome, 'execute');
  const fixture = await routerFixture({ owner, count: 26, owned: row => row.sourceOwner === owner, mount: app => {
    app.use(api + '/play', createPlayRouter({ playbackReadService, recordPlaybackProgress, logger }));
    app.use(api + '/queue', createQueueRouter({ contentAccessService, contentExpression: { fromQuery: query => ({ options: { ...query } }) }, queuePresentationService: new QueuePresentationService({ logger }), logger }));
    app.use(api + '/playback', createPlaybackOutcomesRouter({ recordPlaybackOutcome, logger }));
    app.use(api + '/playback-settings', createPlaybackSettingsRouter({ resolvePlaybackSettings, logger, viewerForRequest: () => ({ participant_id: 'other' }),
      recordPlaybackChoice: new RecordPlaybackChoice({ preferenceRepository: preferences, settingsResolver: resolvePlaybackSettings, logger }),
      decideQualityStep: new DecideQualityStep({ settingsResolver: resolvePlaybackSettings, readLadderConfig: () => ({}), logger }) }));
    app.use(errorHandlerMiddleware());
  } });
  return { ...fixture, manifest, getItem, catalog, progress, reconcileOnPlay, earn, lessons, progressRecorded, preferences, readPreferences, savePreferences, outcome };
}

const log = { type: 'example', assetId: 'example:garden-tour', percent: 50, seconds: 45 };
const report = { incidentId: 'visit-1:step-1', contentId: 'example:garden-tour', kind: 'stepped', display: 'den', rung: { maxResolution: '720', maxVideoBitrate: 4000 } };
const choice = { contentId: 'example:garden-tour', choice: { playbackRate: 1.5 } };
const step = { contentId: 'example:garden-tour', current: '720', evidence: { atMs: 1000 } };
const audio = '?profile=audio-only';
const calls = [
  ['play.read', 'get', '/play/example:garden-tour', '/play/{source}'], ['play.read', 'get', '/play/example/garden-tour', '/play/{source}/{splat}'],
  ['play.write', 'post', '/play/log', '/play/log', log],
  ['queue.read', 'get', '/queue/example:garden-tour', '/queue/{source}'], ['queue.read', 'get', '/queue/example/garden-tour', '/queue/{source}/{splat}'],
  ...['audio-browse', 'audio-sources', 'audio-libraries', 'text-collections'].map(name => ['queue.read', 'get', '/queue/catalog/' + name + audio, '/queue/catalog/' + name]),
  ['queue.read', 'get', '/queue/catalog/audio-lists' + audio + '&source=menu:', '/queue/catalog/audio-lists'],
  ['playback.write', 'post', '/playback/outcomes', '/playback/outcomes', report],
  ['playback-settings.history', 'get', '/playback-settings?contentId=example:garden-tour', '/playback-settings'],
  ['playback-settings.write', 'post', '/playback-settings/choice', '/playback-settings/choice', choice],
  ['playback-settings.write', 'post', '/playback-settings/step', '/playback-settings/step', step],
];
const send = (caller, method, path, body) => body ? caller[method](api + path).send(body) : caller[method](api + path);

it('refuses every playback route without a session or grant, and starts, stores and reads nothing', async ({ onTestFinished }) => {
  const f = await setup(onTestFinished);
  const manifest = ['play.read', 'get', '/play/plex/mpd/1'];
  for (const [, method, path, , body] of [...calls, manifest]) {
    await send(f.as(null), method, path, body).expect(401);
    await send(f.as('member'), method, path, body).expect(403);
    if (method === 'get') await f.as('member').head(api + path).expect(403);
  }
  for (const spy of [f.manifest, f.getItem, f.catalog.getList, f.reconcileOnPlay, f.progress.findProgress, f.progress.saveProgress, f.earn, f.lessons.record, f.progressRecorded, f.readPreferences, f.savePreferences, f.outcome]) expect(spy).not.toHaveBeenCalled();
});

it('answers every granted route as declared, and one grant never opens another', async ({ onTestFinished }) => {
  const f = await setup(onTestFinished);
  const member = f.as('member');
  for (const [action, method, path, route, body] of calls) {
    await send(member, method, path, body).expect(403);
    f.grant(action);
    const answer = f.valid(method, api + route, await send(member, method, path, body).expect(200));
    if (Array.isArray(answer.items)) expect(answer.items.length, path).toBeGreaterThan(0);
    if (method === 'get') expect((await member.head(api + path).expect(200)).text).toBeFalsy();
    f.revoke(action);
  }
  expect(f.progress.saveProgress).toHaveBeenCalledTimes(1);
  // Asking what to play also settles the saved position, so it is more than a read.
  expect(f.reconcileOnPlay).toHaveBeenCalledTimes(4);
});

it('sends a player to the stream only through this server', async ({ onTestFinished }) => {
  const f = await setup(onTestFinished);
  const member = f.as('member'), path = api + '/play/plex/mpd/', route = path + '{id}';
  f.grant('play.read');
  expect((await member.get(path + '1').expect(302)).headers.location).toBe('/api/v1/proxy/plex/stream.mpd');
  await member.head(path + '1').expect(302);
  f.valid('get', route, await member.get(path + '2').expect(501));
  f.valid('get', route, await member.get(path + '3').expect(503));
  f.valid('get', route, await member.get(path + '4').expect(404));
  f.valid('get', route, await member.get(path + '1?maxResolution=huge').expect(400));
});

it('keeps each member’s playback settings to that member', async ({ onTestFinished }) => {
  const f = await setup(onTestFinished);
  const read = '/playback-settings?contentId=example:garden-tour', rate = async account =>
    f.valid('get', api + '/playback-settings', await f.as(account).get(api + read).expect(200)).settings.playbackRate.value;
  for (const account of ['member', 'other']) f.grant('playback-settings.history', account);
  // Reading never implies choosing.
  await send(f.as('member'), 'post', '/playback-settings/choice', choice).expect(403);
  f.grant('playback-settings.write');
  for (const foreign of [{ userId: 'other' }, { user: 'other' }, { personId: 'other' }, { household: 'another' }]) {
    await send(f.as('member'), 'post', '/playback-settings/choice', { ...choice, ...foreign }).expect(403);
    await f.as('member').get(api + read).query(foreign).expect(403);
  }
  expect(f.savePreferences).not.toHaveBeenCalled();
  expect(f.readPreferences).not.toHaveBeenCalled();
  expect(f.valid('post', api + '/playback-settings/choice', await send(f.as('member'), 'post', '/playback-settings/choice', choice).expect(200)).saved).toBe(true);
  expect(f.savePreferences.mock.calls.map(([person]) => person)).toEqual(['member']);
  expect(await rate('member')).toBe(1.5);
  expect(await rate('other')).toBe(1);
  f.state.current = false;
  await send(f.as('member'), 'post', '/playback-settings/choice', choice).expect(403);
  await f.as('member').get(api + read).expect(403);
  expect(f.savePreferences).toHaveBeenCalledTimes(1);
});

it('lets any member holding play.write record lesson progress for another member', async ({ onTestFinished }) => {
  // This is what the route does today: the grant is for the household and the named member is not checked.
  const f = await setup(onTestFinished);
  f.grant('play.write');
  f.valid('post', api + '/play/log', await send(f.as('member'), 'post', '/play/log', { ...log, percent: 95, seconds: 86, userId: 'other' }).expect(200));
  expect(f.lessons.record).toHaveBeenCalledWith(expect.objectContaining({ userId: 'other' }));
  expect(f.earn).toHaveBeenCalledWith('other', expect.anything());
  f.state.current = false;
  await send(f.as('member'), 'post', '/play/log', log).expect(403);
  expect(f.progress.saveProgress).toHaveBeenCalledTimes(1);
});

it('declares the errors the routes return', async ({ onTestFinished }) => {
  const f = await setup(onTestFinished);
  const member = f.as('member');
  for (const action of ['play.read', 'play.write', 'queue.read', 'playback.write', 'playback-settings.history', 'playback-settings.write']) f.grant(action);
  const refused = async (status, method, path, route, body) => f.valid(method, api + route, await send(member, method, path, body).expect(status));
  await refused(404, 'get', '/play/unknown:1', '/play/{source}');
  await refused(404, 'get', '/play/example/missing', '/play/{source}/{splat}');
  f.catalog.resolvePlayables = async () => [];
  f.getItem.mockResolvedValueOnce({ id: 'example:shelf', title: 'Shelf', itemType: 'container' });
  expect(await refused(404, 'get', '/play/example:shelf', '/play/{source}')).toHaveProperty('reason', 'plays-nothing');
  f.getItem.mockRejectedValueOnce(Object.assign(new Error('refused'), { code: 'ECONNREFUSED' }));
  expect(await refused(503, 'get', '/play/example/shelf', '/play/{source}/{splat}')).toHaveProperty('code', 'source_unreachable');
  await refused(400, 'get', '/play/example:garden-tour?maxResolution=huge', '/play/{source}');
  await refused(400, 'post', '/play/log', '/play/log', {});
  await refused(400, 'post', '/play/log', '/play/log', { ...log, seconds: 1 });
  await refused(404, 'get', '/queue/unknown:1', '/queue/{source}');
  f.catalog.resolvePlayables = async () => Object.assign([], { incomplete: { failed: 2 } });
  expect(await refused(503, 'get', '/queue/example:garden-tour', '/queue/{source}')).toMatchObject({ code: 'source_unreachable', incomplete: { failed: 2 } });
  f.catalog.resolvePlayables = async () => Object.assign([tour], { incomplete: { late: 1 } });
  expect(await refused(200, 'get', '/queue/example/garden-tour', '/queue/{source}/{splat}')).toHaveProperty('incomplete', { late: 1 });
  await refused(400, 'get', '/queue/example/garden-tour?profile=other', '/queue/{source}/{splat}');
  for (const name of ['audio-browse', 'audio-sources', 'audio-libraries', 'text-collections', 'audio-lists']) await refused(400, 'get', '/queue/catalog/' + name, '/queue/catalog/' + name);
  await refused(400, 'post', '/playback/outcomes', '/playback/outcomes', {});
  await refused(400, 'get', '/playback-settings', '/playback-settings');
  await refused(400, 'get', '/playback-settings?contentId=example', '/playback-settings');
  await refused(400, 'post', '/playback-settings/choice', '/playback-settings/choice', {});
  await refused(400, 'post', '/playback-settings/choice', '/playback-settings/choice', { ...choice, scope: 'everyone' });
  await refused(400, 'post', '/playback-settings/step', '/playback-settings/step', {});
  expect(f.progress.saveProgress).not.toHaveBeenCalled();
});

it('says that what to play, or a queue, cannot be read just now', async ({ onTestFinished }) => {
  const f = await setup(onTestFinished);
  f.grant('play.read');
  f.grant('queue.read');
  const member = f.as('member');
  f.getItem.mockRejectedValue(Object.assign(new Error('refused'), { code: 'ECONNREFUSED' }));
  f.catalog.resolvePlayables = async () => Object.assign([], { incomplete: { failed: 1 } });
  for (const name of ['play', 'queue']) for (const [id, path, route] of [['item', 'example:garden-tour', '{source}'], ['item.path', 'example/garden-tour', '{source}/{splat}']]) {
    const got = await send(member, 'get', `/${name}/${path}`).expect(503);
    expect(f.valid('get', `${api}/${name}/${route}`, got)).toHaveProperty('code', 'source_unreachable');
    observeOutcome(`${name}.${id}.get`, 'unavailable', got);
    const head = await member.head(`${api}/${name}/${path}`).expect(503);
    expect(head.text).toBeFalsy();
    observeOutcome(`${name}.${id}.head`, 'unavailable', head);
  }
  expect(f.progress.saveProgress).not.toHaveBeenCalled();
});
