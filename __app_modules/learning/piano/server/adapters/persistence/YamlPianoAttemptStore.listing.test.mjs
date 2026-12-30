import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import YAML from 'yaml';
import { afterEach, describe, expect, it } from 'vitest';
import { YamlPianoAttemptStore } from './YamlPianoAttemptStore.mjs';

// 2026-11-30 perf: a listing keeps each day folder's file list and the sorted
// result, but still stats every file, so any change on disk — a save through
// any store, a file added, removed or replaced, an edit in place — is seen by
// the very next listing. The answers must equal a fresh listing.
const scratch = [];
afterEach(() => {
  for (const dir of scratch.splice(0)) fs.rmSync(dir, { recursive: true, force: true });
});

function fixture() {
  const root = fs.mkdtempSync(path.join(os.tmpdir(), 'piano-listing-memo-'));
  scratch.push(root);
  let now = new Date('2026-11-28T12:00:00.000Z');
  const store = new YamlPianoAttemptStore({ usersDir: root, clock: () => now });
  const at = (iso) => { now = new Date(iso); };
  return { root, store, at, dayDir: (day) => path.join(root, 'learner1', 'apps', 'piano', 'attempts', day) };
}

describe('YamlPianoAttemptStore listing memo', () => {
  it('orders, filters and limits exactly as a fresh listing, and hands out copies', () => {
    const { store, at } = fixture();
    at('2026-11-28T12:00:00.000Z'); store.save('learner1', { attempt_id: 'a1', status: 'completed', exercise_id: 'x' });
    at('2026-11-29T12:00:00.000Z'); store.save('learner1', { attempt_id: 'a2', status: 'completed', exercise_id: 'y' });
    at('2026-11-30T12:00:00.000Z'); store.save('learner1', { attempt_id: 'a3', status: 'timeout', exercise_id: 'x' });
    store.void('learner1', 'a2', { reason: 'grader wrong' });
    const ids = (list) => list.map((attempt) => attempt.attempt_id);
    expect(ids(store.listRecent('learner1'))).toEqual(['a3', 'a1']);
    expect(ids(store.listRecent('learner1', { includeVoided: true }))).toEqual(['a3', 'a2', 'a1']);
    expect(ids(store.listRecent('learner1', { limit: 1 }))).toEqual(['a3']);
    expect(ids(store.list('learner1', { exerciseId: 'x', shared: true }))).toEqual(['a3', 'a1']);
    const copy = store.listRecent('learner1')[0];
    copy.status = 'tampered';
    expect(store.listRecent('learner1')[0].status).toBe('timeout');
    expect(Object.isFrozen(store.listRecent('learner1', { shared: true })[0])).toBe(true);
  });

  it('sees a save from another store instance, an added file and a removed file at once', () => {
    const { root, store, at, dayDir } = fixture();
    at('2026-11-30T12:00:00.000Z');
    store.save('learner1', { attempt_id: 'a1', status: 'completed' });
    expect(store.listRecent('learner1')).toHaveLength(1);
    const other = new YamlPianoAttemptStore({ usersDir: root, clock: () => new Date('2026-11-30T13:00:00.000Z') });
    other.save('learner1', { attempt_id: 'a2', status: 'completed' });
    expect(store.listRecent('learner1').map((a) => a.attempt_id)).toEqual(['a2', 'a1']);
    // Another process drops a file into a new day folder, then into an existing one.
    fs.mkdirSync(dayDir('2026-12-01'), { recursive: true });
    fs.writeFileSync(path.join(dayDir('2026-12-01'), 'a3.yml'), YAML.stringify({ attempt_id: 'a3', status: 'completed', created_at: '2026-12-01T09:00:00.000Z' }));
    expect(store.listRecent('learner1').map((a) => a.attempt_id)).toEqual(['a3', 'a2', 'a1']);
    fs.unlinkSync(path.join(dayDir('2026-12-01'), 'a3.yml'));
    expect(store.listRecent('learner1').map((a) => a.attempt_id)).toEqual(['a2', 'a1']);
  });

  it('sees an edit in place by another process at once', () => {
    const { store, at, dayDir } = fixture();
    at('2026-11-30T12:00:00.000Z');
    store.save('learner1', { attempt_id: 'a1', status: 'completed' });
    const first = store.listRecent('learner1', { shared: true });
    expect(store.listRecent('learner1', { shared: true })[0]).toBe(first[0]); // kept while unchanged
    const file = path.join(dayDir('2026-11-30'), 'a1.yml');
    const record = YAML.parse(fs.readFileSync(file, 'utf8'));
    fs.writeFileSync(file, YAML.stringify({ ...record, status: 'timeout' }));
    const later = new Date(Date.now() + 5000);
    fs.utimesSync(file, later, later);
    expect(store.listRecent('learner1')[0].status).toBe('timeout');
  });

  it('forgets a day folder that is removed', () => {
    const { store, at, dayDir } = fixture();
    at('2026-11-29T12:00:00.000Z'); store.save('learner1', { attempt_id: 'a1', status: 'completed' });
    at('2026-11-30T12:00:00.000Z'); store.save('learner1', { attempt_id: 'a2', status: 'completed' });
    expect(store.listRecent('learner1')).toHaveLength(2);
    fs.rmSync(dayDir('2026-11-29'), { recursive: true });
    expect(store.listRecent('learner1').map((a) => a.attempt_id)).toEqual(['a2']);
  });

  it('reading ahead lets others run, and the listing after it is the same as without', async () => {
    const { root, store, at } = fixture();
    for (let i = 0; i < 400; i += 1) {
      at(`2026-11-${i % 2 ? 28 : 29}T12:00:00.${String(i).padStart(3, '0')}Z`);
      store.save('learner1', { attempt_id: `a${i}`, status: 'completed', notes: Array.from({ length: 60 }, (_, note) => ({ note, at: note * 10 })) });
    }
    const cold = new YamlPianoAttemptStore({ usersDir: root });
    let turns = 0; let reading = true;
    const count = () => { turns += 1; if (reading) setImmediate(count); };
    setImmediate(count);
    await Promise.all([cold.readAhead('learner1'), cold.readAhead('learner1')]);
    reading = false;
    expect(turns).toBeGreaterThan(1);
    expect(cold.listRecent('learner1')).toEqual(new YamlPianoAttemptStore({ usersDir: root }).listRecent('learner1'));
    await expect(cold.readAhead('nobody')).resolves.toBeUndefined();
  });
});
