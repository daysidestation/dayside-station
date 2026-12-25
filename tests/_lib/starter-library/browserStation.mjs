import assert from 'node:assert/strict';
import { once } from 'node:events';
import { join } from 'node:path';
import express from 'express';
import { build } from 'vite';
import viteConfig from '../../_infrastructure/config/vitest.config.mjs';
import { readerApplication } from './readerApplication.mjs';
import { fitnessRouter, assignedLesson } from './guidedReaders.mjs';

const entry = 'tests/_fixtures/starter-library/offline-readers.html';
const creditSurfaces = {
  artwork: ['Credits', '.starter-art-credits'],
  books: ['Credits', '.paged-reader__credits'],
  fitness: ['Workout credits'],
  movies: ['Credits', '.video-player-credits details'],
  music: ['Credits', '.audio-player-credits details'],
  piano: ['Credits'],
  school: ['Lesson credits', '.school-learning-reader details'],
  'sheet-music': ['Score credits'],
  tv: ['Credits', '.video-player-credits details'],
};

export async function guardOfflineNetwork(context, origin, unexpectedRequests) {
  await context.route('**/*', route => {
    const url = new URL(route.request().url());
    if (url.origin === origin) return route.continue();
    unexpectedRequests.push(url.protocol);
    return route.abort();
  });
  const stationSocketOrigin = origin.replace(/^http/, 'ws');
  await context.routeWebSocket('**/*', socket => {
    const url = new URL(socket.url());
    if (url.origin !== stationSocketOrigin) unexpectedRequests.push(url.protocol);
    return socket.close();
  });
}

async function buildReaders(scratch) {
  const { root, resolve, plugins, css, esbuild, oxc } = viteConfig;
  const outDir = join(scratch, 'browser');
  // A synthetic installation has neither a pose sensor nor an assigned piano
  // video provider. Only the installed guided course should run here.
  const offlineInputs = {
    name: 'offline-hardware',
    enforce: 'pre',
    resolveId(id) {
      if (id === '@tensorflow-models/pose-detection' || id === './PianoVideoPlayer.jsx') return '\0offline:' + id;
    },
    load(id) {
      if (id === '\0offline:@tensorflow-models/pose-detection') {
        return 'export const SupportedModels = {}; export function createDetector() { throw new Error("No pose hardware"); }';
      }
      if (id === '\0offline:./PianoVideoPlayer.jsx') return 'export default function AssignedVideo() { throw new Error("No assigned video"); }';
    },
  };
  await build({
    configFile: false, root, resolve, plugins: [offlineInputs, ...plugins], logLevel: 'error', esbuild, oxc,
    css: { ...css, preprocessorOptions: { scss: { silenceDeprecations: ['import', 'global-builtin', 'color-functions'] } } },
    publicDir: false, cacheDir: join(scratch, 'vite-cache'),
    build: { outDir, minify: false, rollupOptions: { input: join(root, entry) } },
  });
  return outDir;
}

function application(environment, rows, distribution) {
  const { runtime } = environment;
  const app = express();
  app.use(express.json());
  app.get('/api/v1/piano/users', (_req, res) => res.json({ users: [{ id: 'player', name: 'Player' }] }));
  app.get('/api/v1/fitness', (_req, res) => res.json({ fitness: { users: {}, content: { nav_items: [] } } }));
  app.get('/api/v1/fitness/menu-music', (_req, res) => res.json({ tracks: [] }));
  app.use('/api/v1/fitness', fitnessRouter(environment));
  app.get('/installed/:category', async (req, res) => {
    const row = rows.find(candidate => candidate.category === req.params.category);
    const item = row && await runtime.installedLibrary.resolveItem(req.query.item ?? row.itemId);
    if (!item) return res.sendStatus(404);
    const lesson = row.category === 'school' ? await assignedLesson(environment) : undefined;
    res.set('Cache-Control', 'no-store').json({ category: row.category, itemId: item.id, lesson });
  });
  app.use(express.static(distribution));
  app.get(['/activity', '/piano/videos/intro-to-piano', '/fitness/module/fitness_instruction'],
    (_req, res) => res.sendFile(join(distribution, entry)));
  app.use(readerApplication(environment));
  return app;
}

export async function openInstalledBrowser({ browser, root, environment, rows, release, distribution }) {
  distribution ??= await buildReaders(root);
  const server = application(environment, rows, distribution).listen(0, '127.0.0.1');
  await once(server, 'listening');
  const origin = 'http://127.0.0.1:' + server.address().port;
  const errors = [], unexpectedRequests = [];
  let context;
  async function close() {
    try { await context?.close(); }
    finally {
      const closed = new Promise(resolve => server.close(resolve));
      server.closeAllConnections();
      await closed;
    }
  }
  try {
    context = await browser.newContext({ serviceWorkers: 'block', viewport: { width: 1280, height: 900 } });
    await guardOfflineNetwork(context, origin, unexpectedRequests);
    const paths = { fitness: '/fitness/module/fitness_instruction', piano: '/piano/videos/intro-to-piano' };
    async function pageFor(category, query = {}) {
      const page = await context.newPage();
      page.setDefaultTimeout(15000);
      page.on('pageerror', error => errors.push(category + ': ' + error.message.slice(0, 130)));
      page.on('response', res => {
        if (res.status() >= 500) errors.push(category + ': HTTP ' + res.status() + ' ' + new URL(res.url()).pathname);
      });
      if (category === 'fitness') await page.clock.install();
      const url = new URL(paths[category] ?? '/activity', origin);
      url.searchParams.set('activity', category);
      for (const [name, value] of Object.entries(query)) url.searchParams.set(name, value);
      await page.goto(url.href);
      return page;
    }
    async function verifyCredits(category, page, itemId = rows.find(row => row.category === category).itemId) {
      const [label, disclosure] = creditSurfaces[category];
      const surface = disclosure ? page.locator(disclosure) : page;
      if (disclosure) await surface.locator(':scope > summary').click();
      const region = surface.getByRole('region', { name: label, exact: true });
      await region.waitFor();
      const items = release.catalog.packs.filter(pack => pack.category === category).flatMap(pack => pack.items);
      const item = items.find(candidate => (candidate.alias ?? 'starter:' + candidate.id) === itemId);
      assert.ok(item?.assets.length, 'No reviewed credit expectations for ' + itemId);
      const assets = [...item.assets];
      if (category === 'music') {
        // Playback also displays this track's reviewed album cover.
        const album = items.find(candidate => candidate.alias === item.metadata.albumId);
        const cover = album?.assets.find(asset => asset.role === 'cover');
        assert.ok(cover, 'No reviewed album cover for ' + itemId);
        assets.push(cover);
      }
      // Files that share a work, author, source and licence share one entry; none may be missing.
      const entries = await region.locator('[data-asset-ids]').evaluateAll(nodes => nodes.map(node => node.dataset.assetIds.split(' ')));
      assert.deepEqual(entries.flat().sort(), assets.map(asset => asset.id).sort());
      const shown = await region.locator('[data-asset-ids]').evaluateAll(nodes => nodes.map(node => [...node.children].map(line => line.innerText)));
      for (const lines of [shown.map(([heading]) => heading), ...shown]) {
        assert.equal(new Set(lines).size, lines.length, 'A credit line is shown twice for ' + itemId);
      }
      assert.doesNotMatch(shown.flat().join('\n'), /^Edition |ffmpeg|pdftocairo|quality=/m);
      for (const asset of assets) {
        const credit = release.review.records.find(record => record.assetId === asset.id
          && record.editionId === asset.editionId && record.sha256 === asset.sha256);
        assert.ok(credit, 'Missing reviewed credit for ' + asset.id);
        const row = region.locator('[data-asset-ids~="' + asset.id + '"]');
        const text = [credit.attribution, credit.license, ...(credit.publicDomainBasis ? [credit.publicDomainBasis] : []),
          ...credit.previousChanges, ...(credit.modified ? [credit.changes] : [])];
        for (const value of text) await row.getByText(value, { exact: true }).waitFor();
        if (credit.sourceUri) assert.equal(await row.locator('a[href=' + JSON.stringify(credit.sourceUri) + ']').count(), 1);
        if (credit.licenseUrl) assert.equal(await row.locator('a[href=' + JSON.stringify(credit.licenseUrl) + ']').count(), 1);
      }
    }
    return { close, pageFor, verifyCredits, unexpectedRequests, errors, distribution };
  } catch (error) {
    await close();
    throw error;
  }
}
