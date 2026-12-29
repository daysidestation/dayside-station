import { afterEach, describe, expect, it, vi } from 'vitest';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { YamlFitnessSchoolAttemptStore } from "../../../../__app_modules/wellness/fitness/server/adapters/persistence/YamlFitnessSchoolAttemptStore.mjs";

const roots = [];
afterEach(() => { while (roots.length) fs.rmSync(roots.pop(), { recursive: true, force: true }); });

function createStore() {
  const root = fs.mkdtempSync(path.join(os.tmpdir(), 'fitness-school-attempt-'));
  roots.push(root);
  const logger = { warn: vi.fn() };
  return {
    root, logger,
    store: new YamlFitnessSchoolAttemptStore({
      configService: { getHouseholdPath: (relative, householdId) => path.join(root, householdId ?? 'default', relative) }, logger,
    }),
  };
}

describe('YamlFitnessSchoolAttemptStore', () => {
  it('round-trips the exact attempt record through an atomic YAML replacement', async () => {
    const { store } = createStore();
    const record = { schema: 'fitness.school-attempt/v1', workSessionId: 'work-1', score: 8 };
    await store.put(record, 'home-1');
    expect(await store.get('work-1', 'home-1')).toEqual(record);
  });

  it('a missing attempt is absent', async () => {
    const { store } = createStore();
    expect(await store.get('missing')).toBeNull();
    expect(await store.list()).toEqual([]);
  });

  it.each([
    ['malformed YAML', ': malformed: ['],
    ['an empty file', ''],
    ['another schema', 'schema: something/v9\nworkSessionId: broken\n'],
    ['the record of another attempt', 'schema: fitness.school-attempt/v1\nworkSessionId: other\n'],
  ])('refuses %s instead of calling the attempt absent (J15-A2)', async (_, text) => {
    const { root, store, logger } = createStore();
    const file = path.join(root, 'default/fitness/school-attempts/broken.yml');
    await store.put({ schema: 'fitness.school-attempt/v1', workSessionId: 'good' });
    fs.writeFileSync(file, text);
    await expect(store.get('broken')).rejects.toMatchObject({ code: 'SCHOOL_ATTEMPT_UNREADABLE' });
    expect(logger.warn).toHaveBeenCalledWith('fitness.school-attempt.read-failed', expect.objectContaining({ workSessionId: 'broken' }));
    expect((await store.list()).map((record) => record.workSessionId)).toEqual(['good']);
    expect(fs.readFileSync(file, 'utf8')).toBe(text);
  });
});
