/** What a person who films or shows the demo can do: see the moments, start one, follow it. */
const RUNNING = new Set(['making', 'restarting']);

export class DemoDirector {
  #moments;
  #nameOf;
  #readTake;
  #logger;
  #starting = false;

  /**
   * @param {IDemoMoments} moments
   * @param {(personId: string) => string} nameOf
   * @param {() => Promise<{state: string, open: boolean}|null>} readTake - the recording take, null without one
   */
  constructor({ moments, nameOf, readTake = async () => null, logger }) {
    this.#moments = moments;
    this.#nameOf = nameOf;
    this.#readTake = readTake;
    this.#logger = logger;
  }

  async listMoments() {
    return (await this.#moments.list()).map(({ who, ...moment }) => ({ ...moment, who: { id: who, name: this.#nameOf(who) } }));
  }

  async #take() {
    try { return await this.#readTake(); } catch (error) {
      this.#logger.warn('demo.director.take_unreadable', { error: error.message });
      return { state: 'unknown', open: true };
    }
  }

  async status() {
    const { current, last } = await this.#moments.progress();
    if (!last) return { current, last, take: await this.#take() };
    const { pid: _pid, ...start } = last;
    return { current, last: start, take: await this.#take() };
  }

  /** Gives `{ refused }` with a reason, or the status with the start under way. */
  async start(id) {
    if (!(await this.#moments.list()).some(moment => moment.id === id)) return { refused: 'unknown_moment' };
    if (this.#starting) return { refused: 'start_in_progress' };
    this.#starting = true;
    try {
      const { last, take } = await this.status();
      if (RUNNING.has(last?.state)) return { refused: 'start_in_progress' };
      if (take?.open) return { refused: 'take_open' };
      const begun = await this.#moments.start(id);
      const after = await this.status();
      // The command itself lets only one start through, also from a terminal.
      if (!begun) return { refused: RUNNING.has(after.last?.state) ? 'start_in_progress' : 'start_failed' };
      this.#logger.info('demo.director.started', { moment: id, start: after.last.id });
      return after;
    } finally { this.#starting = false; }
  }
}
