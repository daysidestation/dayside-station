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
});
