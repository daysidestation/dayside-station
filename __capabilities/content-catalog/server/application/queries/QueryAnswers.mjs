/**
 * A query for one person at one moment: what it holds (`gather`, without anyone's content
 * limits), then what has to be known of it and what the person may see, each read together,
 * and then the choice (`settle`). Whoever plays or shows the answer decides how.
 *
 * @module content-catalog/application/queries/QueryAnswers
 */
import { flat, titlesIn } from '../../domain/queries/nodes.mjs';
import { asksOf, factsBook, settle } from '../../domain/queries/settle.mjs';

const FACTS_MS = 5000;

const titlesOf = ({ parts }) => parts.flatMap(({ nodes, gathered }) => (gathered ? titlesOf(gathered) : titlesIn(nodes)));
/** What a check goes by: the title, and what its source said of it. */
const rowKey = ({ id, facts }) => JSON.stringify([id, facts]);

export class QueryAnswers {
  #gatherer;
  #readers;
  #callerContent;
  #deadline;
  #clock;
  #logger;

  /**
   * @param {Object} deps
   * @param {import('./QueryGatherer.mjs').QueryGatherer} deps.gatherer
   * @param {Object<string, {read: (asks: Object[], moment: Object, person: Object|undefined) => Promise<Array<[Object, Object]>>}>} [deps.readers]
   *   by kind of fact (ports/IFactReader.mjs)
   * @param {{permitted: Function, limited: () => boolean, unrestricted: Function}} deps.callerContent - the catalog's createCallerContent
   * @param {{run: Function}} deps.deadline - promise-deadline port
   * @param {() => number} [deps.clock]
   * @param {Object} [deps.logger]
   */
  constructor({ gatherer, readers = {}, callerContent, deadline, clock = () => Date.now(), logger = console }) {
    // Without it nobody's limits would hold, so there is no default.
    if (!callerContent?.permitted) throw new TypeError('QueryAnswers requires callerContent');
    this.#gatherer = gatherer;
    this.#readers = new Map(Object.entries(readers));
    this.#callerContent = callerContent;
    this.#deadline = deadline;
    this.#clock = clock;
    this.#logger = logger;
  }

  /**
   * @param {string|Object} query
   * @param {{now: Date, timeZone: string, household?: string}} moment
   * @param {{id?: string}} [person] - whom the facts are of. The content limits are the current caller's
   * @param {{limits?: {buildMs?: number, readMs?: number, factsMs?: number, until?: number}}} [how] - how long whoever
   *   asks can wait: for all reading, for one read, for facts and content limits; `until`: for the whole answer, a
   *   time of `clock`. None said: as long as a shelf does
   * @returns {Promise<Object|null>} the Result, or null when there is no such query
   */
  async answer(query, moment, person, { limits } = {}) {
    return this.#answer(query, moment, person, { limits });
  }

  /**
   * The first thing in a query's answer, reading its entries one after another until there is one.
   * @returns {Promise<{cover?: string|string[], first: Object|null}>} `cover`: of the query, or of the one in it
   *   that comes first
   */
  async first(query, moment, person, { limits } = {}) {
    const asked = this.#gatherer.queryNamed(query);
    if (!asked || asked.cover) return { cover: asked?.cover, first: null };
    // Which entry comes first is known of these only when all are read.
    const steps = asked.choose === 'first' ? [asked] : asked.entries.map((entry) => ({ ...asked, entries: [entry] }));
    // A title the caller may not see is not the first, so theirs is looked for among all.
    const limit = this.#callerContent.limited() ? undefined : 1;
    for (const step of steps) {
      const result = await this.#answer(step, moment, person, { limits, limit });
      const [node] = result.nodes;
      if (node) return { cover: node.cover, first: flat([node])[0] ?? null };
    }
    return { first: null };
  }

  async #answer(query, moment, person, { limits, limit }) {
    const { unrestricted } = this.#callerContent;
    const gathered = await unrestricted(() => this.#gatherer.gather(query, moment, { limits, limit }));
    if (!gathered) return null;
    const { factsMs = FACTS_MS, until = Infinity } = limits ?? {};
    const timeoutMs = Math.max(0, Math.min(factsMs, until - this.#clock()));
    const [facts, may] = await Promise.all([
      unrestricted(() => this.#facts(asksOf(gathered), moment, person, timeoutMs)), this.#may(gathered, timeoutMs),
    ]);
    return settle(gathered, moment, { id: person?.id, facts, may });
  }

  /** All titles checked at once, for `settle` to ask one by one. Undefined for a caller without limits. */
  async #may(gathered, timeoutMs) {
    if (!this.#callerContent.limited()) return undefined;
    const rows = new Map(titlesOf(gathered).map(({ id, of, facts }) => [rowKey({ id, facts }), { id: of ?? id, facts }]));
    let unsure = false;
    let held = [];
    try {
      const check = this.#callerContent.permitted([...rows.values()], { unanswered: () => { unsure = true; } });
      held = await this.#deadline.run(check, { timeoutMs, message: 'no answer in time' });
    } catch (error) {
      unsure = true;
      this.#logger.warn?.('content.query.limits_failed', { error: error?.code ?? error?.name });
    }
    const seen = new Set(held);
    // A check that got no answer does not say which titles it was for.
    return (title) => (seen.has(rows.get(rowKey(title))) ? true : unsure ? null : false);
  }

  /** One read for each kind of fact. What nobody can say is not known; what could not be read is `failed`. */
  async #facts(asks, moment, person, timeoutMs) {
    const kinds = [...new Set(asks.map(({ fact }) => fact))].filter((fact) => this.#readers.has(fact));
    const read = await Promise.all(kinds.map(async (fact) => {
      const wanted = asks.filter((ask) => ask.fact === fact);
      try {
        return await this.#deadline.run(this.#readers.get(fact).read(wanted, moment, person), { timeoutMs, message: 'no answer in time' });
      } catch (error) {
        this.#logger.warn?.('content.query.facts_failed', { fact, error: error?.code ?? error?.name });
        return wanted.map((ask) => [ask, { known: false, failed: true }]);
      }
    }));
    return factsBook(read.flat());
  }
}

export default QueryAnswers;
