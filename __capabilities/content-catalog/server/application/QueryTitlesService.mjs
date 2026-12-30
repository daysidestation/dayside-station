/**
 * What a saved query holds, as titles to look at: its `titles`, `list`, `newest`
 * and `films` lines (domain/titleLines.mjs), in the order of the lines, each
 * title once. Playing a query is QueryAdapter's work.
 *
 * A source that cannot be read is named in `failed` and empties nothing but its
 * own part. A list with nothing in it is no failure, and an id its source does
 * not have is in `missing`.
 *
 * Every read counts against one time limit per build. Each source has a few
 * places of its own for reads at once, so a slow one holds up no other, and one
 * read keeps its place only so long.
 *
 * @module content-catalog/application/QueryTitlesService
 */
import { lineTypeOf } from '../domain/titleLines.mjs';
import { withArt } from '../domain/media/mediaArt.mjs';

const BUILD_MS = 8000;
const READ_MS = 5000;
const READS_PER_SOURCE = 4;
const LATE = 'no answer in time';

const sourceOf = (id) => String(id).split(':')[0];
const idsOf = (value) => (Array.isArray(value) ? value : [value]).filter((id) => typeof id === 'string' && id);

function rowsOf(list) {
  if (Array.isArray(list)) return list;
  if (Array.isArray(list?.children)) return list.children;
  return Array.isArray(list?.items) ? list.items : [];
}

/** A row or described item as a title. `own`: what the row itself says, which wins where it says it. */
function titleOf(id, own, described = null) {
  const art = withArt(own ?? {}).art;
  // A menu's own picture of an item stands in the frame of what the item is.
  const framed = art.url && described?.art?.shape && !own?.metadata?.type ? { url: art.url, shape: described.art.shape } : art;
  return {
    id,
    title: own?.title ?? described?.title ?? null,
    type: described?.type ?? own?.metadata?.type ?? own?.type ?? null,
    parentTitle: own?.metadata?.parentTitle ?? own?.parentTitle ?? described?.parentTitle ?? null,
    art: art.url ? framed : described?.art ?? art,
  };
}

export class QueryTitlesService {
  #savedQueries;
  #catalog;
  #films;
  #describeMany;
  #deadline;
  #clock;
  #logger;
  #limits;
  /** Reads under way and waiting, by source: {active, waiters}. */
  #lanes = new Map();

  /**
   * @param {Object} deps
   * @param {{getQuery: (name: string) => Object|null}} deps.savedQueries - SavedQueryService
   * @param {import('./ports/IContentCatalogGateway.mjs').IContentCatalogGateway} deps.contentCatalog
   * @param {(ids: string[]) => Promise<Map<string, Object|null>>} deps.describeMany - display fields by
   *   content id (`title`, `type`, `parentTitle`, `art`), null for one it could not describe
   * @param {{source: string, read: (filter: {libraryId, notPlayedFor, ratings}) => Promise<{items: Object[]}>}|null} [deps.films]
   *   the source of `films` lines; `read` throws when it cannot be read
   * @param {{run: Function}} deps.deadline - promise-deadline port
   * @param {() => number} [deps.clock]
   * @param {Object} [deps.logger]
   * @param {{buildMs?: number, readMs?: number, readsPerSource?: number}} [deps.limits]
   */
  constructor({
    savedQueries, contentCatalog, describeMany, films = null, deadline,
    clock = () => Date.now(), logger = console, limits = {},
  }) {
    if (typeof savedQueries?.getQuery !== 'function') throw new TypeError('QueryTitlesService requires savedQueries');
    if (!contentCatalog) throw new TypeError('QueryTitlesService requires contentCatalog');
    if (typeof describeMany !== 'function') throw new TypeError('QueryTitlesService requires describeMany');
    if (typeof deadline?.run !== 'function') throw new TypeError('QueryTitlesService requires deadline');
    this.#savedQueries = savedQueries;
    this.#catalog = contentCatalog;
    this.#describeMany = describeMany;
    this.#films = films;
    this.#deadline = deadline;
    this.#clock = clock;
    this.#logger = logger;
    this.#limits = { buildMs: BUILD_MS, readMs: READ_MS, readsPerSource: READS_PER_SOURCE, ...limits };
  }

  /**
   * The titles of a saved query; null when there is no such query.
   * @param {string} name
   * @returns {Promise<{
   *   title: string,
   *   titles: Array<{id: string, title: string|null, type: string|null, parentTitle: string|null, art: {url: string|null, shape: string}}>,
   *   lines: Array<{type: string, count: number}>,
   *   missing: string[],
   *   failed: Array<{type: string, id: string|null, source: string|null, reason: 'timeout'|'unreachable'|'unsupported'}>,
   * }|null>} `lines`: what each line brought, before titles on two lines are counted once
   */
  async titlesOf(name) {
    const query = this.#savedQueries.getQuery(name);
    if (!query) return null;
    return { title: query.title, ...(await this.#build(query.items, name)) };
  }

  /**
   * The same answer for ids alone (a display's pins), without `title`.
   * @param {string[]} ids
   */
  async describe(ids) {
    return this.#build([{ type: 'titles', ids }], null);
  }

  async #build(items, query) {
    const started = this.#clock();
    const until = started + this.#limits.buildMs;
    const parts = await Promise.all((Array.isArray(items) ? items : []).map((line) => this.#line(line, until)));
    const titles = new Map();
    for (const title of parts.flatMap((part) => part.titles)) if (!titles.has(title.id)) titles.set(title.id, title);
    const answer = {
      titles: [...titles.values()],
      lines: parts.map(({ type, titles: held }) => ({ type, count: held.length })),
      missing: [...new Set(parts.flatMap((part) => part.missing))],
      failed: parts.flatMap((part) => part.failed),
    };
    const data = { query, titles: titles.size, missing: answer.missing.length, ms: this.#clock() - started };
    if (answer.failed.length) this.#logger.warn?.('content.query_titles.incomplete', { ...data, failed: answer.failed });
    else this.#logger.debug?.('content.query_titles.built', data);
    return answer;
  }

  async #line(line, until) {
    const type = lineTypeOf(line);
    const part = { type, titles: [], missing: [], failed: [], until };
    if (type === 'titles') {
      part.titles = (await Promise.all(idsOf(line.ids).map((id) => this.#described(id, null, part)))).filter(Boolean);
    } else if (type === 'list') {
      part.titles = (await Promise.all(idsOf(line.id).map((id) => this.#held(id, part, () => this.#list(id))))).flat();
    } else if (type === 'newest') {
      part.titles = (await Promise.all(idsOf(line.ids).map((id) => this.#held(id, part, () => this.#newest(id))))).flat();
    } else if (type === 'films' && this.#films) {
      const { source, read } = this.#films;
      const filter = { libraryId: line.library, notPlayedFor: line.notPlayedFor ?? null, ratings: line.ratings ?? null };
      const found = await this.#attempt(part, source, null, () => read(filter));
      part.titles = this.#rows(found).map((row) => titleOf(row.id, row));
    } else {
      part.failed.push({ type, id: null, source: null, reason: 'unsupported' });
    }
    return part;
  }

  #rows(list) {
    return rowsOf(list).filter((row) => typeof row?.id === 'string' && row.id);
  }

  /** The titles `read` finds in a container. `read` answers null for one its source does not have. */
  async #held(id, part, read) {
    const list = await this.#attempt(part, sourceOf(id), id, read);
    if (list === undefined) return [];
    if (list === null) { part.missing.push(id); return []; }
    // A row its source described says its type and has the picture there is. A menu's entry does not say what it is.
    const titles = await Promise.all(this.#rows(list).map((row) => (
      row.metadata?.type ? titleOf(row.id, row) : this.#described(row.id, row, part))));
    return titles.filter(Boolean);
  }

  #resolve(id) {
    return this.#catalog.resolveSource(sourceOf(id), id);
  }

  async #list(id) {
    const resolution = this.#resolve(id);
    return resolution ? this.#catalog.readList(resolution, id) : null;
  }

  /** A container lists its oldest first: the last row of a source that pages, else of the whole list. */
  async #newest(id) {
    const resolution = this.#resolve(id);
    if (!resolution) return null;
    const first = await this.#catalog.getListPage(resolution, id, { skip: 0, take: 1 });
    if (first && first.total <= 1) return first.items;
    const last = first ? await this.#catalog.getListPage(resolution, id, { skip: first.total - 1, take: 1 }) : null;
    if (last?.items?.length) return last.items;
    const whole = await this.#catalog.readList(resolution, id);
    return whole && this.#rows(whole).slice(-1);
  }

  /**
   * A title from its id. `row`: what a list says of it, kept when its source cannot
   * be read. Null for an item its source does not have.
   */
  async #described(id, row, part) {
    const source = sourceOf(id);
    const found = await this.#attempt(part, source, id, async () => (await this.#describeMany([id])).get(id) ?? null);
    if (found) return titleOf(id, row, found);
    if (found === null) {
      // Not described: gone, or its source did not answer?
      const resolution = this.#resolve(id);
      const looked = resolution ? await this.#attempt(part, source, id, () => this.#catalog.findItem(resolution, id)) : null;
      if (looked?.presence === 'found') return titleOf(id, row ?? looked.item, titleOf(id, looked.item));
      // An entry that opens an app or a screen names no source: the list's own words are all there is.
      if (!resolution && row) return titleOf(id, row);
      if (!resolution || looked?.presence === 'missing') { part.missing.push(id); return null; }
      if (looked) part.failed.push({ type: part.type, id, source, reason: 'unreachable' });
    }
    return row ? titleOf(id, row) : null;
  }

  /** `read` in a place of its source, in time; undefined, and the failure named, when it gave no answer. */
  async #attempt(part, source, id, read) {
    try {
      return await this.#read(source, part.until, read);
    } catch (error) {
      part.failed.push({ type: part.type, id, source, reason: error?.message === LATE ? 'timeout' : 'unreachable' });
      this.#logger.debug?.('content.query_titles.read_failed', { source, id, error: error?.message });
      return undefined;
    }
  }

  async #read(source, until, read) {
    const lane = await this.#place(source, until);
    try {
      return await this.#inTime(Promise.resolve().then(read), Math.min(until, this.#clock() + this.#limits.readMs));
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

export default QueryTitlesService;
