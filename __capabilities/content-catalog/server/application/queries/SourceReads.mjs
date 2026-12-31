/**
 * The reads of one build, each in a place of its source and in time. Every read counts
 * against one time limit per build. Each source has a few places of its own for reads at
 * once, so a slow one holds up no other, and one read keeps its place only so long.
 *
 * A read of what is there to play (`whole`) can be without a limit, for one who waits as long
 * as it takes. Its places are then those of its build alone, as it may never give one back.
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
   * many inside, with a time of its own: `wholeMs`, else that of the build.
   * @param {{buildMs?: number, readMs?: number, wholeMs?: number}} [limits] - for this build, of whoever asks.
   *   `Infinity`: none
   * @param {Object} [about] - what the log says it is read for. Never a title, nor anything one person's own
   */
  begin(limits = {}, about = {}) {
    const { buildMs, readMs, wholeMs = buildMs } = { ...this.#limits, ...limits };
    const from = this.#clock();
    const titles = { lanes: this.#lanes, until: from + buildMs, readMs };
    const wholes = { lanes: wholeMs === Infinity ? new Map() : this.#lanes, until: from + wholeMs, readMs: wholeMs };
    return async (source, work, { whole = false } = {}) => {
      try {
        return { value: await this.#read(source, work, whole ? wholes : titles) };
      } catch (error) {
        const reason = error?.message === LATE ? 'timeout' : 'unreachable';
        this.#logger.debug?.('content.query_titles.read_failed', { source, reason, ...about });
        return { reason };
      }
    };
  }

  async #read(source, work, { lanes, until, readMs }) {
    const lane = await this.#place(lanes, source, until);
    try {
      return await this.#inTime(Promise.resolve().then(work), Math.min(until, this.#clock() + readMs));
    } finally {
      this.#leave(lane);
    }
  }

  #inTime(work, until) {
    // A timer of no end would go off at once.
    if (until === Infinity) return work;
    return this.#deadline.run(work, { timeoutMs: Math.max(0, until - this.#clock()), message: LATE });
  }

  /** A place among a source's reads. Waiting for one counts against the build's time. */
  async #place(lanes, source, until) {
    if (!lanes.has(source)) lanes.set(source, { active: 0, waiters: [] });
    const lane = lanes.get(source);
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
