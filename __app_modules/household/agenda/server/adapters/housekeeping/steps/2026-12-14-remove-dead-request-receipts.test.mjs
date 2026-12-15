import { it, expect, afterEach } from 'vitest';
import step from './2026-12-14-remove-dead-request-receipts.mjs';
import { stepHarness } from '../../../testing/housekeepingStepHarness.mjs';

let h;
afterEach(() => h.cleanup());

it('removes every series requests folder and nothing else', async () => {
  h = await stepHarness(step);
  h.write('series/series-a/requests/one.yml');
  h.write('series/series-a/program.yml');
  h.write('series/series-b/plans/occ-2030-01-06.yml');
  const first = await h.run();
  expect(first).toMatchObject({ outcome: 'done', deleted: ['series/series-a/requests'] });
  expect(h.exists('series/series-a/program.yml')).toBe(true);
  expect((await h.run()).outcome).toBe('noop');
});
