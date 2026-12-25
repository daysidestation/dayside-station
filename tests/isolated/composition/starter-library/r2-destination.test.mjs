import { mkdir, mkdtemp, realpath, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterAll, beforeAll, beforeEach, expect, it } from 'vitest';
import { sha256Bytes } from '#system/utils/sha256.mjs';
import { createDownloads } from '../../../../__capabilities/starter-library/services/download/Downloads.mjs';
import { createR2Destination } from '../../../../tools/scripts/starter-library/r2-destination.mjs';
import { createR2Store } from '../../../../tools/scripts/starter-library/r2-store.mjs';
import { createOfflineLibrary } from '../../../_fixtures/starter-library/offlineCatalog.mjs';
import { memoryBucket } from '../../../_fixtures/starter-library/memoryBucket.mjs';

const origin = 'https://starter.example.net/';
let root, fixture, release, next, bucket, destination, clock, answer;
beforeAll(async () => {
  root = await mkdtemp(join(await realpath(tmpdir()), 'r2-destination-'));
  await mkdir(join(root, 'stage'));
  fixture = await createOfflineLibrary(join(root, 'stage'));
  ({ release } = fixture);
  next = await fixture.nextRelease();
});
afterAll(() => rm(root, { recursive: true, force: true }));
beforeEach(() => {
  bucket = memoryBucket();
  destination = createR2Destination({ origin, store: bucket.store, reviewPublicKey: fixture.trustRoot.reviewPublicKey, pause: async () => {} });
  clock = 0;
  answer = createDownloads({ now: () => clock });
});

const ask = (path, { method = 'GET', env } = {}) => answer(new Request(origin + path, { method }), { BUCKET: bucket.binding, ...env });
const described = ({ files }) => new Map([...files].map(([key, bytes]) => [key, { bytes: bytes.length, sha256: sha256Bytes(bytes) }]));
async function stageOf({ files }) {
  const stage = await destination.beginStage();
  for (const [key, bytes] of files) await stage.putIfAbsent(key, bytes);
  return stage;
}
const terms = (candidate, pointer, expectedPointer = null) => ({
  expectedReviewBundle: candidate.reviewBundle, expectedPointer, pointer: Buffer.from(pointer), expectedFiles: described(candidate),
});
async function publish(candidate = release, pointer = 'first') {
  await destination.advanceReview(candidate.reviewBundle);
  const stage = await stageOf(candidate);
  return stage.commit(terms(candidate, pointer, await destination.read('current.json')));
}
const film = 'artifacts/films/1/video.mp4';

it('shows nothing of a stage, and all of it after the commit', async () => {
  await destination.advanceReview(release.reviewBundle);
  const stage = await stageOf(release);
  const paths = [...release.files.keys(), 'current.json', 'index.json', ...bucket.objects.keys()];
  for (const path of paths) expect((await ask(path)).status, path).toBe(404);
  expect(await stage.read(film)).toEqual(release.files.get(film));
  expect(await stage.commit(terms(release, 'first'))).toBe(true);
  await stage.discard();
  clock += 30_000;
  for (const [key, bytes] of release.files) {
    const response = await ask(key);
    expect(response.headers.get('content-length')).toBe(String(bytes.length));
    expect(Buffer.from(await response.arrayBuffer()).equals(bytes), key).toBe(true);
    expect(await destination.read(key)).toEqual(bytes);
  }
  expect(await (await ask('current.json')).text()).toBe('first');
  for (const path of ['index.json', ...bucket.objects.keys()]) expect((await ask(path)).status, path).toBe(404);
});

it('refuses a commit over another pointer, another review or another file, and removes only its own files', async () => {
  expect(await publish()).toBe(true);
  const before = new Map(bucket.objects);
  const stage = await stageOf(next);
  expect(bucket.objects.size).toBeGreaterThan(before.size);
  expect(await stage.commit(terms(next, 'second'))).toBe(false);
  expect(await stage.commit(terms(next, 'second', Buffer.from('other')))).toBe(false);
  expect(await stage.commit({ ...terms(next, 'second', Buffer.from('first')), expectedReviewBundle: Buffer.from('other') })).toBe(false);
  const wrong = terms(next, 'second', Buffer.from('first'));
  wrong.expectedFiles.set(film, { bytes: 1, sha256: '0'.repeat(64) });
  expect(await stage.commit(wrong)).toBe(false);
  await stage.discard();
  expect(bucket.objects).toEqual(before);
});

it('refuses new bytes under a published name', async () => {
  expect(await publish()).toBe(true);
  const changed = new Map([[film, Buffer.from('changed')]]);
  const stage = await stageOf({ files: changed });
  expect(await stage.commit({ ...terms(release, 'second', Buffer.from('first')), expectedFiles: described({ files: changed }) })).toBe(false);
});

it('lets one of two publishers win', async () => {
  await destination.advanceReview(release.reviewBundle);
  const stages = [await stageOf(release), await stageOf(release)];
  const results = await Promise.all(stages.map((stage, index) => stage.commit(terms(release, 'by ' + index))));
  expect(results.sort()).toEqual([false, true]);
  for (const stage of stages) await stage.discard();
  for (const [key, bytes] of release.files) expect(await destination.read(key)).toEqual(bytes);
});

it('keeps the files if the commit took effect and its reply was lost', async () => {
  await destination.advanceReview(release.reviewBundle);
  const stage = await stageOf(release);
  const { put } = bucket.store;
  bucket.store.put = async (...values) => { await put(...values); throw new Error('no reply'); };
  await expect(stage.commit(terms(release, 'first'))).rejects.toThrow('no reply');
  await stage.discard();
  expect(await destination.read(film)).toEqual(release.files.get(film));
});

it('goes on after a lost connection, and still removes the file whose reply was lost', async () => {
  await destination.advanceReview(release.reviewBundle);
  const before = new Map(bucket.objects);
  const { put } = bucket.store;
  let lost = 2;
  bucket.store.put = async (...values) => { const done = await put(...values); if (lost-- > 0) throw new Error('no reply'); return done; };
  const stage = await destination.beginStage();
  await stage.putIfAbsent(film, release.files.get(film));
  expect(await stage.read(film)).toEqual(release.files.get(film));
  await stage.discard();
  expect(bucket.objects).toEqual(before);
});

it('stops the download of what a later review withdraws, and never goes back to an older review', async () => {
  expect(await publish()).toBe(true);
  expect((await ask(film)).status).toBe(200);
  const asset = release.catalog.packs.flatMap(pack => pack.items.flatMap(item => item.assets)).find(({ id }) => id === 'film-caption');
  const caption = [...described(release)].find(([key, file]) => key.startsWith('artifacts/') && file.sha256 === asset.sha256)[0];
  const later = fixture.withdraw([asset.id], []);
  expect(await destination.advanceReview(later)).toBe(true);
  expect(await destination.readCurrentReview()).toEqual(Buffer.from(later));
  clock += 30_000;
  expect((await ask(caption)).status).toBe(404);
  expect((await ask(film)).status).toBe(200);
  await expect(destination.advanceReview(release.reviewBundle)).rejects.toMatchObject({ code: 'stale_review' });
  await expect(destination.advanceReview(Buffer.from('{}'))).rejects.toThrow();
});

it('never reads the bucket more than twice for a request, and not at all for one it does not know', async () => {
  expect(await publish()).toBe(true);
  const cost = async (path, options) => { bucket.reads.length = 0; const { status } = await ask(path, options); return [status, bucket.reads.length]; };
  expect(await cost(film)).toEqual([200, 2]);
  expect(await cost(film)).toEqual([200, 1]);
  expect(await cost(film, { method: 'HEAD' })).toEqual([200, 0]);
  expect(await cost('artifacts/none')).toEqual([404, 0]);
  expect(await cost('current.json')).toEqual([200, 1]);
  for (const path of ['', film + '?x=1', '%2e%2e/index.json', 'a//../b', 'constructor']) expect(await cost(path), path).toEqual([404, 0]);
  for (const method of ['POST', 'PUT', 'DELETE']) expect(await cost(film, { method })).toEqual([405, 0]);
  expect(await cost(film, { env: { LIMIT: { limit: async () => ({ success: false }) } } })).toEqual([429, 0]);
});

it('tells the bucket what a write replaces, and calls only a refused condition a lost race', async () => {
  const sent = [];
  let status = 200;
  const store = createR2Store({ endpoint: 'https://account.example.net', bucket: 'b', accessKeyId: 'id', secretAccessKey: 'secret', pause: async () => {},
    fetch: async (url, options) => { sent.push({ url, ...options }); return new Response(null, { status, headers: { ETag: '"tag"' } }); } });
  expect(await store.put('blobs/a', Buffer.from('x'), null)).toBe(true);
  expect(await store.put('index.json', Buffer.from('x'), '"tag"')).toBe(true);
  expect(sent.map(({ url, headers }) => [url, headers['if-none-match'], headers['if-match']])).toEqual([
    ['https://account.example.net/b/blobs/a', '*', undefined], ['https://account.example.net/b/index.json', undefined, '"tag"'],
  ]);
  expect(sent[0].headers.Authorization).toContain('if-none-match');
  status = 412;
  expect(await store.put('index.json', Buffer.from('x'), '"tag"')).toBe(false);
  status = 404;
  expect(await store.get('none')).toBeNull();
  status = 500;
  sent.length = 0;
  await expect(store.put('index.json', Buffer.from('x'), '"tag"')).rejects.toThrow('500');
  expect(sent).toHaveLength(1);
  await expect(store.get('index.json')).rejects.toThrow('500');
  expect(sent).toHaveLength(6);
  status = 403;
  await expect(store.get('index.json')).rejects.toThrow('403');
  expect(sent).toHaveLength(7);
});
