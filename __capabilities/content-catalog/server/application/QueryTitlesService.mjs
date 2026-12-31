/**
 * What a saved query holds, as titles to look at: its `titles`, `list`, `newest`
 * and `films` lines (domain/titleLines.mjs), in the order of the lines, each
 * title once. Playing a query is QueryAdapter's work.
 *
 * A source that cannot be read is named in `failed` and empties nothing but its
 * own part. A list with nothing in it is no failure, and an id its source does
 * not have is in `missing`.
 *
 * The reading and its time limits are QueryGatherer's (./queries), with the
 * sources of titles only: a line of any other kind is `unsupported` here.
 *
 * @module content-catalog/application/QueryTitlesService
 */
import { TITLE_LINE_TYPES, lineTypeOf, linesInWords, titleLineProblem } from '../domain/titleLines.mjs';
import { QueryGatherer } from './queries/QueryGatherer.mjs';
import { createTitleSources } from './queries/titleSources.mjs';

export class QueryTitlesService {
  #savedQueries;
  #films;
  #gatherer;
  #clock;
  #logger;

  /**
   * @param {Object} deps
   * @param {{getQuery: (name: string) => Object|null}} deps.savedQueries - SavedQueryService
   * @param {import('./ports/IContentCatalogGateway.mjs').IContentCatalogGateway} deps.contentCatalog
   * @param {{source: string, read: (filter: {libraryId, notPlayedFor, ratings, newest}) => Promise<{items: Object[]}>, libraries?: () => Promise<Array<{library: number, name: string, ratings: string[]}>>}|null} [deps.films]
   *   the source of `films` lines; `read` throws when it cannot be read
   * @param {(item: Object) => Object} deps.factsOf - what a content limit reads of an item
   * @param {{run: Function}} deps.deadline - promise-deadline port
   * @param {() => number} [deps.clock]
   * @param {Object} [deps.logger]
   * @param {{buildMs?: number, readMs?: number, readsPerSource?: number}} [deps.limits]
   */
  constructor({
    savedQueries, contentCatalog, films = null, factsOf, deadline,
    clock = () => Date.now(), logger = console, limits = {},
  }) {
    if (typeof savedQueries?.getQuery !== 'function') throw new TypeError('QueryTitlesService requires savedQueries');
    if (!contentCatalog) throw new TypeError('QueryTitlesService requires contentCatalog');
    if (typeof factsOf !== 'function') throw new TypeError('QueryTitlesService requires factsOf');
    if (typeof deadline?.run !== 'function') throw new TypeError('QueryTitlesService requires deadline');
    this.#savedQueries = savedQueries;
    this.#films = films;
    const sources = createTitleSources({ contentCatalog, films, factsOf });
    this.#gatherer = new QueryGatherer({
      sources: Object.fromEntries(TITLE_LINE_TYPES.map((type) => [type, sources[type]])), savedQueries, deadline, clock, logger, limits,
    });
    this.#clock = clock;
    this.#logger = logger;
  }

  /**
   * The titles of a saved query; null when there is no such query.
   * @param {string} name
   * @returns {Promise<{
   *   title: string,
   *   titles: Array<{id: string, title: string|null, type: string|null, parentTitle: string|null, art: {url: string|null, shape: string}, facts: Object}>,
   *   lines: Array<{type: string, count: number, ids: string[]}>,
   *   missing: string[],
   *   failed: Array<{type: string, id: string|null, source: string|null, reason: 'timeout'|'unreachable'|'unsupported'}>,
   * }|null>} `lines`: what each line brought, before titles on two lines are counted once.
   *   `facts`: what a content limit may ask of the title (`factsOf`), for the server alone
   *   `display`, here and below: the household's display it is read for, for the log. Not said for a person's own
   */
  async titlesOf(name, { display = null } = {}) {
    const query = this.#savedQueries.getQuery(name);
    if (!query) return null;
    return { title: query.title, ...(await this.#build(query.items, name, display)) };
  }

  /**
   * The same answer for ids alone (a display's pins), without `title`.
   * @param {string[]} ids
   */
  async describe(ids, about) {
    return this.titlesIn([{ type: 'titles', ids }], about);
  }

  /** The same for lines no query holds yet. */
  async titlesIn(lines, { display = null } = {}) {
    return this.#build(lines, null, display);
  }

  /** The libraries a `films` line can read. Throws when they cannot be read. */
  async filmLibraries() {
    return this.#films?.libraries ? this.#films.libraries() : [];
  }

  /**
   * What a query holds, without reading any source; null when there is no such query.
   * @param {string} name
   * @returns {{lines: Object[], words: string[]}|null} `words` name no list, so they can be shown to anyone
   */
  fillOf(name) {
    const query = this.#savedQueries.getQuery(name);
    if (!query) return null;
    return this.fillOfLines(Array.isArray(query.items) ? query.items : []);
  }

  /** The same for lines that stand in no query. */
  fillOfLines(lines) {
    return { lines, words: linesInWords(lines) };
  }

  /**
   * Saves what fills a query. Its title and all else in its file stay. When there is none, when
   * something else may use it (`shared`, or a list or query that names it), or when its lines are
   * not a list in the household's own file, they go into a new one: `fresh`, or that with a number.
   * Throws QUERY_UNREADABLE for a damaged file: nobody knows what would be lost.
   * @param {{name: string|null, shared?: boolean, fresh: string, title: string, lines: Object[], comments?: Object}} q
   * @returns {{name: string, was: string|null, now: string}} the query that holds the lines; the texts are for `putBack`
   */
  saveLines({ name, shared = false, fresh, title, lines, comments = {} }) {
    if (name !== null && this.#savedQueries.isDamaged(name)) throw Object.assign(new Error(`The query "${name}" cannot be read`), { code: 'QUERY_UNREADABLE' });
    const own = name !== null && !shared && this.#savedQueries.holdsItems(name) && !this.#savedQueries.isNamedElsewhere(name);
    let query = own ? name : null;
    for (let i = 1; query === null; i += 1) {
      const free = i === 1 ? fresh : `${fresh}-${i}`;
      if (!this.#savedQueries.getQuery(free) && !this.#savedQueries.isDamaged(free)) query = free;
    }
    return { name: query, ...this.#savedQueries.saveItems(query, { title, items: lines, comments }) };
  }

  /**
   * Undoes a `saveLines`, unless the query has changed since: then it throws YAML_CHANGED. A new
   * query's file stays, unless `drop`: for one nothing has come to use.
   */
  putBack({ name, was, now }, { drop = false } = {}) {
    if (was !== null || drop) this.#savedQueries.restoreItems(name, { was, now });
  }

  /** What is wrong with a line somebody wants to save, or null. */
  problemOf(line) {
    return titleLineProblem(line);
  }

  async #build(items, query, display) {
    const started = this.#clock();
    const lines = Array.isArray(items) ? items : [];
    const entries = lines.map((line, index) => ({ id: String(index), kind: lineTypeOf(line), line }));
    const parts = await this.#gatherer.readEntries(entries, { about: display ? { display } : {} });
    const titles = new Map();
    for (const title of parts.flatMap(({ nodes }) => nodes)) if (!titles.has(title.id)) titles.set(title.id, title);
    const answer = {
      // Whose words a title has is the query model's to know (`once`).
      titles: [...titles.values()].map(({ own: _own, ...title }) => title),
      lines: parts.map(({ entry, nodes }) => ({ type: entry.kind, count: nodes.length, ids: nodes.map(({ id }) => id) })),
      missing: [...new Set(parts.flatMap((part) => part.missing))],
      failed: parts.flatMap((part) => part.failed),
    };
    const data = { query, titles: titles.size, missing: answer.missing.length, ms: this.#clock() - started };
    // Which titles these are may be one person's own to know: no id is logged, here or below.
    if (answer.failed.length) this.#logger.warn?.('content.query_titles.incomplete', { ...data, failed: answer.failed.map(({ type, source, reason }) => ({ type, source, reason })) });
    else this.#logger.debug?.('content.query_titles.built', data);
    return answer;
  }
}

export default QueryTitlesService;
