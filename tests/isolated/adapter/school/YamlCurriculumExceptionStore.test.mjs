import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { YamlCurriculumExceptionStore } from "../../../../__app_modules/learning/school/server/adapters/persistence/YamlCurriculumExceptionStore.mjs";

let root, store, logger;
beforeEach(() => {
  root = fs.mkdtempSync(path.join(os.tmpdir(), 'curriculum-exceptions-'));
  logger = { error: vi.fn() };
  store = new YamlCurriculumExceptionStore({
    logger,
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

  it('distinguishes a missing ledger from invalid data and retains usable unstamped decisions', async () => {
    expect(await store.active()).toEqual([]);
    expect(logger.error).not.toHaveBeenCalled();
    for (const source of ['', 'null', 'not-a-list: private-fixture', '2026-01-01']) {
      seed(source);
      logger.error.mockClear();
      expect(await store.active()).toEqual([]);
      expect(logger.error).toHaveBeenCalledWith('school.curriculum-exceptions.invalid',
        expect.objectContaining({ code: 'YAML_WRONG_SHAPE' }));
    }
    const mixed = '- { operation: applied, exceptionId: old }\n- null\n- private-fixture';
    const file = seed(mixed);
    logger.error.mockClear();
    expect(await store.activeAsOf('2020-01-01')).toEqual([{ operation: 'applied', exceptionId: 'old' }]);
    expect(logger.error).toHaveBeenCalled();
    expect(JSON.stringify(logger.error.mock.calls)).not.toContain('private-fixture');
    await expect(store.append(next)).rejects.toMatchObject({ code: 'YAML_WRONG_SHAPE' });
    expect(fs.readFileSync(file, 'utf8')).toBe(mixed);
  });

  it('reports malformed decisions without copying private text into diagnostics', async () => {
    const file = seed('private-fixture: [');
    for (const read of [() => store.active(), () => store.append(next)]) {
      const error = await read().catch(err => err);
      expect(error.code).toBe('YAML_MALFORMED');
      expect(error.message).not.toContain('private-fixture');
      expect(error.cause).toBeUndefined();
    }
    expect(JSON.stringify(logger.error.mock.calls)).not.toContain('private-fixture');
    expect(fs.readFileSync(file, 'utf8')).toBe('private-fixture: [');
  });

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
