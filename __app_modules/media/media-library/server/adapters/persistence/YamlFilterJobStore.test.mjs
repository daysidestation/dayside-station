import { describe, it, expect, vi } from 'vitest';
import fs from 'node:fs';
import { mkdtempSync } from 'fs';
import os from 'os';
import path from 'path';
import { YamlFilterJobStore, KEEP_RUNS } from './YamlFilterJobStore.mjs';

describe('YamlFilterJobStore', () => {
  it('round-trips a record, keeps the last runs and lists records', async () => {
    const store = new YamlFilterJobStore({ householdDir: mkdtempSync(path.join(os.tmpdir(), 'cf-jobs-')) });
    const runs = Array.from({ length: KEEP_RUNS + 3 }, (_, i) => ({ id: `r${i}`, status: 'done' }));
    await store.save('42', { runs, audit: { ok: true } });
    const r = await store.load('42');
    expect(r.ratingKey).toBe('42');
    expect(r.runs).toHaveLength(KEEP_RUNS);
    expect(r.runs[0].id).toBe('r3');
    expect((await store.list()).map((x) => x.ratingKey)).toEqual(['42']);
    expect(await store.load('7')).toBeNull();
  });
  it('refuses a non-numeric rating key', async () => {
    const store = new YamlFilterJobStore({ householdDir: os.tmpdir() });
    await expect(store.load('../x')).rejects.toThrow('bad ratingKey');
  });
});

describe('YamlFilterJobStore.claim', () => {
  it('lets exactly one caller claim a run', async () => {
    const dir = mkdtempSync(path.join(os.tmpdir(), 'cf-claim-'));
    const a = new YamlFilterJobStore({ householdDir: dir }); const b = new YamlFilterJobStore({ householdDir: dir });
    const got = await Promise.all([a.claim('42', 'r-1', 'w1'), b.claim('42', 'r-1', 'w2')]);
    expect(got.filter(Boolean)).toHaveLength(1);
    expect(await a.claim('42', 'r-2', 'w1')).toBe(true);
  });
});

describe('YamlFilterJobStore.update (cross-process)', () => {
  it('serialises read-modify-write across store instances', async () => {
    const dir = mkdtempSync(path.join(os.tmpdir(), 'cf-upd-'));
    const a = new YamlFilterJobStore({ householdDir: dir }); const b = new YamlFilterJobStore({ householdDir: dir });
    await a.save('9', { runs: [], n: 0 });
    const bump = (s) => s.update('9', async (r) => { const n = r.n; await new Promise((x) => setTimeout(x, 5)); r.n = n + 1; });
    await Promise.all([bump(a), bump(b), bump(a), bump(b)]);
    expect((await a.load('9')).n).toBe(4);
  });
});

describe('YamlFilterJobStore.list (polled by the worker)', () => {
  it('reads an unchanged record once, sees a write by another process, and hands out copies', async () => {
    const dir = mkdtempSync(path.join(os.tmpdir(), 'cf-list-'));
    const a = new YamlFilterJobStore({ householdDir: dir }); const worker = new YamlFilterJobStore({ householdDir: dir });
    await a.save('42', { runs: [{ id: 'r1', status: 'queued' }] });
    const read = vi.spyOn(fs, 'readFileSync');
    try {
      const [first] = await a.list();
      first.runs[0].status = 'changed by a caller';
      expect((await a.list())[0].runs[0].status).toBe('queued');
      expect(read.mock.calls.filter(([file]) => String(file).endsWith('42.yml'))).toHaveLength(1);
      await worker.save('42', { runs: [{ id: 'r1', status: 'done' }] });
      expect((await a.list())[0].runs[0].status).toBe('done');
    } finally { read.mockRestore(); }
  });
});
