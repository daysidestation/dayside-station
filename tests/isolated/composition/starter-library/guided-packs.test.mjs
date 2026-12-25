import { rightsNotes } from '../../../../tools/scripts/starter-library/staging-set.mjs';
import { createHash } from 'node:crypto';
import { existsSync, readdirSync, readFileSync } from 'node:fs';
import { expect, it } from 'vitest';
import { StarterWorkoutOverlay } from '../../../../__app_modules/wellness/fitness/server/adapters/StarterWorkoutOverlay.mjs';
import { PrepareWorkoutRun } from '../../../../__app_modules/wellness/fitness/server/application/usecases/PrepareWorkoutRun.mjs';

const root = new URL('../../../../__capabilities/starter-library/packs/', import.meta.url);
const digest = bytes => createHash('sha256').update(bytes).digest('hex');

/** The proposal's own documents, served the way an installed library serves them. */
function installed(packId) {
  const pack = JSON.parse(readFileSync(new URL(packId + '/pack.json', root)));
  const [source] = pack.items;
  const files = new Map();
  const assets = source.assets.map(asset => {
    const bytes = readFileSync(new URL(packId + '/' + asset.path, root));
    files.set(asset.id, bytes);
    return { ...asset, sha256: digest(bytes), children: asset.children ?? asset.requires ?? [] };
  });
  const item = { id: 'starter:' + source.id, itemId: source.id, packId, version: pack.version, kind: source.kind,
    reader: source.reader, readerVersion: source.readerVersion, metadata: source.metadata, assets, credits: [{ assetId: assets[0].id }] };
  let available = true;
  return {
    item, withdraw() { available = false; },
    listInstalledItems: async () => available ? [item] : [],
    resolveItem: async () => available ? item : null,
    readAsset: async (id, sha256) => available && digest(files.get(id)) === sha256
      ? { size: files.get(id).length, open: () => [files.get(id)], assertAvailable() {} } : null,
  };
}

const logger = { info() {}, debug() {}, warn() {}, error() {} };

it('offers and prepares the real easy ride with its own cues, after the household workouts', async () => {
  const library = installed('fitness-foundations');
  const own = { id: 'own', title: 'Own workout' };
  const shelf = new StarterWorkoutOverlay({ installedLibrary: library, workoutRepository: { list: () => [own], get: () => null } });
  expect((await shelf.list('home')).map(({ id, starter }) => [id, starter])).toEqual([['own', undefined], ['starter-bike-easy-ride', true]]);
  const run = await new PrepareWorkoutRun({ workoutRepository: shelf, exerciseLibrary: { getExercise: () => null }, logger })
    .execute({ workoutId: 'starter-bike-easy-ride', householdId: 'home' });
  expect(run).toMatchObject({ ok: true, workout: { starter: true }, missingSlugs: [] });
  expect(run.steps).toHaveLength(3);
  for (const step of run.steps) expect(run.exercises[step.slug].instruction).toBeTruthy();
  library.withdraw();
  expect(await shelf.list('home')).toEqual([own]);
  expect(await shelf.get('starter-bike-easy-ride', 'home')).toBeNull();
});

it('keeps a household workout that already uses the ride id', async () => {
  const mine = { id: 'starter-bike-easy-ride', title: 'My ride' };
  const shelf = new StarterWorkoutOverlay({ installedLibrary: installed('fitness-foundations'), workoutRepository: { list: () => [mine], get: () => mine } });
  expect(await shelf.list('home')).toEqual([mine]);
  expect(await shelf.get(mine.id, 'home')).toBe(mine);
});

it('pins every pack file kept in the repository by its exact size and digest', () => {
  let checked = 0;
  for (const packId of readdirSync(root)) {
    const pack = JSON.parse(readFileSync(new URL(packId + '/pack.json', root)));
    const assets = pack.items.flatMap(item => item.assets);
    expect(assets.reduce((total, asset) => total + asset.bytes, 0), packId).toBe(pack.bytes);
    for (const asset of assets) {
      const file = new URL(packId + '/' + asset.path, root);
      if (!existsSync(file)) continue;
      const bytes = readFileSync(file);
      expect({ id: asset.id, bytes: bytes.length, sha256: digest(bytes) }).toEqual({ id: asset.id, bytes: asset.bytes, sha256: asset.sha256 });
      checked += 1;
    }
  }
  expect(checked).toBeGreaterThan(0);
});

it('proposes a credit line for every file, so that no reader opens without one', () => {
  for (const packId of readdirSync(root)) {
    const pack = JSON.parse(readFileSync(new URL(packId + '/pack.json', root)));
    for (const asset of pack.items.flatMap(item => item.assets)) {
      expect(rightsNotes(pack, asset).attribution?.trim(), packId + ' ' + asset.id).toBeTruthy();
    }
  }
});

it('does not repeat the artist in the album title, since the player shows both', () => {
  const { items } = JSON.parse(readFileSync(new URL('music/pack.json', root)));
  for (const { id, metadata } of items) expect(metadata.album ?? metadata.title, id).not.toContain(metadata.artist);
});
