import { test, describe, beforeEach, afterEach } from 'node:test';
import assert from 'node:assert/strict';
import { mkdir, mkdtemp, readdir, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import sharp from 'sharp';
import { processBatch } from './processor.mjs';

const doc = (pages, description) => ({ pages, category: 'Receipt', description, date: '2026-01-02' });

describe('processBatch', () => {
  let root; let dirs; let batch;
  beforeEach(async () => {
    root = await mkdtemp(join(tmpdir(), 'docproc-'));
    dirs = { ready: join(root, 'ready'), pending: join(root, 'pending') };
    const batchDir = join(root, 'batch-1');
    for (const dir of [dirs.ready, dirs.pending, batchDir]) await mkdir(dir);
    const jpg = await sharp({ create: { width: 80, height: 100, channels: 3, background: '#ccc' } }).jpeg().toBuffer();
    const files = ['1.jpg', '2.jpg', '3.jpg'].map((name) => join(batchDir, name));
    for (const file of files) await writeFile(file, jpg);
    batch = { batchDir, files };
  });
  afterEach(() => rm(root, { recursive: true, force: true }));
  const run = (documents) => processBatch(batch, () => {}, { dirs, analyze: async () => documents });

  test('a finished batch leaves only its PDFs', async () => {
    const result = await run([doc([1, 2], 'Letter'), doc([3], 'Shop')]);
    assert.deepEqual(result.errors, []);
    assert.equal((await readdir(dirs.ready)).length, 2);
    assert.deepEqual(await readdir(dirs.pending), []);
  });

  test('when one document fails, only its pages wait to be tried again', async () => {
    const result = await run([doc([1, 2], 'Letter'), { ...doc([3], 'Shop'), description: null }]);
    assert.deepEqual(result.errors.map((e) => e.pages), [[3]]);
    assert.deepEqual(await readdir(dirs.ready), ['2026-01-02 - Receipt - Letter.pdf']);
    assert.deepEqual(await readdir(join(dirs.pending, 'batch-1')), ['3.jpg']);
  });

  test('a page the model left out is kept', async () => {
    const result = await run([doc([1, 2], 'Letter')]);
    assert.deepEqual(result.errors, [{ pages: [3], error: 'Not assigned to any document' }]);
    assert.deepEqual(await readdir(join(dirs.pending, 'batch-1')), ['3.jpg']);
  });

  test('two documents with one name are both kept', async () => {
    await run([doc([1], 'Shop'), doc([2, 3], 'Shop')]);
    assert.deepEqual((await readdir(dirs.ready)).sort(), ['2026-01-02 - Receipt - Shop (2).pdf', '2026-01-02 - Receipt - Shop.pdf']);
  });

  test('a failed analysis keeps every page', async () => {
    await processBatch(batch, () => {}, { dirs, analyze: async () => { throw new Error('offline'); } });
    assert.equal((await readdir(join(dirs.pending, 'batch-1'))).length, 3);
    assert.deepEqual(await readdir(dirs.ready), []);
  });
});
