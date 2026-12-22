import fs from 'fs';
import os from 'os';
import path from 'path';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { YamlReflexBallRunDatastore } from './YamlReflexBallRunDatastore.mjs';

let root;
let store;
beforeEach(() => {
  root = fs.mkdtempSync(path.join(os.tmpdir(), 'reflex-runs-'));
  store = new YamlReflexBallRunDatastore({ configService: { getHouseholdPath: (relative) => path.join(root, relative) } });
});
afterEach(() => fs.rmSync(root, { recursive: true, force: true }));
const record = (over = {}) => ({ schema: 'reflex-ball-run/v1', run: { id: 'rb-1', started_at: '2026-12-17T18:00:00.000Z', ended_at: '2026-12-17T18:00:09.000Z', streak: 3, ...over }, rider: { user_id: 'player-a' }, verification: { status: 'counted' } });

describe('YamlReflexBallRunDatastore', () => {
  it('writes under fitness/log/reflex-ball/<date>/<id>.yml, reads back, updates in place', async () => {
    const file = await store.create(record(), 'home');
    expect(file).toBe(path.join(root, 'fitness/log/reflex-ball/2026-12-17/rb-1.yml'));
    expect(await store.findById('rb-1', 'home')).toEqual(record());
    await store.update({ ...record(), verification: { status: 'verified' } }, 'home');
    expect((await store.findByDate('2026-12-17', 'home'))[0].verification.status).toBe('verified');
    expect(await store.findAll('home')).toHaveLength(1);
    expect(await store.findById('nope', 'home')).toBeNull();
  });

  it('keeps the best index beside the date folders, and it is never read as a run', async () => {
    expect(await store.readIndex('home')).toBeNull();
    await store.create(record(), 'home');
    await store.writeIndex({ schema: 'reflex-ball-index/v1', players: { 'player-a': [{ run_id: 'rb-1', streak: 3 }] } }, 'home');
    expect(fs.existsSync(path.join(root, 'fitness/log/reflex-ball/index.yml'))).toBe(true);
    expect(await store.readIndex('home')).toEqual({ schema: 'reflex-ball-index/v1', players: { 'player-a': [{ run_id: 'rb-1', streak: 3 }] } });
    expect(await store.findAll('home')).toHaveLength(1);
  });

  it('names the run files of a day it cannot read; reading the day still skips them', async () => {
    await store.create(record(), 'home');
    fs.writeFileSync(path.join(root, 'fitness/log/reflex-ball/2026-12-17/rb-2.yml'), 'run: [unclosed');
    expect(await store.findUnread('2026-12-17', 'home')).toEqual(['rb-2']);
    expect(await store.findByDate('2026-12-17', 'home')).toHaveLength(1);
    expect(await store.findUnread('2026-12-18', 'home')).toEqual([]);
  });
});
