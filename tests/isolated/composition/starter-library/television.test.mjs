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
import { indexStarterCatalog } from '../../../../__capabilities/starter-library/server/domain/StarterCatalog.mjs';

import { files, items, allAssets, candidate } from '../../../_fixtures/starter-library/televisionPack.mjs';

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
  expect(await runtime.starterPacks.installPack('television', '1', { authorize })).toMatchObject({ status: 'installed' });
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


it('resumes the season through case-insensitive queue source aliases', async () => {
  const { runtime, http } = await station(); await install(runtime);
  await http.post(rootPath + '/play/log').send({ type: 'starter', assetId: 'starter:tv/s01/e01', percent: 50, seconds: 60 }).expect(200);
  for (const path of ['/queue/starter/tv/s01', '/queue/Starter/tv/s01']) {
    const queue = (await http.get(rootPath + path).expect(200)).body;
    expect(queue.items[queue.startIndex ?? 0]).toMatchObject({ id: 'starter:tv/s01/e01', resumePosition: 60 });
  }
});

it('keeps ordinal order and gives the native caller a start index after completion', async () => {
  const { runtime, http } = await station(); await install(runtime);
  await http.post(rootPath + '/play/log').send({ type: 'starter', assetId: 'starter:tv/s01/e01', percent: 100, seconds: 1200, naturalEnd: true }).expect(200);
  for (const path of ['/queue/starter/tv/s01', '/queue/Starter/tv/s01']) {
    const queue = (await http.get(rootPath + path).expect(200)).body;
    expect(queue.items.map(item => item.id)).toEqual(['starter:tv/s01/e01', 'starter:tv/s01/e02']);
    expect(queue.startIndex).toBe(1);
    expect(queue.items.slice(queue.startIndex).map(item => item.id)).toEqual(['starter:tv/s01/e02']);
  }
  expect((await http.get(rootPath + '/play/starter/tv/s01').expect(200)).body.id).toBe('starter:tv/s01/e02');
  const explicit = (await http.get(rootPath + '/queue/starter/tv/s01').query({ start: 'starter:tv/s01/e01' }).expect(200)).body;
  expect(explicit.startIndex).toBe(0);
  await http.post(rootPath + '/play/log').send({ type: 'starter', assetId: 'starter:tv/s01/e02', percent: 100, seconds: 1200, naturalEnd: true }).expect(200);
  const replay = (await http.get(rootPath + '/queue/starter/tv/s01').expect(200)).body;
  expect(replay.startIndex).toBe(0);
  expect(replay.items[0].resumePosition).toBeNull();
  const replayPlay = (await http.get(rootPath + '/play/starter/tv/s01').expect(200)).body;
  expect(replayPlay.id).toBe('starter:tv/s01/e01');
  expect(replayPlay.resume_position).toBeUndefined();
});

async function complete(http) {
  for (const episode of ['e01', 'e02']) {
    await http.post(rootPath + '/play/log').send({ type: 'starter', assetId: `starter:tv/s01/${episode}`, percent: 100, seconds: 1200, naturalEnd: true }).expect(200);
  }
}

it('restarts a finished season from the top, then resumes an episode started again', async () => {
  const { runtime, http } = await station(); await install(runtime);
  await complete(http);
  const season = (await http.get(rootPath + '/play/starter/tv/s01').expect(200)).body;
  expect(season.id).toBe('starter:tv/s01/e01');
  expect(season.resume_position).toBeUndefined();
  // Progress is stamped to the second, and the episode heard last decides where to start.
  await new Promise(resolve => setTimeout(resolve, 1100));
  await http.post(rootPath + '/play/log').send({ type: 'starter', assetId: 'starter:tv/s01/e01', percent: 50, seconds: 600 }).expect(200);
  const queue = (await http.get(rootPath + '/queue/starter/tv/s01').expect(200)).body;
  expect(queue.items[queue.startIndex]).toMatchObject({ id: 'starter:tv/s01/e01', resumePosition: 600 });
  expect((await http.get(rootPath + '/play/starter/tv/s01').expect(200)).body).toMatchObject({ id: 'starter:tv/s01/e01', resume_position: 600 });
});

it('launches the restarted season through the real queue controller and SinglePlayer from zero', async () => {
  const { runtime, http, origin } = await station(); await install(runtime);
  await complete(http);
  const entry = `
    import React from 'react';
    import { createRoot } from 'react-dom/client';
    import { useQueueController } from '/__capabilities/playback/browser/player/hooks/useQueueController.js';
    import { SinglePlayer } from '/__capabilities/playback/browser/player/components/SinglePlayer.jsx';
    import '/__capabilities/playback/browser/player/styles/Player.scss';
    const queue = { contentId: 'starter:tv/s01' };
    function Screen() {
      const { playQueue } = useQueueController({ queue, clear() {} });
      const item = playQueue[0];
      window.queueItem = item;
      return item ? React.createElement(SinglePlayer, { ...item, advance() {}, clear() {}, onResolvedMeta(info) { window.restartMeta = info; } }) : null;
    }
    createRoot(document.getElementById('app')).render(React.createElement(Screen));
  `;
  const virtual = {
    name: 'synthetic-restart-browser',
    resolveId(id) { if (id === 'virtual:synthetic-restart') return '\0virtual:synthetic-restart'; },
    load(id) { if (id === '\0virtual:synthetic-restart') return entry; },
    configureServer(server) { server.middlewares.use('/restart-fixture', (_req, res) => { res.setHeader('Content-Type', 'text/html'); res.end('<html><div id="app"></div><script type="module" src="/@id/virtual:synthetic-restart"></script></html>'); }); },
  };
  const vite = await createViteServer({ configFile: false, root: process.cwd(), cacheDir: join(scratch, 'vite-cache'), plugins: [...viteTestConfig.plugins, virtual], resolve: viteTestConfig.resolve, esbuild: { jsx: 'automatic' }, optimizeDeps: { noDiscovery: true, include: ['react', 'react/jsx-runtime', 'react/jsx-dev-runtime', 'react-dom', 'react-dom/client', 'prop-types', 'dash-video-element', 'hls.js', 'scripture-guide'] }, server: { host: '127.0.0.1', port: 0, proxy: { '/api': origin } } });
  let browser;
  try {
    await vite.listen();
    const browserOrigin = 'http://127.0.0.1:' + vite.httpServer.address().port;
    browser = await chromium.launch({ headless: true, args: ['--autoplay-policy=no-user-gesture-required'] });
    const page = await browser.newPage();
    const external = [];
    await page.route('**/*', route => { const url = route.request().url(); if (!url.startsWith(browserOrigin + '/')) { external.push(url); return route.abort(); } return route.continue(); });
    const descriptor = page.waitForResponse(response => new URL(response.url()).pathname === '/api/v1/play/starter:tv/s01/e01');
    await page.goto(browserOrigin + '/restart-fixture');
    const response = await descriptor;
    const body = await response.json();
    expect(response.status()).toBe(200);
    expect(body.resume_position).toBeUndefined();
    expect(await page.evaluate(() => window.queueItem)).toMatchObject({ contentId: 'starter:tv/s01/e01', resumePosition: null });
    const video = page.locator('video');
    await video.waitFor({ state: 'attached', timeout: 10000 });
    await page.waitForFunction(() => { const v = document.querySelector('video'); return v?.readyState >= 2 && v.currentTime > 0 && v.currentTime < 1.8; }, null, { timeout: 15000 });
    expect(external).toEqual([]);
    if (process.env.SL07_EVIDENCE_DIR) writeFileSync(process.env.SL07_EVIDENCE_DIR + '/synthetic-television-r2.json', JSON.stringify({ request: response.url().replace(browserOrigin, ''), body, queueItem: await page.evaluate(() => window.queueItem), videoTime: await video.evaluate(v => v.currentTime) }, null, 2) + '\n');
  } finally { await browser?.close(); await vite.close(); }
}, 60000);

it('keeps one household place, like other shows, across a restart', async () => {
  const first = await station(); await install(first.runtime);
  const list = await first.http.get(rootPath + '/list/starter/tv/s01').expect(200);
  expect(list.body.items.map(x => x.id)).toEqual(['starter:tv/s01/e01', 'starter:tv/s01/e02']);
  const show = await first.http.get(rootPath + '/list/starter/tv/series').expect(200);
  expect(show.body.items.map(x => x.id)).toEqual(['starter:tv/s01']);
  await first.http.post(rootPath + '/play/log').send({ type: 'starter', assetId: 'starter:tv/s01/e01', percent: 50, seconds: 60 }).expect(200);
  const play = await first.http.get(rootPath + '/play/starter/tv/s01/e01').expect(200);
  expect(play.body.resume_position).toBe(60);
  expect(play.body).toMatchObject({ showId: 'starter:tv/series', seasonId: 'starter:tv/s01' });
  await first.http.post(rootPath + '/play/log').send({ type: 'starter', assetId: 'starter:tv/s01/e01', percent: 100, seconds: 1200, naturalEnd: true }).expect(200);
  const second = await station({ includeBase: false });
  const queue = (await second.http.get(rootPath + '/queue/starter/tv/s01').expect(200)).body;
  expect(queue.items[queue.startIndex].id).toBe('starter:tv/s01/e02');
  expect((await second.http.get(rootPath + '/play/starter/tv/s01').expect(200)).body.id).toBe('starter:tv/s01/e02');
});

it('withdraws a required nested digest from list, search, queue, direct and cached URLs', async () => {
  const { runtime, http, memory } = await station(); await install(runtime);
  const play = await http.get(rootPath + '/play/starter/tv/s01/e01').expect(200);
  expect(await runtime.reviewUpdates.importReviewBundle(signedPolicy({ withdrawnHashes: [items[2].assets[2].sha256] }))).toMatchObject({ accepted: true });
  await http.get(rootPath + '/play/starter/tv/s01/e01').expect(404);
  for (const a of play.body.metadata.assets) await http.get(a.url).expect(404);
  const season = await http.get(rootPath + '/list/starter/tv/s01').expect(200);
  expect(season.body.items.map(x => x.id)).toEqual(['starter:tv/s01/e02']);
  const search = await http.get(rootPath + '/content/query/search').query({ text: 'Synthetic Episode 1', source: 'starter' }).expect(200);
  expect(search.body.items.map(x => x.id)).not.toContain('starter:tv/s01/e01');
  const queue = await http.get(rootPath + '/queue/starter/tv/s01').expect(200);
  expect(queue.body.items.map(x => x.id)).toEqual(['starter:tv/s01/e02']);
});

it('keeps the exact proposed television pack ineligible pending review and grants', () => {
  const pack = JSON.parse(readFileSync('__capabilities/starter-library/packs/television/pack.json'));
  expect(pack).toMatchObject({ id: 'television', version: '1', releaseStatus: 'pending-rights' });
  expect(pack.items.map(x => x.alias)).toEqual(['starter:tv/series', 'starter:tv/s01', 'starter:tv/s01/e01', 'starter:tv/s01/e02']);
  for (const asset of pack.items.flatMap(item => item.assets)) {
    expect(asset.reviewCandidate).toMatchObject({ grantEvidence: null, territories: ['WORLDWIDE'] });
    expect(asset.reviewCandidate.reviewStatus).toMatch(/^pending-/);
  }
  expect(() => indexStarterCatalog({ ...fixture.catalog, reviewSha256: '0'.repeat(64), packs: [pack] })).toThrow(/rights are pending/);
  // Validate the proposed structure independently; removing this flag is not rights approval.
  const { releaseStatus, ...shapeOnly } = pack;
  expect(() => indexStarterCatalog({ ...fixture.catalog, reviewSha256: '0'.repeat(64), packs: [shapeOnly] })).not.toThrow();
});

it('plays the synthetic episode native descriptor through SinglePlayer with poster, captions and credits', async () => {
  const { runtime, origin } = await station();
  await install(runtime);
  const entry = `
    import React from 'react';
    import { createRoot } from 'react-dom/client';
    import { SinglePlayer } from '/__capabilities/playback/browser/player/components/SinglePlayer.jsx';
    import '/__capabilities/playback/browser/player/styles/Player.scss';
    createRoot(document.getElementById('app')).render(React.createElement(SinglePlayer, {
      contentId: 'starter:tv/s01/e01', advance() {}, clear() {},
      onResolvedMeta(info) { window.resolvedFilm = info; },
    }));
  `;
  const virtual = {
    name: 'synthetic-film-browser',
    resolveId(id) { if (id === 'virtual:synthetic-film') return '\0virtual:synthetic-film'; },
    load(id) { if (id === '\0virtual:synthetic-film') return entry; },
    configureServer(server) {
      server.middlewares.use('/film-fixture', (_req, res) => {
        res.setHeader('Content-Type', 'text/html');
        res.end('<html><style>html,body,#app{margin:0;width:100%;height:100%;background:#000}</style><div id="app"></div><script type="module" src="/@id/virtual:synthetic-film"></script></html>');
      });
    },
  };
  const vite = await createViteServer({
    configFile: false, root: process.cwd(), cacheDir: join(scratch, 'vite-cache'), plugins: [...viteTestConfig.plugins, virtual], resolve: viteTestConfig.resolve,
    esbuild: { jsx: 'automatic' }, optimizeDeps: { noDiscovery: true, include: ['react', 'react/jsx-runtime', 'react/jsx-dev-runtime', 'react-dom', 'react-dom/client', 'prop-types', 'dash-video-element', 'hls.js', 'scripture-guide'] }, server: { host: '127.0.0.1', port: 0, proxy: { '/api': origin } },
  });
  let browser;
  try {
    await vite.listen();
    const address = vite.httpServer.address();
    const browserOrigin = 'http://127.0.0.1:' + address.port;
    browser = await chromium.launch({ headless: true, args: ['--autoplay-policy=no-user-gesture-required'] });
    const page = await browser.newPage({ viewport: { width: 960, height: 540 } });
    page.on('pageerror', error => console.error('browser page error:', error.message));
    page.on('console', message => { if (message.type() === 'error') console.error('browser console:', message.text()); });
    page.on('response', response => { if (response.status() >= 400) console.error('browser response:', response.status(), response.url()); });
    const requests = [];
    const external = [];
    await page.route('**/*', route => {
      const url = route.request().url();
      if (!url.startsWith(browserOrigin + '/')) { external.push(url); return route.abort(); }
      if (new URL(url).pathname.startsWith('/api/')) requests.push(new URL(url).pathname);
      return route.continue();
    });
    const descriptorResponse = page.waitForResponse(response =>
      new URL(response.url()).pathname === '/api/v1/play/starter:tv/s01/e01');
    await page.goto(browserOrigin + '/film-fixture');
    const response = await descriptorResponse;
    expect(response.status()).toBe(200);
    const manifest = await response.json();
    expect(manifest.format).toBe('video');
    const video = page.locator('video');
    await video.waitFor({ state: 'attached', timeout: 10000 });
    const startTime = await video.evaluate(element => element.currentTime);
    await page.waitForFunction(start => {
      const video = document.querySelector('video');
      return video?.readyState >= 2 && video.currentTime > Math.max(0.65, start + 0.25)
        && video.textTracks[0]?.activeCues?.length > 0;
    }, startTime, { timeout: 15000 });
    const state = await video.evaluate(element => ({ time: element.currentTime, paused: element.paused,
      poster: element.getAttribute('poster'), trackMode: element.textTracks[0].mode,
      cue: element.textTracks[0].activeCues[0].text }));
    expect(state.time).toBeGreaterThan(Math.max(0.65, startTime + 0.25));
    expect(state.paused).toBe(false);
    expect(state.poster).toMatch(/^\/api\/v1\/starter-library\/assets\/episode-1-art\//);
    expect(state.trackMode).toBe('showing');
    expect(state.cue).toBe('Synthetic caption');
    const resolved = await page.evaluate(() => window.resolvedFilm);
    expect(resolved).toMatchObject({ id: manifest.id, format: manifest.format, mediaUrl: manifest.mediaUrl,
      metadata: { assets: manifest.metadata.assets, credits: manifest.metadata.credits } });
    const posterDecoded = await page.evaluate(async url => {
      const image = new Image(); image.src = url; await image.decode(); return image.naturalWidth > 0;
    }, state.poster);
    expect(posterDecoded).toBe(true);
    await video.evaluate(element => element.pause());
    await page.getByText('Credits', { exact: true }).first().click();
    await page.getByText('Synthetic Media Workshop, episode-1-video-v1, CC BY 4.0').waitFor();
    expect(requests).toContain('/api/v1/play/starter:tv/s01/e01');
    expect(requests).toContain(manifest.mediaUrl);
    expect(requests).toContain(manifest.metadata.assets.find(asset => asset.role === 'captions').url);
    expect(requests).toContain(manifest.metadata.assets.find(asset => asset.role === 'poster').url);
    expect(requests.some(path => /alternate|first-short-alt/.test(path))).toBe(false);
    expect(external).toEqual([]);
    if (process.env.SL07_EVIDENCE_DIR) {
      await page.screenshot({ path: process.env.SL07_EVIDENCE_DIR + '/synthetic-television.png' });
      writeFileSync(process.env.SL07_EVIDENCE_DIR + '/synthetic-television.json', JSON.stringify({ startTime, state, manifest, resolved, requests, syntheticReview: candidate().review }, null, 2) + '\n');
    }
  } finally {
    await browser?.close();
    await vite.close();
  }
}, 60000);
