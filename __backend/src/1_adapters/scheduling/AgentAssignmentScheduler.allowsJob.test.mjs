// @vitest-environment node
import { afterEach, expect, it, vi } from 'vitest';
import { Scheduler } from './AgentAssignmentScheduler.mjs';

afterEach(() => vi.useRealTimers());

it('skips the reminders of a switched-off app and does not send them late', async () => {
  vi.useFakeTimers({ now: new Date('2026-01-05T09:58:50Z') });
  let on = false;
  const nudge = vi.fn(), other = vi.fn(), logger = { info() {}, error() {}, debug() {}, warn() {} };
  const scheduler = new Scheduler({ enabled: true, logger, allowsJob: key => on || key !== 'app:nudge' });
  scheduler.registerTask('app:nudge', '0 * * * *', nudge);
  scheduler.registerTask('other:task', '0 * * * *', other);
  await vi.advanceTimersByTimeAsync(5 * 60_000);
  expect(other).toHaveBeenCalledTimes(1);
  on = true;
  await vi.advanceTimersByTimeAsync(30 * 60_000);
  expect(nudge).not.toHaveBeenCalled();
  await vi.advanceTimersByTimeAsync(30 * 60_000);
  expect(nudge).toHaveBeenCalledTimes(1);
  scheduler.stop();
});
