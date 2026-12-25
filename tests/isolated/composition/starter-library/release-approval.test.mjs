import { once } from 'node:events';
import { createServer } from 'node:http';
import { createHash, generateKeyPairSync, sign, verify } from 'node:crypto';
import { mkdir, mkdtemp, realpath, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { dirname, join } from 'node:path';
import { afterEach, beforeEach, expect, it, vi } from 'vitest';
import { encodeCanonicalJson } from '../../../../__capabilities/starter-library/server/adapters/CatalogSignature.mjs';
import { buildRelease, readLocalOriginFile, releaseLayout } from '../../../../tools/scripts/starter-library/build-release.mjs';
import { verifyApprovedRelease, verifyRelease } from '../../../../tools/scripts/starter-library/verify-release.mjs';
import { canPublishRelease, publishApprovedRelease } from '../../../../tools/scripts/starter-library/release-approval.mjs';
import { createOfflineLibrary } from '../../../_fixtures/starter-library/offlineCatalog.mjs';
import { memoryBucket } from '../../../_fixtures/starter-library/memoryBucket.mjs';
import { createDownloads } from '../../../../__capabilities/starter-library/services/download/Downloads.mjs';
import { createR2Destination } from '../../../../tools/scripts/starter-library/r2-destination.mjs';
import request from '../../../_lib/memory-http/request.mjs';
import { readerApplication } from '../../../_lib/starter-library/readerApplication.mjs';
import { assignLearningUnit, guidedReaders } from '../../../_lib/starter-library/guidedReaders.mjs';

const origin = 'http://127.0.0.1:51999/';
const digest = bytes => createHash('sha256').update(bytes).digest('hex');
const ownerFile = digest('local audio');
let server, root, fixture, release, next, later, policy, approval;

// Unit-test observations only. Never write them to an evidence directory.
function observations(release) {
  const kinds = new Set(['movie', 'episode', 'track', 'score', 'workout', 'course', 'lesson', 'artwork', 'book']);
  const readers = release.catalog.packs.map(pack => {
    const item = pack.items.find(item => kinds.has(item.kind));
    return {
      category: pack.category, itemId: item.alias ?? 'starter:' + item.id, passed: true,
      credits: item.assets.map(asset => ({ assetId: asset.id, sha256: asset.sha256, editionId: asset.editionId })),
    };
  });
  const categories = readers.map(reader => reader.category).sort();
  const closed = { play: 404, cover: 404, manifest: 404, pages: [404, 404] };
  return {
    browser: { installed: categories, afterUpdate: [...categories], externalRequests: 0, pageErrors: 0 },
    withdrawnEpisode: { play: 404, current: 404, oldPin: 404, nextEpisode: 200 },
    withdrawnArtwork: { current: 404, oldPin: 404, secondWork: 200 },
    withdrawnBook: { current: closed, oldPin: structuredClone(closed) },
    source: 'synthetic', manifestDigest: release.manifestDigest, readers, afterUpdate: structuredClone(readers),
    personalFileDigests: { before: [ownerFile], after: [ownerFile] }, progressCounts: { before: 1, after: 1 },
    staleReview: { accepted: false, sequence: 3, reason: 'stale_sequence' },
    heldTitleVisible: false, withdrawnUrlStatus: 404, unexpectedNetworkRequests: 0, startupRequests: 0,
    heldProposal: { itemId: 'starter:tv/s01/e03', eligibleItemId: 'starter:tv/s01/e02', releaseDenial: 'missing_review',
      search: false, catalog: false, eligibleSearch: true, eligibleCatalog: true },
  };
}

function rehearsalPolicy(candidate, updateRelease) {
  const initial = releaseLayout(candidate.catalog).assets;
  const updated = releaseLayout(updateRelease.catalog).assets;
  return { origin, trustRoot: fixture.trustRoot, currentReviewBundle: candidate.reviewBundle, updateRelease,
    evidence: { ...observations(candidate), afterUpdate: observations(updateRelease).readers,
      updateManifestDigest: updateRelease.manifestDigest,
      staleReview: { accepted: false, sequence: updateRelease.catalog.reviewSequence + 1, reason: 'stale_sequence' },
      verifiedDownloads: new Set([...initial.keys(), ...updated.keys()]).size,
    },
  };
}

function decision(candidate, context) {
  return {
    decision: 'rehearse', origin: context.origin, catalogVersion: candidate.catalog.catalogVersion,
    manifestDigest: candidate.manifestDigest, reviewSequence: candidate.catalog.reviewSequence,
    evidenceSha256: digest(encodeCanonicalJson(context.evidence)),
  };
}

beforeEach(async () => {
  root = await mkdtemp(join(await realpath(tmpdir()), 'release-approval-'));
  const stage = join(root, 'stage');
  await mkdir(stage);
  fixture = await createOfflineLibrary(stage);
  release = fixture.release;
  next = await fixture.nextRelease();
  later = await fixture.nextRelease(3);
  policy = rehearsalPolicy(release, next);
  approval = decision(release, policy);
});
afterEach(async () => {
  if (server) await new Promise(resolve => server.close(resolve));
  server = null;
  if (root) await rm(root, { recursive: true, force: true });
});

it('refuses authorization for an older manifest', () => {
  expect(canPublishRelease(release, approval, policy)).toBe(true);
  expect(canPublishRelease(next, approval, rehearsalPolicy(next, later))).toBe(false);
});

it('makes no destination calls before approving the exact version, origin, review and evidence', async () => {
  const action = vi.fn();
  const destination = { origin, read: action, beginStage: action };
  const checked = { ...policy, readCurrentReview: action, signPointer: action, exerciseOffline: action };
  const blocked = [
    null, {}, { ...approval, decision: 'publish' }, { ...approval, origin: origin + 'elsewhere/' },
    { ...approval, manifestDigest: next.manifestDigest }, { ...approval, catalogVersion: 2 },
    { ...approval, reviewSequence: 2 }, { ...approval, evidenceSha256: digest('different proof') },
  ];
  for (const incomplete of blocked) {
    expect(await publishApprovedRelease(release, incomplete, checked, destination)).toEqual({ status: 'held' });
  }
  expect(await publishApprovedRelease(release, approval, checked, { ...destination, origin: origin + 'other/' }))
    .toEqual({ status: 'held' });
  expect(await publishApprovedRelease(release, approval, checked, { origin, read: action, putIfAbsent: action, replacePointer: action }))
    .toEqual({ status: 'held' });
  expect(await publishApprovedRelease(release, approval, { ...checked, exerciseOffline: undefined }, destination))
    .toEqual({ status: 'held' });
  expect(action).not.toHaveBeenCalled();
  for (const value of blocked) expect(canPublishRelease(release, value, policy)).toBe(false);
});

it('rejects an incomplete reader matrix even if its digest was copied into the decision', () => {
  for (const change of [
    row => row.readers.pop(),
    row => { row.readers[0] = row.readers[1]; },
    row => { row.readers[0].passed = false; },
    row => { row.readers[0].itemId = 'starter:other-item'; },
    row => { row.readers[1].credits[0].sha256 = digest('other'); },
    row => { row.readers[0].credits = []; },
    row => { row.afterUpdate[0].passed = false; },
    row => { row.startupRequests = 1; },
    row => { row.verifiedDownloads = 0; },
    row => { row.heldTitleVisible = true; },
    row => { row.heldProposal.itemId = row.heldProposal.eligibleItemId; },
    row => { row.heldProposal.eligibleSearch = false; },
    row => { row.unexpectedNetworkRequests = 1; },
    row => { row.withdrawnUrlStatus = 200; },
    row => { delete row.browser; },
    row => { row.browser.installed[1] = row.browser.installed[0]; },
    row => { row.browser.afterUpdate.pop(); },
    row => { row.browser.externalRequests = 1; },
    row => { row.browser.pageErrors = 1; },
    row => { row.withdrawnEpisode.play = 200; },
    row => { row.withdrawnEpisode.current = 200; },
    row => { row.withdrawnEpisode.oldPin = 200; },
    row => { row.withdrawnEpisode.nextEpisode = 404; },
    row => { row.withdrawnArtwork.current = 200; },
    row => { row.withdrawnArtwork.oldPin = 200; },
    row => { row.withdrawnArtwork.secondWork = 404; },
    row => { row.withdrawnBook.current.play = 200; },
    row => { row.withdrawnBook.oldPin.manifest = 200; },
    row => { row.withdrawnBook.current.cover = 200; },
    row => { row.withdrawnBook.oldPin.pages[1] = 200; },
    row => { row.withdrawnBook.current.pages.pop(); },
    row => { row.staleReview.accepted = true; },
    row => { row.progressCounts.after = 0; },
    row => { row.personalFileDigests.after[0] = digest('changed'); },
  ]) {
    const context = { ...policy, evidence: structuredClone(policy.evidence) };
    change(context.evidence);
    expect(canPublishRelease(release, decision(release, context), context)).toBe(false);
  }
});

it('revalidates the actual bytes, pinned keys and current signed review before allowing a write', () => {
  for (const currentReviewBundle of [undefined, next.reviewBundle, fixture.withdraw(['film-caption'], [])]) {
    expect(canPublishRelease(release, approval, { ...policy, currentReviewBundle })).toBe(false);
  }
  const wrong = { ...policy.trustRoot, catalogPublicKey: policy.trustRoot.reviewPublicKey };
  expect(canPublishRelease(release, approval, { ...policy, trustRoot: wrong })).toBe(false);
  const files = new Map(release.files);
  files.set('household/extra.json', Buffer.from('{}'));
  expect(canPublishRelease({ ...release, files }, approval, policy)).toBe(false);
  files.delete('household/extra.json');
  files.set('artifacts/films/1/video.mp4', Buffer.from('changed'));
  expect(canPublishRelease({ ...release, files }, approval, policy)).toBe(false);
});

// The public map swaps snapshots synchronously with the latest-review and
// pointer comparisons. Stage bytes live on disk behind the writer handle.
async function localDestination({ hidden = () => false, pointerForReader, afterPut, beforeCommit, afterCommit } = {}) {
  let publicFiles = new Map();
  let latest;
  const read = async key => publicFiles.has(key) ? Buffer.from(publicFiles.get(key)) : null;
  const setReview = bundle => { latest = Buffer.from(bundle); };
  const events = [];
  server = createServer(async (req, res) => {
    if (req.method !== 'GET' || req.headers.authorization || req.headers.cookie) return res.writeHead(400).end();
    const key = req.url.slice(1);
    if (key.endsWith('/inventory.json')) events.push('verify');
    const bytes = hidden(key) ? null : key === 'current.json' && pointerForReader
      ? pointerForReader() : await read(key);
    if (!bytes) return res.writeHead(404).end();
    res.writeHead(200, { 'Content-Length': bytes.length }).end(bytes);
  }).listen(0, '127.0.0.1');
  await once(server, 'listening');
  const origin = 'http://127.0.0.1:' + server.address().port + '/';
  const destination = {
    origin, read,
    async beginStage() {
      const folder = await mkdtemp(join(root, 'private-stage-'));
      const readStage = key => readLocalOriginFile(folder, key);
      return {
        read: readStage,
        async putIfAbsent(key, bytes) {
          events.push(key);
          const file = join(folder, key);
          await mkdir(dirname(file), { recursive: true });
          await writeFile(file, bytes, { flag: 'wx' });
          await afterPut?.({ key, setReview, read });
        },
        async commit({ expectedPointer, pointer, expectedReviewBundle, expectedFiles }) {
          const staged = new Map();
          for (const [key, expected] of expectedFiles) {
            const bytes = await readStage(key);
            if (!bytes || bytes.length !== expected.bytes || digest(bytes) !== expected.sha256) return false;
            staged.set(key, bytes);
          }
          await beforeCommit?.({ setReview, advertise: bytes => publicFiles.set('current.json', bytes) });
          const current = publicFiles.get('current.json');
          if (!latest?.equals(expectedReviewBundle) || (current ? !expectedPointer?.equals(current) : expectedPointer != null)) {
            return false;
          }
          for (const [key, bytes] of staged) {
            if (publicFiles.has(key) && !publicFiles.get(key).equals(bytes)) return false;
          }
          publicFiles = new Map([...publicFiles, ...staged, ['current.json', pointer]]);
          events.push('commit');
          await afterCommit?.({ setReview });
          return true;
        },
        discard: () => rm(folder, { force: true, recursive: true }),
      };
    },
  };
  const context = candidate => {
    setReview(candidate.reviewBundle);
    return { ...rehearsalPolicy(candidate, candidate === release ? next : later), origin,
      signPointer: fixture.signPointer, readCurrentReview: async () => latest,
      exerciseOffline: exerciseReaders,
    };
  };
  return { destination, events, context, setReview };
}

// Native HTTP and domain reader exercises for the synthetic loopback rehearsal.
// A reviewed public run supplies its own fresh native-browser exercise.
async function exerciseReaders({ identity, runtime, dataRoot, mediaRoot }) {
  const configService = {
    getDataDir: () => dataRoot, getMediaDir: () => mediaRoot, getPath: () => null,
    getHouseholdPath: (name, id) => join(dataRoot, id ?? 'fixture', name),
    getDefaultHouseholdId: () => 'fixture', getHouseholdAppConfig: () => ({}), getAppConfig: () => ({}),
  };
  const env = { runtime, dataRoot, mediaRoot, configService };
  const http = request(readerApplication(env));
  const film = (await http.get('/api/v1/play/starter/film/first-short').expect(200)).body;
  const episode = (await http.get('/api/v1/play/starter/tv/s01/e01').expect(200)).body;
  const { items: [track] } = (await http.get('/api/v1/queue/starter/music/first-album?profile=audio-only').expect(200)).body;
  for (const media of [film, episode, track]) {
    expect(media.mediaUrl).toMatch(/^\/api\/v1\/starter-library\/assets\//);
    await http.get(media.mediaUrl).set('Range', 'bytes=0-15').expect(206);
  }
  const nextArtwork = async () => {
    const { panels, starter } = (await http.get('/api/v1/art/featured?collection=starter').expect(200)).body;
    await http.get(panels[0].image).expect(200);
    return starter;
  };
  const artwork = await nextArtwork();
  expect((await nextArtwork()).id).not.toBe(artwork.id);
  const book = (await http.get('/api/v1/play/starter/book/two-colors').expect(200)).body;
  const { pages } = (await http.get(book.manifestUrl).expect(200)).body;
  expect(pages.map(page => page.index)).toEqual([1, 2]);
  for (const { url } of pages) await http.get(url).expect(200);
  const actions = [['movies', film.id], ['tv', episode.id], ['music', track.id], ['artwork', artwork.id], ['books', book.id]];
  await assignLearningUnit(env);
  for (const [category, open] of Object.entries(guidedReaders)) actions.push([category, await open(env)]);
  const readers = [];
  for (const [category, id] of actions) {
    const item = await runtime.installedLibrary.resolveItem(id);
    readers.push({ category, itemId: item.id, passed: true, credits: item.credits.map(({ assetId, editionId, sha256 }) =>
      ({ assetId, editionId, sha256 })) });
  }
  return { ...identity, readers, externalRequests: 0, pageErrors: 0 };
}

it('atomically publishes a staged release, verifies the offline install and keeps the prior version on transfer failure', async () => {
  let rejectTransfer = false;
  const { destination, events, context } = await localDestination({ afterPut: ({ key }) => {
    if (rejectTransfer && key === 'artifacts/films/2/video.mp4') throw new Error('simulated transfer failure');
  } });
  const attempt = candidate => {
    const options = context(candidate);
    return publishApprovedRelease(candidate, decision(candidate, options), options, destination);
  };
  const result = await attempt(release);
  expect(result, events.slice(-4).join(',')).toMatchObject({
    status: 'rehearsed', receipt: { verified: true, manifestDigest: release.manifestDigest,
      offlineUse: { origin: destination.origin, manifestDigest: release.manifestDigest, readbackId: expect.any(String),
        externalRequests: 0, pageErrors: 0 },
    },
  });
  expect(result.receipt.offlineUse.readers).toHaveLength(9);
  expect(events.slice(-3)).toEqual(['releases/1/inventory.json', 'commit', 'verify']);
  const previous = await destination.read('current.json');
  const { signature, ...pointer } = JSON.parse(previous);
  expect(pointer).toEqual({ catalogVersion: 1, manifestDigest: release.manifestDigest, origin: destination.origin, reviewSequence: 1 });
  expect(verify(null, encodeCanonicalJson(pointer), fixture.trustRoot.catalogPublicKey, Buffer.from(signature, 'base64'))).toBe(true);
  rejectTransfer = true;
  expect((await attempt(next)).status).toBe('stopped');
  expect(await destination.read('current.json')).toEqual(previous);
  expect((await fetch(new URL('artifacts/films/2/caption.vtt', destination.origin))).status).toBe(404);
  const recovered = await verifyRelease(pointer.origin, String(pointer.catalogVersion), {
    trustRoot: fixture.trustRoot, currentReviewBundle: next.reviewBundle, expectedManifestDigest: pointer.manifestDigest,
  });
  expect(recovered.verified).toBe(true);
  rejectTransfer = false;
  const retry = await attempt(next);
  expect(retry.status).toBe('rehearsed');
  expect(retry.receipt.offlineUse.readbackId).not.toBe(result.receipt.offlineUse.readbackId);
  expect(events.slice(-3)).toEqual(['releases/2/inventory.json', 'commit', 'verify']);
  const newer = await destination.read('current.json');
  expect(JSON.parse(newer).manifestDigest).toBe(next.manifestDigest);
  expect((await attempt(release)).status).toBe('stopped');
  expect(await destination.read('current.json')).toEqual(newer);
}, 90_000);

it('publishes two releases to a private bucket, and reads them back through the download Worker', async () => {
  const bucket = memoryBucket();
  const answer = createDownloads();
  server = createServer(async (req, res) => {
    const response = await answer(new Request('http://worker' + req.url, { method: req.method }), { BUCKET: bucket.binding });
    res.writeHead(response.status, Object.fromEntries(response.headers)).end(Buffer.from(await response.arrayBuffer()));
  }).listen(0, '127.0.0.1');
  await once(server, 'listening');
  const origin = 'http://127.0.0.1:' + server.address().port + '/';
  const destination = createR2Destination({ origin, store: bucket.store, reviewPublicKey: fixture.trustRoot.reviewPublicKey });
  for (const [candidate, updateRelease] of [[release, next], [next, later]]) {
    await destination.advanceReview(candidate.reviewBundle);
    const options = { ...rehearsalPolicy(candidate, updateRelease), origin, signPointer: fixture.signPointer,
      readCurrentReview: () => destination.readCurrentReview(), exerciseOffline: exerciseReaders };
    const result = await publishApprovedRelease(candidate, decision(candidate, options), options, destination);
    expect(result).toMatchObject({ status: 'rehearsed', receipt: { verified: true, manifestDigest: candidate.manifestDigest } });
    expect(JSON.parse(await destination.read('current.json')).manifestDigest).toBe(candidate.manifestDigest);
  }
}, 120_000);

it('requires current rights through the independent offline exercise after commit', async () => {
  const { destination, context, setReview } = await localDestination();
  const options = context(release);
  options.exerciseOffline = async station => {
    const receipt = await exerciseReaders(station);
    setReview(fixture.withdraw(['film-caption'], []));
    return receipt;
  };
  const result = await publishApprovedRelease(release, decision(release, options), options, destination);
  expect(result.status).toBe('readback_required');
  expect(JSON.parse(await destination.read('current.json')).manifestDigest).toBe(release.manifestDigest);
}, 60_000);

it('distinguishes loopback rehearsals from explicit delivery and rejects ambiguous destinations', () => {
  for (const origin of ['https://localhost/', 'https://example.invalid/path', 'https://example.invalid/path/?q=s',
    'https://example.invalid/path/#top', 'http://example.invalid/', 'https://example.invalid/../changed/']) {
    const entry = { ...policy, origin };
    expect(canPublishRelease(release, { ...decision(release, entry), decision: 'publish' }, entry)).toBe(false);
  }
});

it('checks updated reader credits against independently signed metadata for the changed edition', async () => {
  const { privateKey, publicKey } = generateKeyPairSync('ed25519');
  const trustRoot = { ...fixture.trustRoot, reviewPublicKey: publicKey };
  async function build(candidate, changeEdition, reuseAssetId = false) {
    const { reviewSha256, ...catalog } = structuredClone(candidate.catalog);
    const { signature, ...review } = JSON.parse(candidate.reviewBundle);
    const files = new Map([...releaseLayout(catalog).assets.keys()].map(key => [key, candidate.files.get(key)]));
    if (changeEdition) {
      const pack = catalog.packs.find(pack => pack.id === 'films');
      const item = pack.items[0];
      const caption = item.assets.find(asset => asset.id === 'film-caption');
      const captionBytes = Buffer.from('WEBVTT\n\n00:00:00.000 --> 00:00:02.000\nRevised caption\n');
      pack.bytes += captionBytes.length - caption.bytes;
      const replacement = { id: reuseAssetId ? caption.id : 'film-caption-2',
        editionId: 'film-caption-v2', sha256: digest(captionBytes) };
      Object.assign(caption, replacement, { bytes: captionBytes.length });
      const video = item.assets.find(asset => asset.id === 'film-video');
      video.children = video.children.map(id => id === 'film-caption' ? replacement.id : id);
      const record = review.records.find(record => record.assetId === 'film-caption');
      Object.assign(record, { assetId: replacement.id, editionId: replacement.editionId, sha256: replacement.sha256 });
      files.set('artifacts/films/2/caption.vtt', captionBytes);
    }
    return buildRelease({ catalog, files, trustRoot, readExistingFile: async () => null,
      signCatalog: fixture.signPointer,
      reviewBundle: encodeCanonicalJson({ ...review,
        signature: sign(null, encodeCanonicalJson(review), privateKey).toString('base64') }),
    });
  }
  const initial = await build(release, false);
  const updateRelease = await build(next, true);
  const checked = { ...rehearsalPolicy(initial, updateRelease), trustRoot };
  const { evidence } = checked;
  expect(canPublishRelease(initial, decision(initial, checked), checked)).toBe(true);

  for (const change of [
    { updateManifestDigest: next.manifestDigest },
    { afterUpdate: evidence.readers },
  ]) {
    const invalid = { ...checked, evidence: { ...evidence, ...change } };
    expect(canPublishRelease(initial, decision(initial, invalid), invalid)).toBe(false);
  }
  expect(canPublishRelease(initial, decision(initial, checked), { ...checked, updateRelease: next })).toBe(false);
  const reusedId = { ...rehearsalPolicy(initial, await build(next, true, true)), trustRoot };
  expect(canPublishRelease(initial, decision(initial, reusedId), reusedId)).toBe(false);
});

it('holds every release key private if review changes while the pointer is signed', async () => {
  const { destination, events, context } = await localDestination();
  const options = context(release);
  let review = release.reviewBundle;
  options.readCurrentReview = async () => review;
  options.signPointer = async bytes => {
    review = fixture.withdraw(['film-caption'], []);
    return fixture.signPointer(bytes);
  };
  const result = await publishApprovedRelease(release, decision(release, options), options, destination);
  expect(result.status).toBe('stopped');
  expect(events).toEqual([]);
  expect((await fetch(new URL('artifacts/films/1/caption.vtt', destination.origin))).status).toBe(404);
  expect(await destination.read('current.json')).toBeNull();
});

it('requires a fresh offline reader run from the clean readback station', async () => {
  const { destination, context } = await localDestination();
  const options = context(release);
  let exercised = false;
  options.exerciseOffline = async ({ identity, installedLibrary }) => {
    const item = await installedLibrary.resolveItem('starter:film/first-short');
    expect(item.id).toBe('starter:film/first-short');
    exercised = true;
    return { ...identity, readers: options.evidence.readers.slice(1), externalRequests: 0, pageErrors: 0 };
  };
  const result = await publishApprovedRelease(release, decision(release, options), options, destination);
  expect(exercised).toBe(true);
  expect(result.status).toBe('readback_required');
});

it('requires every selected download and rejects a superficially positive partial reader record', () => {
  const entry = { ...policy, evidence: { ...policy.evidence, verifiedDownloads: 1 } };
  expect(canPublishRelease(release, decision(release, entry), entry)).toBe(false);
  const short = { ...policy, evidence: { ...policy.evidence, afterUpdate: policy.evidence.readers.slice(1) } };
  expect(canPublishRelease(release, decision(release, short), short)).toBe(false);
});

it.each(['transfer', 'commit'])('keeps every new key hidden if review advances during %s', async phase => {
  const withdraw = ({ setReview }) => setReview(fixture.withdraw(['film-caption'], []));
  const { destination, context, events } = await localDestination(phase === 'commit' ? { beforeCommit: withdraw } : {
    afterPut: async controls => {
      expect(await controls.read(controls.key)).toBeNull();
      withdraw(controls);
    },
  });
  const options = context(release);
  const result = await publishApprovedRelease(release, decision(release, options), options, destination);
  expect(result.status).toBe('stopped');
  expect(events).not.toContain('commit');
  expect(events).toContain('artifacts/films/1/caption.vtt');
  if (phase === 'transfer') expect(events).toEqual(['artifacts/films/1/caption.vtt']);
  for (const key of ['artifacts/films/1/caption.vtt', 'releases/1/inventory.json', 'current.json']) {
    expect((await fetch(new URL(key, destination.origin))).status).toBe(404);
  }
});

it('reports a failed readback if a committed storage object is missing from the public reader', async () => {
  const { destination, context } = await localDestination({ hidden: key => key === 'artifacts/films/1/video.mp4' });
  const options = context(release);
  const result = await publishApprovedRelease(release, decision(release, options), options, destination);
  expect(await destination.read('artifacts/films/1/video.mp4')).toBeTruthy();
  expect(result.status).toBe('readback_required');
  expect(JSON.parse(await destination.read('current.json')).manifestDigest).toBe(release.manifestDigest);
});

it('reports an inconclusive readback if the destination loses the commit acknowledgement', async () => {
  const { destination, context } = await localDestination({
    afterCommit() { throw new Error('reply interrupted after atomic publication'); },
  });
  const options = context(release);
  const result = await publishApprovedRelease(release, decision(release, options), options, destination);
  expect(JSON.parse(await destination.read('current.json')).manifestDigest).toBe(release.manifestDigest);
  expect(await destination.read('artifacts/films/1/video.mp4')).toBeTruthy();
  expect(result.status).toBe('readback_required');
  const receipt = await verifyApprovedRelease(release, decision(release, options), options);
  expect(receipt).toMatchObject({ verified: true, offlineUse: { manifestDigest: release.manifestDigest } });
}, 60_000);

it.each(['missing', 'empty', 'unsigned', 'self-signed', 'other version', 'other origin', 'other digest', 'other review'])
  ('refuses a %s advertised pointer during standalone recovery', async scenario => {
    let advertised;
    const { destination, context, events } = await localDestination({
      pointerForReader: () => advertised,
      afterCommit() { throw new Error('reply interrupted after atomic publication'); },
    });
    const options = context(release);
    const approval = decision(release, options);
    expect((await publishApprovedRelease(release, approval, options, destination)).status).toBe('readback_required');
    const { signature, ...identity } = JSON.parse(await destination.read('current.json'));
    const signed = (pointer, signer = fixture.signPointer) => encodeCanonicalJson({
      ...pointer, signature: signer(encodeCanonicalJson(pointer)).toString('base64'),
    });
    const { privateKey } = generateKeyPairSync('ed25519');
    const cases = {
      missing: null,
      empty: Buffer.alloc(0),
      unsigned: encodeCanonicalJson(identity),
      'self-signed': signed(identity, bytes => sign(null, bytes, privateKey)),
      'other version': signed({ ...identity, catalogVersion: 2 }),
      'other origin': signed({ ...identity, origin: destination.origin + 'elsewhere/' }),
      'other digest': signed({ ...identity, manifestDigest: next.manifestDigest }),
      'other review': signed({ ...identity, reviewSequence: 2 }),
    };
    advertised = cases[scenario];
    // Exact bytes supplied by a caller never establish trust in an advertised pointer.
    const resolved = await verifyApprovedRelease(release, approval, options, advertised ?? undefined)
      .then(() => true, () => false);
    expect(resolved).toBe(false);
    expect(events).not.toContain('verify');
  });

it('refuses recovery if the advertised pointer changes during the offline exercise', async () => {
  let advertised;
  const { destination, context } = await localDestination({
    pointerForReader: () => advertised,
    afterCommit() { throw new Error('reply interrupted after atomic publication'); },
  });
  const options = context(release);
  const approval = decision(release, options);
  expect((await publishApprovedRelease(release, approval, options, destination)).status).toBe('readback_required');
  advertised = await destination.read('current.json');
  let exercised = false;
  options.exerciseOffline = async station => {
    const receipt = await exerciseReaders(station);
    advertised = null;
    exercised = true;
    return receipt;
  };
  const resolved = await verifyApprovedRelease(release, approval, options).then(() => true, () => false);
  expect(exercised).toBe(true);
  expect(resolved).toBe(false);
}, 60_000);

it('requires a reviewed staging run for a public decision and never promotes synthetic evidence', () => {
  const entry = { ...policy, origin: 'https://media.example.invalid/approved/' };
  const choose = e => ({ ...decision(release, e), decision: 'publish' });
  expect(canPublishRelease(release, choose(entry), entry)).toBe(false);
  const absent = { ...entry, evidence: { ...entry.evidence } };
  delete absent.evidence.source;
  expect(canPublishRelease(release, choose(absent), absent)).toBe(false);
});

it('checks the advertised pointer through the independent reader', async () => {
  const { destination, context } = await localDestination({ hidden: key => key === 'current.json' });
  const options = context(release);
  const result = await publishApprovedRelease(release, decision(release, options), options, destination);
  expect(await destination.read('current.json')).toBeTruthy();
  expect(result.status).toBe('readback_required');
});

it('an explicit write conflict leaves the competing pointer and keeps the stage private', async () => {
  const { destination, context } = await localDestination({
    beforeCommit: ({ advertise }) => advertise(Buffer.from('competing pointer')),
  });
  const options = context(release);
  const result = await publishApprovedRelease(release, decision(release, options), options, destination);
  expect(result.status).toBe('stopped');
  expect(String(await destination.read('current.json'))).toBe('competing pointer');
  expect(await destination.read('artifacts/films/1/video.mp4')).toBeNull();
});

it('binds the reviewed territory and refuses readback without authorization or an offline exercise', async () => {
  const entry = { ...policy, readCurrentReview: async () => release.reviewBundle };
  await expect(verifyApprovedRelease(release, null, entry)).rejects.toMatchObject({ code: 'approval_mismatch' });
  expect(canPublishRelease(release, { ...approval, territory: 'US' }, entry)).toBe(false);
  expect(canPublishRelease(release, approval, { ...entry, territory: 'US' })).toBe(false);
  await expect(verifyApprovedRelease(release, approval, entry)).rejects.toMatchObject({ code: 'offline_use_required' });
});
