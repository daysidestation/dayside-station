/**
 * Reads what a query holds, for the household: `gather(query, moment) -> Gathered`
 * (domain/queries/settle.mjs has the shape and settles it for one person). It is not told
 * who asks. The caller runs it without anyone's content limits, and may keep the answer
 * until its `until`.
 *
 * A source that cannot be read is named in `failed` and empties nothing but its own entry.
 * A list with nothing in it is no failure, and an id its source does not have is in
 * `missing`. What does not stand at this moment is not read.
 *
 * @module content-catalog/application/queries/QueryGatherer
 */
import { nameInLog, queryOf } from '../../domain/queries/query.mjs';
import { conditions, problemsIn } from '../../domain/queries/registers.mjs';
import { SourceReads } from './SourceReads.mjs';

const soonest = (dates) => dates.filter(Boolean).reduce((a, b) => (!a || b < a ? b : a), undefined);
const nothing = (entry, more = {}) => ({ entry, nodes: [], failed: [], missing: [], ...more });
const failure = (type, id, source, reason) => ({ type, id, source, reason });

export class QueryGatherer {
  #sources;
  #savedQueries;
  #reads;
  #logger;
  #said = new Set();

  /**
   * @param {Object} deps
   * @param {Object<string, {find: Function, ordered?: boolean, dependsOn?: string[]}>} deps.sources - the register of sources, by kind (titleSources.mjs)
   * @param {{getQuery: (name: string) => Object|null}} deps.savedQueries - SavedQueryService
   * @param {{run: Function}} deps.deadline - promise-deadline port
   * @param {() => number} [deps.clock]
   * @param {Object} [deps.logger]
   * @param {{buildMs?: number, readMs?: number, readsPerSource?: number}} [deps.limits]
   */
  constructor({ sources, savedQueries, deadline, clock, logger = console, limits }) {
    this.#sources = new Map(Object.entries(sources));
    this.#savedQueries = savedQueries;
    this.#reads = new SourceReads({ deadline, clock, logger, limits });
    this.#logger = logger;
  }

  /**
   * @param {string|Object} query - the name of a saved query, or one as `queryOf` makes it
   * @param {{now: Date, timeZone: string, household?: string}} moment
   * @param {{limit?: number, limits?: {buildMs?: number, readMs?: number, wholeMs?: number}}} [options] - `limit`: how many titles of an
   *   entry are wanted; none said: all, as for an entry whose rule chooses among them. `limits`: how long whoever asks can wait
   * @returns {Promise<Object|null>} null when there is no query of this name
   */
  async gather(query, moment, { limit, limits } = {}) {
    const asked = this.queryNamed(query);
    if (!asked) return null;
    this.#say(asked);
    return this.#query(asked, { moment, limit, read: this.#reads.begin(limits), path: [asked.id] });
  }

  /** A query as `gather` takes it; null when there is none of this name. */
  queryNamed(query) { return typeof query === 'string' ? this.#saved(query) : query; }

  /** The parts of entries that name a source, in their order, in one build. `about`: see SourceReads. */
  async readEntries(entries, { about } = {}) {
    const read = this.#reads.begin({}, about);
    return Promise.all(entries.map((entry) => this.#source(entry, { moment: null, read })));
  }

  #saved(name) {
    const file = this.#savedQueries.getQuery(name);
    return file ? queryOf(name, file) : null;
  }

  async #query(query, build) {
    const parts = await Promise.all(query.entries.map((entry) => this.#entry(entry, build)));
    const until = soonest(parts.flatMap((part) => [part.until, part.gathered?.until]));
    return { query, parts, ...(until && { until }) };
  }

  /** Each word nobody knows, once. */
  #say(query) {
    const problems = problemsIn(query, [...this.#sources.keys()]);
    if (query.refused) problems.push({ entry: query.id, what: 'query', message: query.refused });
    for (const problem of problems) {
      const key = JSON.stringify([query.id, problem]);
      if (this.#said.has(key)) continue;
      this.#said.add(key);
      this.#logger.warn?.('content.query.problem', { query: nameInLog(query.id), ...problem, entry: nameInLog(problem.entry) });
    }
  }

  async #entry(entry, asked) {
    const build = entry.rule ? { ...asked, limit: undefined } : asked;
    const ordered = this.#sources.get(entry.kind)?.ordered === true;
    const ends = this.#standsNot(entry, build.moment);
    if (ends) return nothing(entry, { ...ends, ordered });
    if (entry.kind === 'group') return nothing(entry, { gathered: await this.#query(entry, build) });
    if (entry.kind === 'query') return this.#inner(entry, build);
    return this.#source(entry, build);
  }

  /** For an entry that does not stand now whoever it is for: `{until?}`, when that may change. Else null. */
  #standsNot(entry, moment) {
    for (const condition of entry.when ?? []) {
      if (!conditions.usable(condition)) return {};
      if (conditions.needs(condition).length) continue;
      const { holds, until } = conditions.holds(condition, moment);
      if (!holds) return { until };
    }
    return null;
  }

  async #inner(entry, build) {
    const id = `query:${entry.query}`;
    if (build.path.includes(entry.query)) return nothing(entry, { failed: [failure('query', id, 'query', 'unsupported')] });
    const query = this.#saved(entry.query);
    if (!query) return nothing(entry, { missing: [id] });
    this.#say(query);
    return nothing(entry, { gathered: await this.#query(query, { ...build, path: [...build.path, entry.query] }) });
  }

  async #source(entry, { moment, read, limit }) {
    const source = this.#sources.get(entry.kind);
    if (!source) return nothing(entry, { failed: [failure(entry.kind, null, null, 'unsupported')] });
    const says = { ordered: source.ordered === true, ...(source.dependsOn && { dependsOn: source.dependsOn }) };
    try {
      return { entry, ...says, ...(await source.find(entry, moment, { limit, read })) };
    } catch (error) {
      this.#logger.warn?.('content.query.source_failed', { entry: nameInLog(entry.id), kind: entry.kind, error: error?.code ?? error?.name });
      return nothing(entry, { ...says, failed: [failure(entry.kind, null, null, 'unreachable')] });
    }
  }
}

export default QueryGatherer;
