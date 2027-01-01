import os from 'node:os';
import path from 'node:path';
import { promises as fs } from 'node:fs';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { YamlSyllabusStore } from "./YamlSyllabusStore.mjs";

let root, store, logger;
beforeEach(async () => {
  root = await fs.mkdtemp(path.join(os.tmpdir(), 'syllabus-store-'));
  logger = { error: vi.fn() };
  store = new YamlSyllabusStore({
    configService: { getHouseholdPath: (relative) => path.join(root, relative) }, logger,
  });
});
afterEach(() => fs.rm(root, { recursive: true, force: true }));

describe('YamlSyllabusStore', () => {
  it('persists, lists, and soft-archives a syllabus', async () => {
    const record = { syllabusId: 'math-7', title: 'Math 7', updatedAt: '2026-08-28T12:00:00.000Z' };

    await expect(store.put(record)).resolves.toEqual(record);
    await expect(store.list()).resolves.toEqual([record]);
    await expect(store.archive('math-7', { archivedBy: 'teacher', at: '2026-08-28T13:00:00.000Z' })).resolves.toMatchObject({
      archivedBy: 'teacher', archivedAt: '2026-08-28T13:00:00.000Z',
    });
    await expect(store.list()).resolves.toEqual([]);
  });

  it('refuses to overwrite a corrupt hand-edited file', async () => {
    const file = path.join(root, 'school/plans/syllabi/math-7.yml');
    await fs.mkdir(path.dirname(file), { recursive: true });
    await fs.writeFile(file, 'syllabusId: { broken', 'utf8');

    await expect(store.put({ syllabusId: 'math-7', title: 'Math 7' })).rejects.toMatchObject({ code: 'SYLLABUS_CORRUPT' });
    expect(logger.error).toHaveBeenCalledWith('school.syllabus.file-corrupt', expect.any(Object));
  });
});

describe('syllabus preservation', () => {
  it('keeps hand-authored fields and enrollment provenance through soft archival', async () => {
    const file = path.join(root, 'school/plans/syllabi/math-7.yaml');
    await fs.mkdir(path.dirname(file), { recursive: true });
    await fs.writeFile(file, 'syllabusId: math-7\ntitle: Math\nextra: { source: paper }\n');
    const original = { syllabusId: 'math-7', title: 'Math', extra: { source: 'paper' } };
    expect(await store.list()).toEqual([original]);
    await store.archive('math-7', { archivedBy: 'teacher', at: 'then' });
    expect(await store.get('math-7')).toMatchObject({ ...original, archivedAt: 'then', archivedBy: 'teacher' });
    expect(await store.list()).toEqual([]);
    expect(await fs.readdir(path.dirname(file))).toEqual(['math-7.yaml']);
  });

  it('refuses to replace a hand-edited syllabus of the wrong shape until repaired', async () => {
    const file = path.join(root, 'school/plans/syllabi/math-7.yml');
    await fs.mkdir(path.dirname(file), { recursive: true });
    const next = { syllabusId: 'math-7', title: 'Revised' };
    for (const original of ['- a lesson', 'draft', '', 'null', '2026-01-01', 'syllabusId: wrong']) {
      await fs.writeFile(file, original);
      expect(await store.get('math-7')).toBeNull();
      await expect(store.put(next)).rejects.toMatchObject({ code: 'SYLLABUS_CORRUPT' });
      expect(await fs.readFile(file, 'utf8')).toBe(original);
    }
    await fs.writeFile(file, 'syllabusId: math-7\ntitle: Draft\n');
    expect(await store.put(next)).toMatchObject(next);
  });
});

it('archives the latest queued save and leaves an absent syllabus absent', async () => {
  expect(await store.archive('math-7')).toBeNull();
  await store.put({ syllabusId: 'math-7', title: 'First' });
  const updated = { syllabusId: 'math-7', title: 'Second', extra: true };
  await Promise.all([store.put(updated), store.archive('math-7', { at: 'later' })]);
  expect(await store.get('math-7')).toMatchObject({ ...updated, archivedAt: 'later' });
});

it('refuses to edit or archive competing syllabus files without picking a winner', async () => {
  const base = path.join(root, 'school/plans/syllabi/math-7');
  await fs.mkdir(path.dirname(base), { recursive: true });
  const first = 'syllabusId: math-7\ntitle: First\n';
  const second = 'syllabusId: math-7\ntitle: Second\n';
  await fs.writeFile(base + '.yml', first);
  await fs.writeFile(base + '.yaml', second);
  await expect(store.archive('math-7')).rejects.toMatchObject({ code: 'SYLLABUS_CORRUPT' });
  await expect(store.put({ syllabusId: 'math-7' })).rejects.toMatchObject({ code: 'SYLLABUS_CORRUPT' });
  expect(await fs.readFile(base + '.yml', 'utf8')).toBe(first);
  expect(await fs.readFile(base + '.yaml', 'utf8')).toBe(second);
});
