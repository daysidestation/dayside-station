import fs from 'fs';
import os from 'os';
import path from 'path';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { YamlSkylineInvadersRunDatastore } from './YamlSkylineInvadersRunDatastore.mjs';
import { YamlSkylineGliderRunDatastore } from './YamlSkylineGliderRunDatastore.mjs';
import { YamlSkylineInvadersProgressDatastore } from './YamlSkylineInvadersProgressDatastore.mjs';

let root;
const configService = () => ({ getHouseholdPath: (relative) => path.join(root, relative) });
beforeEach(() => { root = fs.mkdtempSync(path.join(os.tmpdir(), 'invaders-store-')); });
afterEach(() => fs.rmSync(root, { recursive: true, force: true }));

const record = (over = {}) => ({ schema: 'skyline-invaders-run/v1', run: { id: 'run-1', level_id: 'invaders-1-1', started_at: '2026-11-11T17:00:00.000Z', ended_at: '2026-11-11T17:03:00.000Z', status: 'completed', duration_s: 180, score: 340, kills: 12, stars: 2, ...over }, rider: { user_id: 'test-rider' } });

const WEEK = { from: '2026-11-08', to: '2026-11-16' };
const STORES = [['skyline-invaders', YamlSkylineInvadersRunDatastore], ['skyline-glider', YamlSkylineGliderRunDatastore]];
/** A completed run as each game saves it: a flight keeps its score in the outcome. */
const completed = (name, over = {}) => (name === 'skyline-glider' ? { ...record(over), result: { outcome: { score: 25 } } } : record(over));
const age = (file, iso) => fs.utimesSync(file, new Date(iso), new Date(iso));

/** Every read of this file fails, as for one the server may not open. */
function failToRead(locked) {
  const real = fs.readFileSync;
  return vi.spyOn(fs, 'readFileSync').mockImplementation((file, ...rest) => {
    if (file === locked) throw Object.assign(new Error('EACCES: permission denied'), { code: 'EACCES' });
    return real(file, ...rest);
  });
}

describe('Skyline Invaders datastores', () => {
  it('round-trips a run under its start date in the fitness log', async () => {
    const store = new YamlSkylineInvadersRunDatastore({ configService: configService() });
    const file = await store.create(record(), 'home');
    expect(file).toBe(path.join(root, 'fitness/log/skyline-invaders/2026-11-11/run-1.yml'));
    expect(await store.findById('run-1', 'home')).toEqual(record());
    expect(await store.findByDate('2026-11-11', 'home')).toEqual([record()]);
    expect(await store.findAll('home')).toEqual([record()]);
    expect(await store.findById('missing', 'home')).toBeNull();
  });
  it('finds nothing before any run was ever saved', async () => {
    const store = new YamlSkylineInvadersRunDatastore({ configService: configService() });
    expect(await store.findById('run-1', 'home')).toBeNull();
    expect(await store.findByDate('2026-11-11', 'home')).toEqual([]);
    expect(await store.findAll('home')).toEqual([]);
  });
  it('names the run files of a range of days it cannot read; reading the runs still skips them', async () => {
    for (const [name, Store] of STORES) {
      const store = new Store({ configService: configService() });
      const whole = completed(name);
      const file = await store.create(whole, 'home');
      const torn = path.join(path.dirname(file), 'run-2.yml');
      fs.writeFileSync(torn, 'run: [unclosed');
      age(torn, '2026-11-11T17:03:00Z');
      expect(await store.readAll(WEEK, 'home')).toEqual({ runs: [whole], unread: ['run-2'], unreadable: [], fresh: true });
      expect((await store.readAll({ from: '2026-11-16', to: '2026-11-22' }, 'home')).unread).toEqual([]);
      expect(await store.findAll('home')).toEqual([whole]);
      fs.writeFileSync(torn, fs.readFileSync(file)); // mended in place
      expect((await store.readAll(WEEK, 'home')).unread).toEqual([]);
      expect(await store.findAll('home')).toHaveLength(2);
    }
  });
  it('a run that will not open is left out and named, and the read goes on; findAll still fails', async () => {
    for (const [name, Store] of STORES) {
      const store = new Store({ configService: configService() });
      await store.create(completed(name), 'home');
      const old = await store.create(completed(name, { id: 'old', started_at: '2026-01-04T17:00:00.000Z', ended_at: '2026-01-04T17:03:00.000Z' }), 'home');
      age(old, '2026-01-04T17:03:00Z');
      const locked = failToRead(old);
      try {
        expect(await store.readAll(WEEK, 'home')).toEqual({ runs: [completed(name)], unread: [], unreadable: ['old'], fresh: true });
        await expect(store.findAll('home')).rejects.toThrow();
      } finally { locked.mockRestore(); }
      expect((await store.readAll(WEEK, 'home')).runs).toHaveLength(2); // nothing kept of the failure
    }
  });
  it('a completed run with no score is not a whole record; an abandoned one needs none', async () => {
    for (const [name, Store] of STORES) {
      const store = new Store({ configService: configService() });
      await store.create({ ...completed(name, { score: undefined }), result: undefined }, 'home');
      await store.create({ ...completed(name, { id: 'run-2', status: 'abandoned', score: undefined }), result: undefined }, 'home');
      const got = await store.readAll(WEEK, 'home');
      expect([got.runs.length, got.unread]).toEqual([2, ['run-1']]);
    }
  });
  it('a run resumed from an older save counts in the week it ended, or was written, whatever its folder', async () => {
    for (const [name, Store] of STORES) {
      const store = new Store({ configService: configService() });
      const file = await store.create(completed(name, { started_at: '2026-10-20T17:00:00.000Z' }), 'home');
      const torn = path.join(path.dirname(file), 'run-2.yml');
      fs.writeFileSync(torn, 'run: [unclosed');
      age(torn, '2026-11-11T18:00:00Z');
      expect((await store.readAll(WEEK, 'home')).unread).toEqual(['run-2']);
      age(torn, '2026-10-20T18:00:00Z');
      expect((await store.readAll(WEEK, 'home')).unread).toEqual([]);
      fs.renameSync(path.dirname(file), path.join(root, `away-${name}`));
      expect((await store.readAll(WEEK, 'home')).unread).toEqual(['run-1']);
    }
  });
  it('a run log that is there but cannot be listed throws, never reads as empty', async () => {
    fs.mkdirSync(path.join(root, 'fitness/log'), { recursive: true });
    for (const [name, Store] of [['skyline-invaders', YamlSkylineInvadersRunDatastore], ['skyline-glider', YamlSkylineGliderRunDatastore]]) {
      fs.writeFileSync(path.join(root, 'fitness/log', name), 'not a folder');
      await expect(new Store({ configService: configService() }).findAll('home')).rejects.toThrow();
    }
  });
  it('stores one progress file per rider', async () => {
    const store = new YamlSkylineInvadersProgressDatastore({ configService: configService() });
    expect(await store.find('test-rider', 'home')).toBeFalsy();
    await store.save('test-rider', { schema: 'skyline-invaders-progress/v1', completed: {}, unlocked: [] }, 'home');
    expect(fs.existsSync(path.join(root, 'fitness/skyline-invaders/progress/test-rider.yml'))).toBe(true);
    expect(await store.find('test-rider', 'home')).toMatchObject({ schema: 'skyline-invaders-progress/v1' });
  });
  it('requires a config service', () => {
    expect(() => new YamlSkylineInvadersRunDatastore()).toThrow(/configService/);
    expect(() => new YamlSkylineInvadersProgressDatastore()).toThrow(/configService/);
  });
});
