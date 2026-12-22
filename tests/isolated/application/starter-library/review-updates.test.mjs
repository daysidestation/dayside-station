import { execFile, spawn } from 'node:child_process';
import { generateKeyPairSync, sign } from 'node:crypto';
import { mkdtempSync, mkdirSync, readFileSync, realpathSync, renameSync, rmSync, symlinkSync, writeFileSync } from 'node:fs';
import { once } from 'node:events';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { promisify } from 'node:util';
import express from 'express';
import request from 'supertest';
import { afterEach, beforeEach, expect, it, vi } from 'vitest';
import { createAdminRecheck } from '#composition/starterLibrary.mjs';
import { fixture } from '../../../_fixtures/starter-library/catalogFixture.mjs';

const exec = promisify(execFile);
const librarySource = new URL('../../../../__capabilities/starter-library/server/', import.meta.url);
const release = fixture.signFixture();
const { privateKey, publicKey } = generateKeyPairSync('ed25519');
const { privateKey: forgedKey } = generateKeyPairSync('ed25519');
const pin = fixture.catalog;
const originalSubtitle = fixture.completeReview.records.find(({ assetId }) => assetId === 'sub-v1');
const subtitleHash = originalSubtitle.sha256;
const poster = fixture.completeReview.records.find(({ assetId }) => assetId === 'poster-v1');
const allowed = { allowed: true, reason: 'reviewed' };
const withdrawn = { allowed: false, reason: 'withdrawn' };
const accepted = sequence => ({ accepted: true, sequence, reason: 'accepted' });
const refused = (sequence, reason) => ({ accepted: false, sequence, reason });

function canonical(value) {
  if (Array.isArray(value)) return '[' + value.map(canonical).join(',') + ']';
  if (value !== null && typeof value === 'object') {
    return '{' + Object.keys(value).sort().map(key => JSON.stringify(key) + ':' + canonical(value[key])).join(',') + '}';
  }
  return JSON.stringify(value);
}

function bundle(sequence, fields = {}, signer = privateKey) {
  const update = { sequence, reviewedAt: '2026-12-11', records: [], withdrawnAssetIds: [], withdrawnHashes: [], ...fields };
  const signature = sign(null, Buffer.from(canonical(update)), signer).toString('base64');
  return Buffer.from(canonical({ ...update, signature }));
}

let sandbox;
let householdRoot;
let instancePolicyRoot;
let mediaRoot;
beforeEach(() => {
  sandbox = mkdtempSync(join(realpathSync(tmpdir()), 'starter-review-'));
  householdRoot = join(sandbox, 'household');
  instancePolicyRoot = join(sandbox, 'instance-policy');
  mediaRoot = join(sandbox, 'media');
  for (const dir of [householdRoot, instancePolicyRoot, mediaRoot]) mkdirSync(dir, { mode: 0o700 });
});
afterEach(() => rmSync(sandbox, { recursive: true, force: true }));

async function open(options = {}) {
  const { createStarterLibraryStation } = await import('../../../../__backend/src/5_composition/starterLibrary.mjs');
  const runtime = createStarterLibraryStation({
    dataRoot: householdRoot, mediaRoot,
    release: release,
    publicKey: release.publicKey,
    reviewPublicKey: publicKey,
    policyRoot: instancePolicyRoot,
    ...options,
  });
  await runtime.starterLibraryReady;
  return runtime;
}

it('rejects stale review after instance restart', async () => {
  const before = await open();
  const sequence4 = bundle(4, { records: [{ ...poster, title: 'Reviewed fixture poster' }] });
  expect(await before.reviewUpdates.importReviewBundle(sequence4)).toEqual(accepted(4));
  expect(await before.reviewUpdates.importReviewBundle(bundle(5, { withdrawnHashes: [subtitleHash] }))).toEqual(accepted(5));

  renameSync(householdRoot, join(sandbox, 'replaced-household'));
  mkdirSync(householdRoot);
  writeFileSync(join(householdRoot, 'installed-generation.json'), JSON.stringify({ reviewSequence: pin.reviewSequence }));
  const restored = await open();
  expect(await restored.reviewUpdates.importReviewBundle(sequence4)).toEqual(refused(5, 'stale_sequence'));
  expect(await restored.reviewUpdates.importReviewBundle(bundle(6, {}, forgedKey))).toEqual(refused(5, 'invalid_review_signature'));
  expect(restored.reviewUpdates.checkCurrentAsset('relabelled-subtitle', subtitleHash)).toEqual(withdrawn);
  expect(restored.starterLibrary.verifyAsset('episode-v1')).toEqual(withdrawn);
  expect(restored.starterLibrary.readCredits('episode-v1')).toEqual([]);
  expect(restored.starterLibrary.readCatalog().packs.map(({ id }) => id)).toEqual(['artwork']);
  expect(restored.reviewUpdates.readCurrentReview()).toMatchObject({
    reviewSequence: 5, records: expect.arrayContaining([expect.objectContaining({ assetId: poster.assetId, title: 'Reviewed fixture poster' })]),
  });
});

it('enforces ID withdrawals on reviewed bytes, renamed assets and their parents', async () => {
  const current = await open();
  expect(await current.reviewUpdates.importReviewBundle(bundle(4, { withdrawnAssetIds: ['sub-v1'] }))).toEqual(accepted(4));
  const aliased = structuredClone(pin);
  const [episode, subtitle] = aliased.packs[0].items[0].assets;
  episode.children = ['renamed-subtitle-v1'];
  subtitle.id = 'renamed-subtitle-v1';
  const review = structuredClone(fixture.completeReview);
  review.records.find(({ assetId }) => assetId === 'sub-v1').assetId = subtitle.id;
  const restored = await current.openStarterLibrary(fixture.signFixture({ value: aliased, review }));
  expect(restored.verifyAsset(subtitle.id)).toEqual(withdrawn);
  expect(restored.verifyAsset(episode.id)).toEqual(withdrawn);
  expect(current.reviewUpdates.checkCurrentAsset('unlisted-id', subtitleHash)).toEqual(withdrawn);
  expect(await current.reviewUpdates.importReviewBundle(bundle(5, { records: [originalSubtitle] }))).toEqual(accepted(5));
  expect(restored.verifyAsset(episode.id)).toEqual(withdrawn);
});

it('applies superseding records at point of use while preserving license history across rejection', async () => {
  const { reviewUpdates, starterLibrary } = await open();
  const first = { ...poster, title: 'First credit', license: 'CC0-1.0' };
  const second = { ...poster, title: 'Current credit' };
  expect(await reviewUpdates.importReviewBundle(bundle(4, { records: [first] }))).toEqual(accepted(4));
  expect(await reviewUpdates.importReviewBundle(bundle(5, { records: [second] }))).toEqual(accepted(5));
  expect(starterLibrary.readCredits('poster-v1')[0].title).toBe('Current credit');
  const tampered = { ...JSON.parse(bundle(6, { records: [first] })), withdrawnHashes: [poster.sha256] };
  expect(await reviewUpdates.importReviewBundle(Buffer.from(canonical(tampered)))).toEqual(refused(5, 'invalid_review_signature'));
  expect(await reviewUpdates.importReviewBundle(bundle(4))).toEqual(refused(5, 'stale_sequence'));
  const reopened = await open();
  expect(reopened.reviewUpdates.readReviewHistory().map(({ reviewSequence, records }) =>
    [reviewSequence, records.find(({ assetId }) => assetId === poster.assetId)?.title])).toEqual([
      [3, null], [4, 'First credit'], [5, 'Current credit'],
    ]);
  expect(reopened.starterLibrary.verifyAsset('poster-v1')).toEqual(allowed);

  const restricted = { ...second, redistribution: { allowed: false, conditions: [] } };
  expect(await reviewUpdates.importReviewBundle(bundle(6, { records: [restricted] }))).toEqual(accepted(6));
  expect(starterLibrary.verifyAsset('poster-v1')).toEqual({ allowed: false, reason: 'redistribution_not_granted' });
  expect(starterLibrary.verifyAsset('episode-v1')).toEqual({ allowed: false, reason: 'pack_dependency_ineligible' });
  const episodeHash = fixture.completeReview.records.find(({ assetId }) => assetId === 'episode-v1').sha256;
  expect(reviewUpdates.checkCurrentAsset('episode-v1', episodeHash)).toEqual({
    allowed: false, reason: 'pack_dependency_ineligible',
  });
  expect(starterLibrary.readCatalog().packs).toEqual([]);
});

it('uses the same verifier for explicit online and offline updates without fetching on reads', async () => {
  const readReviewUpdate = vi.fn()
    .mockResolvedValueOnce(bundle(4))
    .mockResolvedValueOnce(bundle(5, {}, forgedKey))
    .mockResolvedValueOnce(bundle(4));
  const { reviewUpdates, starterLibrary } = await open({ readReviewUpdate: readReviewUpdate });
  expect(starterLibrary.verifyAsset('episode-v1')).toEqual(allowed);
  expect(readReviewUpdate).not.toHaveBeenCalled();
  expect(await reviewUpdates.refreshReview()).toEqual(accepted(4));
  expect(await reviewUpdates.refreshReview()).toEqual(refused(4, 'invalid_review_signature'));
  expect(await reviewUpdates.importReviewBundle(bundle(5, { withdrawnHashes: [subtitleHash] }))).toEqual(accepted(5));
  expect(await reviewUpdates.refreshReview()).toEqual(refused(5, 'stale_sequence'));
  expect(readReviewUpdate.mock.calls).toEqual([[], [], []]);
});

async function authorityFixture(options) {
  const runtime = await open(options);
  let role = 'sysadmin';
  const checkAuthority = createAdminRecheck({
    accounts: { getAccount: async () => ({ roles: [role] }) },
    sessions: { isActive: sid => sid === 'current' },
    roles: { sysadmin: { apps: ['*'] }, admin: { apps: ['admin'] }, member: { apps: ['school'] } },
  });
  const app = express().use(express.json()).use((req, _res, next) => {
    if (req.get('Fixture-Session')) req.user = { sub: 'operator', sid: req.get('Fixture-Session') };
    next();
  }).use('/admin/starter-library', runtime.createAdminRouter({ checkAuthority }));
  return { app, runtime, setRole: value => { role = value; } };
}

it('requires a current administrator for binary import and online refresh', async () => {
  const source = vi.fn(async () => bundle(4));
  const { app, runtime, setRole } = await authorityFixture({ readReviewUpdate: source });
  const importRequest = () => request(app).post('/admin/starter-library/review/import')
    .set('Content-Type', 'application/octet-stream').send(bundle(5));
  const refresh = () => request(app).post('/admin/starter-library/review/refresh');

  await importRequest().expect(401);
  await importRequest().set('Fixture-Session', 'expired').expect(401);
  setRole('member');
  await importRequest().set('Fixture-Session', 'current').expect(403);
  await refresh().set('Fixture-Session', 'current').expect(403);
  expect(source).not.toHaveBeenCalled();
  expect(runtime.reviewUpdates.readCurrentReview().reviewSequence).toBe(3);

  setRole('admin');
  await refresh().set('Fixture-Session', 'current').expect(200, accepted(4));
  setRole('sysadmin');
  await importRequest().set('Fixture-Session', 'current').expect(200, accepted(5));
  await importRequest().set('Fixture-Session', 'current').expect(409, refused(5, 'stale_sequence'));
});

it('rechecks current household authority after a slow download and before publication', async () => {
  let setRole;
  const read = vi.fn(async () => {
    setRole('member');
    return bundle(4);
  });
  const fixture = await authorityFixture({ readReviewUpdate: read });
  setRole = fixture.setRole;
  await request(fixture.app).post('/admin/starter-library/review/refresh')
    .set('Fixture-Session', 'current').expect(403);
  expect(read).toHaveBeenCalledOnce();
  expect(fixture.runtime.reviewUpdates.readCurrentReview().reviewSequence).toBe(3);
});

const encodedKey = publicKey.export({ type: 'spki', format: 'pem' });
const worker = `
    import { createStarterLibraryRuntime } from ${JSON.stringify(new URL('public.mjs', librarySource).href)};
    const [root, data, key, bytes, mode] = process.argv.slice(1);
    const { reviewUpdates } = createStarterLibraryRuntime({
      policyRoot: root, householdRoot: data, reviewPublicKey: key,
    });
    const authorize = mode === 'block' ? () => {
      process.stdout.write('writer-locked');
      return new Promise(() => { setInterval(() => {}, 1000); });
    } : undefined;
    process.stdout.write(JSON.stringify(await reviewUpdates.importReviewBundle(Buffer.from(bytes, 'base64'), { authorize })));
  `;

function writerArgs(bytes, mode = 'write') {
  return ['--input-type=module', '-e', worker, instancePolicyRoot, householdRoot, encodedKey, bytes.toString('base64'), mode];
}

it('serializes conflicting updates from independent processes and reopens the winner', async () => {
  const contenders = [
    bundle(4, { withdrawnHashes: [subtitleHash] }),
    bundle(4, { withdrawnHashes: [poster.sha256] }),
  ];
  const results = await Promise.all(contenders.map(bytes => exec(process.execPath, writerArgs(bytes)).then(({ stdout }) => JSON.parse(stdout))));
  expect(results).toContainEqual(accepted(4));
  expect(results).toContainEqual(refused(4, 'stale_sequence'));
  const winningHash = [subtitleHash, poster.sha256][results.findIndex(result => result.accepted)];
  const { reviewUpdates } = await open();
  expect(reviewUpdates.checkCurrentAsset('relabelled', winningHash)).toEqual(withdrawn);
  expect(reviewUpdates.readCurrentReview().reviewSequence).toBe(4);
});

it('fails closed when the policy root is absent, overlaps household state or uses a symbolic link', async () => {
  const link = join(sandbox, 'policy-link');
  symlinkSync(instancePolicyRoot, link);
  const overlap = join(householdRoot, 'policy');
  const reverseOverlap = sandbox;
  mkdirSync(overlap);
  for (const root of [undefined, overlap, reverseOverlap, link, join(sandbox, 'absent-policy')]) {
    const runtime = await open({ policyRoot: root });
    expect(runtime.starterLibrary.readCatalog().packs).toEqual([]);
    expect(runtime.starterLibrary.verifyAsset('episode-v1')).toEqual({ allowed: false, reason: 'policy_unavailable' });
    expect((await runtime.reviewUpdates.importReviewBundle(bundle(4))).reason).toBe('policy_unavailable');
  }
});

it('retains the digest of a withdrawn signed catalog ID that had no baseline review', async () => {
  const olderRelease = fixture.signFixture({ review: fixture.missingSubtitleReview, value: pin });
  const current = await open({ release: olderRelease });
  expect(await current.reviewUpdates.importReviewBundle(bundle(4, { withdrawnAssetIds: ['sub-v1'] }))).toEqual(accepted(4));
  const relabelledCatalog = structuredClone(pin);
  const [episode, subtitle] = relabelledCatalog.packs[0].items[0].assets;
  episode.children = ['relabelled-subtitle'];
  subtitle.id = 'relabelled-subtitle';
  const relabelledReview = structuredClone(fixture.completeReview);
  relabelledReview.records.find(({ assetId }) => assetId === 'sub-v1').assetId = subtitle.id;
  const reopened = await open({ release: fixture.signFixture({ value: relabelledCatalog, review: relabelledReview }) });
  expect(reopened.reviewUpdates.checkCurrentAsset(subtitle.id, subtitle.sha256)).toEqual(withdrawn);
  expect(reopened.starterLibrary.verifyAsset(episode.id)).toEqual(withdrawn);
});

it('holds configured assets if the ledger is replaced by a symlink or contains corrupt data', async () => {
  const first = await open();
  expect(await first.reviewUpdates.importReviewBundle(bundle(4, { withdrawnHashes: [subtitleHash] }))).toEqual(accepted(4));
  const ledger = join(instancePolicyRoot, 'starter-library-review.json');
  const moved = join(sandbox, 'old-ledger');
  renameSync(ledger, moved);
  symlinkSync(moved, ledger);
  const aliased = await open();
  expect(aliased.starterLibrary.verifyAsset('episode-v1')).toEqual({ allowed: false, reason: 'policy_unavailable' });
  expect(await aliased.reviewUpdates.importReviewBundle(bundle(5))).toEqual(refused(0, 'policy_unavailable'));
  rmSync(ledger);
  writeFileSync(ledger, '{"schemaVersion":1}');
  const corrupt = await open();
  expect(corrupt.starterLibrary.readCatalog().packs).toEqual([]);
  expect(await corrupt.reviewUpdates.importReviewBundle(bundle(5))).toEqual(refused(0, 'policy_unavailable'));
});


it('recovers the last accepted policy when a competing process dies before publication', async () => {
  const { reviewUpdates } = await open();
  expect(await reviewUpdates.importReviewBundle(bundle(4, { withdrawnHashes: [subtitleHash] }))).toEqual(accepted(4));
  const attempted = bundle(5, { withdrawnHashes: [poster.sha256] });
  const writer = spawn(process.execPath, writerArgs(attempted, 'block'), { stdio: ['ignore', 'pipe', 'pipe'] });
  const exited = once(writer, 'exit');
  try {
    const ready = once(writer.stdout, 'data').then(([entry]) => entry.toString());
    expect(await Promise.race([ready, exited])).toBe('writer-locked');
    expect(reviewUpdates.readCurrentReview().reviewSequence).toBe(4);
  } finally {
    writer.kill('SIGKILL');
    await exited;
  }
  expect(reviewUpdates.checkCurrentAsset('relabelled', subtitleHash)).toEqual(withdrawn);
  expect(await reviewUpdates.importReviewBundle(attempted)).toEqual(accepted(5));
  expect(reviewUpdates.checkCurrentAsset('relabelled', poster.sha256)).toEqual(withdrawn);
});

function relabelledSubtitleRelease() {
  const manifest = structuredClone(pin);
  const [episode, subtitle] = manifest.packs[0].items[0].assets;
  subtitle.id = 'relabelled-subtitle';
  episode.children = [subtitle.id];
  const review = structuredClone(fixture.completeReview);
  review.records.find(({ assetId }) => assetId === 'sub-v1').assetId = subtitle.id;
  return fixture.signFixture({ value: manifest, review });
}

it('retains the edition digest of every historical verified pin without a configured base release', async () => {
  const station = await open({ release: undefined });
  const earlier = await station.openStarterLibrary(release);
  expect(earlier.verifyAsset('episode-v1')).toEqual(allowed);
  const anotherSession = await open({ release: undefined });
  expect(await anotherSession.reviewUpdates.importReviewBundle(bundle(5, { withdrawnAssetIds: ['sub-v1'] }))).toEqual(accepted(5));
  expect(earlier.verifyAsset('episode-v1')).toEqual(withdrawn);

  const restored = await open({ release: undefined });
  const aliased = await restored.openStarterLibrary(relabelledSubtitleRelease());
  expect(aliased.verifyAsset('episode-v1')).toEqual(withdrawn);
  expect(aliased.verifyAsset('relabelled-subtitle')).toEqual(withdrawn);
  expect(restored.reviewUpdates.checkCurrentAsset('another-alias', subtitleHash)).toEqual(withdrawn);
});

it('keeps an initialized station closed across restart when its ledger file is missing', async () => {
  const station = await open();
  expect(await station.reviewUpdates.importReviewBundle(bundle(5, { withdrawnHashes: [subtitleHash] }))).toEqual(accepted(5));
  rmSync(join(instancePolicyRoot, 'starter-library-review.json'));
  expect(station.starterLibrary.verifyAsset('episode-v1')).toEqual({ allowed: false, reason: 'policy_unavailable' });

  const reopened = await open();
  expect(reopened.starterLibrary.verifyAsset('episode-v1')).toEqual({ allowed: false, reason: 'policy_unavailable' });
  expect(await reopened.reviewUpdates.importReviewBundle(bundle(4))).toEqual(refused(0, 'policy_unavailable'));
});

it('requires pinned media and dependency context before making a positive asset decision', async () => {
  const station = await open({ release: undefined });
  const video = { ...fixture.completeReview.records.find(({ assetId }) => assetId === 'episode-v1'),
    recordedUse: { allowed: false, conditions: [] } };
  expect(await station.reviewUpdates.importReviewBundle(bundle(4, { records: [video] }))).toEqual(accepted(4));
  expect(station.reviewUpdates.checkCurrentAsset(video.assetId, video.sha256)).toEqual({
    allowed: false, reason: 'catalog_context_required',
  });
  const pinned = await station.openStarterLibrary(release);
  expect(pinned.verifyAsset(video.assetId)).toEqual({ allowed: false, reason: 'recorded_use_not_granted' });
});

it('downloads only the server-configured review URL after a current operator explicitly refreshes', async () => {
  const fetchReview = vi.fn()
    .mockResolvedValueOnce(new Response(bundle(4)))
    .mockResolvedValueOnce(new Response(bundle(5, {}, forgedKey)))
    .mockResolvedValueOnce(new Response(null, { status: 302, headers: { location: 'https://unapproved.invalid/' } }))
    .mockResolvedValueOnce(new Response('oversized', { headers: { 'Content-Length': String(9 * 1024 * 1024) } }))
    .mockResolvedValueOnce(new Response(new Uint8Array(8 * 1024 * 1024 + 1)));
  const source = 'https://release.example.invalid/starter/review.json';
  const { app, runtime } = await authorityFixture({
    reviewUrl: source, reviewFetch: fetchReview,
  });
  expect(runtime.starterLibrary.verifyAsset('episode-v1')).toEqual(allowed);
  expect(fetchReview).not.toHaveBeenCalled();
  const refresh = () => request(app).post('/admin/starter-library/review/refresh')
    .set('Cookie', 'private=fixture')
    .set('Authorization', 'Bearer fixture')
    .send({ url: 'https://untrusted.invalid/', household: 'private-fixture' });
  await refresh().expect(401);
  expect(fetchReview).not.toHaveBeenCalled();
  await refresh().set('Fixture-Session', 'current').expect(200, accepted(4));
  await refresh().set('Fixture-Session', 'current').expect(400, refused(4, 'invalid_review_signature'));
  await refresh().set('Fixture-Session', 'current').expect(502, refused(4, 'review_source_unavailable'));
  await refresh().set('Fixture-Session', 'current').expect(502, refused(4, 'review_source_unavailable'));
  await refresh().set('Fixture-Session', 'current').expect(502, refused(4, 'review_source_unavailable'));
  for (const [url, options] of fetchReview.mock.calls) {
    expect(String(url)).toBe(source);
    expect(options).toMatchObject({
      method: 'GET', redirect: 'error', credentials: 'omit', referrerPolicy: 'no-referrer',
      headers: { Accept: 'application/octet-stream, application/json' },
    });
    expect(Object.keys(options.headers)).toEqual(['Accept']);
    expect(options).not.toHaveProperty('body');
  }
  expect(runtime.reviewUpdates.readCurrentReview().reviewSequence).toBe(4);
});


it('denies a digest learned after its ID was withdrawn and retains that association after restart', async () => {
  const station = await open({ release: undefined });
  expect(await station.reviewUpdates.importReviewBundle(bundle(5, { withdrawnAssetIds: ['sub-v1'] }))).toEqual(accepted(5));
  const observed = await station.openStarterLibrary(release);
  expect(observed.verifyAsset('episode-v1')).toEqual(withdrawn);
  const reopened = await open({ release: undefined });
  const aliased = await reopened.openStarterLibrary(relabelledSubtitleRelease());
  expect(aliased.verifyAsset('episode-v1')).toEqual(withdrawn);
});

it('requires an approved configured HTTPS source and never requests private or credentialed URLs', async () => {
  const fetchReview = vi.fn(async () => new Response(bundle(4)));
  for (const [url, reason] of [
    [undefined, 'review_source_unconfigured'],
    ['http://release.example.invalid/review', 'review_source_unavailable'],
    ['https://127.0.0.1/review', 'review_source_unavailable'],
    ['https://user:secret@release.example.invalid/review', 'review_source_unavailable'],
    ['https://release.example.invalid/review?household=secret', 'review_source_unavailable'],
  ]) {
    const { reviewUpdates } = await open({
      release: undefined, reviewUrl: url, reviewFetch: fetchReview,
    });
    expect(await reviewUpdates.refreshReview()).toEqual(refused(0, reason));
  }
  expect(fetchReview).not.toHaveBeenCalled();
});

it('migrates earlier ledger state to a durable initialized station', async () => {
  const station = await open({ release: undefined });
  expect(await station.reviewUpdates.importReviewBundle(bundle(5, { withdrawnHashes: [subtitleHash] }))).toEqual(accepted(5));
  const ledger = join(instancePolicyRoot, 'starter-library-review.json');
  const marker = join(instancePolicyRoot, 'starter-library-review.initialized');
  const { catalogPins: _catalogPins, ...earlier } = JSON.parse(readFileSync(ledger, 'utf8'));
  writeFileSync(ledger, JSON.stringify({ ...earlier, schemaVersion: 1 }));
  rmSync(marker);

  const migrated = await open({ release: undefined });
  expect(migrated.reviewUpdates.checkCurrentAsset('renamed', subtitleHash)).toEqual(withdrawn);
  expect(readFileSync(marker)).toEqual(Buffer.alloc(0));
  rmSync(ledger);
  const reopened = await open({ release: undefined });
  expect(await reopened.reviewUpdates.importReviewBundle(bundle(4))).toEqual(refused(0, 'policy_unavailable'));
});

function artworkPin(sequence, records = [poster]) {
  const value = { ...pin, reviewSequence: sequence, packs: pin.packs.filter(pack => pack.id === 'artwork') };
  return fixture.signFixture({ value, review: { schemaVersion: 1, reviewSequence: sequence, records } });
}

const restrictedPoster = { ...poster, redistribution: { allowed: false, conditions: [] } };
const conflict = { allowed: false, reason: 'review_conflict' };

it.each(['pin first', 'update first'])('accepts the first withdrawal even when a catalog has its sequence (%s)', async order => {
  const update = bundle(5, { withdrawnAssetIds: ['sub-v1'] });
  const station = await open({ readReviewUpdate: async () => update });
  const register = () => station.openStarterLibrary(artworkPin(5));
  if (order === 'pin first') {
    const artwork = await register();
    expect(artwork.verifyAsset('poster-v1')).toEqual(allowed);
    expect(station.reviewUpdates.readCurrentReview().reviewSequence).toBe(5);
  }
  const result = order === 'pin first' ? await station.reviewUpdates.refreshReview()
    : await station.reviewUpdates.importReviewBundle(update);
  expect(result).toEqual(accepted(5));
  if (order === 'update first') await register();
  expect(station.starterLibrary.verifyAsset('episode-v1')).toEqual(withdrawn);
  expect(station.reviewUpdates.readCurrentReview().records.map(({ assetId }) => assetId)).not.toContain('sub-v1');
  const restored = await open();
  expect(await restored.reviewUpdates.importReviewBundle(update)).toEqual(refused(5, 'stale_sequence'));
  expect(restored.starterLibrary.verifyAsset('episode-v1')).toEqual(withdrawn);
});

it.each(['pin first', 'update first'])('holds differing records from a signed pin and update at the same sequence (%s)', async order => {
  const station = await open();
  const update = bundle(4, { records: [restrictedPoster] });
  let pinned;
  if (order === 'pin first') pinned = await station.openStarterLibrary(artworkPin(4));
  expect(await station.reviewUpdates.importReviewBundle(update)).toEqual(accepted(4));
  pinned ??= await station.openStarterLibrary(artworkPin(4));
  expect(pinned.verifyAsset('poster-v1')).toEqual(conflict);
  expect(pinned.readCredits('poster-v1')).toEqual([]);
  expect(station.reviewUpdates.checkCurrentAsset('poster-v1', poster.sha256)).toEqual(conflict);
  expect(station.reviewUpdates.readCurrentReview().records.map(({ assetId }) => assetId)).not.toContain(poster.assetId);
  expect(station.starterLibrary.verifyAsset('episode-v1')).toEqual({ allowed: false, reason: 'pack_dependency_ineligible' });

  const restored = await open();
  const laterPin = await restored.openStarterLibrary(artworkPin(5));
  expect(laterPin.verifyAsset('poster-v1')).toEqual(conflict);
  expect(await restored.reviewUpdates.importReviewBundle(bundle(6, { records: [poster] }))).toEqual(accepted(6));
  expect(pinned.verifyAsset('poster-v1')).toEqual(allowed);
  expect(laterPin.verifyAsset('poster-v1')).toEqual(allowed);
});

it.each([[restrictedPoster, poster], [poster, restrictedPoster]])(
  'holds equal-sequence pin disagreements and retains disjoint records',
  async (first, second) => {
    const station = await open();
    const firstPin = await station.openStarterLibrary(artworkPin(4, [first]));
    const secondPin = await station.openStarterLibrary(artworkPin(4, [second, originalSubtitle]));
    expect(firstPin.verifyAsset('poster-v1')).toEqual(conflict);
    expect(secondPin.verifyAsset('poster-v1')).toEqual(conflict);
    const episodes = { ...pin.packs.find(pack => pack.id === 'episodes'), requires: [] };
    const unrelated = await station.openStarterLibrary(fixture.signFixture({
      value: { ...pin, reviewSequence: 4, packs: [episodes] },
      review: {
        schemaVersion: 1, reviewSequence: 4,
        records: fixture.completeReview.records.filter(({ assetId }) => assetId !== poster.assetId),
      },
    }));
    expect(unrelated.verifyAsset('sub-v1')).toEqual(allowed);
    expect(station.reviewUpdates.readCurrentReview().records).toContainEqual(originalSubtitle);
    expect(station.reviewUpdates.readReviewHistory().filter(({ reviewSequence }) => reviewSequence === 4)).toHaveLength(3);
  },
);

it('uses identical same-sequence records and keeps a denied use held across later catalog pins', async () => {
  const station = await open();
  const restrictive = await station.openStarterLibrary(artworkPin(4, [restrictedPoster]));
  expect(await station.reviewUpdates.importReviewBundle(bundle(4, { records: [restrictedPoster] }))).toEqual(accepted(4));
  const expectedDenial = { allowed: false, reason: 'redistribution_not_granted' };
  expect(restrictive.verifyAsset('poster-v1')).toEqual(expectedDenial);
  const later = await station.openStarterLibrary(artworkPin(6));
  expect(later.verifyAsset('poster-v1')).toEqual(expectedDenial);
  expect(station.reviewUpdates.checkCurrentAsset('poster-v1', poster.sha256)).toEqual(expectedDenial);
  expect(await station.reviewUpdates.importReviewBundle(bundle(7, { records: [poster] }))).toEqual(accepted(7));
  expect(later.verifyAsset('poster-v1')).toEqual(allowed);
});

const missingNested = { allowed: false, reason: 'missing_nested_review' };
const incompletePin = fixture.signFixture({ review: fixture.missingSubtitleReview });

it('requires a strictly newer explicit review of the exact missing nested asset', async () => {
  const { starterLibrary, reviewUpdates } = await open({ release: incompletePin });
  expect(starterLibrary.verifyAsset('episode-v1')).toEqual(missingNested);
  for (const sequence of [2, 3]) {
    expect(await reviewUpdates.importReviewBundle(bundle(sequence, { records: [originalSubtitle] }))).toEqual(accepted(sequence));
    expect(starterLibrary.verifyAsset('episode-v1')).toEqual(missingNested);
    expect(starterLibrary.readCredits('episode-v1')).toEqual([]);
  }

  expect(await reviewUpdates.importReviewBundle(bundle(4, { records: [poster] }))).toEqual(accepted(4));
  expect(starterLibrary.verifyAsset('episode-v1')).toEqual(missingNested);
  const exactGrant = bundle(5, { records: [originalSubtitle] });
  expect(await reviewUpdates.importReviewBundle(exactGrant)).toEqual(accepted(5));
  expect(starterLibrary.verifyAsset('episode-v1')).toEqual(allowed);
  expect(starterLibrary.readCredits('episode-v1')).toEqual(expect.arrayContaining([
    expect.objectContaining({ assetId: 'sub-v1', sha256: subtitleHash }),
  ]));
});

it.each(['complete first', 'incomplete first'])('keeps the missing review pinned when another release supplies a grant (%s)', async order => {
  const station = await open({ release: undefined });
  const openIncomplete = () => station.openStarterLibrary(incompletePin);
  let incomplete;
  if (order === 'incomplete first') incomplete = await openIncomplete();
  const complete = await station.openStarterLibrary(release);
  incomplete ??= await openIncomplete();
  expect(complete.verifyAsset('episode-v1')).toEqual(allowed);
  expect(incomplete.verifyAsset('episode-v1')).toEqual(missingNested);

  const laterReview = { ...fixture.completeReview, reviewSequence: 4 };
  const later = await station.openStarterLibrary(fixture.signFixture({
    value: { ...pin, reviewSequence: 4 }, review: laterReview,
  }));
  expect(later.verifyAsset('episode-v1')).toEqual(allowed);
  const restored = await open({ release: incompletePin });
  expect(restored.starterLibrary.verifyAsset('episode-v1')).toEqual(missingNested);
  expect(restored.starterLibrary.readCatalog().packs.map(({ id }) => id)).toEqual(['artwork']);
});

it('does not fill a missing review with a newer grant for different edition bytes', async () => {
  const { starterLibrary, reviewUpdates } = await open({ release: incompletePin });
  expect(await reviewUpdates.importReviewBundle(bundle(4, { records: [
    { ...originalSubtitle, editionId: 'different-cut', sha256: '8'.repeat(64) },
  ] }))).toEqual(accepted(4));
  expect(starterLibrary.verifyAsset('episode-v1')).toEqual(missingNested);
});

it('still applies older signed restrictions and permanent withdrawals to a newer pin', async () => {
  const { starterLibrary, reviewUpdates } = await open();
  const restricted = { ...originalSubtitle, recordedUse: { allowed: false, conditions: [] } };
  expect(await reviewUpdates.importReviewBundle(bundle(1, { records: [restricted] }))).toEqual(accepted(1));
  expect(starterLibrary.verifyAsset('episode-v1')).toEqual({ allowed: false, reason: 'recorded_use_not_granted' });
  expect(await reviewUpdates.importReviewBundle(bundle(2, { withdrawnHashes: [subtitleHash] }))).toEqual(accepted(2));
  expect(starterLibrary.verifyAsset('episode-v1')).toEqual(withdrawn);
  expect(await reviewUpdates.importReviewBundle(bundle(4, { records: [originalSubtitle] }))).toEqual(accepted(4));
  expect(starterLibrary.verifyAsset('episode-v1')).toEqual(withdrawn);
});
