import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { YamlCurriculumExceptionStore } from "../../../../__app_modules/learning/school/server/adapters/persistence/YamlCurriculumExceptionStore.mjs";

let root, store;
beforeEach(() => {
  root = fs.mkdtempSync(path.join(os.tmpdir(), 'curriculum-exceptions-'));
  store = new YamlCurriculumExceptionStore({
    configService: { getHouseholdPath: (relative) => path.join(root, relative) },
  });
});
afterEach(() => fs.rmSync(root, { recursive: true, force: true }));

describe('YamlCurriculumExceptionStore', () => {
  it('serializes appends and derives active exceptions from the unchanged ledger records', async () => {
    await Promise.all([
      store.append({ operation: 'applied', exceptionId: 'one', reason: 'test' }),
      store.append({ operation: 'retracted', exceptionId: 'one' }),
    ]);
    expect(await store.list()).toEqual([
      { operation: 'applied', exceptionId: 'one', reason: 'test' },
      { operation: 'retracted', exceptionId: 'one' },
    ]);
    expect(await store.active()).toEqual([]);
  });
});

describe('curriculum exception ledger preservation', () => {
  const seed = text => {
    const file = path.join(root, 'school/records/curriculum-exceptions.yml');
    fs.mkdirSync(path.dirname(file), { recursive: true });
    fs.writeFileSync(file, text);
    return file;
  };
  const next = { operation: 'retracted', exceptionId: 'old', extra: { evidence: 'review' } };

  it('retains unstamped legacy decisions and their extra fields when retracting', async () => {
    seed('- operation: applied\n  exceptionId: old\n  extra: { source: paper }\n');
    expect(await store.active()).toHaveLength(1);
    await store.append(next);
    expect(await store.list()).toEqual([
      { operation: 'applied', exceptionId: 'old', extra: { source: 'paper' } }, next,
    ]);
    expect(await store.active()).toEqual([]);
  });

  it('refuses to append over a non-list ledger and resumes after repair', async () => {
    const file = seed('decisions: []');
    expect(await store.list()).toEqual([]);
    for (const bad of ['decisions: []', '', 'null', '- null', '[']) {
      fs.writeFileSync(file, bad);
      await expect(store.append(next)).rejects.toThrow();
      expect(fs.readFileSync(file, 'utf8')).toBe(bad);
    }
    fs.writeFileSync(file, '[]');
    await store.append(next);
    expect(await store.list()).toEqual([next]);
  });
});
