/**
 * A query for one person at one moment: what it holds (`gather`), what has to be known of
 * it, read together, and then the choice (`settle`). Whoever plays or shows the answer
 * decides how.
 *
 * @module content-catalog/application/queries/QueryAnswers
 */
import { asksOf, factsBook, settle } from '../../domain/queries/settle.mjs';

const FACTS_MS = 5000;

export class QueryAnswers {
  #gatherer;
  #readers;
  #deadline;
  #logger;

  /**
   * @param {Object} deps
   * @param {import('./QueryGatherer.mjs').QueryGatherer} deps.gatherer
   * @param {Object<string, {read: (asks: Object[], moment: Object, person: Object|undefined) => Promise<Array<[Object, Object]>>}>} [deps.readers]
   *   by kind of fact (ports/IFactReader.mjs)
   * @param {{run: Function}} deps.deadline - promise-deadline port
   * @param {Object} [deps.logger]
   */
  constructor({ gatherer, readers = {}, deadline, logger = console }) {
    this.#gatherer = gatherer;
    this.#readers = new Map(Object.entries(readers));
    this.#deadline = deadline;
    this.#logger = logger;
  }

  /**
   * @param {string|Object} query
   * @param {{now: Date, timeZone: string, household?: string}} moment
   * @param {{id?: string, may?: Function}} [person] - `may(title)`: true, false, or null when nobody could say
   * @returns {Promise<Object|null>} the Result, or null when there is no such query
   */
  async answer(query, moment, person) {
    const gathered = await this.#gatherer.gather(query, moment);
    return gathered && settle(gathered, moment, { ...person, facts: await this.#facts(asksOf(gathered), moment, person) });
  }

  /** One read for each kind of fact. What cannot be read is not known. */
  async #facts(asks, moment, person) {
    const kinds = [...new Set(asks.map(({ fact }) => fact))].filter((fact) => this.#readers.has(fact));
    const read = await Promise.all(kinds.map(async (fact) => {
      try {
        const work = this.#readers.get(fact).read(asks.filter((ask) => ask.fact === fact), moment, person);
        return await this.#deadline.run(work, { timeoutMs: FACTS_MS, message: 'no answer in time' });
      } catch (error) {
        this.#logger.warn?.('content.query.facts_failed', { fact, error: error?.message });
        return [];
      }
    }));
    return factsBook(read.flat());
  }
}

export default QueryAnswers;
