import { spawn } from 'node:child_process';
import { once } from 'node:events';
import { createHash, generateKeyPairSync, sign } from 'node:crypto';
import fs, { existsSync, linkSync, mkdirSync, mkdtempSync, readFileSync, readdirSync, realpathSync, rmSync, symlinkSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import express from 'express';
import request from 'supertest';
import { createAdminRouter } from '#api/v1/routers/admin/index.mjs';
import { createStarterPackAdminRouter } from '../../../../__capabilities/starter-library/server/public.mjs';
import { afterEach, beforeEach, expect, it, vi } from 'vitest';
import { createAdminRecheck, createStarterLibraryStation } from '#composition/starterLibrary.mjs';
import { fixture } from '../../../_fixtures/starter-library/catalogFixture.mjs';
import { ManagedPackStore } from '../../../../__capabilities/starter-library/server/adapters/ManagedPackStore.mjs';

const packId = 'fitness-foundations';
const origin = 'https://assets.example.invalid/starter/';
const hash = value => createHash('sha256').update(value).digest('hex');
const bytes = {
  'workout-v1': Buffer.from('synthetic first workout'),
  'workout-v2': Buffer.from('synthetic newer workout'),
  'poster-v1': fixture.assetBytes['poster-v1'],
};

function release(version, path = 'workout/ride.json') {
  const assetId = 'workout-v' + version;
  const workout = {
    id: assetId, editionId: assetId, path, mime: 'application/json',
    bytes: bytes[assetId].length, sha256: hash(bytes[assetId]), children: [],
  };
  const artwork = fixture.catalog.packs[1];
  return fixture.signFixture({
    value: {
      ...fixture.catalog, catalogVersion: Number(version),
      packs: [{
        id: packId, version, category: 'fitness', bytes: workout.bytes,
        requires: [{ packId: artwork.id, version: artwork.version }],
        items: [{ id: 'first-ride', kind: 'workout', reader: 'fitness', readerVersion: '1', assets: [workout] }],
      }, artwork],
    },
    review: {
      ...fixture.completeReview,
      records: [{
        ...fixture.completeReview.records[2], assetId, editionId: assetId, sha256: workout.sha256,
      }, fixture.completeReview.records[3]],
    },
  });
}

const v1 = release('1');
const v2 = release('2');
const authorize = async () => true;
let sandbox;
let dataRoot;
let mediaRoot;
let policyRoot;
let personal;
let fetchArtifact;
let freeBytes;
let mode;
let reviewKeys;

beforeEach(() => {
  sandbox = mkdtempSync(join(realpathSync(tmpdir()), 'starter-install-'));
  dataRoot = join(sandbox, 'data');
  mediaRoot = join(sandbox, 'media');
  policyRoot = join(sandbox, 'policy');
  for (const root of [dataRoot, mediaRoot, policyRoot]) mkdirSync(root, { mode: 0o700 });
  personal = join(mediaRoot, 'owner.json');
  writeFileSync(personal, 'owner copy');
  freeBytes = Number.MAX_SAFE_INTEGER;
  reviewKeys = generateKeyPairSync('ed25519');
  mode = 'valid';
  fetchArtifact = vi.fn(async url => {
    const path = new URL(url).pathname;
    if (path.endsWith('/artwork/2/poster.png')) return new Response(bytes['poster-v1']);
    if (path.endsWith('/fitness-foundations/1/workout/ride.json')) return new Response(bytes['workout-v1']);
    if (!path.endsWith('/fitness-foundations/2/workout/ride.json')) throw new Error('unexpected fixture path');
    if (mode === 'hash') return new Response(Buffer.alloc(bytes['workout-v2'].length));
    if (mode === 'interrupt') return new Response((async function* () {
      yield bytes['workout-v2'].subarray(0, 2);
      throw new Error('fixture response interrupted');
    })());
    if (mode === 'link' || mode === 'hardlink') {
      const managed = join(mediaRoot, '.daylight-starter');
      const staged = readdirSync(managed).find(name => name.startsWith('.stage-'));
      const createLink = mode === 'link' ? symlinkSync : linkSync;
      createLink(personal, join(managed, staged, 'unexpected-link'));
    }
    return new Response(bytes['workout-v2']);
  });
});

afterEach(() => rmSync(sandbox, { recursive: true, force: true }));

async function open(options = {}) {
  const runtime = createStarterLibraryStation({
    dataRoot, mediaRoot,
    release: v1,
    publicKey: v1.publicKey,
    reviewPublicKey: reviewKeys.publicKey,
    policyRoot: policyRoot,
    artifactOrigin: origin,
    artifactFetch: fetchArtifact,
    freeBytes: () => freeBytes,
    readerVersions: { fitness: ['1'], art: ['1'] },
    ...options,
  });
  await runtime.starterLibraryReady;
  return runtime;
}

async function installV1(runtime) {
  expect(await runtime.starterPacks.installPack(packId, '1', { authorize })).toEqual({
    status: 'installed', packId, version: '1', activeVersion: '1',
  });
}

const installV2 = runtime => runtime.starterPacks.installPack(packId, '2', { authorize, pinnedRelease: v2 });
const readPersonalFile = () => readFileSync(personal, 'utf8');

it('keeps v1 active when the v2 bytes fail verification', async () => {
  const runtime = await open();
  await installV1(runtime);
  mode = 'hash';
  expect(await installV2(runtime)).toMatchObject({ status: 'failed', reason: 'hash_mismatch', activeVersion: '1' });
  expect(readPersonalFile()).toBe('owner copy');
});

it('rejects an unexpected staging symlink and keeps the owner file and v1 intact', async () => {
  const runtime = await open();
  await installV1(runtime);
  const ownerHash = hash(readPersonalFile());
  mode = 'link';
  expect(await installV2(runtime)).toMatchObject({ status: 'failed', reason: 'unsafe_path', activeVersion: '1' });
  expect(hash(readPersonalFile())).toBe(ownerHash);
  expect(await (await open()).starterPacks.packStatus(packId, { authorize })).toMatchObject({ activeVersion: '1' });
});

const indexPath = () => join(dataRoot, 'system', 'starter-library', 'installed.json');
const index = () => JSON.parse(readFileSync(indexPath(), 'utf8'));
const stored = (snapshot, version) => snapshot.versions.find(ref => ref.packId === packId && ref.version === version);

function afterAvailabilityRead(action) {
  const { readAsset } = ManagedPackStore.prototype;
  return vi.spyOn(ManagedPackStore.prototype, 'readAsset').mockImplementationOnce(async function (...args) {
    const resource = await readAsset.apply(this, args);
    action();
    return resource;
  });
}

it('withholds the active version when authority is lost before an install error', async () => {
  const runtime = await open();
  await installV1(runtime);
  let owner = true;
  const originalFetch = fetchArtifact.getMockImplementation();
  mode = 'hash';
  fetchArtifact.mockImplementationOnce(async (...args) => {
    const response = await originalFetch(...args);
    owner = false;
    return response;
  });

  expect(await runtime.starterPacks.installPack(packId, '2', { authorize: async () => owner, pinnedRelease: v2 }))
    .toMatchObject({ status: 'failed', reason: 'authority_required', activeVersion: null });
  expect(index()).toMatchObject({ revision: 1, active: ['artwork@2', 'fitness-foundations@1'] });
  expect(await runtime.starterPacks.packStatus(packId, { authorize })).toMatchObject({ activeVersion: '1' });
});

it('withholds the active version when authority is lost during a failure availability read', async () => {
  const runtime = await open();
  await installV1(runtime);
  let owner = true;
  const spy = afterAvailabilityRead(() => { owner = false; });
  try {
    expect(await runtime.starterPacks.rollbackPack(packId, { authorize: async () => owner }))
      .toMatchObject({ status: 'failed', reason: 'authority_required', activeVersion: null });
  } finally {
    spy.mockRestore();
  }
  expect(index()).toMatchObject({ revision: 1, active: ['artwork@2', 'fitness-foundations@1'] });
});

it.each([
  { operation: 'install', version: '2', revision: 2 },
  { operation: 'rollback', version: '1', revision: 3 },
])('withholds the active version when authority is lost during the $operation availability read',
  async ({ operation, version, revision }) => {
    const runtime = await open();
    await installV1(runtime);
    if (operation === 'rollback') await installV2(runtime);
    let owner = true;
    const options = { authorize: async () => owner };
    const spy = afterAvailabilityRead(() => { owner = false; });
    try {
      const outcome = operation === 'install'
        ? await runtime.starterPacks.installPack(packId, '2', { ...options, pinnedRelease: v2 })
        : await runtime.starterPacks.rollbackPack(packId, options);
      expect(outcome).toMatchObject({ status: 'installed', version, reason: 'authority_required', activeVersion: null });
    } finally {
      spy.mockRestore();
    }
    expect(index()).toMatchObject({ revision, active: ['artwork@2', 'fitness-foundations@' + version] });
    expect(await runtime.starterPacks.packStatus(packId, { authorize })).toMatchObject({ activeVersion: version });
  });

it('plans the disclosed closure without fetching and downloads only the approved paths on selection', async () => {
  const runtime = await open();
  expect(await runtime.starterPacks.planPack(packId, '1', { authorize })).toEqual({
    status: 'planned', packId, version: '1', activeVersion: null, packBytes: bytes['workout-v1'].length,
    bytes: bytes['workout-v1'].length + bytes['poster-v1'].length,
    downloadBytes: bytes['workout-v1'].length + bytes['poster-v1'].length,
    dependencies: [{ packId: 'artwork', version: '2', bytes: bytes['poster-v1'].length }],
  });
  expect(fetchArtifact).not.toHaveBeenCalled();
  expect(readdirSync(mediaRoot)).toEqual(['owner.json']);
  expect(existsSync(indexPath())).toBe(false);
  expect(await runtime.starterPacks.installPack(packId, '1')).toMatchObject({ reason: 'authority_required' });
  expect(fetchArtifact).not.toHaveBeenCalled();

  await installV1(runtime);
  expect(fetchArtifact.mock.calls.map(([url]) => url)).toEqual([
    origin + 'artwork/2/poster.png', origin + 'fitness-foundations/1/workout/ride.json',
  ]);
  for (const [, options] of fetchArtifact.mock.calls) {
    expect(options).toEqual({
      method: 'GET', redirect: 'error', credentials: 'omit', referrerPolicy: 'no-referrer',
      headers: { Accept: expect.stringMatching(/^(image\/png|application\/json)$/) }, signal: expect.any(AbortSignal),
    });
  }
  expect(index()).toMatchObject({ revision: 1, active: ['artwork@2', 'fitness-foundations@1'] });
  const generation = stored(index(), '1').generation;
  expect(readFileSync(join(mediaRoot, '.daylight-starter', 'generations', generation,
    packId, '1', 'workout', 'ride.json'))).toEqual(bytes['workout-v1']);
  expect(readdirSync(join(dataRoot, 'system'))).toEqual(['starter-library']);
});

it('rejects insufficient space, an invalid manifest path, hard links and incompatible readers', async () => {
  const runtime = await open();
  await installV1(runtime);
  fetchArtifact.mockClear();
  freeBytes = bytes['workout-v2'].length - 1;
  expect(await installV2(runtime)).toMatchObject({ reason: 'insufficient_space', activeVersion: '1' });
  expect(await runtime.starterPacks.packStatus(packId, { authorize })).toMatchObject({
    progress: { status: 'failed', reason: 'insufficient_space', downloadedBytes: 0 },
  });
  expect(await runtime.starterPacks.installPack(packId, '2', { authorize, pinnedRelease: release('2', '../owner.json') }))
    .toMatchObject({ reason: 'invalid_catalog', activeVersion: '1' });
  const incompatible = await open({ readerVersions: { art: [] } });
  expect(await incompatible.starterPacks.packStatus(packId, { authorize }))
    .toMatchObject({ installedVersion: '1', activeVersion: null });
  expect(await installV2(incompatible))
    .toMatchObject({ reason: 'reader_incompatible', activeVersion: null });
  expect(await installV2(await open({ artifactOrigin: 'https://127.0.0.1/' })))
    .toMatchObject({ reason: 'insufficient_space', activeVersion: '1' });
  expect(fetchArtifact).not.toHaveBeenCalled();

  freeBytes = Number.MAX_SAFE_INTEGER;
  expect(await installV2(await open({ artifactOrigin: 'https://127.0.0.1/' })))
    .toMatchObject({ reason: 'artifact_source_unconfigured', activeVersion: '1' });
  expect(fetchArtifact).not.toHaveBeenCalled();
  mode = 'hardlink';
  expect(await installV2(runtime)).toMatchObject({ reason: 'unsafe_path', activeVersion: '1' });
  expect(index().revision).toBe(1);
  expect(readPersonalFile()).toBe('owner copy');
});

it('reopens retained v1 after a streamed interruption and activates concurrent v2 retries once', async () => {
  const runtime = await open();
  await installV1(runtime);
  mode = 'interrupt';
  expect(await installV2(runtime)).toMatchObject({ reason: 'download_interrupted', activeVersion: '1' });
  const afterInterruption = index();
  expect(afterInterruption).toMatchObject({ revision: 1, active: ['artwork@2', 'fitness-foundations@1'] });
  const restarted = await open();
  expect(await restarted.starterPacks.packStatus(packId, { authorize })).toMatchObject({ activeVersion: '1' });

  mode = 'valid';
  fetchArtifact.mockClear();
  const retries = await Promise.all([installV2(restarted), installV2(await open())]);
  expect(retries.map(entry => entry.status).sort()).toEqual(['already_installed', 'installed']);
  expect(retries.map(entry => entry.activeVersion)).toEqual(['2', '2']);
  expect(index()).toMatchObject({ revision: 2, active: ['artwork@2', 'fitness-foundations@2'] });
  expect(index().versions.filter(ref => ref.packId === packId && ref.version === '2')).toHaveLength(1);
  expect(fetchArtifact.mock.calls.map(([url]) => url)).toEqual([origin + 'fitness-foundations/2/workout/ride.json']);
  expect(readPersonalFile()).toBe('owner copy');
});

const runtimeUrl = new URL('../../../../__backend/src/5_composition/starterLibrary.mjs', import.meta.url).href;
function encodeRelease({ catalogBytes, signature, review }) {
  return JSON.stringify({ catalogBytes: catalogBytes.toString('base64'), signature: signature.toString('base64'), review });
}
const workerSource = `
  import { createStarterLibraryStation } from ${JSON.stringify(runtimeUrl)};
  import fs from 'node:fs';
  import { join } from 'node:path';
  const [dataRoot, mediaRoot, policyRoot, publicKey, reviewPublicKey, initial, upgrade, upgradeBytes, stopAt] = process.argv.slice(1);
  const pointer = join(dataRoot, 'system', 'starter-library', 'installed.json');
  if (stopAt === 'publish' || stopAt === 'after-rename') {
    const rename = fs.renameSync;
    fs.renameSync = (from, to) => {
      if (to !== pointer) return rename(from, to);
      if (stopAt === 'after-rename') rename(from, to);
      process.stdout.write(stopAt === 'after-rename' ? 'pointer-renamed' : 'pointer-staged');
      Atomics.wait(new Int32Array(new SharedArrayBuffer(4)), 0, 0);
    };
  }
  if (stopAt === 'before-confirm' || stopAt === 'after-confirm') {
    const unlink = fs.unlinkSync;
    fs.unlinkSync = path => {
      if (path !== pointer + '.pending') return unlink(path);
      if (stopAt === 'after-confirm') unlink(path);
      process.stdout.write(stopAt);
      Atomics.wait(new Int32Array(new SharedArrayBuffer(4)), 0, 0);
    };
  }
  const decode = raw => {
    const {catalogBytes, signature, review} = JSON.parse(raw);
    return {catalogBytes: Buffer.from(catalogBytes, 'base64'), signature: Buffer.from(signature, 'base64'), review};
  };
  const runtime = createStarterLibraryStation({
    dataRoot, mediaRoot,
    release: decode(initial), publicKey: publicKey,
    reviewPublicKey: reviewPublicKey, policyRoot: policyRoot,
    readerVersions: { fitness: ['1'], art: ['1'] },
    artifactOrigin: 'https://assets.example.invalid/starter/',
    artifactFetch: async () => {
      const data = Buffer.from(upgradeBytes, 'base64');
      if (stopAt !== 'transfer') return new Response(data);
      return new Response((async function* () {
        yield data.subarray(0, 2);
        process.stdout.write('partial-staged');
        await new Promise(() => { setInterval(() => {}, 1000); });
      })());
    },
  });
  const result = await runtime.starterPacks.installPack('fitness-foundations', '2', {
    authorize: async () => true, pinnedRelease: decode(upgrade),
  });
  process.stdout.write(JSON.stringify(result));
`;

function launchWorker(stopAt) {
  const exportKey = key => key.export({ type: 'spki', format: 'pem' });
  return spawn(process.execPath, [
    '--input-type=module', '-e', workerSource, dataRoot, mediaRoot, policyRoot, exportKey(v1.publicKey),
    exportKey(reviewKeys.publicKey), encodeRelease(v1), encodeRelease(v2), bytes['workout-v2'].toString('base64'), stopAt,
  ]);
}

it('recovers from a killed writer holding a partially staged v2 on the media filesystem', async () => {
  const initial = await open();
  await installV1(initial);
  const worker = launchWorker('transfer');
  const exited = once(worker, 'exit');
  try {
    const first = await Promise.race([
      once(worker.stdout, 'data').then(([data]) => data.toString()),
      exited.then(([code, signal]) => 'exit ' + (code ?? signal)),
    ]);
    expect(first).toBe('partial-staged');
    const managed = join(mediaRoot, '.daylight-starter');
    const stage = readdirSync(managed).find(name => name.startsWith('.stage-'));
    expect(readFileSync(join(managed, stage, packId, '2', 'workout', 'ride.json'))).toEqual(bytes['workout-v2'].subarray(0, 2));
    expect(index().revision).toBe(1);
    worker.kill('SIGKILL');
    expect(await exited).toEqual([null, 'SIGKILL']);

    const restarted = await open();
    expect(await restarted.starterPacks.packStatus(packId, { authorize })).toMatchObject({ activeVersion: '1' });
    fetchArtifact.mockClear();
    const other = await open();
    const retries = await Promise.all([installV2(restarted), installV2(other)]);
    expect(retries.map(entry => entry.status).sort()).toEqual(['already_installed', 'installed']);
    expect(index().revision).toBe(2);
    expect(fetchArtifact).toHaveBeenCalledOnce();
    expect(readdirSync(managed)).toEqual(['generations']);
    expect(readPersonalFile()).toBe('owner copy');
  } finally {
    worker.kill('SIGKILL');
    await exited;
  }
});

function canonical(value) {
  if (Array.isArray(value)) return '[' + value.map(canonical).join(',') + ']';
  if (value !== null && typeof value === 'object') {
    return '{' + Object.keys(value).sort().map(key => JSON.stringify(key) + ':' + canonical(value[key])).join(',') + '}';
  }
  return JSON.stringify(value);
}

function withdrawal(assetId, sequence = 4) {
  const update = {
    sequence, reviewedAt: '2026-12-11', records: [], withdrawnAssetIds: [assetId], withdrawnHashes: [],
  };
  const signature = sign(null, Buffer.from(canonical(update)), reviewKeys.privateKey).toString('base64');
  return Buffer.from(canonical({ ...update, signature }));
}

it('rechecks withdrawals before activation and holds the older version through restart', async () => {
  const runtime = await open();
  await installV1(runtime);
  const originalFetch = fetchArtifact.getMockImplementation();
  fetchArtifact.mockImplementation(async (...args) => {
    const response = await originalFetch(...args);
    expect(await runtime.reviewUpdates.importReviewBundle(withdrawal('workout-v2'))).toMatchObject({ accepted: true });
    return response;
  });
  expect(await installV2(runtime)).toMatchObject({ reason: 'withdrawn', activeVersion: '1' });
  expect(index().revision).toBe(1);
  fetchArtifact.mockClear();
  expect(await installV2(await open())).toMatchObject({ reason: 'withdrawn', activeVersion: '1' });
  expect(fetchArtifact).not.toHaveBeenCalled();
});

it('rolls back offline to the last good bytes and refuses a withdrawn target', async () => {
  const runtime = await open();
  await installV1(runtime);
  expect(await installV2(runtime)).toMatchObject({ status: 'installed', activeVersion: '2' });
  fetchArtifact.mockClear();
  const rebooted = await open({ release: v2 });
  expect(await rebooted.starterPacks.rollbackPack(packId, { authorize })).toMatchObject({
    status: 'installed', version: '1', activeVersion: '1',
  });
  expect(fetchArtifact).not.toHaveBeenCalled();
  expect(index().revision).toBe(3);
  expect(await rebooted.reviewUpdates.importReviewBundle(withdrawal('workout-v2'))).toMatchObject({ accepted: true });
  expect(await rebooted.starterPacks.rollbackPack(packId, { authorize })).toMatchObject({
    status: 'failed', reason: 'withdrawn', activeVersion: '1',
  });
  expect(index().revision).toBe(3);
});

it('uses the actual admin mount, requires a current administrator, and reports progress', async () => {
  const runtime = await open();
  let role = 'sysadmin';
  let authorityUnavailable = false;
  const checkAuthority = createAdminRecheck({
    sessions: { isActive: sid => sid === 'current' },
    accounts: { getAccount: async () => {
      if (authorityUnavailable) throw new Error('fixture account lookup failed');
      return { roles: [role] };
    } },
    roles: { sysadmin: { apps: ['*'] }, member: { apps: ['school'] } },
  });
  const app = express().use(express.json()).use((req, _res, next) => {
    if (req.get('Fixture-Session')) req.user = { sub: 'owner', sid: req.get('Fixture-Session') };
    next();
  }).use('/api/v1/admin', createAdminRouter({
    starterLibraryRouter: runtime.createAdminRouter({ checkAuthority }),
    logger: { info() {} }, listManagementService: {}, yamlConfigFileService: {}, appsConfigService: {},
    schedulerAdminService: {}, integrationsQueryService: {}, householdAdminService: {}, adminImageService: {},
    adminArtService: { listWorks() {}, patchWork() {} },
  }));
  const libraryPath = '/api/v1/admin/starter-library/packs/' + packId;
  let reviewId;
  const install = () => request(app).post(libraryPath + '/install').send({ version: '1', reviewId });
  const current = req => req.set('Fixture-Session', 'current');
  await install().expect(401);
  await install().set('Fixture-Session', 'signed-out').expect(401);
  role = 'member';
  await current(install()).expect(403);
  role = 'sysadmin';
  const { body: plan } = await current(request(app).get(libraryPath + '/plan?version=1')).expect(200);
  expect(plan).toMatchObject({ status: 'planned', activeVersion: null, revision: 1, reviewId: expect.any(String),
    downloadBytes: bytes['workout-v1'].length + bytes['poster-v1'].length });
  expect(plan.stagingBytes).toBeGreaterThan(plan.downloadBytes);
  await current(install()).expect(400);
  await current(request(app).post(libraryPath + '/install')).send({ version: '1' }).expect(400);
  await current(request(app).post(libraryPath + '/install')).send({ version: '1', reviewId: '2.' + '0'.repeat(64) }).expect(409);
  reviewId = plan.reviewId;
  await current(request(app).post(libraryPath + '/install')).send({ version: '1', origin }).expect(400);
  expect(fetchArtifact).not.toHaveBeenCalled();

  const originalFetch = fetchArtifact.getMockImplementation();
  fetchArtifact.mockImplementationOnce(async (...args) => {
    role = 'member';
    return originalFetch(...args);
  });
  await current(install()).expect(403);
  expect(existsSync(indexPath())).toBe(false);
  role = 'sysadmin';

  let startDownload;
  const started = new Promise(resolve => { startDownload = resolve; });
  let resumeDownload;
  const resumable = new Promise(resolve => { resumeDownload = resolve; });
  fetchArtifact.mockImplementationOnce(async (...args) => {
    startDownload();
    await resumable;
    return originalFetch(...args);
  });
  const installing = current(install()).expect(200).then(response => response.body);
  await started;
  try {
    expect((await current(request(app).get(libraryPath)).expect(200)).body).toMatchObject({
      activeVersion: null, progress: { status: 'installing', version: '1', downloadedBytes: 0 },
    });
  } finally {
    resumeDownload();
    expect(await installing).toMatchObject({ status: 'installed', activeVersion: '1' });
  }

  reviewId = (await current(request(app).get(libraryPath + '/plan?version=1')).expect(200)).body.reviewId;
  const spy = afterAvailabilityRead(() => { authorityUnavailable = true; });
  try {
    expect((await current(install()).expect(503)).body).toEqual({
      code: 'HOUSEHOLD_AUTHORITY_UNAVAILABLE', reason: 'authority_required',
    });
  } finally {
    spy.mockRestore();
  }
  expect(index()).toMatchObject({ revision: 1, active: ['artwork@2', 'fitness-foundations@1'] });
});

it('loads a locally provisioned signed release and uses the target filesystem capacity probe', async () => {
  const releaseDirectory = join(sandbox, 'release');
  mkdirSync(releaseDirectory, { mode: 0o700 });
  writeFileSync(join(releaseDirectory, 'catalog.json'), v1.catalogBytes);
  writeFileSync(join(releaseDirectory, 'catalog.sig'), v1.signature);
  writeFileSync(join(releaseDirectory, 'review.json'), JSON.stringify(v1.review));
  const runtime = await open({
    release: undefined, releaseDirectory: releaseDirectory, freeBytes: undefined,
  });
  expect(fetchArtifact).not.toHaveBeenCalled();
  await installV1(runtime);
});

it('repairs corrupted cached bytes for the same signed version with an atomic replacement', async () => {
  const runtime = await open();
  await installV1(runtime);
  const oldGeneration = stored(index(), '1').generation;
  const managed = join(mediaRoot, '.daylight-starter', 'generations');
  const original = join(managed, oldGeneration, packId, '1', 'workout', 'ride.json');
  writeFileSync(original, Buffer.alloc(bytes['workout-v1'].length));
  fetchArtifact.mockClear();

  expect(await runtime.starterPacks.planPack(packId, '1', { authorize })).toMatchObject({
    activeVersion: null, downloadBytes: bytes['workout-v1'].length,
    bytes: bytes['workout-v1'].length + bytes['poster-v1'].length,
  });
  expect(fetchArtifact).not.toHaveBeenCalled();
  freeBytes = bytes['workout-v1'].length - 1;
  expect(await runtime.starterPacks.installPack(packId, '1', { authorize })).toMatchObject({
    status: 'failed', reason: 'insufficient_space', activeVersion: null,
  });
  expect(await runtime.starterPacks.packStatus(packId, { authorize }))
    .toMatchObject({ installedVersion: '1', activeVersion: null });
  expect(fetchArtifact).not.toHaveBeenCalled();

  freeBytes = bytes['workout-v1'].length;
  await installV1(runtime);
  const updated = index();
  expect(updated.revision).toBe(2);
  const repaired = stored(updated, '1').generation;
  expect(repaired).not.toBe(oldGeneration);
  expect(readFileSync(join(managed, repaired, packId, '1', 'workout', 'ride.json'))).toEqual(bytes['workout-v1']);
  expect(fetchArtifact.mock.calls.map(([url]) => url)).toEqual([origin + 'fitness-foundations/1/workout/ride.json']);
  expect(await runtime.starterPacks.installPack(packId, '1', { authorize }))
    .toMatchObject({ status: 'already_installed', activeVersion: '1' });
  expect(readPersonalFile()).toBe('owner copy');
});

function failParentSyncAfterRevision(revision) {
  const fsync = fs.fsyncSync;
  let failed = false;
  return vi.spyOn(fs, 'fsyncSync').mockImplementation(fd => {
    if (!failed && fs.fstatSync(fd).isDirectory() && existsSync(indexPath()) && index().revision === revision) {
      failed = true;
      throw Object.assign(new Error('fixture parent directory sync failed'), { code: 'EIO' });
    }
    return fsync(fd);
  });
}

it('restores v1 and reports a failed activation when the visible v2 pointer cannot be synced', async () => {
  const runtime = await open();
  await installV1(runtime);
  const prior = readFileSync(indexPath());
  const spy = failParentSyncAfterRevision(2);
  try {
    expect(await installV2(runtime)).toMatchObject({ status: 'failed', activeVersion: '1' });
  } finally {
    spy.mockRestore();
  }
  expect(readFileSync(indexPath())).toEqual(prior);
  expect(await (await open()).starterPacks.packStatus(packId, { authorize })).toMatchObject({ activeVersion: '1' });
  expect(await installV2(await open())).toMatchObject({ status: 'installed', activeVersion: '2' });
  expect(index()).toMatchObject({ revision: 2, active: ['artwork@2', 'fitness-foundations@2'] });
});

it('retains an empty installation when the first pointer cannot be synced', async () => {
  const runtime = await open();
  const spy = failParentSyncAfterRevision(1);
  try {
    expect(await runtime.starterPacks.installPack(packId, '1', { authorize })).toMatchObject({
      status: 'failed', activeVersion: null,
    });
  } finally {
    spy.mockRestore();
  }
  expect(existsSync(indexPath())).toBe(false);
  expect(await (await open()).starterPacks.packStatus(packId, { authorize })).toMatchObject({ activeVersion: null });
});

it('reclaims only abandoned installer pointer files after a writer dies before publishing', async () => {
  const runtime = await open();
  await installV1(runtime);
  const worker = launchWorker('publish');
  const exited = once(worker, 'exit');
  try {
    const signaled = await Promise.race([
      once(worker.stdout, 'data').then(([data]) => data.toString()),
      exited.then(([code, signal]) => 'exit ' + (code ?? signal)),
    ]);
    expect(signaled).toBe('pointer-staged');
    const directory = join(dataRoot, 'system', 'starter-library');
    const pending = ['installed.json.pending', ...readdirSync(directory).filter(name => name.startsWith('installed.json.tmp-'))];
    const staged = pending.find(name => name.startsWith('installed.json.tmp-'));
    expect(JSON.parse(readFileSync(join(directory, staged), 'utf8')).revision).toBe(2);
    const journal = JSON.parse(readFileSync(join(directory, pending[0]), 'utf8'));
    expect(JSON.parse(Buffer.from(journal.prior, 'base64')).revision).toBe(1);
    expect(index().revision).toBe(1);
    worker.kill('SIGKILL');
    expect(await exited).toEqual([null, 'SIGKILL']);

    const unrelated = join(directory, 'installed.json.tmp-personal');
    const unexpectedLink = join(directory, 'installed.json.tmp-' + 'd'.repeat(32));
    writeFileSync(unrelated, 'fixture unrelated', { mode: 0o600 });
    symlinkSync(personal, unexpectedLink);

    const restarted = await open();
    expect(await installV2(restarted)).toMatchObject({ status: 'installed', activeVersion: '2' });
    expect(index().revision).toBe(2);
    for (const name of pending) expect(existsSync(join(directory, name))).toBe(false);
    expect(readFileSync(unrelated, 'utf8')).toBe('fixture unrelated');
    expect(readFileSync(unexpectedLink, 'utf8')).toBe('owner copy');
    expect(readPersonalFile()).toBe('owner copy');
  } finally {
    worker.kill('SIGKILL');
    await exited;
  }
});

it('adds an indexed but damaged dependency to the complete v2 download and space estimate', async () => {
  const runtime = await open();
  await installV1(runtime);
  const artwork = index().versions.find(ref => ref.packId === 'artwork');
  const poster = join(mediaRoot, '.daylight-starter', 'generations', artwork.generation, 'artwork', '2', 'poster.png');
  writeFileSync(poster, Buffer.alloc(bytes['poster-v1'].length));
  fetchArtifact.mockClear();
  const total = bytes['workout-v2'].length + bytes['poster-v1'].length;

  expect(await runtime.starterPacks.planPack(packId, '2', { authorize, pinnedRelease: v2 })).toMatchObject({
    bytes: total, downloadBytes: total, activeVersion: null,
    dependencies: [{ packId: 'artwork', version: '2', bytes: bytes['poster-v1'].length }],
  });
  expect(fetchArtifact).not.toHaveBeenCalled();

  freeBytes = total - 1;
  expect(await installV2(runtime)).toMatchObject({ status: 'failed', reason: 'insufficient_space', activeVersion: null });
  expect(await runtime.starterPacks.packStatus(packId, { authorize }))
    .toMatchObject({ installedVersion: '1', activeVersion: null });
  expect(fetchArtifact).not.toHaveBeenCalled();

  freeBytes = total;
  expect(await installV2(runtime)).toMatchObject({ status: 'installed', activeVersion: '2' });
  expect(fetchArtifact.mock.calls.map(([url]) => url)).toEqual([
    origin + 'artwork/2/poster.png', origin + 'fitness-foundations/2/workout/ride.json',
  ]);
});

it('retains v2 when publishing a permitted rollback cannot be synced', async () => {
  const runtime = await open();
  await installV1(runtime);
  expect(await installV2(runtime)).toMatchObject({ status: 'installed', activeVersion: '2' });
  const prior = readFileSync(indexPath());
  const spy = failParentSyncAfterRevision(3);
  try {
    expect(await runtime.starterPacks.rollbackPack(packId, { authorize })).toMatchObject({
      status: 'failed', version: '1', activeVersion: '2',
    });
  } finally {
    spy.mockRestore();
  }
  expect(readFileSync(indexPath())).toEqual(prior);
  expect(await (await open()).starterPacks.packStatus(packId, { authorize })).toMatchObject({ activeVersion: '2' });
});

it('keeps v1 authoritative after a killed writer renames v2 before the directory sync', async () => {
  const runtime = await open();
  await installV1(runtime);
  const prior = readFileSync(indexPath());
  const worker = launchWorker('after-rename');
  const exited = once(worker, 'exit');
  try {
    const signaled = await Promise.race([
      once(worker.stdout, 'data').then(([data]) => data.toString()),
      exited.then(([code, signal]) => 'exit ' + (code ?? signal)),
    ]);
    expect(signaled).toBe('pointer-renamed');
    expect(index().revision).toBe(2);
    try {
      expect(await runtime.starterPacks.packStatus(packId, { authorize })).toMatchObject({ activeVersion: '1' });
    } finally {
      worker.kill('SIGKILL');
      expect(await exited).toEqual([null, 'SIGKILL']);
    }
    const restarted = await open();
    expect(await restarted.starterPacks.packStatus(packId, { authorize })).toMatchObject({ activeVersion: '1' });
    fetchArtifact.mockClear();
    expect(await restarted.starterPacks.installPack('artwork', '2', { authorize })).toMatchObject({
      status: 'already_installed', activeVersion: '2',
    });
    expect(readFileSync(indexPath())).toEqual(prior);
    expect(fetchArtifact).not.toHaveBeenCalled();
    expect(await installV2(restarted)).toMatchObject({ status: 'installed', activeVersion: '2' });
    expect(index().revision).toBe(2);
    expect(fetchArtifact).toHaveBeenCalledOnce();
  } finally {
    worker.kill('SIGKILL');
    await exited;
  }
});

it('preserves the last confirmed pointer when candidate sync and immediate restoration both fail', async () => {
  const runtime = await open();
  await installV1(runtime);
  const prior = readFileSync(indexPath());
  const fsync = fs.fsyncSync;
  const syncSpy = vi.spyOn(fs, 'fsyncSync').mockImplementation(fd => {
    if (fs.fstatSync(fd).isDirectory() && existsSync(indexPath()) && index().revision === 2) {
      throw Object.assign(new Error('fixture cannot sync the proposed pointer'), { code: 'EIO' });
    }
    return fsync(fd);
  });
  const rename = fs.renameSync;
  const renameSpy = vi.spyOn(fs, 'renameSync').mockImplementation((from, to) => {
    if (to === indexPath() && JSON.parse(readFileSync(from, 'utf8')).revision === 1) {
      throw Object.assign(new Error('fixture cannot restore the prior pointer'), { code: 'EIO' });
    }
    return rename(from, to);
  });
  try {
    expect(await installV2(runtime)).toMatchObject({
      status: 'failed', reason: 'publication_uncertain', activeVersion: '1',
    });
    expect(index().revision).toBe(2);
    expect(await runtime.starterPacks.packStatus(packId, { authorize })).toMatchObject({ activeVersion: '1' });
    expect(await runtime.starterPacks.installPack('artwork', '2', { authorize })).toMatchObject({ status: 'failed' });
  } finally {
    renameSpy.mockRestore();
    syncSpy.mockRestore();
  }

  const restarted = await open();
  expect(await restarted.starterPacks.packStatus(packId, { authorize })).toMatchObject({ activeVersion: '1' });
  fetchArtifact.mockClear();
  expect(await restarted.starterPacks.installPack('artwork', '2', { authorize })).toMatchObject({ status: 'already_installed' });
  expect(readFileSync(indexPath())).toEqual(prior);
  expect(fetchArtifact).not.toHaveBeenCalled();
  expect(await installV2(restarted)).toMatchObject({ status: 'installed', activeVersion: '2' });
  expect(index().revision).toBe(2);
});

it.each([
  ['before-confirm', '1'],
  ['after-confirm', '2'],
])('reopens the confirmed version after SIGKILL at %s', async (stopAt, expectedVersion) => {
  const runtime = await open();
  await installV1(runtime);
  const worker = launchWorker(stopAt);
  const exited = once(worker, 'exit');
  try {
    const signaled = await Promise.race([
      once(worker.stdout, 'data').then(([data]) => data.toString()),
      exited.then(([code, signal]) => 'exit ' + (code ?? signal)),
    ]);
    expect(signaled).toBe(stopAt);
    expect(index().revision).toBe(2);
    expect(await runtime.starterPacks.packStatus(packId, { authorize })).toMatchObject({ activeVersion: expectedVersion });
    worker.kill('SIGKILL');
    expect(await exited).toEqual([null, 'SIGKILL']);

    const restarted = await open();
    expect(await restarted.starterPacks.packStatus(packId, { authorize })).toMatchObject({ activeVersion: expectedVersion });
    fetchArtifact.mockClear();
    expect(await restarted.starterPacks.installPack('artwork', '2', { authorize })).toMatchObject({ status: 'already_installed' });
    expect(index().revision).toBe(Number(expectedVersion));
    expect(fetchArtifact).not.toHaveBeenCalled();
  } finally {
    worker.kill('SIGKILL');
    await exited;
  }
});

it('holds an empty index through a first-publication sync and restoration failure', async () => {
  const runtime = await open();
  const syncSpy = failParentSyncAfterRevision(1);
  const unlink = fs.unlinkSync;
  const unlinkSpy = vi.spyOn(fs, 'unlinkSync').mockImplementation(path => {
    if (path === indexPath()) throw Object.assign(new Error('fixture cannot restore absence'), { code: 'EIO' });
    return unlink(path);
  });
  try {
    expect(await runtime.starterPacks.installPack(packId, '1', { authorize })).toMatchObject({
      status: 'failed', reason: 'publication_uncertain', activeVersion: null,
    });
    expect(index().revision).toBe(1);
    expect(await runtime.starterPacks.packStatus(packId, { authorize })).toMatchObject({ activeVersion: null });
  } finally {
    unlinkSpy.mockRestore();
    syncSpy.mockRestore();
  }

  const restarted = await open();
  expect(await restarted.starterPacks.packStatus(packId, { authorize })).toMatchObject({ activeVersion: null });
  await installV1(restarted);
  expect(index().revision).toBe(1);
});

it('holds an ambiguous detached recovery copy from the prior publisher without deleting either pointer', async () => {
  const runtime = await open();
  await installV1(runtime);
  const prior = readFileSync(indexPath());
  await installV2(runtime);
  const candidate = readFileSync(indexPath());
  const detached = indexPath() + '.rollback-' + 'e'.repeat(32);
  writeFileSync(detached, prior, { mode: 0o600 });

  const restarted = await open();
  fetchArtifact.mockClear();
  expect(await restarted.starterPacks.packStatus(packId, { authorize })).toMatchObject({ reason: 'publication_uncertain' });
  expect(await restarted.starterPacks.installPack('artwork', '2', { authorize })).toMatchObject({
    status: 'failed', reason: 'publication_uncertain', activeVersion: null,
  });
  expect(fetchArtifact).not.toHaveBeenCalled();
  expect(readFileSync(detached)).toEqual(prior);
  expect(readFileSync(indexPath())).toEqual(candidate);
});

const reviewMounts = ['/admin/starter-library'];

function reviewClient(runtime, mount) {
  return request(express().use(express.json()).use(mount, createStarterPackAdminRouter({
    packs: runtime.starterPacks, packReview: runtime.packReview, checkAuthority: async () => ({ allowed: true }),
  })));
}

it.each(reviewMounts)('holds an owner-disable committed during the capacity check (%s)', async mount => {
  let duringCapacity;
  const runtime = await open({ freeBytes: async () => {
    await duringCapacity?.();
    return freeBytes;
  } });
  await installV1(runtime);
  const client = reviewClient(runtime, mount);
  const path = mount + '/packs/' + packId;
  const { body: plan } = await client.get(path + '/plan?version=1').expect(200);
  duringCapacity = async () => {
    duringCapacity = undefined;
    await client.post(path + '/disable').send({}).expect(200);
  };
  fetchArtifact.mockClear();
  const refused = await client.post(path + '/install').send({ version: '1', reviewId: plan.reviewId });
  expect(refused.status).toBe(409);
  expect(refused.body.reason).toBe('pack_review_changed');
  const current = await client.get(path).expect(200);
  expect(current.body).toMatchObject({ activeVersion: null, disabled: true });
  const { body: fresh } = await client.get(path + '/plan?version=1').expect(200);
  await client.post(path + '/install').send({ version: '1', reviewId: fresh.reviewId }).expect(200);
  expect(fetchArtifact).not.toHaveBeenCalled();
});

function releaseWithUnselectedPack(title, eligible = true) {
  const value = JSON.parse(v1.catalogBytes);
  const extra = structuredClone(fixture.catalog.packs[0]);
  extra.items[0].metadata = { title };
  value.packs.push(extra);
  const review = eligible
    ? { ...v1.review, records: [...v1.review.records, ...fixture.completeReview.records.slice(0, 3)] }
    : v1.review;
  return fixture.signFixture({ value, review });
}

it.each(reviewMounts)('invalidates an unchanged selection when an unselected signed pack changes (%s)', async mount => {
  const earlier = await open({ release: releaseWithUnselectedPack('First label') });
  const path = mount + '/packs/' + packId;
  const { body: prior } = await reviewClient(earlier, mount).get(path + '/plan?version=1').expect(200);
  const later = await open({ release: releaseWithUnselectedPack('Other label') });
  const client = reviewClient(later, mount);
  const { body: current } = await client.get(path + '/plan?version=1').expect(200);
  expect(current).toMatchObject({ revision: prior.revision, packs: prior.packs,
    credits: prior.credits, stagingBytes: prior.stagingBytes });
  expect(current.reviewId).not.toBe(prior.reviewId);
  const stale = await client.post(path + '/install').send({ version: '1', reviewId: prior.reviewId }).expect(409);
  expect(stale.body.reason).toBe('pack_review_changed');
  expect(fetchArtifact).not.toHaveBeenCalled();
});

it.each(reviewMounts)('refuses a plan whose dependency was disabled unless selected explicitly (%s)', async mount => {
  const runtime = await open();
  await installV1(runtime);
  const client = reviewClient(runtime, mount);
  await client.post(mount + '/packs/artwork/disable').send({}).expect(200);
  fetchArtifact.mockClear();
  const blocked = await client.get(mount + '/packs/' + packId + '/plan?version=1');
  expect(blocked.status).toBe(409);
  expect(blocked.body.reason).toBe('pack_disabled');
  const check = async () => ({ sub: 'fixture-owner', hid: 'fixture', roles: ['owner'] });
  await expect(runtime.packReview.browse(check)).resolves.toMatchObject({
    packs: [expect.objectContaining({ packId, installed: false }), expect.objectContaining({ packId: 'artwork', installed: false })],
  });
  await expect(runtime.packReview.preview({ ids: [packId] }, check)).rejects.toMatchObject({
    code: 'pack_disabled', message: expect.stringContaining('artwork'),
  });
  const { reviewId } = await runtime.packReview.preview({ ids: [packId, 'artwork'] }, check);
  expect(await runtime.packReview.confirm({ ids: [packId, 'artwork'], reviewId }, check)).toMatchObject({
    status: 'installed', results: [{ packId: 'artwork', status: 'installed' }, { packId, status: 'already_installed' }],
  });
  expect(fetchArtifact).not.toHaveBeenCalled();
});

it('binds the full signed catalog even when the changed unselected pack is ineligible', async () => {
  const earlier = await open({ release: releaseWithUnselectedPack('First label', false) });
  const later = await open({ release: releaseWithUnselectedPack('Other label', false) });
  expect(earlier.starterLibrary.readCatalog()).toEqual(later.starterLibrary.readCatalog());
  const check = async () => ({ sub: 'fixture-owner', hid: 'fixture', roles: ['owner'] });
  const prior = await earlier.packReview.previewPack(packId, '1', check);
  await expect(later.packReview.confirmPack(packId, '1', prior.reviewId, check)).rejects.toMatchObject({
    code: 'pack_review_changed',
  });
  expect(fetchArtifact).not.toHaveBeenCalled();
});

it('holds activation when the effective reviewed catalog changes after the last artifact request', async () => {
  const runtime = await open({ release: releaseWithUnselectedPack('First label') });
  const mount = reviewMounts[0];
  const client = reviewClient(runtime, mount);
  const path = mount + '/packs/' + packId;
  const { body: plan } = await client.get(path + '/plan?version=1').expect(200);
  const originalFetch = fetchArtifact.getMockImplementation();
  fetchArtifact.mockImplementation(async (...args) => {
    if (new URL(args[0]).pathname.endsWith('/workout/ride.json')) {
      expect(await runtime.reviewUpdates.importReviewBundle(withdrawal('episode-v1'))).toMatchObject({ accepted: true });
    }
    return originalFetch(...args);
  });
  const stale = await client.post(path + '/install').send({ version: '1', reviewId: plan.reviewId }).expect(409);
  expect(stale.body.reason).toBe('pack_review_changed');
  expect(fetchArtifact).toHaveBeenCalledTimes(2);
  expect(existsSync(indexPath())).toBe(false);
  expect(runtime.starterLibrary.readCatalog().packs.map(pack => pack.id)).toEqual([packId, 'artwork']);
});

it('refuses a native plan to change the exact dependency version of an active pack', async () => {
  const value = JSON.parse(v1.catalogBytes);
  const next = structuredClone(value.packs[1]);
  next.version = '3';
  const item = next.items[0];
  item.id = 'sample-artwork-v3';
  Object.assign(item.assets[0], { id: 'poster-v3', editionId: 'poster-3' });
  value.packs.push(next);
  const review = { ...v1.review, records: [...v1.review.records,
    { ...v1.review.records[1], assetId: 'poster-v3', editionId: 'poster-3' },
  ] };
  const runtime = await open({ release: fixture.signFixture({ value, review }) });
  await installV1(runtime);
  fetchArtifact.mockClear();
  const mount = reviewMounts[0];
  const refused = await reviewClient(runtime, mount).get(mount + '/packs/artwork/plan?version=3').expect(409);
  expect(refused.body.reason).toBe('dependency_conflict');
  expect(fetchArtifact).not.toHaveBeenCalled();
});
