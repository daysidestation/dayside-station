import { it, expect, afterEach } from 'vitest';
import step from './2026-12-14-remove-acceptance-test-series.mjs';
import { stepHarness } from '../../../testing/housekeepingStepHarness.mjs';

let h;
afterEach(() => h.cleanup());

it('removes purged acceptance series only, then is a no-op', async () => {
  h = await stepHarness(step);
  h.write('_purged/acceptance-0001-20300106T000000Z/series.yml');
  h.write('_purged/acceptance-0002-20300106T000000Z/plans/occ-2030-01-06.yml');
  h.write('_purged/series-b-20300106T000000Z/series.yml');
  const first = await h.run();
  expect(first.outcome).toBe('done');
  expect(first.deleted.sort()).toEqual(['_purged/acceptance-0001-20300106T000000Z', '_purged/acceptance-0002-20300106T000000Z']);
  expect(h.exists('_purged/series-b-20300106T000000Z/series.yml')).toBe(true);
  expect(h.exists(`_archive/${step.id}/_purged/acceptance-0002-20300106T000000Z/plans/occ-2030-01-06.yml`)).toBe(true);
  expect((await h.run()).outcome).toBe('noop');
});
