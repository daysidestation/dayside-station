import { Clock, parseDuration } from './Clock.mjs';

const MAX_STEPS = 200_000;
const RETRY_MS = 60_000;

/**
 * A clock a test can move, for a synthetic installation only (see syntheticFence.mjs).
 *
 * - `advance()` walks through the time it skips. Timers and sources that fall due on
 *   the way run in order, each at its own moment, before it answers.
 * - `set()` only changes what time it is. Nothing that was skipped runs, and timers
 *   keep the time they had left.
 * - `elapsed()` measures durations and never jumps.
 *
 * A source is work with its own timetable, such as the job scheduler. It answers when
 * it is next due, so days pass without polling it every few seconds.
 */
export class ControlledClock extends Clock {
  #timers = new Set();
  #sources = new Set();
  #sequence = 0;
  #tail = Promise.resolve();
  #pump;
  #monotonic;
  #polledAt = -Infinity;
  #sourcePollMs;

  constructor({ pumpMs = 100, sourcePollMs = 1000, monotonic = () => performance.now() } = {}) {
    super();
    this.#monotonic = monotonic;
    this.#sourcePollMs = sourcePollMs;
    this.#pump = setInterval(() => { void this.#drain(); }, pumpMs);
    this.#pump.unref?.();
    // Callers pass these on as plain functions.
    this.now = this.now.bind(this);
    this.epoch = this.epoch.bind(this);
  }

  elapsed() { return this.#monotonic(); }

  after(ms, task) { return this.#timer(ms, null, task); }
  every(ms, task) { return this.#timer(ms, ms, task); }

  #timer(ms, period, task) {
    if (!(ms >= 0) || (period !== null && !(period > 0))) throw new Error('Invalid timer');
    const timer = { due: this.epoch() + ms, period, task, order: this.#sequence++ };
    this.#timers.add(timer);
    return () => this.#timers.delete(timer);
  }

  source({ name = 'source', next, run }) {
    const source = { name, next, run, order: this.#sequence++ };
    this.#sources.add(source);
    return () => this.#sources.delete(source);
  }

  set(value) {
    const before = this.epoch();
    super.set(value);
    const moved = this.epoch() - before;
    for (const timer of this.#timers) timer.due += moved;
  }

  /** @returns {Promise<{from: number, to: number, fired: Array<{at: number, name: string}>, errors: string[]}>} */
  advance(duration) {
    const ms = parseDuration(duration);
    return this.#exclusive(async () => {
      const running = !this.isFrozen();
      this.freeze(this.epoch());
      const from = this.epoch();
      const report = { from, to: from + ms, fired: [], errors: [] };
      try {
        await this.#walk(report);
        super.set(report.to);
      } finally {
        if (running) this.resume();
      }
      return report;
    });
  }

  close() { clearInterval(this.#pump); }

  async #walk(report) {
    const due = new Map();
    for (const source of this.#sources) due.set(source, await source.next());
    for (let step = 0; ; step++) {
      if (step >= MAX_STEPS) throw new Error('Too many timers fell due');
      let next = null;
      for (const timer of this.#timers) if (!next || earlier(timer, next)) next = timer;
      for (const [source, at] of due) {
        const row = { due: at, order: source.order, source };
        if (at !== null && this.#sources.has(source) && (!next || earlier(row, next))) next = row;
      }
      if (!next || next.due > report.to) return;
      super.set(Math.max(next.due, this.epoch()));
      if (next.source) {
        await this.#run(next.source.run, next.source.name, report);
        const following = await next.source.next();
        // A job that is due but may not run yet must not hold the clock in place.
        due.set(next.source, following !== null && following <= this.epoch() ? this.epoch() + RETRY_MS : following);
      } else await this.#fire(next, report);
    }
  }

  async #fire(timer, report) {
    if (timer.period === null) this.#timers.delete(timer);
    else {
      const late = Math.floor((this.epoch() - timer.due) / timer.period);
      timer.due += timer.period * (late + 1);
    }
    await this.#run(timer.task, timer.period === null ? 'timer' : 'interval', report);
  }

  async #run(task, name, report) {
    try {
      await task(this.now());
    } catch (error) {
      report.errors.push(`${name}: ${error.message}`);
    }
    if (name !== 'interval') report.fired.push({ at: this.epoch(), name });
  }

  // Between advances a running clock still passes. Its timers fire as time reaches them.
  #drain() {
    if (this.isFrozen()) return null;
    return this.#exclusive(async () => {
      const report = { fired: [], errors: [] };
      const now = this.epoch();
      for (const timer of [...this.#timers].filter(row => row.due <= now).sort((a, b) => a.due - b.due || a.order - b.order)) {
        if (this.#timers.has(timer)) await this.#fire(timer, report);
      }
      if (this.elapsed() - this.#polledAt < this.#sourcePollMs) return;
      this.#polledAt = this.elapsed();
      for (const source of this.#sources) {
        const at = await source.next();
        if (at !== null && at <= this.epoch()) await this.#run(source.run, source.name, report);
      }
    });
  }

  #exclusive(work) {
    const result = this.#tail.then(work);
    this.#tail = result.catch(() => {});
    return result;
  }
}

const earlier = (a, b) => a.due < b.due || (a.due === b.due && a.order < b.order);
