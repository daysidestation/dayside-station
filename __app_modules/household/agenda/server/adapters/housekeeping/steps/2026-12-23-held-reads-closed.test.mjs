import { afterEach, expect, it } from 'vitest';
import step from './2026-12-23-held-reads-closed.mjs';
import { housekeepingSteps } from './index.mjs';
import { stepHarness } from '../../../testing/housekeepingStepHarness.mjs';

let h;
afterEach(() => h?.cleanup());

it('sets held_reads: closed, keeping every comment and key and archiving first; a second run writes nothing', async () => {
  h = await stepHarness(step);
  h.write('config.yml', '# agenda settings\nenabled: true # on\nmaterializer: series\n');
  const first = await h.run();
  expect(first).toMatchObject({ outcome: 'done', rewritten: ['config.yml'], archived: ['config.yml'] });
  expect(h.read('config.yml')).toBe('# agenda settings\nenabled: true # on\nmaterializer: series\nheld_reads: closed\n');
  expect(await h.run()).toMatchObject({ outcome: 'noop', rewritten: [] });
});

it('a household with no agenda settings is left alone', async () => {
  h = await stepHarness(step);
  expect(await h.run()).toMatchObject({ outcome: 'noop', rewritten: [] });
  expect(h.exists('config.yml')).toBe(false);
});

it('runs after the reconcile once more, which reuses the reconcile step', () => {
  const ids = housekeepingSteps.map((entry) => entry.id);
  expect(ids.indexOf('2026-12-23-reconcile-lapsed-legacy-held-again')).toBeGreaterThan(ids.indexOf('2026-12-21-reconcile-lapsed-legacy-held'));
  expect(ids.indexOf('2026-12-23-held-reads-closed')).toBeGreaterThan(ids.indexOf('2026-12-23-reconcile-lapsed-legacy-held-again'));
  expect(new Set(ids).size).toBe(ids.length);
});
