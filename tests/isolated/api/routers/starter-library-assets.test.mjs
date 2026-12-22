import { createHash, generateKeyPairSync, sign } from 'node:crypto';
import { once } from 'node:events';
import { chmodSync, linkSync, mkdirSync, mkdtempSync, readFileSync, realpathSync, renameSync, rmSync, symlinkSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { dirname, join } from 'node:path';
import express from 'express';
import request from 'supertest';
import { afterEach, beforeEach, expect, it, vi } from 'vitest';
import { createApiRouter } from '#api/v1/routers/api.mjs';
import { createStarterLibrary } from '../../../../__capabilities/starter-library/server/public.mjs';
import { createAdminRouter } from '#api/v1/routers/admin/index.mjs';
import { createAdminRecheck, createStarterLibraryStation } from '#composition/starterLibrary.mjs';
import { createContentRegistry } from '#composition/contentRegistry.mjs';
import { createApiRouters } from '#composition/modules/contentApi.mjs';
import { fixture } from '../../../_fixtures/starter-library/catalogFixture.mjs';

const clip = Buffer.from('0123456789abcdef');
const otherClip = Buffer.from('fedcba9876543210');
const sha256 = bytes => createHash('sha256').update(bytes).digest('hex');
const sourceAsset = fixture.catalog.packs[0].items[0].assets[0];
const trail = { ...sourceAsset, id: 'trail-clip', path: 'videos/trail.mp4', bytes: clip.length, sha256: sha256(clip) };
const caption = fixture.catalog.packs[0].items[0].assets[1];
const candidate = (territories = ['WORLDWIDE']) => fixture.signFixture({
  value: {
    ...fixture.catalog,
    packs: [{
      ...fixture.catalog.packs[0], id: 'test-media',
      bytes: clip.length + fixture.catalog.packs[0].bytes - sourceAsset.bytes,
      items: [{
        ...fixture.catalog.packs[0].items[0], id: 'trail', kind: 'film', alias: 'starter:film/trail',
        metadata: { title: 'Trail Clip', description: 'A synthetic trail recording', creator: 'Fixture artist' },
        assets: [trail, { ...caption, role: 'captions', language: 'en', label: 'English' }, fixture.catalog.packs[0].items[0].assets[2]],
      }],
    }, fixture.catalog.packs[1]],
  },
  review: {
    ...fixture.completeReview,
    records: fixture.completeReview.records.map(record => record.assetId === sourceAsset.id
      ? { ...record, assetId: trail.id, sha256: trail.sha256, territories }
      : record),
  },
});

const authorize = () => true;
const rootPath = '/api/v1';
const assetPath = `${rootPath}/starter-library/assets/${trail.id}`;
const nativePath = `${rootPath}/stream/starter:film/trail`;
const oldPath = `${rootPath}/local/stream/starter:film/trail`;
const disablePath = id => `${rootPath}/admin/starter-library/packs/${id}/disable`;
const logger = { debug() {}, info() {}, warn() {}, error() {}, child() { return this; } };
const range = 'bytes=0-3';
let scratch, dataRoot, mediaRoot, policyRoot, personal, progress, reviewKey, servers;

beforeEach(() => {
  servers = [];
  scratch = mkdtempSync(join(realpathSync(tmpdir()), 'starter-reads-'));
  dataRoot = join(scratch, 'data');
  mediaRoot = join(scratch, 'media');
  policyRoot = join(scratch, 'policy');
  for (const directory of [dataRoot, mediaRoot, policyRoot]) mkdirSync(directory, { mode: 0o700 });
  personal = join(mediaRoot, 'personal.mp4');
  progress = join(dataRoot, 'fixture-progress.json');
  writeFileSync(personal, 'owner media');
  writeFileSync(progress, '{"starter:film/trail":{"seconds":6}}');
  reviewKey = generateKeyPairSync('ed25519');
});
afterEach(async () => {
  await Promise.all(servers.map(server => new Promise((resolve, reject) =>
    server.close(error => error ? reject(error) : resolve()))));
  rmSync(scratch, { recursive: true, force: true });
});

async function station({ release = candidate(), territory, includeBase = true } = {}) {
  const configService = {
    getDataDir: () => dataRoot, getMediaDir: () => mediaRoot, getDefaultHouseholdId: () => 'fixture',
    getHouseholdAppConfig: () => ({}),
  };
  const runtime = createStarterLibraryStation({
    dataRoot, mediaRoot, release: includeBase ? release : undefined,
    publicKey: release.publicKey, reviewPublicKey: reviewKey.publicKey,
    policyRoot: policyRoot, territory,
    artifactOrigin: 'https://example.invalid/starter/',
    artifactFetch: async url => {
      const path = new URL(url).pathname;
      if (path.endsWith('/videos/trail.mp4')) return new Response(clip);
      if (path.endsWith('/videos/second.mp4')) return new Response(otherClip);
      if (path.endsWith('/series.png') || path.endsWith('/season.png')) return new Response(fixture.assetBytes['poster-v1']);
      const asset = fixture.catalog.packs.flatMap(pack => pack.items.flatMap(item => item.assets))
        .find(asset => path.endsWith('/' + asset.path));
      if (!asset) throw new Error('Unexpected fixture path');
      return new Response(fixture.assetBytes[asset.id]);
    },
    readerVersions: { media: ['1'], art: ['1'] },
    freeBytes: () => 1024 ** 3,
  });
  await runtime.starterLibraryReady;
  const { registry } = createContentRegistry({
    mediaBasePath: mediaRoot, dataPath: dataRoot, listDataPath: dataRoot,
    starterLibrary: runtime.installedLibrary,
  }, { logger });
  const { routers } = createApiRouters({
    registry, dataPath: dataRoot, mediaBasePath: mediaRoot, configService,
    menuMemoryRepository: { load: () => ({}), save: () => {} },
    starterAssetAliases: runtime.starterAssetAliases, logger,
  });
  const checkAuthority = createAdminRecheck({
    sessions: { isActive: sid => sid === 'current' },
    accounts: { getAccount: async username => ({ roles: [username === 'fixture-owner' ? 'sysadmin' : 'member'] }) },
    roles: { sysadmin: { apps: ['*'] }, member: { apps: ['school'] } },
  });
  const admin = createAdminRouter({
    starterLibraryRouter: runtime.createAdminRouter({ checkAuthority }), logger,
    listManagementService: {}, yamlConfigFileService: {}, appsConfigService: {},
    schedulerAdminService: {}, integrationsQueryService: {}, householdAdminService: {}, adminImageService: {},
    adminArtService: { listCollections() {}, listWorks() {}, patchWork() {} },
  });
  const app = express().use(express.json()).use((req, _res, next) => {
    req.householdId = 'fixture';
    req.user = {
      sub: req.get('x-fixture-owner') === 'yes' ? 'fixture-owner' : 'fixture-member',
      hid: 'fixture', sid: 'current', credentialRevision: 1,
    };
    next();
  }).use(rootPath, createApiRouter({
    safeConfig: {}, routers: {
      ...routers, admin, starterLibrary: runtime.starterLibraryRouter,
      canvas: runtime.starterAssetAliases.canvas,
    }, logger,
  }));
  const server = app.listen(0, '127.0.0.1');
  await once(server, 'listening');
  servers.push(server);
  return { runtime, http: request(server) };
}

async function install(runtime) {
  expect(await runtime.starterPacks.installPack('test-media', '1', { authorize })).toMatchObject({ status: 'installed' });
}

const indexedFile = () => {
  const payload = JSON.parse(readFileSync(join(dataRoot, 'system/starter-library/installed.json')));
  const ref = payload.versions.find(entry => entry.packId === 'test-media');
  return `.daylight-starter/generations/${ref.generation}/test-media/${ref.version}/${trail.path}`;
};

it('closes a cached asset URL when a pack is disabled', async () => {
  const { runtime, http } = await station();
  await install(runtime);
  const partial = await http.get(assetPath).set('Range', range);
  expect({status: partial.status, bytes: partial.body.toString()}).toEqual({status: 206, bytes: '0123'});
  expect(partial.headers).toMatchObject({ 'content-range': 'bytes 0-3/16', 'cache-control': 'no-store' });
  await http.post(disablePath('test-media')).send({}).expect(403);
  await http.post(disablePath('test-media')).set('x-fixture-owner', 'yes').send({}).expect(200, { disabled: true });
  await http.get(assetPath).set('Range', range).expect(404);
});

it('serves discovery, offline credits and native Range through the active reader and rechecks after restart', async () => {
  const { runtime, http } = await station();
  await install(runtime);
  const personalDigest = sha256(readFileSync(personal));
  const progressDigest = sha256(readFileSync(progress));
  const file = indexedFile();
  const search = await http.get(rootPath + '/content/query/search').query({ text: 'Trail Clip', source: 'starter' }).expect(200);
  expect(search.body.items.map(item => item.id)).toContain('starter:film/trail');
  const localSearch = await http.get(rootPath + '/local/search').query({ q: 'Trail Clip' }).expect(200);
  expect(localSearch.body.results.map(item => item.id)).toContain('starter:film/trail');
  await http.get(rootPath + '/local/browse/starter:').expect(200).expect(response => {
    expect(response.body.items.map(item => item.id)).toContain('starter:film/trail');
  });
  const play = await http.get(rootPath + '/play/starter/film/trail').expect(200);
  const item = await http.get(rootPath + '/starter-library/items/starter:film/trail').expect(200);
  expect(item.body).toMatchObject({ id: 'starter:film/trail', packId: 'test-media', kind: 'film' });
  expect(item.body.credits).toEqual(expect.arrayContaining([
    expect.objectContaining({ assetId: 'trail-clip', editionId: trail.editionId, modified: false }),
  ]));
  expect(JSON.stringify(item.body)).not.toContain('.daylight-starter');
  const cached = item.body.assets.find(asset => asset.id === 'trail-clip').url;
  expect(play.body.mediaUrl).toBe(cached);
  const posterAlias = rootPath + '/canvas/image/starter:sample-artwork';
  await http.get(posterAlias).expect(200).expect('Content-Type', /image\/png/);
  const captionUrl = item.body.assets.find(asset => asset.id === caption.id).url;
  expect(play.body.metadata.assets).toContainEqual(expect.objectContaining({
    id: caption.id, role: 'captions', language: 'en', url: captionUrl,
  }));
  await http.get(captionUrl).expect(200).expect('Content-Type', /text\/vtt/);
  const before = [];
  for (const path of [nativePath, oldPath, cached]) {
    const response = await http.get(path).set('Range', range).redirects(1).expect(206);
    expect(response.body.toString()).toBe('0123');
    before.push({ path, status: response.status, contentRange: response.headers['content-range'], bytes: response.body.toString() });
  }
  await http.post(disablePath('artwork')).set('x-fixture-owner', 'yes').send({}).expect(200);
  const { http: restarted } = await station({ includeBase: false });
  const searchAfter = await restarted.get(rootPath + '/content/query/search').query({ text: 'Trail Clip', source: 'starter' }).expect(200);
  expect(searchAfter.body.items.map(item => item.id)).not.toContain('starter:film/trail');
  const localSearchAfter = await restarted.get(rootPath + '/local/search').query({ q: 'Trail Clip' }).expect(200);
  expect(localSearchAfter.body.results.map(item => item.id)).not.toContain('starter:film/trail');
  const browseAfter = await restarted.get(rootPath + '/local/browse/starter:');
  expect(browseAfter.status === 404 || (browseAfter.status === 200 && !browseAfter.body.items.some(item => item.id === 'starter:film/trail'))).toBe(true);
  const after = [];
  for (const path of [nativePath, oldPath, assetPath, cached, captionUrl, posterAlias]) {
    const response = await restarted.get(path).set('Range', range).expect(404);
    after.push({ path, status: response.status });
  }
  await restarted.get(rootPath + '/starter-library/items/starter:film/trail').expect(404);
  expect(sha256(readFileSync(join(mediaRoot, file)))).toBe(trail.sha256);
  expect(sha256(readFileSync(personal))).toBe(personalDigest);
  expect(sha256(readFileSync(progress))).toBe(progressDigest);
  if (process.env.SL04_EVIDENCE_PATH) {
    writeFileSync(process.env.SL04_EVIDENCE_PATH, JSON.stringify({
      search: { status: search.status, items: search.body.items.map(item => item.id) },
      discoveryAfterDisable: { search: searchAfter.body.items.map(item => item.id), localSearch: localSearchAfter.body.results.map(item => item.id), browseStatus: browseAfter.status, browse: browseAfter.body.items?.map(item => item.id) },
      nativePlay: { status: play.status, asset: cached }, before, after,
      retained: { media: trail.sha256, personal: personalDigest, progress: progressDigest },
    }, null, 2) + '\n');
  }
});

function canonical(value) {
  if (Array.isArray(value)) return '[' + value.map(canonical).join(',') + ']';
  if (value !== null && typeof value === 'object') {
    return '{' + Object.keys(value).sort().map(key => JSON.stringify(key) + ':' + canonical(value[key])).join(',') + '}';
  }
  return JSON.stringify(value);
}

function signedPolicy({ records = [], withdrawnAssetIds = [], withdrawnHashes = [], sequence = 4 } = {}) {
  const payload = { records, reviewedAt: '2026-12-11', sequence, withdrawnAssetIds, withdrawnHashes };
  const signature = sign(null, Buffer.from(canonical(payload)), reviewKey.privateKey).toString('base64');
  return Buffer.from(canonical({ ...payload, signature }));
}

it('removes a withdrawn nested caption from discovery and from cached native and compatibility paths', async () => {
  const { runtime, http } = await station();
  const changes = vi.fn();
  const unsubscribe = runtime.installedLibrary.subscribe(changes);
  await install(runtime);
  expect(changes).toHaveBeenCalledTimes(1);
  const visible = await runtime.installedLibrary.resolveItem('trail');
  const paths = [
    assetPath, visible.assets[0].url, visible.assets[1].url, nativePath, oldPath,
    rootPath + '/proxy/media/stream/starter:film/trail',
  ];
  expect(await runtime.reviewUpdates.importReviewBundle(signedPolicy({ withdrawnHashes: [caption.sha256] }))).toMatchObject({ accepted: true });
  expect(changes).toHaveBeenCalledTimes(2);
  unsubscribe();
  for (const path of paths) await http.get(path).set('Range', range).set('If-None-Match', '*').expect(404);
  const { http: restarted, runtime: reopened } = await station({ includeBase: false });
  for (const path of paths) await restarted.get(path).set('Range', range).expect(404);
  expect(await reopened.starterPacks.packStatus('test-media', { authorize })).toMatchObject({
    activeVersion: null, installedVersion: '1', disabled: false,
  });
  expect(await reopened.installedLibrary.resolveItem('sample-artwork')).not.toBeNull();
  expect(sha256(readFileSync(join(mediaRoot, indexedFile())))).toBe(trail.sha256);
});

it('checks current grants when a held edition has no withdrawal and after disk or policy removal', async () => {
  const { runtime, http } = await station();
  await install(runtime);
  const row = await runtime.installedLibrary.resolveItem('trail');
  const original = candidate().review.records.find(record => record.assetId === trail.id);
  const usOnly = { ...original, territories: ['US'] };
  expect(await runtime.reviewUpdates.importReviewBundle(signedPolicy({ records: [usOnly] }))).toMatchObject({ accepted: true });
  await http.get(row.assets[0].url).expect(404);
  const { http: us, runtime: reopened } = await station({ territory: 'US', includeBase: false });
  await us.get(row.assets[0].url).expect(200);
  const resource = await reopened.installedLibrary.readAsset(trail.id, trail.sha256);
  const stored = join(mediaRoot, indexedFile());
  rmSync(stored);
  expect(() => resource.open()).toThrow();
  await us.get(row.assets[0].url).expect(404);
  expect(await reopened.starterPacks.packStatus('test-media', { authorize })).toMatchObject({ activeVersion: null });
  writeFileSync(stored, clip, { mode: 0o600 });
  await us.get(row.assets[0].url).expect(200);
  const policyBackup = policyRoot + '-removed';
  renameSync(policyRoot, policyBackup);
  await us.get(row.assets[0].url).expect(404);
});

it('excludes managed files and aliases before and after disable while ordinary files stay available', async () => {
  const { runtime, http } = await station();
  await install(runtime);
  const file = indexedFile();
  const absolute = join(mediaRoot, file);
  symlinkSync(absolute, join(mediaRoot, 'borrowed-trail.mp4'));
  symlinkSync(join(mediaRoot, '.daylight-starter'), join(mediaRoot, 'starter-folder'), 'dir');
  const throughLinkedDirectory = file.replace('.daylight-starter', 'starter-folder');
  const rawPaths = [file, 'borrowed-trail.mp4', throughLinkedDirectory];
  const rawRoutes = ['/local/stream/', '/local/thumbnail/', '/proxy/media/', '/proxy/media/stream/', '/content/item/files/'];
  const probe = async client => {
    for (const url of rawRoutes) {
      for (const logical of rawPaths) await client.get(rootPath + url + logical).set('Range', range).expect(404);
    }
    for (const directory of ['.daylight-starter', 'starter-folder']) {
      const browse = await client.get(rootPath + '/local/browse/' + directory).expect(200);
      expect(browse.body.items).toEqual([]);
    }
    const search = await client.get(rootPath + '/content/query/search').query({ text: 'borrowed-trail', source: 'files' }).expect(200);
    expect(search.body.items).toEqual([]);
    await client.get(rootPath + '/local/stream/personal.mp4').set('Range', range).expect(206);
  };
  await probe(http);
  linkSync(absolute, join(mediaRoot, 'hardlink.mp4'));
  await http.get(rootPath + '/proxy/media/hardlink.mp4').expect(404);
  await http.get(assetPath).expect(404);
  rmSync(join(mediaRoot, 'hardlink.mp4'));
  const published = await http.get(assetPath).expect(200);
  expect(published.body).toEqual(clip);
  writeFileSync(absolute, Buffer.from('fedcba9876543210'));
  await http.get(assetPath).expect(404);
  await http.get(rootPath + '/starter-library/items/starter:film/trail').expect(404);
  writeFileSync(absolute, clip);
  await http.get(assetPath).expect(200);
  await http.post(disablePath('test-media')).set('x-fixture-owner', 'yes').send({}).expect(200);
  await probe((await station({ includeBase: false })).http);
});

it('accepts standard byte ranges, rejects an unsatisfiable range and never exposes a wrong digest', async () => {
  const { runtime, http } = await station();
  await install(runtime);
  for (const [requestRange, expectedRange, bytes] of [
    ['bytes=-4', 'bytes 12-15/16', 'cdef'],
    ['bytes=14-', 'bytes 14-15/16', 'ef'],
    ['bytes=14-900', 'bytes 14-15/16', 'ef'],
  ]) {
    const response = await http.get(nativePath).set('Range', requestRange).redirects(1).expect(206);
    expect(response.headers['content-range']).toBe(expectedRange);
    expect(response.body.toString()).toBe(bytes);
  }
  await http.get(assetPath).set('Range', 'bytes=16-').expect(416).expect('Content-Range', 'bytes */16');
  await http.get(assetPath).set('Range', 'bytes=-0').expect(416);
  await http.head(assetPath).set('Range', range).expect(206).expect('Content-Length', '4');
  await http.get(assetPath + '/' + '0'.repeat(64)).expect(404);
});

it('requires a trusted territory choice for US-only releases', async () => {
  const release = candidate(['US']);
  const { runtime: worldwide } = await station({ release });
  expect(await worldwide.starterPacks.installPack('test-media', '1', { authorize })).toMatchObject({ reason: 'pack_unavailable' });
  const { runtime: us, http } = await station({ release, territory: 'US' });
  await install(us);
  await http.get(assetPath).set('Range', range).expect(206);
  const { http: worldwideAfterRestart } = await station({ release, includeBase: false });
  await worldwideAfterRestart.get(assetPath).set('X-Territory', 'US').expect(404);
  await (await station({ release, territory: 'GB', includeBase: false })).http.get(assetPath).expect(404);
});

it('reactivates only the explicitly selected disabled pack after review', async () => {
  const { runtime, http } = await station();
  await install(runtime);
  await http.post(disablePath('artwork')).set('x-fixture-owner', 'yes').send({}).expect(200);
  const reopened = (await station()).runtime;
  expect(await reopened.starterPacks.packStatus('artwork', { authorize })).toMatchObject({
    activeVersion: null, installedVersion: '2', disabled: true,
  });
  expect(await reopened.starterPacks.installPack('test-media', '1', { authorize })).toMatchObject({ reason: 'pack_disabled' });
  await http.get(assetPath).expect(404);
  const artwork = rootPath + '/admin/starter-library/packs/artwork';
  await http.post(artwork + '/install').set('x-fixture-owner', 'yes').send({ version: '2' }).expect(400);
  const { body: plan } = await http.get(artwork + '/plan?version=2').set('x-fixture-owner', 'yes').expect(200);
  expect(plan).toMatchObject({ activeVersion: null, downloadBytes: 0, stagingBytes: 0 });
  await http.post(artwork + '/install')
    .set('x-fixture-owner', 'yes').send({ version: '2', reviewId: plan.reviewId }).expect(200);
  await http.get(assetPath).expect(200);
});

it('rejects a signed catalog that smuggles a URL into an alias or into playback metadata', () => {
  const clean = candidate();
  for (const mutation of [
    { alias: 'starter:film/../trail' },
    { alias: 'starter:film/trail\n' },
    { alias: 'https://example.invalid/trail' },
    { metadata: { title: 'Trail', mediaUrl: 'https://example.invalid/trail' } },
    { metadata: { title: 'Trail', showId: 'other:remote' } },
    { metadata: { title: 'x'.repeat(257) } },
  ]) {
    const value = JSON.parse(clean.catalogBytes);
    Object.assign(value.packs[0].items[0], mutation);
    const malformed = fixture.signFixture({ value, review: clean.review });
    expect(() => createStarterLibrary(malformed)).toThrow(expect.objectContaining({ code: 'invalid_catalog' }));
  }
});

it('keeps signed series hierarchy and sibling episodes independently available', async () => {
  const first = candidate();
  const value = JSON.parse(first.catalogBytes);
  const pack = value.packs[0];
  const [episode] = pack.items;
  const showId = 'starter:tv/series';
  const seasonId = 'starter:tv/s01';
  const episodeId = 'starter:tv/s01/e01';
  const secondId = 'starter:tv/s01/e02';
  const poster = value.packs[1].items[0].assets[0];
  const seriesArt = { ...poster, id: 'series-art', path: 'series.png', role: 'poster' };
  const seasonArt = { ...poster, id: 'season-art', path: 'season.png', role: 'thumbnail' };
  const second = {
    ...trail, id: 'second-clip', path: 'videos/second.mp4', children: [], sha256: sha256(otherClip),
  };
  const episodeMetadata = { showId, seasonId, showTitle: 'Fixture Series', seasonTitle: 'Season One', parentIndex: 1 };
  pack.items = [
    { id: 'series', kind: 'show', alias: showId, reader: 'media', readerVersion: '1',
      metadata: { title: 'Fixture Series', creator: 'Fixture creator' }, assets: [seriesArt] },
    { id: 'season', kind: 'season', alias: seasonId, reader: 'media', readerVersion: '1',
      metadata: { title: 'Season One', showId, index: 1 }, assets: [seasonArt] },
    { ...episode, kind: 'episode', alias: episodeId, metadata: { ...episodeMetadata, title: 'Episode One', index: 1 } },
    { ...episode, id: 'second', kind: 'episode', alias: secondId,
      metadata: { ...episodeMetadata, title: 'Episode Two', index: 2 }, assets: [second] },
  ];
  pack.bytes += seriesArt.bytes + seasonArt.bytes + second.bytes;
  const artRecord = first.review.records.find(record => record.assetId === poster.id);
  const clipRecord = first.review.records.find(record => record.assetId === trail.id);
  const release = fixture.signFixture({
    value, review: { ...first.review, records: [
      ...first.review.records, { ...artRecord, assetId: seriesArt.id }, { ...artRecord, assetId: seasonArt.id },
      { ...clipRecord, assetId: second.id, sha256: second.sha256 },
    ] },
  });
  const { runtime, http } = await station({ release });
  await install(runtime);
  const show = await http.get(rootPath + '/list/starter/tv/series').expect(200);
  expect(show.body.items.map(item => item.id)).toEqual([seasonId]);
  const season = await http.get(rootPath + '/list/starter/tv/s01').expect(200);
  expect(season.body.items.map(item => item.id)).toEqual([episodeId, secondId]);
  const play = await http.get(rootPath + '/play/starter/tv/s01/e02').expect(200);
  expect(play.body).toMatchObject({ id: secondId, showId, seasonId, showTitle: 'Fixture Series' });
  expect(await runtime.reviewUpdates.importReviewBundle(signedPolicy({ withdrawnAssetIds: [trail.id] }))).toMatchObject({ accepted: true });
  await http.get(rootPath + '/play/starter/tv/s01/e01').expect(404);
  const retained = await http.get(rootPath + '/list/starter/tv/s01').expect(200);
  expect(retained.body.items.map(item => item.id)).toEqual([secondId]);
  await http.get(play.body.mediaUrl).set('Range', range).expect(206);
});


it('holds a dependent whose active dependency has the same version and a different signed manifest', async () => {
  const original = candidate();
  const { runtime, http } = await station({ release: original });
  await install(runtime);
  const cached = (await runtime.installedLibrary.resolveItem('trail')).assets[0].url;
  const value = JSON.parse(original.catalogBytes);
  const revisedArtwork = value.packs.find(pack => pack.id === 'artwork');
  revisedArtwork.items[0].metadata = { title: 'Alternate Artwork Manifest' };
  const alternate = fixture.signFixture({ value, review: original.review });
  await runtime.openStarterLibrary(alternate);

  const indexFile = join(dataRoot, 'system/starter-library/installed.json');
  const index = JSON.parse(readFileSync(indexFile));
  const artwork = index.versions.find(ref => ref.packId === 'artwork');
  const generationRoot = join(mediaRoot, '.daylight-starter/generations');
  const alternateGeneration = 'a'.repeat(32);
  const target = join(generationRoot, alternateGeneration);
  mkdirSync(target, { mode: 0o700 });
  mkdirSync(join(target, 'artwork', '2'), { recursive: true, mode: 0o700 });
  writeFileSync(join(target, 'artwork', '2', 'poster.png'), fixture.assetBytes['poster-v1'], { mode: 0o600 });
  writeFileSync(join(target, '.release.json'), JSON.stringify({
    catalogBytes: alternate.catalogBytes.toString('base64'),
    signature: alternate.signature.toString('base64'), review: alternate.review,
  }), { mode: 0o600 });
  artwork.generation = alternateGeneration;
  artwork.manifest = sha256(canonical(revisedArtwork));
  writeFileSync(indexFile, JSON.stringify(index));

  await http.get(rootPath + '/starter-library/items/sample-artwork').expect(200);
  await http.get(cached).expect(404);
  expect(await runtime.starterPacks.packStatus('test-media', { authorize })).toMatchObject({ activeVersion: null });
});

it('keeps both names of ordinary 0600 personal hardlinked media readable', async () => {
  const { runtime, http } = await station();
  await install(runtime);
  const owned = join(mediaRoot, 'owner-private.mp4');
  const alternate = join(mediaRoot, 'owner-private-alternate.mp4');
  writeFileSync(owned, clip, { mode: 0o600 });
  await http.get(rootPath + '/local/stream/owner-private.mp4').set('Range', range).expect(206);
  linkSync(owned, alternate);

  for (const name of ['owner-private.mp4', 'owner-private-alternate.mp4']) {
    for (const route of ['/local/stream/', '/proxy/media/', '/proxy/media/stream/']) {
      const response = await http.get(rootPath + route + name).set('Range', range).expect(206);
      expect(response.body.toString()).toBe('0123');
    }
    await http.get(rootPath + '/content/item/files/' + name).expect(200);
  }
});

it.each(['disable', 'withdraw'])('keeps managed hardlinks closed after %s and restart', async action => {
  const { runtime, http } = await station();
  await install(runtime);
  const managedFile = join(mediaRoot, indexedFile());
  chmodSync(managedFile, 0o644);
  const managedAlias = join(mediaRoot, 'managed-hardlink.mp4');

  linkSync(managedFile, managedAlias);
  const verifyAliasesClosed = async client => {
    for (const name of ['managed-hardlink.mp4']) {
      for (const route of ['/local/stream/', '/proxy/media/', '/proxy/media/stream/', '/content/item/files/']) {
        await client.get(rootPath + route + name).set('Range', range).expect(404);
      }
    }
  };
  await verifyAliasesClosed(http);

  if (action === 'disable') {
    await http.post(disablePath('test-media')).set('x-fixture-owner', 'yes').send({}).expect(200);
  } else {
    expect(await runtime.reviewUpdates.importReviewBundle(signedPolicy({ withdrawnAssetIds: [trail.id] })))
      .toMatchObject({ accepted: true });
  }
  await verifyAliasesClosed((await station({ includeBase: false })).http);

  rmSync(managedFile);
  await verifyAliasesClosed((await station({ includeBase: false })).http);
  expect(readFileSync(managedAlias)).toEqual(clip);
});

it('backfills a pre-existing signed generation without scanning other files', async () => {
  const { runtime } = await station();
  await install(runtime);
  const managedFile = join(mediaRoot, indexedFile());
  linkSync(managedFile, join(mediaRoot, 'old-managed-link.mp4'));

  // Simulate a generation written before media identity records existed.
  const records = join(dataRoot, 'system/starter-library/media-identities');
  rmSync(records, { recursive: true });
  const { http } = await station({ includeBase: false });
  await http.get(rootPath + '/local/stream/old-managed-link.mp4').expect(404);
  await http.get(rootPath + '/local/stream/personal.mp4').set('Range', range).expect(206);
  rmSync(managedFile);
  const { http: restarted } = await station({ includeBase: false });
  await restarted.get(rootPath + '/proxy/media/old-managed-link.mp4').expect(404);
});
