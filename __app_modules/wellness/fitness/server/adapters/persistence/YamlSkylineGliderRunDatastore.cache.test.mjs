// A run file is parsed once per change: the Rewards Board's glider achievements
// list every run on each fresh read (~330 files).
import fs from 'fs';
import os from 'os';
import path from 'path';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

const parses = vi.hoisted(() => ({ n: 0 }));
vi.mock('#system/utils/FileIO.mjs', async (importOriginal) => {
  const actual = await importOriginal();
  return { ...actual, loadYamlSafe: (...args) => { parses.n += 1; return actual.loadYamlSafe(...args); } };
});
const { YamlSkylineGliderRunDatastore } = await import('./YamlSkylineGliderRunDatastore.mjs');
const { YamlSkylineInvadersRunDatastore } = await import('./YamlSkylineInvadersRunDatastore.mjs');

let root;
let store;
beforeEach(() => {
  parses.n = 0;
  root = fs.mkdtempSync(path.join(os.tmpdir(), 'glider-runs-cache-'));
  store = new YamlSkylineGliderRunDatastore({ configService: { getHouseholdPath: (relative) => path.join(root, relative) } });
});
afterEach(() => fs.rmSync(root, { recursive: true, force: true }));

const record = (id, over = {}) => ({ schema: 'skyline-glider-run/v1', run: { id, course_id: 'mountain-pass', started_at: '2026-10-06T17:00:00.000Z', ended_at: '2026-10-06T17:05:00.000Z', status: 'completed', ...over }, rider: { user_id: 'kid1' } });

describe('YamlSkylineGliderRunDatastore parse cache', () => {
  it('parses each run file once while it is unchanged', async () => {
    await store.create(record('run-1'), 'home');
    await store.create(record('run-2'), 'home');
    expect(await store.findAll('home')).toHaveLength(2);
    const first = parses.n;
    expect(await store.findAll('home')).toHaveLength(2);
    expect(parses.n).toBe(first);
  });

  it('so are Skyline Invaders runs, the unread check included', async () => {
    const invaders = new YamlSkylineInvadersRunDatastore({ configService: { getHouseholdPath: (relative) => path.join(root, relative) } });
    await invaders.create(record('run-1'), 'home');
    await invaders.readAll({ from: '2026-10-05', to: '2026-10-11' }, 'home');
    expect(await invaders.findAll('home')).toHaveLength(1);
    expect(parses.n).toBe(1);
  });

  it('a log longer than 4,096 runs does not push its own runs out', async () => {
    const dir = path.join(root, 'fitness/log/skyline-glider/2026-10-06');
    fs.mkdirSync(dir, { recursive: true });
    for (let i = 0; i < 4_100; i += 1) fs.writeFileSync(path.join(dir, `run-${i}.yml`), `run: {id: run-${i}}\n`);
    await store.findAll('home');
    const first = parses.n;
    expect(await store.findAll('home')).toHaveLength(4_100);
    expect(parses.n).toBe(first);
  });

  it('hands out copies: a caller that edits a run cannot change the next read', async () => {
    await store.create(record('run-1'), 'home');
    const [a] = await store.findAll('home');
    a.run.course_id = 'scribbled';
    const [b] = await store.findAll('home');
    expect(b.run.course_id).toBe('mountain-pass');
  });

  it('sees a rewrite of a run file and a new run at once', async () => {
    await store.create(record('run-1'), 'home');
    await store.findAll('home');
    await store.create(record('run-1', { status: 'abandoned', note: 'rewritten with a longer body' }), 'home');
    await store.create(record('run-2'), 'home');
    const all = await store.findAll('home');
    expect(all.map((r) => [r.run.id, r.run.status]).sort()).toEqual([['run-1', 'abandoned'], ['run-2', 'completed']]);
  });
});
