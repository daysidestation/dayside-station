import { createHash, generateKeyPairSync, sign } from 'node:crypto';
import { once } from 'node:events';
import { mkdir, mkdtemp, readFile, realpath, rm, writeFile } from 'node:fs/promises';
import { createServer } from 'node:http';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterEach, beforeEach, expect, it } from 'vitest';
import { encodeCanonicalJson } from '../../../../__capabilities/starter-library/server/adapters/CatalogSignature.mjs';
import { fixture } from '../../../_fixtures/starter-library/catalogFixture.mjs';
import { makeGuidedRelease } from '../../../_fixtures/starter-library/guidedPacks.mjs';

const hash = bytes => createHash('sha256').update(bytes).digest('hex');
const loadBuilder = () => import('../../../../tools/scripts/starter-library/build-release.mjs');
const loadVerifier = () => import('../../../../tools/scripts/starter-library/verify-release.mjs');

// The optional directory stores redacted synthetic evidence for the release rehearsal.
async function recordEvidence(name, value) {
  const directory = process.env.STARTER_LIBRARY_EVIDENCE_DIRECTORY;
  if (directory) await writeFile(join(directory, name + '.json'), JSON.stringify(value, null, 2) + '\n');
}

let scratch, root, server, origin, keys, trustRoot, requests;

beforeEach(async () => {
  scratch = await mkdtemp(join(await realpath(tmpdir()), 'starter-release-'));
  root = join(scratch, 'origin');
  await mkdir(root, { mode: 0o700 });
  keys = {
    catalog: generateKeyPairSync('ed25519'),
    review: generateKeyPairSync('ed25519'),
  };
  trustRoot = { catalogPublicKey: keys.catalog.publicKey, reviewPublicKey: keys.review.publicKey };
  requests = [];
});

afterEach(async () => {
  if (server) await new Promise(resolve => server.close(resolve));
  server = undefined;
  await rm(scratch, { force: true, recursive: true });
});

async function startOrigin(onRead) {
  const { readLocalOriginFile } = await loadBuilder();
  server = createServer(async (request, response) => {
    const key = new URL(request.url, 'http://127.0.0.1').pathname.slice(1);
    requests.push({ key, method: request.method, cookie: request.headers.cookie, authorization: request.headers.authorization });
    try {
      const stored = await readLocalOriginFile(root, key);
      const bytes = onRead ? await onRead(key, stored) : stored;
      if (!bytes) {
        response.writeHead(404).end();
        return;
      }
      response.writeHead(200, { 'Content-Length': bytes.length }).end(bytes);
    } catch {
      response.writeHead(400).end();
    }
  }).listen(0, '127.0.0.1');
  await once(server, 'listening');
  origin = new URL('http://127.0.0.1:' + server.address().port + '/');
}

function input({ version = 1, guided = false, edit, editApprovals, revoke = [] } = {}) {
  const guidedFixture = guided ? makeGuidedRelease({ version: String(version) }) : null;
  const catalog = structuredClone(guidedFixture?.packs
    ? { schemaVersion: 1, packs: guidedFixture.packs } : fixture.catalog);
  catalog.catalogVersion = version;
  catalog.reviewSequence = version;
  delete catalog.reviewSha256;
  const approvals = structuredClone(guidedFixture?.signed.review.records ?? fixture.completeReview.records);
  const files = new Map();
  for (const pack of catalog.packs) {
    if (!guided) pack.version = String(version);
    for (const item of pack.items) {
      for (const asset of item.assets) {
        const key = 'artifacts/' + [pack.id, pack.version, asset.path].join('/');
        files.set(key, Buffer.from(guidedFixture?.files.get(asset.path) ?? fixture.assetBytes[asset.id]));
      }
    }
  }
  if (!guided) catalog.packs[0].requires[0].version = String(version);
  edit?.({ catalog, files, approvals });
  editApprovals?.(approvals);
  const update = {
    sequence: version, reviewedAt: '2026-12-11', records: approvals,
    withdrawnAssetIds: revoke, withdrawnHashes: [],
  };
  const reviewBundle = encodeCanonicalJson({
    ...update, signature: sign(null, encodeCanonicalJson(update), keys.review.privateKey).toString('base64'),
  });
  return { catalog, files, reviewBundle, trustRoot, signCatalog: bytes => sign(null, bytes, keys.catalog.privateKey) };
}

async function build(options = {}, target = root) {
  const { buildRelease, readLocalOriginFile } = await loadBuilder();
  return buildRelease({ ...input(options), readExistingFile: key => readLocalOriginFile(target, key) });
}

async function current() {
  const path = join(root, 'current.json');
  try {
    return JSON.parse(await readFile(path));
  } catch (error) {
    if (error.code === 'ENOENT') return null;
    throw error;
  }
}

function changeReviewedClip({ catalog, files, approvals }) {
  const pack = catalog.packs[0];
  const asset = pack.items[0].assets[0];
  const key = 'artifacts/episodes/' + pack.version + '/episode.mp4';
  const bytes = Buffer.from(files.get(key));
  bytes[0] ^= 1;
  files.set(key, bytes);
  asset.sha256 = hash(bytes);
  approvals.find(record => record.assetId === asset.id).sha256 = asset.sha256;
}

it('refuses changed bytes at an immutable origin key', async () => {
  const { publishToLocalOrigin } = await loadBuilder();
  const releaseV1 = await build();
  const emptyOrigin = join(scratch, 'other-origin');
  await mkdir(emptyOrigin);
  const v1WithChangedClip = await build({ edit: changeReviewedClip }, emptyOrigin);
  expect(await publishToLocalOrigin(root, releaseV1, { trustRoot })).toMatchObject({ status: 'promoted' });
  await expect(build({ edit: changeReviewedClip })).rejects.toMatchObject({ code: 'immutable_conflict' });
  expect(await publishToLocalOrigin(root, v1WithChangedClip, { trustRoot }))
    .toMatchObject({ status: 'rejected', reason: 'immutable_conflict' });
  expect(await readFile(join(root, 'artifacts/episodes/1/episode.mp4'))).toEqual(fixture.assetBytes['episode-v1']);
});

it('keeps version 1 installable after the final staged upload fails and rolls forward on retry', async () => {
  const { advertiseLocalRelease, publishToLocalOrigin } = await loadBuilder();
  const { verifyRelease } = await loadVerifier();
  const v1 = await build();
  const v2 = await build({ version: 2 });
  expect(await publishToLocalOrigin(root, v1, { trustRoot })).toMatchObject({ status: 'promoted' });
  await startOrigin();
  const verifyOptions = { trustRoot, readerVersions: { media: ['1'], art: ['1'] } };
  expect(await advertiseLocalRelease(root, v1, { origin, ...verifyOptions })).toMatchObject({ status: 'published' });
  const original = await current();
  const uploads = [];
  const failed = await publishToLocalOrigin(root, v2, {
    trustRoot,
    async upload(path, bytes) {
      uploads.push(path);
      await writeFile(uploads.length === v2.files.size ? join(path, 'fault') : path, bytes, { flag: 'wx' });
    },
  });
  expect(failed).toMatchObject({ status: 'rejected', reason: 'stage_failed' });
  expect(uploads).toHaveLength(v2.files.size);
  expect(await current()).toEqual(original);
  const beforeRetry = await verifyRelease(origin, '2', verifyOptions);
  expect(beforeRetry).toMatchObject({ verified: false });
  const receipt = await verifyRelease(origin, '1', { trustRoot, readerVersions: { media: ['1'], art: ['1'] } });
  expect(receipt).toMatchObject({
    verified: true, catalogVersion: 1, manifestDigest: v1.manifestDigest, origin: origin.href,
    verifiedDigests: v1.catalog.packs.flatMap(pack => pack.items.flatMap(item => item.assets.map(asset => ({
      key: 'artifacts/' + [pack.id, pack.version, asset.path].join('/'), sha256: asset.sha256, bytes: asset.bytes,
    })))).toSorted((a, b) => a.key.localeCompare(b.key)),
  });
  expect(await publishToLocalOrigin(root, v2, { trustRoot })).toMatchObject({ status: 'promoted' });
  expect(await current()).toEqual(original);
  const advertisement = await advertiseLocalRelease(root, v2, { origin, ...verifyOptions });
  expect(advertisement).toMatchObject({
    status: 'published', receipt: { verified: true, catalogVersion: 2, manifestDigest: v2.manifestDigest },
  });
  const recovered = advertisement.receipt;
  expect(await current()).toMatchObject({ catalogVersion: 2, manifestDigest: v2.manifestDigest });
  await recordEvidence('task-13-r1-recovery', {
    failed, stagedUploads: uploads.length, original, beforeRetry, previous: receipt,
    recoveredPointer: await current(), recovered,
  });
});

it('builds identical Fitness and Piano artifacts and clean installs exactly their reviewed files', async () => {
  const { buildRelease, publishToLocalOrigin, readLocalOriginFile } = await loadBuilder();
  const { verifyRelease } = await loadVerifier();
  const first = await build({ guided: true });
  const shuffled = input({ guided: true });
  const second = await buildRelease({
    ...shuffled, files: new Map([...shuffled.files].reverse()), readExistingFile: key => readLocalOriginFile(root, key),
  });
  expect(first.manifestDigest).toBe(second.manifestDigest);
  expect([...first.files]).toEqual([...second.files]);
  expect(first.review.records).toHaveLength(8);
  expect(await publishToLocalOrigin(root, first, { trustRoot })).toMatchObject({ status: 'promoted' });
  await startOrigin();
  const receipt = await verifyRelease(origin, '1', { trustRoot, expectedManifestDigest: first.manifestDigest });
  expect(receipt).toMatchObject({ verified: true, catalogVersion: 1, manifestDigest: first.manifestDigest });
  expect(receipt.verifiedDigests).toHaveLength(8);
  const downloaded = requests.filter(({ key }) => key.startsWith('artifacts/'));
  expect(downloaded.map(({ key }) => key).sort()).toEqual(receipt.verifiedDigests.map(({ key }) => key));
  expect(requests.every(request => request.method === 'GET' && !request.cookie && !request.authorization)).toBe(true);
  const inventory = release => [...release.files].map(([key, bytes]) => ({ key, bytes: bytes.length, sha256: hash(bytes) }));
  await recordEvidence('task-13-deterministic-builds', {
    first: { manifestDigest: first.manifestDigest, files: inventory(first) },
    second: { manifestDigest: second.manifestDigest, files: inventory(second) },
  });
  await recordEvidence('task-13-local-receipt', receipt);
});

it('holds an unreviewed grandchild and rejects a missing project grant before calling the signer', async () => {
  const { buildRelease, readLocalOriginFile } = await loadBuilder();
  const assertRightsFailure = async (editApprovals, code) => {
    let signingCalls = 0;
    await expect(buildRelease({
      ...input({ editApprovals }), readExistingFile: key => readLocalOriginFile(root, key),
      signCatalog: async () => { signingCalls += 1; },
    })).rejects.toMatchObject({ code });
    expect(signingCalls).toBe(0);
  };
  await assertRightsFailure(records => records.splice(records.findIndex(record => record.assetId === 'caption-credit-v1'), 1),
    'missing_nested_review');
  await assertRightsFailure(records => {
    records.find(record => record.assetId === 'caption-credit-v1').grantEvidence = '';
  }, 'missing_project_grant');
});

it('rejects an untrusted review bundle and a known withdrawal before signing the catalog', async () => {
  const { buildRelease, readLocalOriginFile } = await loadBuilder();
  const rogueKey = generateKeyPairSync('ed25519');
  const untrusted = input();
  await expect(buildRelease({
    ...untrusted, trustRoot: { ...trustRoot, reviewPublicKey: rogueKey.publicKey },
    readExistingFile: key => readLocalOriginFile(root, key),
  })).rejects.toMatchObject({ code: 'invalid_review_signature' });
  await expect(build({ revoke: ['caption-credit-v1'] })).rejects.toMatchObject({ code: 'withdrawn' });
});

it('reports a same-length corruption from the local origin as an installer hash mismatch', async () => {
  const { publishToLocalOrigin } = await loadBuilder();
  const { verifyRelease } = await loadVerifier();
  const release = await build({ guided: true });
  expect(await publishToLocalOrigin(root, release, { trustRoot })).toMatchObject({ status: 'promoted' });
  const key = [...release.files.keys()].find(key => key.startsWith('artifacts/piano-intro/') && key.includes('score'));
  const path = join(root, key);
  const bytes = await readFile(path);
  bytes[0] ^= 1;
  await writeFile(path, bytes);
  await startOrigin();
  expect(await verifyRelease(origin, '1', { trustRoot })).toMatchObject({
    verified: false, reason: 'hash_mismatch', catalogVersion: 1, manifestDigest: release.manifestDigest,
  });
});

it('rejects a withdrawn byte digest that returns under a new asset ID', async () => {
  const { publishToLocalOrigin } = await loadBuilder();
  const v1 = await build();
  expect(await publishToLocalOrigin(root, v1, { trustRoot })).toMatchObject({ status: 'promoted' });
  await expect(build({
    version: 2, revoke: ['episode-v1'],
    edit({ catalog, approvals }) {
      catalog.packs[0].items[0].assets[0].id = 'episode-v2';
      approvals.find(entry => entry.assetId === 'episode-v1').assetId = 'episode-v2';
    },
  })).rejects.toMatchObject({ code: 'withdrawn' });
});

it('applies a newer offline withdrawal when verifying an older exact version', async () => {
  const { publishToLocalOrigin } = await loadBuilder();
  const { verifyRelease } = await loadVerifier();
  const release = await build();
  expect(await publishToLocalOrigin(root, release, { trustRoot })).toMatchObject({ status: 'promoted' });
  await startOrigin();
  const { reviewBundle: currentReviewBundle } = input({ version: 2, revoke: ['episode-v1'] });
  expect(await verifyRelease(origin, '1', { trustRoot, currentReviewBundle, readerVersions: { media: ['1'], art: ['1'] } }))
    .toMatchObject({ verified: false, reason: 'withdrawn', catalogVersion: 1, manifestDigest: release.manifestDigest });
  expect(requests.some(({ key }) => key.startsWith('artifacts/episodes/'))).toBe(false);
});

it('requires a release manifest with the draft review placeholders removed', async () => {
  for (const draft of [pack => pack, pack => pack.items[0], pack => pack.items[0].assets[2]]) {
    await expect(build({ edit({ catalog }) {
      draft(catalog.packs[0]).reviewCandidate = { reviewStatus: 'pending-rights' };
    } })).rejects.toMatchObject({ code: 'draft_release_input' });
  }
});

it('keeps unrelated signed policy records out of the selected release and preserves the signed bundle', async () => {
  const { publishToLocalOrigin } = await loadBuilder();
  const { verifyRelease } = await loadVerifier();
  const candidate = input({ guided: true, editApprovals: records => records.push(fixture.completeReview.records[3]) });
  const { buildRelease, readLocalOriginFile } = await loadBuilder();
  const release = await buildRelease({ ...candidate, readExistingFile: key => readLocalOriginFile(root, key) });
  expect(release.review.records).toHaveLength(8);
  expect(release.review.records.some(record => record.assetId === 'poster-v1')).toBe(false);
  expect(release.files.get('releases/1/review.bundle.json')).toEqual(candidate.reviewBundle);
  expect(release.files.has('asset-identities/poster-v1.json')).toBe(false);

  expect(await publishToLocalOrigin(root, release, { trustRoot })).toMatchObject({ status: 'promoted' });
  await startOrigin();
  const receipt = await verifyRelease(origin, '1', { trustRoot, expectedManifestDigest: release.manifestDigest });
  expect(receipt).toMatchObject({ verified: true });
  expect(receipt.verifiedDigests).toHaveLength(8);
  expect(requests.some(({ key }) => key.includes('poster'))).toBe(false);
});

it('enforces a withdrawal recorded for an unrelated policy asset sharing a selected digest', async () => {
  await expect(build({
    revoke: ['withdrawn-alias'],
    editApprovals: records => records.push({ ...records[0], assetId: 'withdrawn-alias' }),
  })).rejects.toMatchObject({ code: 'withdrawn' });
});

it('requires a clean install of the promoted exact release before advancing current', async () => {
  const { advertiseLocalRelease, publishToLocalOrigin } = await loadBuilder();
  const readerVersions = { media: ['1'], art: ['1'] };
  let alter = false;
  let alternateFiles;
  const seenPointers = [];
  await startOrigin(async (key, stored) => {
    if (key.startsWith('artifacts/episodes/2/')) seenPointers.push((await current()).catalogVersion);
    if (alternateFiles?.has(key)) return alternateFiles.get(key);
    if (alter && key === 'artifacts/episodes/2/episode.mp4') {
      const corrupt = Buffer.from(stored);
      corrupt[0] ^= 1;
      return corrupt;
    }
    return stored;
  });
  const v1 = await build();
  expect(await publishToLocalOrigin(root, v1, { trustRoot })).toMatchObject({ status: 'promoted' });
  expect(await current()).toBeNull();
  expect(await advertiseLocalRelease(root, v1, { trustRoot, origin, readerVersions }))
    .toMatchObject({ status: 'published' });
  const v2 = await build({ version: 2 });
  const previous = { catalogVersion: 1, manifestDigest: v1.manifestDigest };
  expect(await advertiseLocalRelease(root, v2, { trustRoot, origin, readerVersions }))
    .toMatchObject({ status: 'rejected', reason: 'release_not_promoted' });
  expect(await current()).toEqual(previous);
  expect(await publishToLocalOrigin(root, v2, { trustRoot })).toMatchObject({ status: 'promoted' });
  expect(await current()).toEqual(previous);
  const absent = await advertiseLocalRelease(root, v2, { trustRoot, readerVersions });
  expect(absent).toMatchObject({ status: 'rejected', reason: 'verification_required' });
  expect(await current()).toEqual(previous);
  alter = true;
  const wrong = await advertiseLocalRelease(root, v2, { trustRoot, origin, readerVersions });
  expect(wrong).toMatchObject({ status: 'rejected', reason: 'hash_mismatch', receipt: { verified: false } });
  expect(await current()).toEqual(previous);

  alter = false;
  const alternateRoot = join(scratch, 'alternate');
  await mkdir(alternateRoot);
  const alternate = await build({ version: 2, edit: changeReviewedClip }, alternateRoot);
  alternateFiles = alternate.files;
  const wrongManifest = await advertiseLocalRelease(root, v2, { trustRoot, origin, readerVersions });
  expect(wrongManifest).toMatchObject({
    status: 'rejected', reason: 'release_identity_mismatch',
    receipt: { verified: false, catalogVersion: 2, manifestDigest: alternate.manifestDigest, verifiedDigests: [] },
  });
  expect(await current()).toEqual(previous);
  const alternatePolicy = await build({
    version: 2,
    editApprovals: records => records.push({ ...records[0], assetId: 'unrelated-review' }),
  }, alternateRoot);
  expect(alternatePolicy.manifestDigest).toBe(v2.manifestDigest);
  alternateFiles = alternatePolicy.files;
  const wrongInventory = await advertiseLocalRelease(root, v2, { trustRoot, origin, readerVersions });
  expect(wrongInventory).toMatchObject({ status: 'rejected', reason: 'incomplete_verification' });
  expect(await current()).toEqual(previous);
  alternateFiles = undefined;
  const correct = await advertiseLocalRelease(root, v2, { trustRoot, origin, readerVersions });
  expect(correct).toMatchObject({
    status: 'published', receipt: { verified: true, catalogVersion: 2, manifestDigest: v2.manifestDigest, origin: origin.href },
  });
  expect(correct.receipt.verifiedDigests).toHaveLength(4);
  expect(correct.receipt.verifiedMetadata).toHaveLength(11);
  expect(seenPointers).toEqual([1, 1, 1, 1, 1, 1, 1]);
  const advertised = await current();
  expect(advertised).toEqual({ catalogVersion: 2, manifestDigest: v2.manifestDigest });
  await recordEvidence('task-13-r1-advertisement', { previous, absent, wrong, wrongManifest, wrongInventory, seenPointers, correct, advertised });
});
