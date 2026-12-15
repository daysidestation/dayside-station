import { it, expect, afterEach } from 'vitest';
import step from './2026-12-14-remove-deleteme.mjs';
import { stepHarness } from '../../../testing/housekeepingStepHarness.mjs';

let h;
afterEach(() => h.cleanup());

it('removes _deleteme once', async () => {
  h = await stepHarness(step);
  h.write('_deleteme/old/ledger.yml');
  expect(await h.run()).toMatchObject({ outcome: 'done', deleted: ['_deleteme'] });
  expect(h.exists('_deleteme')).toBe(false);
  expect((await h.run()).outcome).toBe('noop');
});
