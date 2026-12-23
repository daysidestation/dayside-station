/** The clock every real installation runs on: system time and ordinary timers. */
export const systemClock = Object.freeze({
  now: () => new Date(),
  epoch: () => Date.now(),
  /** Elapsed time for durations. It never follows the wall clock. */
  elapsed: () => performance.now(),
  after(ms, task) {
    const timer = setTimeout(task, ms);
    return () => clearTimeout(timer);
  },
  every(ms, task) {
    const timer = setInterval(task, ms);
    timer.unref?.();
    return () => clearInterval(timer);
  },
});
