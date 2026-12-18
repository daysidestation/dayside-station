import { it, expect } from 'vitest';
import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { YamlGuidedLessonStore } from './YamlGuidedLessonStore.mjs';

it('serializes learner changes across courses, refuses stale writes and recovers all files after interruption', async ({
  onTestFinished,
}) => {
  const dir = mkdtempSync(tmpdir() + '/gl-');
  onTestFinished(() => rmSync(dir, { recursive: true }));
  const configService = { getUserDir: () => dir };
  const scope = { learnerId: 'a', courseId: 'b', day: '2026-12-17' };
  const store = new YamlGuidedLessonStore({ configService });
  const change = () =>
    store.update(scope, ({ status, events }) => {
      status.count = (status.count ?? 0) + 1;
      events.push(status.count);
    });
  await Promise.all([change(), change()]);
  expect(store.read(scope).events).toEqual([1, 2]);
  expect(() => store.update(scope, () => {}, 0)).toThrow();
  const broken = new YamlGuidedLessonStore({
    configService,
    afterJournal: () => {
      throw Error('power loss');
    },
  });
  expect(() =>
    broken.update(scope, ({ safety, status, events }) => {
      safety.generation = 1;
      status.count++;
      events.push(3);
    }),
  ).toThrow();
  expect(store.read({ ...scope, courseId: 'c' }).safety.generation).toBe(1);
  expect(store.read(scope)).toMatchObject({ status: { count: 3 }, events: [1, 2, 3] });
});
