import { createHash } from 'node:crypto';
import { mkdir, mkdtemp, readdir, readFile, realpath, rm, writeFile } from 'node:fs/promises';
import { createReadStream } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import express from 'express';
import { afterEach, beforeEach, expect, it } from 'vitest';
import { encodeCanonicalJson } from '../../../../__capabilities/starter-library/server/adapters/CatalogSignature.mjs';
import { indexStarterCatalog } from '../../../../__capabilities/starter-library/server/domain/StarterCatalog.mjs';
import { publishToLocalOrigin } from '../../../../tools/scripts/starter-library/build-release.mjs';
import { rightsNotes } from '../../../../tools/scripts/starter-library/staging-set.mjs';
import { createOfflineLibrary } from '../../../_fixtures/starter-library/offlineCatalog.mjs';
import { realFilesFolder } from '../../../_fixtures/starter-library/realPacks.mjs';
import request from '../../../_lib/memory-http/request.mjs';
import { createOfflineStation } from '../../../_lib/starter-library/offlineOrigin.mjs';
import { verifyInstalledLibrary } from '../../../_lib/starter-library/installMatrix.mjs';

const activities = ['artwork', 'books', 'fitness', 'movies', 'music', 'piano', 'school', 'sheet-music', 'tv'];
const sha256 = value => createHash('sha256').update(value).digest('hex');
let root;
let origin;

beforeEach(async () => {
  root = await mkdtemp(join(await realpath(tmpdir()), 'station-offline-readers-'));
  origin = join(root, 'origin');
  await mkdir(origin, { mode: 0o700 });
});
afterEach(async () => { if (root) await rm(root, { recursive: true, force: true }); });

it('stages exactly the nine synthetic activities under a single reproducible catalog digest', async () => {
  const { release, trustRoot } = await createOfflineLibrary(origin);
  const second = await createOfflineLibrary(origin);
  expect(second.trustRoot.catalogPublicKey.equals(trustRoot.catalogPublicKey)).toBe(false);
  expect(second.release.manifestDigest).toBe(release.manifestDigest);
  expect(release.catalog.packs.map(pack => pack.category).sort()).toEqual(activities);
  const payloads = release.catalog.packs.flatMap(pack => pack.items.flatMap(item =>
    item.assets.map(asset => [pack.id, pack.version, asset])));
  expect(release.review.records).toHaveLength(payloads.length);
  for (const [id, version, asset] of payloads) {
    const key = ['artifacts', id, version, asset.path].join('/');
    expect(sha256(release.files.get(key)), key).toBe(asset.sha256);
    expect(release.review.records).toContainEqual(expect.objectContaining({
      assetId: asset.id, sha256: asset.sha256, editionId: asset.editionId,
    }));
  }
  expect(await publishToLocalOrigin(origin, release, { trustRoot })).toMatchObject({ status: 'promoted' });
});

it('keeps the origin quiet until selection and restarts after its files are detached', async () => {
  const { release, trustRoot } = await createOfflineLibrary(origin);
  const station = await createOfflineStation({ root, origin, trustRoot });
  const { runtime } = await station.stage(release);
  const { id, version } = release.catalog.packs.find(pack => pack.category === 'movies');
  const approve = { authorize: () => true };
  expect(await runtime.starterPacks.installPack(id, version, { authorize: () => false }))
    .toMatchObject({ reason: 'authority_required' });
  await runtime.starterPacks.planPack(id, version, approve);
  expect(station.downloads).toEqual([]);
  expect(await runtime.starterPacks.installPack(id, version, approve)).toMatchObject({ status: 'installed' });
  expect(station.downloads.slice().sort()).toEqual([
    'artifacts/films/1/caption.vtt', 'artifacts/films/1/poster.png', 'artifacts/films/1/video.mp4',
  ]);
  const { runtime: after } = await station.detachAndRestart();
  const movie = await after.installedLibrary.resolveItem('starter:film/first-short');
  expect(movie?.kind).toBe('movie');
  expect(movie.credits).toHaveLength(3);
  expect(await after.installedLibrary.resolveItem('intro-to-piano')).toBeFalsy();
  expect(station.unexpectedRequests).toEqual([]);
}, 30_000);

it('can encode the proposed reader metadata without signing any pending editions', async () => {
  const rootUrl = new URL('../../../../__capabilities/starter-library/packs/', import.meta.url);
  const packs = [];
  for (const entry of await readdir(rootUrl, { withFileTypes: true })) {
    if (!entry.isDirectory()) continue;
    const bytes = await readFile(new URL(entry.name + '/pack.json', rootUrl));
    if (entry.name === 'books') {
      const pack = JSON.parse(bytes);
      const { reviewCandidate, items } = pack;
      expect(reviewCandidate.territories).toEqual(['WORLDWIDE']);
      expect(reviewCandidate.sourceSha256).toMatch(/^[0-9a-f]{64}$/);
      expect(reviewCandidate.evidence.length).toBeGreaterThan(0);
      for (const asset of items[0].assets) {
        // Our own words carry the owner's grant. The printed book is public domain and needs none.
        const { projectAuthored, grantEvidence, releaseLicense, publicDomainBasis } = rightsNotes(pack, asset);
        expect(releaseLicense).toBe(projectAuthored ? 'CC-BY-4.0' : 'PUBLIC-DOMAIN');
        expect(Boolean(projectAuthored ? grantEvidence : publicDomainBasis)).toBe(true);
        expect(rightsNotes(pack, asset).reviewStatus).toMatch(/^pending-/);
      }
    }
    const proposal = JSON.parse(bytes, (key, value) => key === 'reviewCandidate' ? undefined : value);
    expect(proposal.releaseStatus, entry.name).toBe('pending-rights');
    delete proposal.releaseStatus;
    packs.push(proposal);
  }
  // The proposed packs also hold photo albums; the synthetic release above has nine categories.
  expect([...new Set(packs.map(pack => pack.category))].sort()).toEqual([...activities, 'photos'].sort());
  const book = packs.find(pack => pack.category === 'books').items[0];
  expect(book.assets.filter(asset => ['cover', 'page'].includes(asset.role))).toHaveLength(book.metadata.totalPages);
  expect(book.assets.filter(asset => asset.role === 'description')).toHaveLength(book.metadata.totalPages);
  const shape = { schemaVersion: 1, catalogVersion: 1, reviewSequence: 1, reviewSha256: '0'.repeat(64), packs };
  expect(indexStarterCatalog(shape).assets.size).toBeGreaterThan(0);
  expect(JSON.parse(encodeCanonicalJson(shape))).toEqual(shape);
});

it('keeps personal files and progress through update, withdrawal, stale catalog restart and disable', async () => {
  const catalog = await createOfflineLibrary(origin, { realFiles: realFilesFolder });
  const { expected } = catalog;
  const station = await createOfflineStation({ root, origin, trustRoot: catalog.trustRoot, expected });
  const result = await verifyInstalledLibrary(catalog, station);
  expect(result.manifestDigest).toBe(catalog.release.manifestDigest);
  expect(result.readers.map(row => row.category).sort()).toEqual(activities);
  expect(result.readers.every(row => row.passed && row.credits.length > 0)).toBe(true);
  expect(new Set(result.readers.map(row => row.itemId)).size).toBe(result.readers.length);
  for (const row of result.readers) {
    const pack = catalog.release.catalog.packs.find(pack => pack.category === row.category);
    const item = pack.items.find(item => (item.alias ?? 'starter:' + item.id) === row.itemId);
    for (const asset of item.assets) {
      expect(row.credits).toContainEqual({
        assetId: asset.id, editionId: asset.editionId, sha256: asset.sha256,
      });
    }
  }
  expect(result.personalFileDigests.before).toEqual(result.personalFileDigests.after);
  expect(result.progressCounts).toEqual({ before: 1, after: 1 });
  expect(result.withdrawnUrlStatus).toBe(404);
  expect(result.withdrawnEpisode).toEqual({ play: 404, current: 404, oldPin: 404, nextEpisode: 200 });
  const closedBook = { play: 404, manifest: 404, cover: 404, pages: expected.book.pages.map(() => 404) };
  expect(result.withdrawnBook).toEqual({ current: closedBook, oldPin: closedBook });
  expect(result.withdrawnArtwork).toEqual({ current: 404, oldPin: 404, secondWork: 200 });
  expect(result.unexpectedNetworkRequests).toBe(0);
  expect(result.startupRequests).toBe(0);
  expect(result.verifiedDownloads).toBeGreaterThan(0);
  expect(result.staleReview).toEqual({ accepted: false, sequence: 3, reason: 'stale_sequence' });
  expect(result.afterUpdate.map(row => row.itemId)).toEqual(result.readers.map(row => row.itemId));
  expect(result.updateManifestDigest).not.toEqual(result.manifestDigest);
  expect(result.updateManifestDigest).toMatch(/^[a-f0-9]{64}$/);
  expect(result.heldTitleVisible).toBe(false);
  expect(result.heldProposal).toEqual({
    itemId: 'starter:tv/s01/e03', eligibleItemId: 'starter:tv/s01/e02', releaseDenial: 'missing_review',
    search: false, catalog: false, eligibleSearch: true, eligibleCatalog: true,
  });
  if (process.env.STARTER_LIBRARY_EVIDENCE_DIRECTORY) {
    const path = join(process.env.STARTER_LIBRARY_EVIDENCE_DIRECTORY, 'offline-activities.json');
    await writeFile(path, JSON.stringify(result, null, 2) + '\n', { flag: 'wx', mode: 0o600 });
  }
}, realFilesFolder ? 600_000 : 90_000);

it('reads a file larger than one stream buffer through the in-memory station', async () => {
  const file = join(root, 'large.jpg');
  const bytes = Buffer.alloc(3_000_000, 7);
  await writeFile(file, bytes);
  const app = express().get('/large.jpg', (_req, res) => createReadStream(file).pipe(res.type('image/jpeg')));
  const { body } = await request(app).get('/large.jpg').expect(200);
  expect(sha256(body)).toBe(sha256(bytes));
}, 10_000);
