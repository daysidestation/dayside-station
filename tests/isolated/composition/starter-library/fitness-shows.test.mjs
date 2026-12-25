import { generateKeyPairSync } from 'node:crypto';
import { mkdirSync, mkdtempSync, realpathSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import express from 'express';
import request from 'supertest';
import { afterEach, beforeEach, expect, it, vi } from 'vitest';
import { YamlMediaProgressMemory } from '../../../../__capabilities/playback/server/adapters/persistence/YamlMediaProgressMemory.mjs';
import { createApiRouter } from '#api/v1/routers/api.mjs';
import { createStarterLibraryStation } from '#composition/starterLibrary.mjs';
import { createContentRegistry } from '#composition/contentRegistry.mjs';
import { createApiRouters } from '#composition/modules/contentApi.mjs';
import { createDisplayRouter } from '../../../../__capabilities/content-catalog/server/api/display.mjs';
import { ContentAccessService } from '../../../../__capabilities/content-catalog/server/application/ContentAccessService.mjs';
import { createFitnessPlayableModule } from '../../../../__app_modules/wellness/fitness/server/composition/fitnessApi.mjs';
import { createFitnessRouter } from '../../../../__app_modules/wellness/fitness/server/api/fitness.mjs';
import * as contentScope from '../../../../__app_modules/wellness/fitness/server/application/contentScope.mjs';
import { FitnessContentService } from '../../../../__app_modules/wellness/fitness/server/application/services/FitnessContentService.mjs';
import { DiscoveryStrategy } from '../../../../__app_modules/wellness/fitness/server/application/suggestions/DiscoveryStrategy.mjs';
import { presentPublicResources } from '#api/v1/presenters/publicResourceRefs.mjs';
import * as drills from '../../../_fixtures/starter-library/fitnessShowPack.mjs';
import * as television from '../../../_fixtures/starter-library/televisionPack.mjs';

const rootPath = '/api/v1';
const logger = { debug() {}, info() {}, warn() {}, error() {}, child() { return this; } };
const authorize = () => true;
const files = new Map([...drills.files, ...television.files]);
const tvPack = {
  id: 'television', version: '1', category: 'tv', requires: [], items: television.items,
  bytes: television.allAssets.reduce((total, asset) => total + asset.bytes, 0),
};
const enc = encodeURIComponent;
let scratch;

beforeEach(() => { scratch = mkdtempSync(join(realpathSync(tmpdir()), 'starter-fitness-')); });
afterEach(() => rmSync(scratch, { recursive: true, force: true }));

/** A station with both packs on offer. `fitness` is the household's Fitness config. */
async function station(fitness, { plex = null } = {}) {
  const [dataRoot, mediaRoot, policyRoot] = ['data', 'media', 'policy'].map(name => join(scratch, name));
  for (const directory of [dataRoot, mediaRoot, policyRoot]) mkdirSync(directory, { mode: 0o700 });
  const own = join(mediaRoot, 'video/workouts/rope-skills');
  mkdirSync(own, { recursive: true });
  writeFileSync(join(own, '01-start.mp4'), 'x');
  const release = drills.candidate([tvPack]);
  const runtime = createStarterLibraryStation({
    dataRoot, mediaRoot, policyRoot, release, publicKey: release.publicKey,
    reviewPublicKey: generateKeyPairSync('ed25519').publicKey, territory: 'US',
    artifactOrigin: 'https://example.invalid/starter/',
    artifactFetch: async url => new Response(files.get(new URL(url).pathname.split('/').at(-1))),
    freeBytes: () => 1024 ** 3,
  });
  await runtime.starterLibraryReady;
  const { registry } = createContentRegistry({
    mediaBasePath: mediaRoot, dataPath: dataRoot, listDataPath: dataRoot, starterLibrary: runtime.installedLibrary,
  }, { logger });
  const configService = {
    getDefaultHouseholdId: () => 'home', getDataDir: () => dataRoot, getMediaDir: () => mediaRoot,
    getHouseholdAppConfig: (_id, app) => (app === 'fitness' ? fitness : {}),
  };
  const { routers, services } = createApiRouters({
    registry, dataPath: dataRoot, mediaBasePath: mediaRoot, configService,
    menuMemoryRepository: { load: () => ({}), save: () => {} }, starterAssetAliases: runtime.starterAssetAliases,
    mediaProgressMemory: new YamlMediaProgressMemory({ basePath: join(dataRoot, 'progress') }), logger,
  });
  const playable = createFitnessPlayableModule({
    configService, fitnessConfig: fitness, contentQueryService: services.contentQueryService, logger,
    contentRegistry: plex ? { get: source => (source === 'plex' ? plex : registry.get(source)) } : registry,
  });
  const { fitnessConfigService, fitnessPlayableService, fitnessContentCatalog } = playable;
  const app = express().use(express.json()).use((req, _res, next) => { req.householdId = 'home'; next(); })
    .use('/fitness', createFitnessRouter({ contentScope,
      fitnessConfigService, fitnessPlayableService, configService, logger, defaultHouseholdId: 'home',
      fitnessContentService: new FitnessContentService({ fitnessConfigService, contentCatalog: fitnessContentCatalog, userHydrator: null }),
    }))
    .use(rootPath, createApiRouter({ safeConfig: {}, routers: {
      ...routers, starterLibrary: runtime.starterLibraryRouter,
      display: createDisplayRouter({ contentAccessService: new ContentAccessService({ contentIdResolver: services.contentIdResolver, contentCatalog: services.contentCatalog }), logger }),
    }, logger }));
  const http = request(app);
  const menu = async (id, status = 200) => (await http.get(`/fitness/menu/${enc(id)}`).expect(status)).body;
  return { runtime, playable, http, menu, ids: async id => (await menu(id)).items.map(item => item.id) };
}
const install = async ({ runtime }) => {
  for (const id of ['synthetic-drills', 'television']) {
    expect(await runtime.starterPacks.installPack(id, '1', { authorize })).toMatchObject({ status: 'installed' });
  }
};
const folder = { content_source: 'files', content: { library: 'video/workouts' } };

it('lists the installed show after the household shows, and alone in its own menu', async () => {
  const home = await station(folder);
  expect(await home.ids('video/workouts')).toEqual(['files:video/workouts/rope-skills']);
  expect(await home.ids('starter:fitness')).toEqual([]);
  await install(home);
  expect(await home.ids('video/workouts')).toEqual(['files:video/workouts/rope-skills', drills.show]);
  const { items } = await home.menu('starter:fitness');
  expect(items).toEqual([expect.objectContaining({ id: drills.show, label: 'Synthetic Drills', type: 'show', childCount: 4 })]);
  await home.http.get(items[0].image).expect(200);
  // A menu of one folder is not the whole library.
  expect(await home.ids('video/workouts/rope-skills')).toEqual([]);
  expect((await home.playable.fitnessPlayableService.listFitnessShows()).shows.map(show => show.id)).toEqual(['video/workouts/rope-skills', drills.show]);
});

it('gives the show page its seasons and episodes in order, with progress', async () => {
  const home = await station(folder);
  await install(home);
  const url = `/fitness/show/${enc(drills.show)}/playable`;
  const show = (await home.http.get(url).expect(200)).body;
  expect(show).toMatchObject({ id: drills.show, title: 'Synthetic Drills', info: { type: 'show', title: 'Synthetic Drills', summary: 'Made for a test.', labels: [] } });
  expect(show.items.map(item => item.id)).toEqual(['s01/e01', 's01/e02', 's02/e01', 's02/e02'].map(tail => `${drills.show}/${tail}`));
  expect(show.items[2]).toMatchObject({
    label: 'Drill 2.1', type: 'episode', itemIndex: 1, duration: 1200,
    parentId: `${drills.show}/s02`, parentIndex: 2, parentTitle: 'Block 2', parentType: 'season',
    grandparentId: drills.show, grandparentTitle: 'Synthetic Drills', grandparentType: 'show',
    play: { contentId: `${drills.show}/s02/e01` },
  });
  expect(Object.entries(show.parents).map(([id, { index, title, type }]) => [id, index, title, type])).toEqual([
    [`${drills.show}/s01`, 1, 'Block 1', 'season'], [`${drills.show}/s02`, 2, 'Block 2', 'season'],
  ]);
  await home.http.get(show.parents[`${drills.show}/s02`].thumbnail).expect(200);
  const season = (await home.http.get(`/fitness/show/${enc(`${drills.show}/s02`)}/playable`).expect(200)).body;
  expect(season.info.type).toBe('season');
  expect(season.items).toHaveLength(2);
  expect((await home.http.get(`/fitness/show/${enc(drills.show)}`).expect(200)).body.id).toBe(drills.show);

  // The player reports the kind of item, not its source.
  const [first, second] = show.items;
  await home.http.post(rootPath + '/play/log').send({ type: 'episode', assetId: first.id, percent: 100, seconds: 1200, naturalEnd: true }).expect(200);
  await home.http.post(rootPath + '/play/log').send({ type: 'episode', assetId: second.id, percent: 25, seconds: 300 }).expect(200);
  const again = (await home.http.get(url).expect(200)).body.items;
  expect(again[0].isWatched).toBe(true);
  expect(again[1]).toMatchObject({ watchSeconds: 300, watchProgress: 25 });

  const stream = await home.http.get(`${rootPath}/stream/${first.id}`).expect(302);
  await home.http.get(stream.headers.location).expect(200);
});

it('refuses starter content that is not a workout show', async () => {
  const home = await station(folder);
  await install(home);
  for (const id of ['starter:tv/series', 'starter:tv/s01', 'starter:tv/s01/e01']) {
    for (const path of [`/fitness/show/${enc(id)}`, `/fitness/show/${enc(id)}/playable`]) {
      expect((await home.http.get(path).expect(403)).body.code).toBe('out_of_scope');
    }
  }
  expect(await home.ids('starter:tv/series')).toEqual([]);
});

it('keeps menus off when the household switched them off', async () => {
  const home = await station({ ...folder, content_scope: { menus: 'off' } });
  await install(home);
  expect((await home.menu('starter:fitness', 403)).code).toBe('menus_disabled');
});

it('drops a disabled pack at once, whatever was read before', async () => {
  const home = await station(folder);
  await install(home);
  const url = `/fitness/show/${enc(drills.show)}/playable`;
  await home.http.get(url).expect(200);
  await home.playable.fitnessPlayableService.listFitnessShows();
  await home.runtime.starterPacks.disablePack('synthetic-drills', { authorize });
  expect(await home.ids('video/workouts')).toEqual(['files:video/workouts/rope-skills']);
  expect(await home.ids('starter:fitness')).toEqual([]);
  await home.http.get(url).expect(403);
  expect((await home.playable.fitnessPlayableService.getPlayableEpisodes(drills.show)).items).toEqual([]);
  expect((await home.playable.fitnessPlayableService.listFitnessShows()).shows.map(show => show.id)).toEqual(['video/workouts/rope-skills']);
});

it('works with no household source, which still answers as not set up', async () => {
  const home = await station({ plex: { library_id: 14 } });
  await home.menu('library/sections/14/all', 503);
  await install(home);
  expect(await home.ids('library/sections/14/all')).toEqual([drills.show]);
  await home.http.get(`/fitness/show/${enc(drills.show)}/playable`).expect(200);
  await home.menu('671', 503);
  await home.http.get('/fitness/show/671').expect(503);
  expect((await home.playable.fitnessPlayableService.listFitnessShows()).shows.map(show => show.id)).toEqual([drills.show]);
});

it('leaves a Plex household as it was', async () => {
  const row = { id: 'plex:671', localId: '671', title: 'Own Show', itemType: 'container', metadata: { type: 'show', librarySectionID: 14, leafCount: 3 } };
  const plex = {
    source: 'plex', getList: vi.fn(async () => [row]), getItem: vi.fn(async () => row),
    getContainerInfo: vi.fn(async () => ({ type: 'show', title: 'Own Show', labels: ['Strength'] })),
    resolvePlayables: vi.fn(async () => [{ id: 'plex:672', localId: '672', title: 'One', metadata: { type: 'episode', parentId: 670, grandparentId: 671 } }]),
  };
  const home = await station({ plex: { library_id: 14 } }, { plex });
  const read = async () => [
    await home.menu('5000'), await home.menu('library/sections/14/all'),
    (await home.http.get('/fitness/show/671').expect(200)).body, (await home.http.get('/fitness/show/671/playable').expect(200)).body,
    await home.playable.fitnessPlayableService.listFitnessShows(),
  ];
  const before = await read();
  expect(before[3]).toMatchObject({ id: 'plex:671', info: { labels: ['Strength'] }, items: [{ id: 'plex:672' }] });
  await install(home);
  const [collection, whole, ...rest] = await read();
  expect([collection, ...rest.slice(0, 2)]).toEqual([before[0], ...before.slice(2, 4)]);
  expect(whole.items).toEqual([...before[1].items, expect.objectContaining({ id: drills.show })]);
  expect(plex.resolvePlayables).toHaveBeenCalledTimes(1);
  expect(plex.getList.mock.calls.flat().filter(id => String(id).includes('starter'))).toEqual([]);
  const catalog = home.playable.fitnessContentCatalog;
  expect(catalog.canonicalize('plex:671')).toEqual({ contentId: 'plex:671', localId: '671', source: 'plex' });
  expect(catalog.canonicalize(drills.show)).toEqual({ contentId: drills.show, localId: drills.show, source: 'starter' });
});

it('suggests the installed show with a picture that loads', async () => {
  const home = await station({ plex: { library_id: 14 } });
  await install(home);
  const [card] = await new DiscoveryStrategy().suggest({
    suggestionPolicy: home.playable.fitnessConfigService.getSuggestionPolicy(), householdId: 'home',
    fitnessPlayableService: home.playable.fitnessPlayableService, contentCatalog: home.playable.fitnessContentCatalog,
    sessionDatastore: { findInRange: async () => [] },
  }, 1);
  expect(card).toMatchObject({ showId: drills.show, contentId: `${drills.show}/s01/e01`, parentTitle: 'Block 1' });
  await home.http.get(presentPublicResources(card).poster).redirects(3).expect(200).expect('Content-Type', /image\/png/);
});
