import { Readable } from 'node:stream';
import express from 'express';
import { expect, it, vi } from 'vitest';
import { routerFixture } from '../../tests/_lib/api-contract/routerFixture.mjs';
import { createStarterAssetsRouter } from './server/api/assets.mjs';
import { createStarterPackAdminRouter } from './server/api/packAdmin.mjs';
import { createReviewUpdatesRouter } from './server/api/reviewUpdates.mjs';

const owner = '__capabilities/starter-library';
const items = '/api/v1/starter-library', admin = '/api/v1/admin/starter-library';
const id = 'starter:sample', digest = '0'.repeat(64), reviewId = '1.' + digest;
const item = { id, itemId: 'sample', packId: 'sample-pack', version: '1', kind: 'image', assets: [], credits: [] };
const pack = { packId: 'sample-pack', version: '1', category: 'music', bytes: 1, installed: false, reason: null };

// The real routers. The library, its packs and its review are ports: nothing is downloaded or installed.
async function setup() {
  const bytes = Buffer.from('picture');
  const file = { assertAvailable() {}, size: bytes.length, mimeType: 'image/png', open: ({ start = 0, end = bytes.length - 1 } = {}) => Readable.from([bytes.subarray(start, end + 1)]) };
  const library = { listInstalledItems: vi.fn(async () => [item]), resolveItem: vi.fn(async name => name === id ? item : null),
    readBookManifest: vi.fn(async name => name === id ? { title: 'Sample book', pages: [], credits: [] } : null), readAsset: vi.fn(async name => name === 'sample' ? file : null) };
  const packs = { packStatus: vi.fn(async () => ({ installedVersion: null })), disablePack: vi.fn(async () => ({ disabled: true })), rollbackPack: vi.fn(async () => ({ status: 'installed' })) };
  const plan = { packs: [pack], reviewId }, done = { status: 'installed', packId: 'sample-pack' };
  const packReview = { browse: vi.fn(async () => ({ revision: 1, packs: [pack] })), preview: vi.fn(async () => plan), confirm: vi.fn(async () => ({ status: 'installed', results: [done] })),
    previewPack: vi.fn(async () => ({ status: 'planned', ...plan })), confirmPack: vi.fn(async () => done) };
  const accepted = async () => ({ accepted: true, sequence: 1, reason: 'accepted' });
  const reviewUpdates = { importReviewBundle: vi.fn(accepted), refreshReview: vi.fn(accepted) };
  const authority = { value: { allowed: true } }, checkAuthority = async () => authority.value;
  const f = await routerFixture({ owner, count: 21, owned: row => row.sourceOwner === owner, mount(app) {
    app.use(items, createStarterAssetsRouter({ library }));
    const router = createStarterPackAdminRouter({ packs, packReview, checkAuthority });
    router.use('/review', createReviewUpdatesRouter({ reviewUpdates, checkAuthority, maxBundleBytes: 100 }));
    app.use(admin, express.Router().use(router));
  } });
  return { ...f, authority, packs, packReview, reviewUpdates, ports: [library, packs, packReview, reviewUpdates].flatMap(port => Object.values(port)) };
}

const reads = [['/items'], ['/items/' + id, '/items/{splat}'], [`/books/${digest}/${id}`, '/books/{digest}/{splat}']];
const writes = [['/packs/preview', { ids: ['sample-pack'] }], ['/packs/install', { ids: ['sample-pack'], reviewId }], ['/packs/sample-pack/install', { version: '1', reviewId }],
  ['/packs/sample-pack/disable', {}], ['/packs/sample-pack/rollback', {}], ['/review/refresh']];
const plans = ['/packs', '/packs/sample-pack', '/packs/sample-pack/plan?version=1'];
const route = path => path.split('?')[0].replace('sample-pack', '{packId}');

it('opens installed items only with the library permission', async () => {
  const f = await setup();
  const all = [...reads.map(([path]) => path), '/assets/sample', '/assets/sample/' + digest];
  for (const path of all) { await f.as(null).get(items + path).expect(401); await f.as('member').get(items + path).expect(403); }
  for (const port of f.ports) expect(port).not.toHaveBeenCalled();
  f.grant('starter-library.read');
  const member = f.as('member');
  for (const [path, name = path] of reads) {
    f.valid('get', items + name, await member.get(items + path).expect(200));
    expect((await member.head(items + path).expect(200)).text).toBeFalsy();
  }
  for (const path of ['/assets/sample', '/assets/sample/' + digest]) expect((await member.get(items + path).expect(200)).type).toBe('image/png');
  await member.get(items + '/assets/sample').set('Range', 'bytes=0-2').expect(206);
  f.valid('get', items + '/items/{splat}', await member.get(items + '/items/starter:other').expect(404));
  f.valid('get', items + '/assets/{assetId}', await member.get(items + '/assets/other').expect(404));
  await member.get(admin + '/packs').expect(403);
});

it('installs packs and reviews only for an administrator who holds the permission', async () => {
  const f = await setup();
  const refused = async (who, status) => {
    for (const path of plans) await f.as(who).get(admin + path).expect(status);
    for (const [path, body] of writes) await f.as(who).post(admin + path).send(body).expect(status);
    await f.as(who).post(admin + '/review/import').type('application/octet-stream').send('review').expect(status);
  };
  await refused(null, 401);
  await refused('admin', 403);
  for (const action of ['admin.starter-library.read', 'admin.starter-library.write']) f.grant(action);
  await refused('member', 403);
  for (const port of f.ports) expect(port).not.toHaveBeenCalled();
  f.grant('admin.starter-library.read', 'admin');
  const as = f.as('admin');
  for (const path of plans) f.valid('get', admin + route(path), await as.get(admin + path).expect(200));
  await as.post(admin + '/packs/install').send({ ids: ['sample-pack'], reviewId }).expect(403);
  f.grant('admin.starter-library.write', 'admin');
  for (const [path, body] of writes) f.valid('post', admin + route(path), await as.post(admin + path).send(body).expect(200));
  const bundle = admin + '/review/import', upload = value => as.post(bundle).type('application/octet-stream').send(value);
  f.valid('post', bundle, await upload('review').expect(200));
  f.valid('post', bundle, await upload('x'.repeat(101)).expect(413));
  f.valid('post', bundle, await as.post(bundle).send({}).expect(415));
  const install = admin + '/packs/{packId}/install', send = body => as.post(admin + '/packs/sample-pack/install').send(body);
  f.valid('post', install, await send({}).expect(400));
  for (const [reason, status] of [['install_busy', 409], ['invalid_book_manifest', 422], ['download_unavailable', 502], ['insufficient_space', 507]]) {
    f.packReview.confirmPack.mockResolvedValueOnce({ status: 'failed', reason });
    f.valid('post', install, await send({ version: '1', reviewId }).expect(status));
  }
  // The handler asks again, so authority lost during a request still stops it.
  f.authority.value = { allowed: false, status: 403, code: 'FORBIDDEN' };
  f.packs.disablePack.mockClear();
  f.valid('post', admin + '/packs/{packId}/disable', await as.post(admin + '/packs/sample-pack/disable').send({}).expect(403));
  expect(f.packs.disablePack).not.toHaveBeenCalled();
});
