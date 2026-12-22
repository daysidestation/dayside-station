import { createHash, generateKeyPairSync, sign } from 'node:crypto';
import { once } from 'node:events';
import { existsSync, mkdirSync, mkdtempSync, readFileSync, realpathSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import express from 'express';
import request from 'supertest';
import { afterEach, beforeEach, expect, it } from 'vitest';
import { createStarterLibraryStation } from '#composition/starterLibrary.mjs';
import { createFitnessApiRouter } from '../../../../__app_modules/wellness/fitness/server/composition/fitnessApi.mjs';
import { YamlWorkoutRepository } from '../../../../__app_modules/wellness/fitness/server/adapters/YamlWorkoutRepository.mjs';
import { fixture } from '../../../_fixtures/starter-library/catalogFixture.mjs';
import { guidedCues as cues, guidedRideId as workoutId, makeGuidedRelease as makeRelease } from '../../../_fixtures/starter-library/guidedPacks.mjs';
import { indexStarterCatalog } from '../../../../__capabilities/starter-library/server/domain/StarterCatalog.mjs';
import { encodeCanonicalJson } from '../../../../__capabilities/starter-library/server/adapters/CatalogSignature.mjs';
import { ManagedPackStore } from '../../../../__capabilities/starter-library/server/adapters/ManagedPackStore.mjs';

const authorize = () => true;
const logger = { debug() {}, info() {}, warn() {}, error() {}, child() { return this; } };
let scratch, dataRoot, mediaRoot, policyRoot, server;

beforeEach(() => {
  scratch = mkdtempSync(join(realpathSync(tmpdir()), 'starter-first-packs-'));
  dataRoot = join(scratch, 'data');
  mediaRoot = join(scratch, 'media');
  policyRoot = join(scratch, 'policy');
  for (const directory of [dataRoot, mediaRoot, policyRoot]) mkdirSync(directory, { mode: 0o700 });
});

afterEach(async () => {
  if (server) await new Promise((resolve, reject) => server.close(error => error ? reject(error) : resolve()));
  server = undefined;
  rmSync(scratch, { recursive: true, force: true });
});

async function openStation({ release, reviewKey, useCatalog = true, onArtifact } = {}) {
  if (server) await new Promise((resolve, reject) => server.close(error => error ? reject(error) : resolve()));
  const artifactReads = [];
  const configService = {
    getMediaDir: () => mediaRoot, getDataDir: () => dataRoot, getPath: () => null,
    getHouseholdPath: (name, household = 'fixture') => join(dataRoot, household ?? 'fixture', name),
    getDefaultHouseholdId: () => 'fixture',
    getHouseholdAppConfig: () => ({}), getAppConfig: () => ({}),
  };
  const runtime = createStarterLibraryStation({
    dataRoot, mediaRoot, policyRoot,
    release: useCatalog ? release.signed : undefined,
    publicKey: release.signed.publicKey, reviewPublicKey: reviewKey?.publicKey,
    artifactOrigin: 'https://example.invalid/starter/',
    artifactFetch: async url => {
      const name = new URL(url).pathname.split('/').at(-1);
      artifactReads.push(name);
      const file = release?.files.get(name);
      await onArtifact?.(name);
      if (!file) throw new Error('Unknown fixture artifact');
      return new Response(file);
    },
    freeBytes: () => 1024 ** 3,
    readerVersions: { fitness: ['1'], piano: ['1'] },
  });
  await runtime.starterLibraryReady;
  const repository = new YamlWorkoutRepository({ configService, logger });
  const app = express()
    .use(express.json())
    .use('/api/v1/fitness', createFitnessApiRouter({
      configService, logger, fitnessConfig: {}, userService: { getProfile() { return null; } },
      createSchoolLearnerDirectory: () => null,
      fitnessServices: {
        sessionService: { getSessionById() {}, listSessions() { return []; } },
        sessionStore: {}, sessionGroupingService: {},
      },
      workoutRepository: repository, exerciseLibrary: { getExercise() { return null; } },
      installedLibrary: runtime.installedLibrary,
    }))
    .use('/api/v1/starter-library', runtime.starterLibraryRouter);
  server = app.listen(0, '127.0.0.1');
  await once(server, 'listening');
  return { runtime, http: request(server), repository, artifactReads };
}

it('keeps the timed ride behind the installed gate', async () => {
  const { runtime, http, repository } = await openStation({ release: makeRelease() });
  const runWorkout = id => http.get('/api/v1/fitness/workouts/' + id + '/run');
  const authorize = () => true;
  await runWorkout(workoutId).expect(404);
  expect(await runtime.starterPacks.installPack('fitness-foundations', '1', { authorize })).toMatchObject({ status: 'installed' });
  const installed = await runWorkout(workoutId);
  expect(installed.status).toBe(200);
  expect(installed.body.steps.filter(step => step.kind === 'work').map(step => step.seconds)).toEqual([120, 300, 120]);
  expect(installed.body.exercises['fixture-start']).toMatchObject({ name: 'Fixture warm-up', instruction: cues.cues[0].instruction });
  expect(installed.body.workout.credits[0].creator).toBe('Synthetic Media Workshop');
  const shelf = await http.get('/api/v1/fitness/workouts').expect(200);
  expect(shelf.body.workouts).toEqual([expect.objectContaining({ id: workoutId, setCount: 3, starter: true })]);
  expect(repository.list('fixture')).toEqual([]);
  repository.save({ id: 'personal-fixture', title: 'Personal fixture', groups: [] }, 'fixture');
  await runtime.installedLibrary.disablePack('fitness-foundations', { authorize });
  await runWorkout(workoutId).expect(404);
  await http.get('/api/v1/fitness/workouts/' + workoutId).expect(404);
  expect((await http.get('/api/v1/fitness/workouts')).body.workouts)
    .toEqual([expect.objectContaining({ id: 'personal-fixture' })]);
});

it('opens installed Piano and never falls back after a nested withdrawal', async () => {
  const release = makeRelease();
  const reviewKey = generateKeyPairSync('ed25519');
  const { runtime, http } = await openStation({ release, reviewKey });
  const path = '/api/v1/starter-library/items/intro-to-piano';
  const authorize = () => true;
  expect(await runtime.starterPacks.installPack('piano-intro', '1', { authorize })).toMatchObject({ status: 'installed' });
  const item = (await http.get(path).expect(200)).body;
  expect(item.assets).toHaveLength(6);
  const oldLesson = item.assets.find(asset => asset.role === 'lesson').url;
  await http.get(oldLesson).expect(200);

  const payload = {
    sequence: 4, reviewedAt: '2026-12-11', records: [],
    withdrawnAssetIds: ['piano-intro-exercises-v1'], withdrawnHashes: [],
  };
  const signature = sign(null, encodeCanonicalJson(payload), reviewKey.privateKey).toString('base64');
  expect(await runtime.reviewUpdates.importReviewBundle(encodeCanonicalJson({ ...payload, signature })))
    .toMatchObject({ accepted: true });
  const reopened = await openStation({ release, reviewKey, useCatalog: false });
  await reopened.http.get(path).expect(404);
  await reopened.http.get(oldLesson).expect(404);
});

it('keeps the hashed candidate manifests ineligible while the grants are pending', () => {
  for (const [packId, assets] of [['fitness-foundations', 2], ['piano-intro', 6]]) {
    const directory = new URL('../../../../__capabilities/starter-library/packs/' + packId + '/', import.meta.url);
    const pack = JSON.parse(readFileSync(new URL('pack.json', directory)));
    expect(pack.releaseStatus).toBe('pending-rights');
    expect(pack.items[0].assets).toHaveLength(assets);
    for (const asset of pack.items[0].assets) {
      const bytes = readFileSync(new URL(asset.path, directory));
      expect(bytes.length).toBe(asset.bytes);
      expect(createHash('sha256').update(bytes).digest('hex')).toBe(asset.sha256);
    }
    expect(() => indexStarterCatalog({ ...fixture.catalog, reviewSha256: '0'.repeat(64), packs: [pack] }))
      .toThrow(/rights are pending/);
  }
});

async function expectUnavailableBeforeDownload(runtime, packId, artifactReads, reason) {
  const failed = { status: 'failed', reason, activeVersion: null };
  expect(await runtime.starterPacks.planPack(packId, '1', { authorize })).toMatchObject(failed);
  expect(await runtime.starterPacks.installPack(packId, '1', { authorize })).toMatchObject(failed);
  expect(artifactReads).toEqual([]);
  expect(await runtime.starterPacks.packStatus(packId, { authorize }))
    .toMatchObject({ installedVersion: null, activeVersion: null });
}

it('refuses to plan or download a signed ride whose cue sheet is outside its workout parent', async () => {
  const release = makeRelease({ disconnectedFitness: true });
  const { runtime, http, artifactReads } = await openStation({ release });
  await expectUnavailableBeforeDownload(runtime, 'fitness-foundations', artifactReads, 'pack_unavailable');
  expect(runtime.starterLibrary.readCatalog().packs.map(pack => pack.id)).toEqual(['piano-intro']);
  await http.get('/api/v1/fitness/workouts/' + workoutId + '/run').expect(404);
  await http.get('/api/v1/starter-library/items/' + workoutId).expect(404);
  const cue = release.packs[0].items[0].assets.find(asset => asset.role === 'cues');
  await http.get('/api/v1/starter-library/assets/' + cue.id + '/' + cue.sha256).expect(404);
});

it.each([
  ['disconnected documents', { disconnectedPiano: true }],
  ['no source credit', { omitSource: true }],
  ['a different source edition', { wrongSourceEdition: true }],
])('holds the signed Piano edition with %s before installation and across native URLs', async (_label, options) => {
  const release = makeRelease(options);
  const { runtime, http, artifactReads } = await openStation({ release });
  await expectUnavailableBeforeDownload(runtime, 'piano-intro', artifactReads, 'pack_unavailable');
  await http.get('/api/v1/starter-library/items/intro-to-piano').expect(404);
  const [lesson] = release.packs[1].items[0].assets;
  await http.get('/api/v1/starter-library/assets/' + lesson.id + '/' + lesson.sha256).expect(404);
});

async function withdrawLegacyPiano(runtime, reviewKey) {
  const payload = {
    sequence: 4, reviewedAt: '2026-12-11', records: [], withdrawnAssetIds: ['intro-to-piano'], withdrawnHashes: [],
  };
  const signature = sign(null, encodeCanonicalJson(payload), reviewKey.privateKey).toString('base64');
  expect(await runtime.reviewUpdates.importReviewBundle(encodeCanonicalJson({ ...payload, signature })))
    .toMatchObject({ accepted: true });
}

it('refuses the first Piano plan and download after a known withdrawal of the original course ID', async () => {
  const reviewKey = generateKeyPairSync('ed25519');
  const { runtime, http, artifactReads } = await openStation({ release: makeRelease(), reviewKey });
  await withdrawLegacyPiano(runtime, reviewKey);
  await expectUnavailableBeforeDownload(runtime, 'piano-intro', artifactReads, 'withdrawn');
  expect(runtime.starterLibrary.readCatalog().packs.map(pack => pack.id)).toEqual(['fitness-foundations']);
  await http.get('/api/v1/starter-library/items/intro-to-piano').expect(404);
});

it('closes an installed Piano edition and refuses repeat install, reactivation, and rollback after its original ID withdrawal', async () => {
  const reviewKey = generateKeyPairSync('ed25519');
  const { runtime, http, artifactReads } = await openStation({ release: makeRelease(), reviewKey });
  expect(await runtime.starterPacks.installPack('piano-intro', '1', { authorize })).toMatchObject({ status: 'installed' });
  expect(await runtime.starterPacks.installPack('piano-intro', '2', { authorize, pinnedRelease: makeRelease({ version: '2' }).signed }))
    .toMatchObject({ status: 'installed', activeVersion: '2' });
  const item = (await http.get('/api/v1/starter-library/items/intro-to-piano').expect(200)).body;
  expect(item.assets).toHaveLength(6);
  expect(item.credits.map(row => row.assetId).sort()).toEqual(item.assets.map(asset => asset.id).sort());
  expect(artifactReads).toHaveLength(12);

  await withdrawLegacyPiano(runtime, reviewKey);
  await http.get('/api/v1/starter-library/items/starter:intro-to-piano').expect(404);
  for (const asset of item.assets) await http.get(asset.url).expect(404);
  const failed = { status: 'failed', reason: 'withdrawn', activeVersion: null };
  const versionTwo = makeRelease({ version: '2' }).signed;
  expect(await runtime.starterPacks.planPack('piano-intro', '2', { authorize, pinnedRelease: versionTwo })).toMatchObject(failed);
  expect(await runtime.starterPacks.installPack('piano-intro', '2', { authorize, pinnedRelease: versionTwo })).toMatchObject(failed);
  expect(await runtime.starterPacks.rollbackPack('piano-intro', { authorize })).toMatchObject({ ...failed, version: '1' });
  expect(await runtime.starterPacks.packStatus('piano-intro', { authorize }))
    .toMatchObject({ installedVersion: '2', activeVersion: null, disabled: false });
  await runtime.starterPacks.disablePack('piano-intro', { authorize });
  expect(await runtime.starterPacks.installPack('piano-intro', '2', { authorize, pinnedRelease: versionTwo })).toMatchObject(failed);
  expect(await runtime.starterPacks.packStatus('piano-intro', { authorize }))
    .toMatchObject({ installedVersion: '2', activeVersion: null, disabled: true });
  expect(artifactReads).toHaveLength(12);
});

it('never publishes a staged Piano edition withdrawn by its original ID during the last download', async () => {
  const release = makeRelease();
  const reviewKey = generateKeyPairSync('ed25519');
  const finalArtifact = release.packs[1].items[0].assets.at(-1).path;
  const { runtime, http, artifactReads } = await openStation({ release, reviewKey, onArtifact: async name => {
    if (name === finalArtifact) await withdrawLegacyPiano(runtime, reviewKey);
  } });
  expect(await runtime.starterPacks.installPack('piano-intro', '1', { authorize }))
    .toMatchObject({ status: 'failed', activeVersion: null, reason: 'withdrawn' });
  expect(artifactReads).toHaveLength(6);
  expect(existsSync(join(dataRoot, 'system', 'starter-library', 'installed.json'))).toBe(false);
  expect(await runtime.starterPacks.packStatus('piano-intro', { authorize }))
    .toMatchObject({ activeVersion: null, installedVersion: null });
  await http.get('/api/v1/starter-library/items/intro-to-piano').expect(404);
});

it('reports a retained R1 guide as inactive in recovery plans and failures while keeping its physical pointer', async () => {
  const held = makeRelease({ disconnectedFitness: true });
  await openStation({ release: held });
  const [pack] = held.packs;
  const store = new ManagedPackStore({ dataRoot, mediaRoot });
  // Reproduce the retained generation R1 could publish with a valid signature and file hashes.
  await store.transact(async (index, transaction) => {
    const stage = transaction.stage(held.signed);
    for (const asset of pack.items[0].assets) {
      await stage.writeAsset(pack, asset, new Response(held.files.get(asset.path)), () => {});
    }
    await stage.validate([pack]);
    stage.seal();
    const ref = {
      packId: pack.id, version: pack.version, requires: pack.requires, generation: stage.generation,
      manifest: createHash('sha256').update(encodeCanonicalJson(pack)).digest('hex'),
    };
    index.versions.set(pack.id + '@' + pack.version, ref);
    index.active.set(pack.id, ref);
    transaction.publish(index);
  });

  const v2 = makeRelease({ version: '2' });
  const replacementV1 = makeRelease().signed;
  const { runtime, http, artifactReads } = await openStation({ release: v2 });
  await http.get('/api/v1/fitness/workouts/' + workoutId + '/run').expect(404);
  const confirmed = store.readIndex();
  const review = await runtime.packReview.previewPack(pack.id, '2', authorize);
  expect(review).toMatchObject({ activeVersion: null, packs: [{ packId: pack.id, installed: false }] });
  expect((await runtime.packReview.browse(authorize)).packs.find(p => p.packId === pack.id).installed).toBe(false);
  const responses = {
    status: await runtime.starterPacks.packStatus(pack.id, { authorize }),
    upgrade: await runtime.starterPacks.planPack(pack.id, '2', { authorize }),
    sameVersionPlan: await runtime.starterPacks.planPack(pack.id, '1', { authorize, pinnedRelease: replacementV1 }),
    sameVersionInstall: await runtime.starterPacks.installPack(pack.id, '1', { authorize, pinnedRelease: replacementV1 }),
    unavailableRollback: await runtime.starterPacks.rollbackPack(pack.id, { authorize }),
  };
  expect(responses).toMatchObject({
    status: { installedVersion: '1', activeVersion: null },
    upgrade: { status: 'planned', activeVersion: null, downloadBytes: v2.packs[0].bytes },
    sameVersionPlan: { status: 'failed', reason: 'version_conflict', activeVersion: null },
    sameVersionInstall: { status: 'failed', reason: 'version_conflict', activeVersion: null },
    unavailableRollback: { status: 'failed', reason: 'rollback_unavailable', activeVersion: null },
  });
  expect(artifactReads).toEqual([]);
  expect(store.readIndex().identity).toBe(confirmed.identity);
  expect(store.readIndex().active.get(pack.id)).toMatchObject({ version: '1' });
  expect(await runtime.starterPacks.installPack(pack.id, '2', { authorize }))
    .toMatchObject({ status: 'installed', version: '2', activeVersion: '2' });
  expect(store.readIndex().previous.get(pack.id)).toMatchObject({ version: '1' });
  expect(await runtime.packReview.previewPack(pack.id, '2', authorize))
    .toMatchObject({ activeVersion: '2', packs: [{ packId: pack.id, installed: true }] });
  expect(await runtime.starterPacks.rollbackPack(pack.id, { authorize }))
    .toMatchObject({ status: 'failed', version: '1', reason: 'pack_unavailable', activeVersion: '2' });
  await http.get('/api/v1/fitness/workouts/' + workoutId + '/run').expect(200);
});
