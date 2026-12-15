import { it, expect, afterEach } from 'vitest';
import step from './2026-12-14-remove-orphan-launch-ledgers.mjs';
import { stepHarness } from '../../../testing/housekeepingStepHarness.mjs';

let h;
afterEach(() => h.cleanup());

it('keeps ledgers whose plan exists and removes orphans and quarantined ledgers', async () => {
  h = await stepHarness(step);
  h.write('series/series-a/series.yml');
  h.write('series/series-a/plans/occ-2030-01-06.yml');
  h.write('series/series-a/plans/ap_live.yml');
  h.write('_purged/series-b-20300106T000000Z/plans/ap_gone.yml');
  h.write('runtime/series-a.occ-2030-01-06/x.yml');
  h.write('runtime/ap_live/x.yml');
  h.write('runtime/ap_gone/x.yml');
  h.write('runtime/series-b.occ-2030-01-06/x.yml');
  h.write('runtime/_quarantine-x/x.yml');
  const first = await h.run();
  expect(first.outcome).toBe('done');
  expect(first.deleted.sort()).toEqual(['runtime/_quarantine-x', 'runtime/ap_gone', 'runtime/series-b.occ-2030-01-06']);
  expect(h.exists('runtime/series-a.occ-2030-01-06/x.yml')).toBe(true);
  expect(h.exists('runtime/ap_live/x.yml')).toBe(true);
  expect((await h.run()).outcome).toBe('noop');
});
