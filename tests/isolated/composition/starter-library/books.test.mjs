import { createHash, generateKeyPairSync, sign } from 'node:crypto';
import { once } from 'node:events';
import { mkdir, mkdtemp, readdir, readFile, realpath, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { chromium } from '@playwright/test';
import { createServer as createViteServer } from 'vite';
import { expect, it } from 'vitest';
import request from 'supertest';
import { createStarterLibraryStation } from '#composition/starterLibrary.mjs';
import viteConfig from '../../../_infrastructure/config/vitest.config.mjs';
import { pictureBookFixture } from '../../../_fixtures/starter-library/picturePacks.mjs';
import { readRealPacks } from '../../../_fixtures/starter-library/realPacks.mjs';
import source from '../../../../__capabilities/starter-library/packs/first-activities/source.json';
import { buildActivityBook } from '../../../../tools/scripts/starter-library/first-activities.mjs';
import { fixture } from '../../../_fixtures/starter-library/catalogFixture.mjs';
import { readerApplication } from '../../../_lib/starter-library/readerApplication.mjs';
import { ManagedPackStore } from '../../../../__capabilities/starter-library/server/adapters/ManagedPackStore.mjs';
import { encodeCanonicalJson } from '../../../../__capabilities/starter-library/server/adapters/CatalogSignature.mjs';

const path = '/api/v1/play/starter/book/two-colors';
const listing = '/api/v1/starter-library/items?kind=book';
const owner = { authorize: () => true };

function bookCandidate({ invalidOrder = false, invalidJson = false, omitTranscript = false, version = '1' } = {}) {
  const { pack, files, records } = pictureBookFixture();
  const book = pack.items[0];
  pack.version = version;
  if (invalidOrder || invalidJson || omitTranscript) {
    const manifest = book.assets.find(asset => asset.role === 'manifest');
    const document = JSON.parse(files.get(manifest.path));
    if (invalidOrder) document.pages.reverse();
    if (omitTranscript) {
      const page = document.pages[1];
      const transcript = book.assets.find(asset => asset.id === page.transcriptionId);
      const image = book.assets.find(asset => asset.id === page.imageId);
      delete page.transcriptionId;
      image.children = image.children.filter(id => id !== transcript.id);
      book.assets = book.assets.filter(asset => asset !== transcript);
      records.splice(records.findIndex(record => record.assetId === transcript.id), 1);
      pack.bytes -= transcript.bytes;
    }
    const data = Buffer.from(invalidJson ? '{' : JSON.stringify(document));
    pack.bytes += data.length - manifest.bytes;
    manifest.bytes = data.length;
    manifest.sha256 = createHash('sha256').update(data).digest('hex');
    const record = records.find(record => record.assetId === manifest.id);
    record.sha256 = manifest.sha256;
    if (version !== '1') {
      manifest.id += '-' + version;
      manifest.editionId += '-' + version;
      record.assetId = manifest.id;
      record.editionId = manifest.editionId;
    }
    files.set(manifest.path, data);
  }
  const release = fixture.signFixture({
    value: { ...fixture.catalog, catalogVersion: Number(version) + 1, packs: [pack] },
    review: { ...fixture.completeReview, records },
  });
  return { pack, book, files, release };
}

async function station(root, options = {}) {
  const { pack, book, files, release } = options.candidate ?? bookCandidate(options);
  const key = generateKeyPairSync('ed25519');
  const [dataRoot, mediaRoot, policyRoot] = ['data', 'media', 'policy'].map(name => join(root, name));
  await Promise.all([dataRoot, mediaRoot, policyRoot].map(dir => mkdir(dir, { recursive: true, mode: 0o700 })));
  const personalRoot = options.personalRoot ?? dataRoot;
  const configService = {
    getDataDir: () => personalRoot, getMediaDir: () => mediaRoot, getDefaultHouseholdId: () => 'fixture',
    getPath: () => null, getHouseholdAppConfig: () => ({}),
  };
  const artifacts = new Map();
  const fetchArtifact = url => {
    const [, version, file] = new URL(url).pathname.split('/').slice(-3);
    const body = artifacts.get(version)?.get(file);
    if (!body) throw new Error('Fixture origin is offline');
    return new Response(body);
  };
  const runtime = createStarterLibraryStation({
    dataRoot, mediaRoot, release: release, publicKey: release.publicKey,
    reviewPublicKey: key.publicKey, policyRoot: policyRoot,
    artifactOrigin: 'https://example.invalid/artifacts/', artifactFetch: fetchArtifact,
    freeBytes: () => 2 ** 30,
  });
  await runtime.starterLibraryReady;
  async function withArtifacts(candidate, operation) {
    artifacts.set(candidate.pack.version, candidate.files);
    try {
      return await operation();
    } finally {
      artifacts.delete(candidate.pack.version);
    }
  }
  const baseline = { pack, files, release };
  const install = (candidate = baseline) => withArtifacts(candidate, () =>
    runtime.starterPacks.installPack(candidate.pack.id, candidate.pack.version, {
      ...owner, pinnedRelease: candidate.release,
    }));
  async function confirmOwnerReview() {
    const check = async () => ({ sub: 'fixture-owner', hid: 'fixture', roles: ['owner'] });
    const review = await runtime.packReview.previewPack(pack.id, pack.version, check);
    return withArtifacts(baseline, () => runtime.packReview.confirmPack(pack.id, pack.version, review.reviewId, check));
  }
  if (!options.skipInstall) expect(await install()).toMatchObject({ status: 'installed' });
  async function withdraw(asset) {
    const payload = {
      records: [], reviewedAt: '2026-12-12', sequence: 4, withdrawnAssetIds: [], withdrawnHashes: [asset.sha256],
    };
    const signature = sign(null, encodeCanonicalJson(payload), key.privateKey).toString('base64');
    expect(await runtime.reviewUpdates.importReviewBundle(encodeCanonicalJson({ ...payload, signature })))
      .toMatchObject({ accepted: true });
  }
  return { app: readerApplication({ runtime, configService, dataRoot: personalRoot, mediaRoot }),
    runtime, book, pack, files, release, install, confirmOwnerReview, withdraw, mediaRoot, dataRoot };

}

async function withStation(run, options) {
  const root = await mkdtemp(join(await realpath(tmpdir()), 'starter-books-'));
  try {
    await run(await station(root, options), root);
  } finally {
    await rm(root, { recursive: true, force: true });
  }
}

async function read(http, book) {
  const path = '/api/v1/play/' + book.alias.replace(':', '/');
  const { title, totalPages } = book.metadata;
  const play = (await http.get(path).expect(200)).body;
  expect(play).toMatchObject({ id: book.alias, format: 'readable_paged', totalPages, resumable: false });
  expect(play.manifestUrl).toMatch(/^\/api\/v1\/starter-library\/books\/[a-f0-9]{64}\//);
  const response = await http.get(play.manifestUrl).expect('Cache-Control', 'no-store').expect(200);
  expect(response.body).toMatchObject({ title, totalPages });
  return { play, manifest: response.body };
}

async function expectUnavailable(http, play, manifest) {
  expect((await http.get(listing).expect(200)).body.items).toEqual([]);
  await http.get('/api/v1/play/' + play.id.replace(':', '/')).expect(404);
  await http.get(play.manifestUrl).expect(404);
  await http.get(play.thumbnail).expect(404);
  for (const page of manifest.pages) await http.get(page.url).expect(404);
}

it('serves signed, ordered pages and independently credited text, then closes stale URLs', () =>
  withStation(async ({ app, runtime, book, files, withdraw }) => {
    const http = request(app);
    const { play, manifest } = await read(http, book);
    expect(await runtime.installedLibrary.readBookManifest(book.alias)).toEqual(manifest);
    expect(manifest.pages).toMatchObject([
      { index: 1, label: 'Page 1', description: 'Green and cream stripes.', transcript: 'Green' },
      { index: 2, label: 'Page 2', description: 'Purple and cream stripes.', transcript: 'Purple' },
    ]);
    expect(manifest.credits.map(credit => credit.assetId).sort()).toEqual(book.assets.map(asset => asset.id).sort());
    expect(play.thumbnail).toBe(manifest.pages[0].url);
    for (const page of manifest.pages) {
      expect(page.url).toMatch(/^\/api\/v1\/starter-library\/assets\/[a-z0-9-]+\/[a-f0-9]{64}$/);
      const response = await http.get(page.url).expect('Cache-Control', 'no-store').expect(200);
      expect(response.body).toEqual(files.get('page-' + page.index + '.png'));
    }
    await http.get(play.manifestUrl.replace(/[a-f0-9]{64}/, '0'.repeat(64))).expect(404);
    await withdraw(book.assets.find(asset => asset.id === 'swatch-text-2'));
    expect(await runtime.installedLibrary.readBookManifest(book.alias)).toBeNull();
    await expectUnavailable(http, play, manifest);
  })
);

it('rejects installation of a signed manifest whose page order is inconsistent', () =>
  withStation(async ({ app, runtime, book, pack, install }) => {
    const http = request(app);
    expect(await install()).toMatchObject({ status: 'failed', reason: 'invalid_book_manifest', activeVersion: null });
    expect(await runtime.starterPacks.packStatus(pack.id, owner)).toMatchObject({
      installedVersion: null, activeVersion: null,
      progress: { status: 'failed', reason: 'invalid_book_manifest' },
    });
    expect(await runtime.installedLibrary.readBookManifest(book.alias)).toBeNull();
    expect((await http.get(listing).expect(200)).body.items).toEqual([]);
    await http.get(path).expect(404);
  }, { invalidOrder: true, skipInstall: true })
);

it('reports unreadable JSON to the owner through the reviewed install flow', () =>
  withStation(async ({ app, confirmOwnerReview }) => {
    expect(await confirmOwnerReview()).toMatchObject({
      status: 'failed', reason: 'invalid_book_manifest', activeVersion: null,
    });
    await request(app).get(path).expect(404);
  }, { invalidJson: true, skipInstall: true })
);

it('refuses to confirm a malformed book cached by an earlier installer', () =>
  withStation(async ({ app, runtime, pack, book, files, release, dataRoot, mediaRoot }) => {
    const store = new ManagedPackStore({ dataRoot, mediaRoot });
    await store.transact(async (index, transaction) => {
      // Recreate an older installation that checked artifact digests alone.
      const stage = transaction.stage(release);
      for (const asset of book.assets) {
        await stage.writeAsset(pack, asset, new Response(files.get(asset.path)), () => {});
      }
      await stage.validate([pack]);
      stage.seal();
      const ref = {
        packId: pack.id, version: pack.version, requires: pack.requires, generation: stage.generation,
        manifest: createHash('sha256').update(encodeCanonicalJson(pack)).digest('hex'),
      };
      index.active.set(pack.id, ref);
      index.versions.set(pack.id + '@' + pack.version, ref);
      transaction.publish(index);
    });
    expect(await runtime.starterPacks.installPack(pack.id, pack.version, owner)).toMatchObject({
      status: 'failed', reason: 'invalid_book_manifest', activeVersion: null,
    });
    await request(app).get(path).expect(404);
  }, { invalidOrder: true, skipInstall: true })
);

it('preserves the active version and owner media when a signed update has malformed pages', () =>
  withStation(async ({ app, runtime, book, pack, install, mediaRoot }) => {
    const ownerMedia = join(mediaRoot, 'owner-illustration.txt');
    await writeFile(ownerMedia, 'Synthetic owner media');
    const http = request(app);
    const { play, manifest } = await read(http, book);

    expect(await install(bookCandidate({ invalidOrder: true, version: '2' }))).toMatchObject({
      status: 'failed', reason: 'invalid_book_manifest', activeVersion: '1',
    });
    expect(await runtime.starterPacks.packStatus(pack.id, owner)).toMatchObject({
      installedVersion: '1', activeVersion: '1',
      progress: { version: '2', status: 'failed', reason: 'invalid_book_manifest' },
    });
    expect(await readFile(ownerMedia, 'utf8')).toBe('Synthetic owner media');
    expect((await read(http, book)).manifest).toEqual(manifest);
    await http.get(play.manifestUrl).expect(200);
    for (const page of manifest.pages) await http.get(page.url).expect(200);
    expect(await runtime.starterPacks.installPack(pack.id, pack.version, owner))
      .toMatchObject({ status: 'already_installed', activeVersion: '1' });
  })
);

it('keeps the reviewed description on an illustration-only page', () =>
  withStation(async ({ app, book }) => {
    const { manifest } = await read(request(app), book);
    expect(manifest.pages[1]).toMatchObject({ index: 2, description: 'Purple and cream stripes.' });
    expect(manifest.pages[1]).not.toHaveProperty('transcript');
  }, { omitTranscript: true })
);

function bookBrowserEntry() {
  const component = '/__capabilities/playback/browser/player/components/SinglePlayer.jsx';
  return {
    name: 'synthetic-installed-book',
    resolveId(id) { if (id === 'virtual:installed-book') return '\0virtual:installed-book'; },
    load(id) {
      if (id !== '\0virtual:installed-book') return;
      return `
        import React, { useEffect, useState } from 'react';
        import { createRoot } from 'react-dom/client';
        import { SinglePlayer } from '${component}';

        function Screen() {
          const [books, setBooks] = useState([]);
          const [contentId, setContentId] = useState(null);
          useEffect(() => { fetch('${listing}').then(response => response.json()).then(result => setBooks(result.items)); }, []);
          if (contentId) return React.createElement(SinglePlayer, {
            contentId, wrapWithContainer: false, suppressLocalOverlay: true, clear: () => setContentId(null),
          });
          return books.map(book =>
            React.createElement('button', { key: book.id, onClick: () => setContentId(book.id) }, book.metadata.title));
        }
        createRoot(document.getElementById('app')).render(React.createElement(Screen));
      `;
    },
    configureServer(server) {
      server.middlewares.use('/fixture', (_req, res) => {
        res.setHeader('Content-Type', 'text/html');
        res.end('<!doctype html><html lang="en"><title>Installed book fixture</title><body style="margin:0"><div id="app" style="height:100vh"></div><script type="module" src="/@id/virtual:installed-book"></script></html>');
      });
    },
  };
}

async function inBrowser({ app, book }, root, run) {
  const server = app.listen(0, '127.0.0.1');
  let vite, browser;
  try {
    await once(server, 'listening');
    const origin = 'http://127.0.0.1:' + server.address().port;
    const http = request(server);
    const { play, manifest } = await read(http, book);
    const { plugins, resolve, esbuild, oxc } = viteConfig;
    vite = await createViteServer({
      configFile: false, root: process.cwd(), cacheDir: join(root, 'vite-cache'),
      plugins: [...plugins, bookBrowserEntry()], resolve, esbuild, oxc,
      optimizeDeps: { noDiscovery: true, include: [
        'react', 'react/jsx-runtime', 'react/jsx-dev-runtime', 'react-dom', 'react-dom/client',
        'prop-types', 'dash-video-element', 'hls.js', 'scripture-guide',
      ] },
      server: { host: '127.0.0.1', port: 0, proxy: { '/api': origin } },
    });
    await vite.listen();
    const browserOrigin = 'http://127.0.0.1:' + vite.httpServer.address().port;
    browser = await chromium.launch({ args: ['--disable-background-networking', '--disable-component-update', '--disable-sync'] });
    const context = await browser.newContext({ serviceWorkers: 'block' });
    const external = [], requests = [];
    await context.route('**/*', route => {
      const url = new URL(route.request().url());
      if (url.origin !== browserOrigin) {
        external.push(url.origin);
        return route.abort();
      }
      if (url.pathname.startsWith('/api/')) requests.push(url.pathname);
      return route.continue();
    });
    const page = await context.newPage();
    await page.goto(browserOrigin + '/fixture');
    await run({ page, http, play, manifest, requests });
    expect(external).toEqual([]);
  } finally {
    await browser?.close();
    await vite?.close();
    await new Promise(resolve => server.close(resolve));
  }
}

it('opens through the native player offline and closes the open book after disable and withdrawal', () =>
  withStation((station, root) =>
    inBrowser(station, root, async ({ page, http, play, manifest, requests }) => {
      const { runtime, book, pack, withdraw } = station;
      await page.getByRole('button', { name: 'Two colors' }).click();
      const first = page.getByRole('img', { name: 'Green and cream stripes.' });
      await first.waitFor({ timeout: 30000 });
      await expect.poll(() => first.evaluate(image => image.naturalWidth)).toBe(16);
      expect(await page.getByRole('button', { name: 'Previous page' }).isDisabled()).toBe(true);
      const evidence = process.env.SL12_EVIDENCE_DIR;
      if (evidence) await page.screenshot({ path: join(evidence, 'book-first-page.png') });

      const next = page.getByRole('button', { name: 'Next page' });
      const previous = page.getByRole('button', { name: 'Previous page' });
      await next.focus();
      await page.keyboard.press('ArrowRight');
      const second = page.getByRole('img', { name: 'Purple and cream stripes.' });
      await second.waitFor();
      await expect.poll(() => second.evaluate(image => image.naturalWidth)).toBe(16);
      expect(await next.isDisabled()).toBe(true);
      expect(await previous.evaluate(control => control === document.activeElement)).toBe(true);
      await page.keyboard.press('ArrowLeft');
      await first.waitFor();
      expect(await previous.isDisabled()).toBe(true);
      expect(await next.evaluate(control => control === document.activeElement)).toBe(true);
      await page.keyboard.press('Enter');
      await second.waitFor();
      expect(await previous.evaluate(control => control === document.activeElement)).toBe(true);
      expect(await page.getByText('Purple', { exact: true }).isVisible()).toBe(true);
      await page.getByText('Credits', { exact: true }).click();
      await page.getByText('Synthetic Media Workshop, swatch-text-2-v1').waitFor();
      expect(requests).toEqual(expect.arrayContaining([
        '/api/v1/play/' + book.alias, play.manifestUrl, ...manifest.pages.map(page => page.url),
      ]));
      if (evidence) await page.screenshot({ path: join(evidence, 'book-last-page-and-credits.png') });

      expect(await runtime.starterPacks.disablePack(pack.id, owner)).toMatchObject({ disabled: true });
      await page.getByText('Page unavailable', { exact: true }).waitFor({ timeout: 12000 });
      expect(await second.count()).toBe(0);
      expect(await page.getByText('Purple', { exact: true }).count()).toBe(0);
      expect(await page.getByText('Credits', { exact: true }).count()).toBe(0);
      await expectUnavailable(http, play, manifest);
      if (evidence) await page.screenshot({ path: join(evidence, 'book-disabled.png') });

      expect(await runtime.starterPacks.installPack(pack.id, pack.version, owner)).toMatchObject({ status: 'installed' });
      await page.reload();
      await page.getByRole('button', { name: 'Two colors' }).click();
      await first.waitFor();
      await withdraw(book.assets.find(asset => asset.id === 'swatch-2'));
      await page.getByText('Page unavailable', { exact: true }).waitFor({ timeout: 12000 });
      expect(await first.count()).toBe(0);
      await expectUnavailable(http, play, manifest);
      if (evidence) await page.screenshot({ path: join(evidence, 'book-withdrawn.png') });
    })), 90000
);

async function snapshotTree(root) {
  const entries = await readdir(root, { recursive: true, withFileTypes: true });
  return Promise.all(entries.filter(entry => entry.isFile()).map(entry => join(entry.parentPath, entry.name))
    .sort().map(async file => [file, await readFile(file, 'utf8')]));
}

it('reads all four activities offline and closes old URLs without touching household records', async () => {
  const root = await mkdtemp(join(await realpath(tmpdir()), 'starter-activities-'));
  try {
    const outputRoot = join(root, 'media/img/proposal');
    await mkdir(outputRoot, { recursive: true });
    const { manifest: graph } = await buildActivityBook(source, {
      outputRoot, fontPath: '__backend/assets/fonts/atkinson-hyperlegible/AtkinsonHyperlegible-Regular.ttf',
    });
    const [{ pack, files, records }] = await readRealPacks(outputRoot, ['first-activities']);
    const [book] = pack.items;
    expect(book.alias).toBe('starter:book/first-activities');
    const release = fixture.signFixture({
      value: { ...fixture.catalog, packs: [pack] }, review: { ...fixture.completeReview, records },
    });
    const personalRoot = join(root, 'personal');
    const target = await station(root, { candidate: { pack, book, files, release }, personalRoot, skipInstall: true });
    await mkdir(personalRoot, { recursive: true });
    for (const name of ['chores', 'ledger', 'journal', 'progress']) {
      await writeFile(join(personalRoot, name + '.json'), '[]');
    }
    const before = await snapshotTree(personalRoot);
    expect(await target.install()).toMatchObject({ status: 'installed' });
    await inBrowser(target, root, async ({ page, http, play, manifest }) => {
      expect(manifest.credits.map(c => c.assetId).sort()).toEqual(book.assets.map(a => a.id).sort());
      await page.getByRole('button', { name: graph.title }).click();
      for (const [i, { title, text, description }] of source.entries()) {
        const entry = manifest.pages[i];
        expect(entry).toMatchObject({ index: i + 1, description, transcript: title + '\n\n' + text });
        const response = await http.get(entry.url).expect(200);
        expect(response.body.equals(files.get(book.assets.find(a => a.id === graph.pages[i].imageId).path))).toBe(true);
        if (i) await page.getByRole('button', { name: 'Next page' }).click();
        const picture = page.getByRole('img', { name: description });
        await picture.waitFor();
        await expect.poll(() => picture.evaluate(img => img.naturalWidth)).toBe(1200);
        for (const width of [375, 1280]) {
          await page.setViewportSize({ width, height: 850 });
          expect(await page.evaluate(() => document.documentElement.scrollWidth)).toBe(width);
          const evidence = process.env.SL12_EVIDENCE_DIR;
          if (evidence) await page.screenshot({ path: join(evidence, 'activities-' + width + '-' + i + '.png') });
        }
      }
      expect(await snapshotTree(personalRoot)).toEqual(before);
      expect(await target.runtime.starterPacks.disablePack(pack.id, owner)).toMatchObject({ disabled: true });
      await expectUnavailable(http, play, manifest);
      expect(await target.install()).toMatchObject({ status: 'installed' });
      await http.get(manifest.pages[1].url).expect(200);
      await target.withdraw(book.assets.find(a => a.id === graph.pages[1].descriptionId));
      await expectUnavailable(http, play, manifest);
    });
    expect(await snapshotTree(personalRoot)).toEqual(before);
  } finally {
    await rm(root, { recursive: true, force: true });
  }
}, 90000);
