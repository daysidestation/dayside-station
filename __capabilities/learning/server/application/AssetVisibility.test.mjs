import { afterEach, expect, it } from 'vitest';
import express from 'express';
import request from 'supertest';
import { mkdtempSync, renameSync, rmSync, writeFileSync, mkdirSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { createLearning } from '../composition.mjs';
import { createArtwork } from '../adapters/Artwork.mjs';
import { createAssetVisibility } from './AssetVisibility.mjs';

const roots = [];
afterEach(() => roots.splice(0).forEach((dir) => rmSync(dir, { recursive: true })));

const parent = { id: 'reviewer', roles: ['parent'] };
const KINDS = [
  ['image', '.images', '/'],
  ['voice', '.voice', '/voice/'],
];

function home() {
  const root = mkdtempSync(join(tmpdir(), 'learning-assets-'));
  roots.push(root);
  const learning = createLearning({ rootDir: root, actorFor: (req) => (req.get('x-parent') ? parent : null) });
  const app = express().use(learning.images);
  app.use((error, req, res, next) => res.sendStatus(500));
  return { root, learning, anonymous: (path) => request(app).get(path), publisher: (path) => request(app).get(path).set('x-parent', '1') };
}
const upload = async (learning, kind) => {
  if (kind === 'voice') return (await learning.cards.voice({ pcm: 'AAABAA==' })).split('/').pop();
  const { Jimp } = await import('jimp');
  return learning.artwork.upload(await new Jimp({ width: 4, height: 4, color: 0xff0000ff }).getBase64('image/jpeg'));
};

it.each(KINDS)('IF13.6: a stored %s with no marker is private', async (_, folder, path) => {
  const { root, anonymous, publisher } = home();
  const id = await createArtwork(join(root, folder)).store(Buffer.from('bytes'));
  await anonymous(path + id).expect(404);
  await publisher(path + id).expect(200);
});

it.each(KINDS)('IF13.6: a %s restored without its markers is private', async (kind, _, path) => {
  const { root, learning, anonymous } = home();
  const id = await upload(learning, kind);
  renameSync(join(root, '.private-assets'), join(root, 'lost-markers'));
  await anonymous(path + id).expect(404);
});

it.each(KINDS)('IF13.6: a failed private marker stops the %s before its bytes are stored', async (kind, folder) => {
  const { root, learning } = home();
  writeFileSync(join(root, '.private-assets'), 'not a directory');
  await expect(upload(learning, kind)).rejects.toThrow();
  const { readdirSync, existsSync } = await import('node:fs');
  expect(existsSync(join(root, folder)) ? readdirSync(join(root, folder)) : []).toEqual([]);
});

it.each(KINDS)('IF13.6: an unreadable marker never serves the %s anonymously', async (kind, _, path) => {
  const { root, learning, anonymous } = home();
  const id = await upload(learning, kind);
  mkdirSync(join(root, '.released-assets', id), { recursive: true }); // reads fail with EISDIR
  const reply = await anonymous(path + id);
  expect(reply.status).toBeGreaterThanOrEqual(400);
});

it.each(KINDS)('IF13.6: a released or listed legacy %s stays public', async (_, folder, path) => {
  const { root, anonymous } = home();
  for (const list of ['.released-assets', '.legacy-public-assets']) {
    const id = await createArtwork(join(root, folder)).store(Buffer.from('bytes'));
    await createArtwork(join(root, list)).mark(id);
    await anonymous(path + id).expect(200);
  }
});

it('IF13.6: a private marker outranks the legacy list, and a release outranks both', async () => {
  const has = (...ids) => ({ load: async (id) => (ids.includes(id) ? Buffer.from('1') : null) });
  const [both, all] = ['a'.repeat(40), 'b'.repeat(40)];
  const assets = createAssetVisibility({ released: has(all), legacyPublic: has(both, all), privateAssets: has(both, all) });
  expect(await assets.visibility({ id: both })).toBeNull();
  expect(await assets.visibility({ id: all })).toBe('public');
  expect(await assets.visibility({ id: '../etc' })).toBeNull();
});
