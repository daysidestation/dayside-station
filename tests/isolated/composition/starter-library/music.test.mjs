import { generateKeyPairSync, sign } from 'node:crypto';
import { createServer as createViteServer } from 'vite';
import { chromium } from '@playwright/test';
import viteTestConfig from '../../../_infrastructure/config/vitest.config.mjs';
import { once } from 'node:events';
import { mkdirSync, mkdtempSync, readFileSync, realpathSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import express from 'express';
import request from 'supertest';
import { afterEach, beforeEach, expect, it } from 'vitest';
import { YamlMediaProgressMemory } from '../../../../__capabilities/playback/server/adapters/persistence/YamlMediaProgressMemory.mjs';
import { createApiRouter } from '#api/v1/routers/api.mjs';
import { createStarterLibraryStation } from '#composition/starterLibrary.mjs';
import { createContentRegistry } from '#composition/contentRegistry.mjs';
import { createApiRouters } from '#composition/modules/contentApi.mjs';
import { fixture } from '../../../_fixtures/starter-library/catalogFixture.mjs';
import { StarterContentProvider } from '../../../../__capabilities/starter-library/server/adapters/StarterContentProvider.mjs';
import { indexStarterCatalog } from '../../../../__capabilities/starter-library/server/domain/StarterCatalog.mjs';

import { files, items, asset, candidate } from '../../../_fixtures/starter-library/musicPack.mjs';

const authorize = () => true;
const rootPath = '/api/v1';
const logger = { debug() {}, info() {}, warn() {}, error() {}, child() { return this; } };
let scratch, dataRoot, mediaRoot, policyRoot, reviewKey, servers;

beforeEach(() => {
  servers = [];
  scratch = mkdtempSync(join(realpathSync(tmpdir()), 'starter-reads-'));
  dataRoot = join(scratch, 'data');
  mediaRoot = join(scratch, 'media');
  policyRoot = join(scratch, 'policy');
  for (const directory of [dataRoot, mediaRoot, policyRoot]) mkdirSync(directory, { mode: 0o700 });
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
      const bytes = files.get(path.split('/').at(-1));
      if (bytes) return new Response(bytes);
      throw new Error('Unexpected fixture path');
    },
    freeBytes: () => 1024 ** 3,
  });
  await runtime.starterLibraryReady;
  const { registry } = createContentRegistry({
    mediaBasePath: mediaRoot, dataPath: dataRoot, listDataPath: dataRoot,
    starterLibrary: runtime.installedLibrary,
  }, { logger });
  const memory = new YamlMediaProgressMemory({ basePath: join(dataRoot, 'progress') });
  const { routers } = createApiRouters({
    registry, dataPath: dataRoot, mediaBasePath: mediaRoot, configService,
    menuMemoryRepository: { load: () => ({}), save: () => {} },
    starterAssetAliases: runtime.starterAssetAliases,
    mediaProgressMemory: memory,
    logger,
  });
  const app = express().use(express.json()).use((req, _res, next) => {
    req.householdId = 'fixture';
    next();
  }).use(rootPath, createApiRouter({
    safeConfig: {}, routers: {
      ...routers, starterLibrary: runtime.starterLibraryRouter,
      canvas: runtime.starterAssetAliases.canvas,
    }, logger,
  }));
  const server = app.listen(0, '127.0.0.1');
  await once(server, 'listening');
  servers.push(server);
  return { runtime, memory, http: request(server), origin: 'http://127.0.0.1:' + server.address().port };
}

async function install(runtime) {
  expect(await runtime.starterPacks.installPack('music', '1', { authorize })).toMatchObject({ status: 'installed' });
}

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


it('queues approved recordings in album order and drops a withdrawn master', async () => {
  const { runtime, http } = await station();
  await install(runtime);
  const path = rootPath + '/queue/starter/music/first-album?profile=audio-only';
  const libraries = (await http.get(rootPath + '/queue/catalog/audio-libraries?profile=audio-only').expect(200)).body;
  expect(libraries.items).toContainEqual(expect.objectContaining({ id: 'starter:music/first-album', kind: 'music' }));
  const before = (await http.get(path).expect(200)).body;
  expect(before.items.map(x => x.id)).toEqual(['starter:music/track-01', 'starter:music/track-02']);
  expect(before.items.map(x => x.itemIndex)).toEqual([1, 2]);
  for (const row of before.items) {
    expect(row).toMatchObject({ mediaType: 'audio', duration: 1 });
    const response = await http.get(row.mediaUrl).set('Range', 'bytes=0-99').expect(206);
    expect(response.headers['content-range']).toMatch(/^bytes 0-99\//);
  }
  const shuffled = (await http.get(path + '&shuffle=true').expect(200)).body;
  expect(shuffled.items.map(x => x.id)).toEqual(before.items.map(x => x.id));
  const descriptor = (await http.get(rootPath + '/play/starter/music/track-01').expect(200)).body;
  expect(JSON.stringify(descriptor)).toContain('music-composition-01');
  expect(JSON.stringify(descriptor)).toContain('music-master-01');
  expect(await runtime.reviewUpdates.importReviewBundle(signedPolicy({ withdrawnAssetIds: ['music-master-02'] }))).toMatchObject({ accepted: true });
  expect((await http.get(path).expect(200)).body.items.map(x => x.id)).toEqual(['starter:music/track-01']);
  await http.get(before.items[1].mediaUrl).expect(404);
});

it.each(['music-master-02', 'music-composition-02'])('holds the track when %s lacks its own approval', async omitted => {
  const { runtime } = await station({ release: candidate(omitted) });
  expect(await runtime.starterPacks.installPack('music', '1', { authorize })).not.toMatchObject({ status: 'installed' });
});

it('withdraws a composition independently of the recording', async () => {
  const { runtime, http } = await station(); await install(runtime);
  const path = rootPath + '/queue/starter/music/first-album?profile=audio-only';
  const before = (await http.get(path).expect(200)).body;
  expect(await runtime.reviewUpdates.importReviewBundle(signedPolicy({ withdrawnAssetIds: ['music-composition-01'] }))).toMatchObject({ accepted: true });
  expect((await http.get(path).expect(200)).body.items.map(x => x.id)).toEqual(['starter:music/track-02']);
  await http.get(before.items[0].mediaUrl).expect(404);
});

it('retains an art-free album after a signed cover withdrawal and closes it when disabled', async () => {
  const { runtime, http } = await station(); await install(runtime);
  const albumPath = rootPath + '/queue/starter/music/first-album?profile=audio-only';
  const barePath = rootPath + '/queue/starter/music-first-album?profile=audio-only';
  expect((await http.get(barePath).expect(200)).body.items.map(item => item.id)).toEqual(['starter:music/track-01', 'starter:music/track-02']);
  await http.get(rootPath + '/play/starter/music-first-album').expect(200);
  const descriptor = (await http.get(rootPath + '/play/starter/music/track-01').expect(200)).body;
  const cover = descriptor.metadata.assets.find(asset => asset.id === 'synthetic-cover');
  expect(cover).toBeDefined();
  await http.get(cover.url).expect(200);
  expect(await runtime.reviewUpdates.importReviewBundle(signedPolicy({ withdrawnAssetIds: ['synthetic-cover'] }))).toMatchObject({ accepted: true });
  await http.get(cover.url).expect(404);
  const catalog = (await http.get(rootPath + '/queue/catalog/audio-libraries?profile=audio-only').expect(200)).body;
  expect(catalog.items).toContainEqual(expect.objectContaining({ id: 'starter:music/first-album' }));
  const queue = (await http.get(albumPath).expect(200)).body;
  expect(queue.items.map(item => item.id)).toEqual(['starter:music/track-01', 'starter:music/track-02']);
  const bareQueue = (await http.get(barePath).expect(200)).body;
  expect(bareQueue.items.map(item => item.id)).toEqual(['starter:music/track-01', 'starter:music/track-02']);
  const bareDirect = (await http.get(rootPath + '/play/starter/music-first-album').expect(200)).body;
  expect(bareDirect.id).toBe('starter:music/track-01');
  const direct = (await http.get(rootPath + '/play/starter/music/first-album').expect(200)).body;
  const track = (await http.get(rootPath + '/play/starter/music/track-01').expect(200)).body;
  expect(direct.id).toBe('starter:music/track-01');
  for (const value of [catalog, queue, bareQueue, bareDirect, direct, track]) expect(JSON.stringify(value)).not.toContain('synthetic-cover');
  expect(await runtime.reviewUpdates.importReviewBundle(signedPolicy({ withdrawnAssetIds: ['music-master-02'], sequence: 5 }))).toMatchObject({ accepted: true });
  const oneTrack = (await http.get(albumPath).expect(200)).body;
  expect(oneTrack.items.map(item => item.id)).toEqual(['starter:music/track-01']);
  if (process.env.SL08_EVIDENCE_DIR) writeFileSync(process.env.SL08_EVIDENCE_DIR + '/synthetic-music-withdrawal-r2.json', JSON.stringify({ oldCover: cover.url, oldCoverStatus: 404, catalog, queue, bareQueue, bareDirect, direct, track, oneTrack }, null, 2) + '\n');
  expect(await runtime.starterPacks.disablePack('music', { authorize })).toMatchObject({ disabled: true });
  expect((await http.get(rootPath + '/queue/catalog/audio-libraries?profile=audio-only').expect(200)).body.items).not.toContainEqual(expect.objectContaining({ id: 'starter:music/first-album' }));
  expect((await http.get(albumPath).expect(200)).body.items).toEqual([]);
  await http.get(rootPath + '/play/starter/music/first-album').expect(404);
  await http.get(rootPath + '/play/starter/music-first-album').expect(404);
  expect((await http.get(rootPath + '/queue/starter/music-first-album?profile=audio-only').expect(200)).body.items).toEqual([]);
});

it('does not derive an album when no track survives', async () => {
  const { runtime, http } = await station(); await install(runtime);
  expect(await runtime.reviewUpdates.importReviewBundle(signedPolicy({ withdrawnAssetIds: ['synthetic-cover', 'music-master-01', 'music-master-02'] }))).toMatchObject({ accepted: true });
  expect((await http.get(rootPath + '/queue/catalog/audio-libraries?profile=audio-only').expect(200)).body.items).not.toContainEqual(expect.objectContaining({ id: 'starter:music/first-album' }));
  expect((await http.get(rootPath + '/queue/starter/music/first-album?profile=audio-only').expect(200)).body.items).toEqual([]);
  await http.get(rootPath + '/play/starter/music/first-album').expect(404);
  await http.get(rootPath + '/play/starter/music-first-album').expect(404);
  expect((await http.get(rootPath + '/queue/starter/music-first-album?profile=audio-only').expect(200)).body.items).toEqual([]);
});

it('does not derive an album from an item with no audio', async () => {
  const track = { id: 'starter:music/track-01', itemId: 'music-track-01', kind: 'track', packId: 'music', version: '1', metadata: { title: 'Text only', album: 'Album', albumId: 'starter:music/first-album' }, assets: [items[1].assets[1]], credits: [] };
  const provider = new StarterContentProvider({ resolveItem: async () => null, listInstalledItems: async () => [track] });
  expect(await provider.getItem('starter:music/first-album')).toBeNull();
  expect(await provider.resolvePlayables('starter:music/first-album')).toEqual([]);
});

it.each([
  ['catalog ID', 'music-first-album', 'starter:other/album'],
  ['alias', 'other-album', 'starter:music/first-album'],
])('fails closed for a %s claimed by independently signed installed packs', async (_kind, otherId, otherAlias) => {
  const { runtime, http } = await station(); await install(runtime);
  const otherArt = asset('other-cover', 'cover', 'image/png', Buffer.from('synthetic independent artwork'));
  const otherItem = { id: otherId, alias: otherAlias, kind: 'album', reader: 'media', readerVersion: '1', metadata: { title: 'Other album' }, assets: [otherArt] };
  const release = fixture.signFixture({
    value: { ...fixture.catalog, packs: [{ id: 'other', version: '1', category: 'music', bytes: otherArt.bytes, requires: [], items: [otherItem] }] },
    review: { ...fixture.completeReview, records: [{ ...fixture.completeReview.records[0], assetId: otherArt.id, editionId: otherArt.editionId, sha256: otherArt.sha256 }] },
  });
  expect(await runtime.starterPacks.installPack('other', '1', { authorize, pinnedRelease: release })).toMatchObject({ status: 'installed' });
  const tracks = await runtime.installedLibrary.listInstalledItems('track');
  expect(tracks).toHaveLength(2);
  expect(tracks.every(track => !track.albumItemId)).toBe(true);
  for (const id of ['music/first-album', 'music-first-album']) {
    expect((await http.get(rootPath + '/queue/starter/' + id + '?profile=audio-only').expect(200)).body.items).toEqual([]);
    await http.get(rootPath + '/play/starter/' + id).expect(404);
  }
});

it('does not create a fallback from missing or conflicting album identities', async () => {
  const makeTrack = (id, albumItemId) => ({ id, itemId: id.slice(8), kind: 'track', packId: 'music', version: '1', albumItemId, metadata: { title: 'Tone', album: 'Album', albumId: 'starter:music/first-album' }, assets: [items[1].assets[0]], credits: [] });
  for (const rows of [[makeTrack('starter:track-1', undefined)], [makeTrack('starter:track-1', 'music-first-album'), makeTrack('starter:track-2', 'other-album')]]) {
    const provider = new StarterContentProvider({ resolveItem: async () => null, listInstalledItems: async () => rows });
    expect(await provider.getItem('starter:music/first-album')).toBeNull();
    expect(await provider.getItem('starter:music-first-album')).toBeNull();
    expect(await provider.resolvePlayables('starter:music/first-album')).toEqual([]);
  }
});

it('keeps the real proposal ineligible until rights are reviewed', () => {
  const pack = JSON.parse(readFileSync('__capabilities/starter-library/packs/music/pack.json'));
  expect(() => indexStarterCatalog({ ...fixture.catalog, reviewSha256: '0'.repeat(64), packs: [pack] })).toThrow(/rights are pending/);
  for (const item of pack.items.filter(item => item.kind === 'track')) {
    const master = item.assets.find(asset => asset.role === 'audio');
    const composition = item.assets.find(asset => asset.role === 'composition');
    expect(master.children).toContain(composition.id);
    expect(composition.reviewCandidate).toMatchObject({ reviewStatus: 'pending-signed-review', grantEvidence: null, releaseLicense: 'CC-BY-4.0' });
  }
  const shapeOnly = structuredClone(pack); delete shapeOnly.releaseStatus;
  expect(() => indexStarterCatalog({ ...fixture.catalog, reviewSha256: '0'.repeat(64), packs: [shapeOnly] })).not.toThrow();
});

it('plays the synthetic album through the native browser queue and advances offline', async () => {
  const { runtime, origin, http } = await station(); await install(runtime);
  const queueResponse = (await http.get(rootPath + '/queue/starter/music/first-album?profile=audio-only').expect(200)).body;
  const entry = `
    import React from 'react';
    import { createRoot } from 'react-dom/client';
    import { useQueueController } from '/__capabilities/playback/browser/player/hooks/useQueueController.js';
    import { SinglePlayer } from '/__capabilities/playback/browser/player/components/SinglePlayer.jsx';
    import '/__capabilities/playback/browser/player/styles/Player.scss';
    const queue = { contentId: 'starter:music/first-album' };
    function Screen() {
      const { playQueue, advance } = useQueueController({ queue, clear() {} });
      const item = playQueue[0];
      return item ? React.createElement(SinglePlayer, { ...item, advance, clear() {}, onResolvedMeta(info) { window.resolved = info; } }) : null;
    }
    createRoot(document.getElementById('app')).render(React.createElement(Screen));
  `;
  const virtual = {
    name: 'synthetic-music-browser',
    resolveId(id) { if (id === 'virtual:synthetic-music') return '\0virtual:synthetic-music'; },
    load(id) { if (id === '\0virtual:synthetic-music') return entry; },
    configureServer(server) { server.middlewares.use('/music-fixture', (_req, res) => { res.setHeader('Content-Type', 'text/html'); res.end('<html><div id="app"></div><script type="module" src="/@id/virtual:synthetic-music"></script></html>'); }); },
  };
  const vite = await createViteServer({ configFile: false, root: process.cwd(), cacheDir: join(scratch, 'vite-cache'), plugins: [...viteTestConfig.plugins, virtual], resolve: viteTestConfig.resolve, esbuild: { jsx: 'automatic' }, optimizeDeps: { noDiscovery: true, include: ['react', 'react/jsx-runtime', 'react/jsx-dev-runtime', 'react-dom', 'react-dom/client', 'prop-types', 'dash-video-element', 'hls.js', 'scripture-guide'] }, server: { host: '127.0.0.1', port: 0, proxy: { '/api': origin } } });
  let browser;
  try {
    await vite.listen();
    const browserOrigin = 'http://127.0.0.1:' + vite.httpServer.address().port;
    browser = await chromium.launch({ headless: true, args: ['--autoplay-policy=no-user-gesture-required'] });
    const page = await browser.newPage();
    const external = [], requests = [], descriptors = [];
    await page.route('**/*', route => { const url = route.request().url(); if (!url.startsWith(browserOrigin + '/')) { external.push(url); return route.abort(); } if (url.includes('/api/')) requests.push(new URL(url).pathname); return route.continue(); });
    page.on('response', async response => { if (new URL(response.url()).pathname.startsWith('/api/v1/play/starter:music/track-') && response.status() === 200) descriptors.push(await response.json()); });
    await page.goto(browserOrigin + '/music-fixture');
    await page.waitForFunction(() => window.resolved?.id === 'starter:music/track-01' && document.querySelector('audio')?.readyState >= 2, null, { timeout: 15000 });
    await page.locator('audio').evaluate(audio => audio.pause());
    const coverUrl = await page.locator('.audio-player img.cover').getAttribute('src');
    expect(coverUrl).toContain('/starter-library/assets/synthetic-cover/');
    expect(await page.locator('.audio-player img.cover').evaluate(image => image.complete && image.naturalWidth > 0)).toBe(true);
    expect((await page.getByText('Credits', { exact: true }).boundingBox()).y).toBeGreaterThanOrEqual(0);
    await page.getByText('Credits', { exact: true }).click();
    for (const id of ['music-master-01', 'music-composition-01', 'synthetic-cover']) await page.getByText(`Synthetic Workshop, ${id}-v1, CC BY 4.0`).waitFor();
    expect(await page.getByText('Synthetic edit').count()).toBe(3);
    expect(await page.getByText('Synthetic earlier change').count()).toBe(3);
    expect(await page.locator('a[href="https://creativecommons.org/licenses/by/4.0/"]').count()).toBe(3);
    expect(await page.locator('a[href^="https://example.invalid/"]').count()).toBe(3);
    await page.locator('audio').evaluate(audio => audio.play());
    await page.waitForFunction(() => window.resolved?.id === 'starter:music/track-02', null, { timeout: 20000 });
    await page.waitForFunction(() => { const audio = document.querySelector('audio'); return audio?.currentSrc.includes('music-master-02') && audio.readyState >= 2 && audio.currentTime > 0.1 && !audio.paused; }, null, { timeout: 10000 });
    const secondTrackState = await page.locator('audio').evaluate(audio => ({ time: audio.currentTime, paused: audio.paused, readyState: audio.readyState, src: new URL(audio.currentSrc).pathname }));
    await page.locator('audio').evaluate(audio => audio.pause());
    if (!await page.getByLabel('Credits').isVisible()) await page.getByText('Credits', { exact: true }).click();
    for (const id of ['music-master-02', 'music-composition-02', 'synthetic-cover']) await page.getByText(`Synthetic Workshop, ${id}-v1, CC BY 4.0`).waitFor();
    expect(await page.getByText('Synthetic edit').count()).toBe(3);
    expect(await page.getByText('Synthetic earlier change').count()).toBe(3);
    expect(await page.locator('a[href=\"https://creativecommons.org/licenses/by/4.0/\"]').count()).toBe(3);
    expect(await page.locator('a[href^=\"https://example.invalid/\"]').count()).toBe(3);
    const renderedCredits = await page.getByLabel('Credits').innerText();
    expect(descriptors.map(row => row.id)).toEqual(['starter:music/track-01', 'starter:music/track-02']);
    for (const [index, descriptor] of descriptors.entries()) {
      expect(descriptor.metadata.credits.map(c => c.assetId)).toEqual(expect.arrayContaining([`music-master-0${index + 1}`, `music-composition-0${index + 1}`]));
      expect(requests).toContain(descriptor.mediaUrl);
    }
    expect(external).toEqual([]);
    if (process.env.SL08_EVIDENCE_DIR) {
      await page.screenshot({ path: process.env.SL08_EVIDENCE_DIR + '/synthetic-music-r1.png' });
      writeFileSync(process.env.SL08_EVIDENCE_DIR + '/synthetic-music-r1.json', JSON.stringify({ queueResponse, descriptors, requests, secondTrackState, coverUrl, renderedCredits, syntheticReview: candidate().review }, null, 2) + '\n');
    }
  } finally { await browser?.close(); await vite.close(); }
}, 60000);
