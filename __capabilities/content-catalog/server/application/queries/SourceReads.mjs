/**
 * The reads of one build, each in a place of its source and in time. Every read counts
 * against one time limit per build. Each source has a few places of its own for reads at
 * once, so a slow one holds up no other, and one read keeps its place only so long.
 *
 * @module content-catalog/application/queries/SourceReads
 */
const BUILD_MS = 8000;
const READ_MS = 5000;
const READS_PER_SOURCE = 4;
const LATE = 'no answer in time';

export class SourceReads {
  #deadline;
  #clock;
  #logger;
  #limits;
  /** Reads under way and waiting, by source: {active, waiters}. */
  #lanes = new Map();

  /**
   * @param {Object} deps
   * @param {{run: Function}} deps.deadline - promise-deadline port
   * @param {() => number} [deps.clock]
   * @param {Object} [deps.logger]
   * @param {{buildMs?: number, readMs?: number, readsPerSource?: number}} [deps.limits]
   */
  constructor({ deadline, clock = () => Date.now(), logger = console, limits = {} }) {
    if (typeof deadline?.run !== 'function') throw new TypeError('SourceReads requires deadline');
    this.#deadline = deadline;
    this.#clock = clock;
    this.#logger = logger;
    this.#limits = { buildMs: BUILD_MS, readMs: READ_MS, readsPerSource: READS_PER_SOURCE, ...limits };
  }

  /**
   * Starts a build. Its `read(source, work, { whole }?)` answers `{value}`, or `{reason}` when
   * there was no answer: `timeout` or `unreachable`. It never throws. `whole`: one read that is
   * many inside, with the time of the build.
   * @param {{buildMs?: number, readMs?: number}} [limits] - for this build, of whoever asks
   */
  begin(limits = {}) {
    const { buildMs, readMs } = { ...this.#limits, ...limits };
    const until = this.#clock() + buildMs;
    return async (source, work, { whole = false } = {}) => {
      try {
        return { value: await this.#read(source, until, work, whole ? buildMs : readMs) };
      } catch (error) {
        const reason = error?.message === LATE ? 'timeout' : 'unreachable';
        this.#logger.debug?.('content.query_titles.read_failed', { source, reason });
        return { reason };
      }
    };
  }

  async #read(source, until, work, readMs) {
    const lane = await this.#place(source, until);
    try {
      return await this.#inTime(Promise.resolve().then(work), Math.min(until, this.#clock() + readMs));
    } finally {
      this.#leave(lane);
    }
  }

  #inTime(work, until) {
    return this.#deadline.run(work, { timeoutMs: Math.max(0, until - this.#clock()), message: LATE });
  }

  /** A place among a source's reads. Waiting for one counts against the build's time. */
  async #place(source, until) {
    if (!this.#lanes.has(source)) this.#lanes.set(source, { active: 0, waiters: [] });
    const lane = this.#lanes.get(source);
    if (lane.active < this.#limits.readsPerSource) { lane.active += 1; return lane; }
    let start;
    const turn = new Promise((resolve) => { start = resolve; });
    lane.waiters.push(start);
    try {
      await this.#inTime(turn, until);
      return lane;
    } catch (error) {
      const at = lane.waiters.indexOf(start);
      if (at >= 0) lane.waiters.splice(at, 1);
      // Its turn came as it gave up: pass it on.
      else this.#leave(lane);
      throw error;
    }
  }

  #leave(lane) {
    const next = lane.waiters.shift();
    if (next) next();
    else lane.active -= 1;
  }
}

export default SourceReads;
