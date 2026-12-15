import { afterEach, expect, it } from 'vitest';
import step from './2026-12-16-materializer-series.mjs';
import { stepHarness } from '../../../testing/housekeepingStepHarness.mjs';

let h;
afterEach(() => h?.cleanup());

it('sets the flag and keeps every comment and key; a second run writes nothing', async () => {
  h = await stepHarness(step);
  h.write('config.yml', '# agenda settings\nenabled: true # on\nprogram_jobs: true\n');
  const first = await h.run();
  expect(first).toMatchObject({ outcome: 'done', rewritten: ['config.yml'], archived: ['config.yml'] });
  expect(h.read('config.yml')).toBe('# agenda settings\nenabled: true # on\nprogram_jobs: true\nmaterializer: series\n');
  expect(await h.run()).toMatchObject({ outcome: 'noop', rewritten: [] });
});

it('a household with no agenda settings is left alone', async () => {
  h = await stepHarness(step);
  expect(await h.run()).toMatchObject({ outcome: 'noop', rewritten: [] });
  expect(h.exists('config.yml')).toBe(false);
});
