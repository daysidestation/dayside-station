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
import { createApiRouter } from '#api/v1/routers/api.mjs';
import { createStarterLibraryStation } from '#composition/starterLibrary.mjs';
import { createContentRegistry } from '#composition/contentRegistry.mjs';
import { createApiRouters } from '#composition/modules/contentApi.mjs';
import { fixture } from '../../../_fixtures/starter-library/catalogFixture.mjs';
import { indexStarterCatalog } from '../../../../__capabilities/starter-library/server/domain/StarterCatalog.mjs';

import { clip, posterBytes, captionBytes, sha256, trail, caption, candidate } from '../../../_fixtures/starter-library/filmPack.mjs';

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

async function station({ release = candidate(), territory, includeBase = true, readerVersions } = {}) {
  let downloads = 0;
  const configService = {
    getDataDir: () => dataRoot, getMediaDir: () => mediaRoot, getDefaultHouseholdId: () => 'fixture',
    getHouseholdAppConfig: () => ({}),
  };
  const runtime = createStarterLibraryStation({
    dataRoot, mediaRoot, release: includeBase ? release : undefined,
    publicKey: release.publicKey, reviewPublicKey: reviewKey.publicKey,
    policyRoot: policyRoot, territory,
    artifactOrigin: 'https://example.invalid/starter/',
    readerVersions: readerVersions,
    artifactFetch: async url => {
      downloads++;
      const path = new URL(url).pathname;
      if (path.endsWith('/video.mp4')) return new Response(clip);
      if (path.endsWith('/poster.png')) return new Response(posterBytes);
      if (path.endsWith('/caption.vtt')) return new Response(captionBytes);
      throw new Error('Unexpected fixture path');
    },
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
  const app = express().use(express.json()).use((req, _res, next) => {
    req.householdId = 'fixture';
    req.user = {
      sub: req.get('x-fixture-owner') === 'yes' ? 'fixture-owner' : 'fixture-member',
      hid: 'fixture', sid: 'current', credentialRevision: 1,
    };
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
  return { runtime, downloads: () => downloads, http: request(server), origin: 'http://127.0.0.1:' + server.address().port };
}

async function install(runtime) {
  expect(await runtime.starterPacks.installPack('films', '1', { authorize })).toMatchObject({ status: 'installed' });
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

it('respects an explicit opt-out from the built-in media reader before downloading', async () => {
  const { runtime, downloads } = await station({ readerVersions: { media: [] } });
  expect(await runtime.starterPacks.installPack('films', '1', { authorize }))
    .toMatchObject({ reason: 'reader_incompatible', activeVersion: null });
  expect(downloads()).toBe(0);
});

it('opens the local film and denies an alternate cut', async () => {
  const { runtime, http } = await station();
  await install(runtime);
  const search = await http.get(rootPath + '/content/query/search').query({ text: 'Synthetic Film', source: 'starter' }).expect(200);
  expect(search.body.items.map(item => item.id)).toContain('starter:film/first-short');
  const play = await http.get(rootPath + '/play/starter/film/first-short').expect(200);
  await http.get(rootPath + '/play/starter/film/first-short-alt').expect(404);
  expect(play.body.metadata.credits).toHaveLength(3);
  const assets = play.body.metadata.assets;
  expect(assets.map(asset => asset.role)).toEqual(['video', 'poster', 'captions']);
  expect(play.body.mediaUrl).toBe(assets[0].url);
  await http.get(assets[0].url).set('Range', 'bytes=0-15').expect(206);
  await http.get(assets[1].url).expect(200).expect('Content-Type', /image\/png/);
  await http.get(assets[2].url).expect(200).expect('Content-Type', /text\/vtt/);
  await http.get(rootPath + '/starter-library/assets/film-video/' + '0'.repeat(64)).expect(404);
  expect(await runtime.reviewUpdates.importReviewBundle(signedPolicy({ withdrawnHashes: [caption.sha256] }))).toMatchObject({ accepted: true });
  await http.get(rootPath + '/play/starter/film/first-short').expect(404);
  for (const asset of assets) {
    await http.get(asset.url).expect(404);
    await http.get(rootPath + '/starter-library/assets/' + asset.id).expect(404);
  }
});

it('keeps the exact proposed film edition pending rights', () => {
  const pack = JSON.parse(readFileSync('__capabilities/starter-library/packs/films/pack.json'));
  expect(pack).toMatchObject({ id: 'films', version: '1', releaseStatus: 'pending-rights' });
  expect(pack.items[0]).toMatchObject({ alias: 'starter:film/first-short' });
  expect(pack.items[0].assets.map(asset => asset.role)).toEqual(['video', 'poster']);
  for (const asset of pack.items[0].assets) {
    expect(asset.reviewCandidate).toMatchObject({ projectAuthored: false, reviewStatus: 'pending-signed-review', releaseLicense: 'CC-BY-3.0' });
  }
});

it('denies an unreviewed alternate edition, including its digest URL', async () => {
  const release = candidate();
  const value = JSON.parse(release.catalogBytes);
  const item = value.packs[0].items[0];
  const altBytes = Buffer.concat([clip, Buffer.from('alternate')]);
  const alt = { ...trail, id: 'film-video-alt', editionId: 'film-video-alt-v1', path: 'alternate.mp4', bytes: altBytes.length, sha256: sha256(altBytes), children: [] };
  value.packs[0].bytes += alt.bytes;
  value.packs[0].items.push({ ...item, id: 'film-first-short-alt', alias: 'starter:film/first-short-alt', assets: [alt] });
  const unapproved = fixture.signFixture({ value, review: release.review });
  const { runtime, http } = await station({ release: unapproved });
  expect(await runtime.starterPacks.installPack('films', '1', { authorize })).toMatchObject({ reason: 'pack_unavailable' });
  await http.get(rootPath + '/play/starter/film/first-short-alt').expect(404);
  await http.get(rootPath + '/starter-library/assets/' + alt.id + '/' + alt.sha256).expect(404);
});

it('closes the cached film and nested assets after direct video withdrawal', async () => {
  const { runtime, http } = await station();
  await install(runtime);
  const play = await http.get(rootPath + '/play/starter/film/first-short').expect(200);
  expect(await runtime.reviewUpdates.importReviewBundle(signedPolicy({ withdrawnAssetIds: [trail.id] }))).toMatchObject({ accepted: true });
  await http.get(rootPath + '/play/starter/film/first-short').expect(404);
  for (const asset of play.body.metadata.assets) {
    await http.get(asset.url).expect(404);
    await http.get(rootPath + '/starter-library/assets/' + asset.id).expect(404);
  }
});

it('rejects the real proposed pack even if included in a catalog', () => {
  const pack = JSON.parse(readFileSync('__capabilities/starter-library/packs/films/pack.json'));
  const value = { ...fixture.catalog, reviewSha256: '0'.repeat(64), packs: [pack] };
  expect(() => indexStarterCatalog(value)).toThrow(/rights are pending/);
  expect(pack.items[0].assets[0].sha256).toBe('6d6c5ab5862cadec8c61cdba8044526bff3350b715657c7c3a9e575c491769d0');
});

it('plays the native descriptor through SinglePlayer with poster, captions and credits', async () => {
  const { runtime, origin } = await station();
  await install(runtime);
  const entry = `
    import React from 'react';
    import { createRoot } from 'react-dom/client';
    import { SinglePlayer } from '/__capabilities/playback/browser/player/components/SinglePlayer.jsx';
    import '/__capabilities/playback/browser/player/styles/Player.scss';
    createRoot(document.getElementById('app')).render(React.createElement(SinglePlayer, {
      contentId: 'starter:film/first-short', advance() {}, clear() {},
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
      new URL(response.url()).pathname === '/api/v1/play/starter:film/first-short');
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
    expect(state.poster).toMatch(/^\/api\/v1\/starter-library\/assets\/film-poster\//);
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
    await page.getByText('Synthetic Media Workshop, film-video-v1, CC BY 4.0').waitFor();
    expect(requests).toContain('/api/v1/play/starter:film/first-short');
    expect(requests).toContain(manifest.mediaUrl);
    expect(requests).toContain(manifest.metadata.assets.find(asset => asset.role === 'captions').url);
    expect(requests).toContain(manifest.metadata.assets.find(asset => asset.role === 'poster').url);
    expect(requests.some(path => /alternate|first-short-alt/.test(path))).toBe(false);
    expect(external).toEqual([]);
    if (process.env.SL06_EVIDENCE_DIR) {
      await page.screenshot({ path: process.env.SL06_EVIDENCE_DIR + '/synthetic-film-r1.png' });
      writeFileSync(process.env.SL06_EVIDENCE_DIR + '/synthetic-film-r1.json', JSON.stringify({ startTime, state, manifest, resolved, requests, syntheticReview: candidate().review }, null, 2) + '\n');
    }
  } finally {
    await browser?.close();
    await vite.close();
  }
}, 60000);
