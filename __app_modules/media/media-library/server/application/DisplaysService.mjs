/**
 * On display: the tabs of today, the shelves of one tab, one shelf opened.
 * Rules: ../domain/displays.mjs. See __docs/reference/media/media-app-technical.md §2.9c.
 *
 * Each display is built once, on however many tabs it stands, and its WHOLE order
 * is kept in memory and in one file: what faces out depends on the tab and on who
 * asks. An answer comes from that memory. A display is built again when its day or
 * week changes, when it or its query is edited, and six hours after the last build;
 * the order it had is served meanwhile.
 *
 *   A source that fails never replaces a good order: the next try comes in minutes.
 *   A line that had titles and comes back with none (a series that is gone reads as
 *   an empty list) replaces it only when the next build finds the same.
 *
 * Content limits: what is kept is the household's, built without anyone's limits
 * whoever asked. Every answer is checked for its caller BEFORE it is arranged,
 * counted or cut into pages, and is not kept. The facts the check reads, and what
 * went wrong in a build, stay here.
 */
import { arrangePage, noteOf, pageOrder, pinsToDescribe, shelfOrder, tabsUp, turnPeriod } from '../domain/displays.mjs';

const REBUILD_MS = 6 * 60 * 60 * 1000;
const RETRY_MS = 5 * 60 * 1000;
const QUERY_KEPT_MS = 60 * 1000;
// To know that a tab has something for a caller, this many of each display are checked before all of them.
const PROBE = 24;

const shown = ({ id, title, type, parentTitle, art }) => ({ id, title, type, parentTitle, art });

/** The titles of an order that its display does not leave out now, whatever it did when it was built. */
function standing(display, titles) {
  const pins = new Set(display.pins ?? []);
  const out = new Set((display.leaveOut ?? []).filter((id) => !pins.has(id)));
  return titles.filter(({ id }) => !out.has(id));
}

export class DisplaysService {
  #store;
  #queries;
  #limits;
  #nowLocal;
  #clock;
  #logger;
  /** household → the last displays file that could be read */
  #files = new Map();
  /** household → the problems last logged */
  #problems = new Map();
  /** household|display → { order, key, next, partial } */
  #held = new Map();
  /** household|display → the build under way */
  #building = new Map();
  /** query name → { at, fill } */
  #fills = new Map();
  /** household → the refresh under way */
  #refreshing = new Map();

  /**
   * @param {Object} deps
   * @param {{load: Function, loadOrder: Function, saveOrder: Function}} deps.store - YamlDisplaysDatastore
   * @param {{titlesOf: Function, describe: Function, fillOf: Function}} deps.queries - the catalog's QueryTitlesService
   * @param {{permitted: Function, limited: () => boolean, unrestricted: Function}} deps.callerContent - the catalog's createCallerContent
   * @param {() => string} deps.nowLocal - local `YYYY-MM-DD HH:mm:ss`
   * @param {() => number} [deps.clock]
   * @param {Object} [deps.logger]
   */
  constructor({ store, queries, callerContent, nowLocal, clock = () => Date.now(), logger = console }) {
    if (!store?.loadOrder) throw new TypeError('DisplaysService requires store');
    if (!queries?.titlesOf) throw new TypeError('DisplaysService requires queries');
    // Without it nobody's limits would hold, so there is no default.
    if (!callerContent?.permitted) throw new TypeError('DisplaysService requires callerContent');
    if (typeof nowLocal !== 'function') throw new TypeError('DisplaysService requires nowLocal');
    this.#store = store;
    this.#queries = queries;
    this.#limits = callerContent;
    this.#nowLocal = nowLocal;
    this.#clock = clock;
    this.#logger = logger;
  }

  /**
   * One tab as this caller sees it. No `tab`, or one not up or with nothing for them: the first.
   * @param {{householdId?: string, tab?: string|null}} [q]
   * @returns {Promise<{date: string, tab: string|null, tabs: Array<{id: string, name: string}>,
   *   displays: Array<{id: string, name: string, note: string|null, total: number, titles: Object[]}>}>}
   */
  async page({ householdId, tab: asked = null } = {}) {
    const date = this.#today();
    const may = this.#caller();
    const up = await this.#tabs(householdId, date);
    let tabs = up;
    let open = null;
    let shelves = [];
    while (tabs.length && !shelves.length) {
      open = tabs.find(({ id }) => id === asked) ?? tabs[0];
      await this.#ready(householdId, open.displays, date);
      const orders = open.displays.map((display) => [display.id, this.#orderOf(householdId, display) ?? []]);
      await may.check(orders.flatMap(([, titles]) => titles));
      const titles = new Map(orders.map(([id, order]) => [id, order.filter(may.see)]));
      ({ shelves } = arrangePage({ displays: open.displays, titles, date }));
      if (!shelves.length) tabs = tabs.filter((tab) => tab !== open);
    }
    const listed = shelves.length ? await this.#listed(householdId, tabs, open, may) : [];
    this.#refresh(householdId, up, date);
    return {
      date,
      tab: shelves.length ? open.id : null,
      tabs: listed.map(({ id, name }) => ({ id, name })),
      displays: shelves.map((shelf) => ({ ...shelf, titles: shelf.titles.map(shown) })),
    };
  }

  /**
   * One display opened: a page of all its titles, in their order. Null for one that
   * does not exist, is not up, or has nothing for this caller: they are not told apart.
   * @param {{householdId?: string, id: string, skip?: number, take?: number}} q
   * @returns {Promise<{date: string, id: string, name: string, note: string|null, filledWith: string[],
   *   total: number, skip: number, take: number, titles: Object[]}|null>}
   */
  async display({ householdId, id, skip = 0, take = 60 }) {
    const date = this.#today();
    const { displays } = await this.#file(householdId);
    const [display] = pageOrder(displays.filter((entry) => entry.id === id), date).displays;
    if (!display) return null;
    await this.#ready(householdId, [display], date);
    const order = this.#orderOf(householdId, display) ?? [];
    const may = this.#caller();
    await may.check(order);
    const titles = order.filter(may.see);
    if (this.#due(householdId, display, date)) this.#build(householdId, display, date);
    if (!titles.length) return null;
    return {
      date, id, name: display.name ?? id, note: noteOf(display, date), filledWith: this.#fillOf(display)?.words ?? [],
      total: titles.length, skip, take, titles: titles.slice(skip, skip + take).map(shown),
    };
  }

  /** After a start: have every display that is up ready, the first tab's first. Never throws. */
  async warm({ householdId } = {}) {
    try {
      const date = this.#today();
      await this.#refresh(householdId, await this.#tabs(householdId, date), date);
    } catch (error) {
      this.#logger.warn?.('media.displays.warm_failed', { error: error.message });
    }
  }

  #today() {
    return String(this.#nowLocal()).slice(0, 10);
  }

  /** The household's file; while it cannot be read, as it was. */
  async #file(householdId) {
    const key = householdId ?? '';
    try {
      this.#files.set(key, await this.#store.load(householdId));
    } catch (error) {
      if (!this.#files.has(key)) throw error;
      this.#logger.warn?.('media.displays.file_unreadable', { householdId: householdId ?? null, error: error.message });
    }
    return this.#files.get(key);
  }

  async #tabs(householdId, date) {
    const { tabs, problems } = tabsUp({ ...(await this.#file(householdId)), date });
    const key = householdId ?? '';
    const said = JSON.stringify(problems);
    if (problems.length && said !== this.#problems.get(key)) this.#logger.warn?.('media.displays.file_problems', { householdId: householdId ?? null, problems });
    this.#problems.set(key, said);
    return tabs;
  }

  /** What one caller may see, for one answer: nothing of it is kept. */
  #caller() {
    if (!this.#limits.limited()) return { limited: false, check: async () => {}, see: () => true };
    const asked = new Set();
    const allowed = new Set();
    return {
      limited: true,
      check: async (titles) => {
        const rows = new Map(titles.filter(({ id }) => !asked.has(id)).map((title) => [title.id, title]));
        for (const id of rows.keys()) asked.add(id);
        if (rows.size) for (const { id } of await this.#limits.permitted([...rows.values()])) allowed.add(id);
      },
      see: ({ id }) => allowed.has(id),
    };
  }

  /**
   * The tabs that hold something for this caller. One that is still being built is
   * listed for a caller without limits; with them, only what is known to be theirs.
   */
  async #listed(householdId, tabs, open, may) {
    const others = tabs.filter((tab) => tab !== open);
    await Promise.all(others.flatMap(({ displays }) => displays.map((display) => this.#recall(householdId, display))));
    const orders = new Map(others.map((tab) => [tab, tab.displays.map((display) => this.#orderOf(householdId, display))]));
    const holds = (tab) => tab === open || orders.get(tab).some((order) => (order ? order.some(may.see) : !may.limited));
    if (may.limited) {
      await may.check(others.flatMap((tab) => orders.get(tab).flatMap((order) => (order ?? []).slice(0, PROBE))));
      await may.check(others.filter((tab) => !holds(tab)).flatMap((tab) => orders.get(tab).flatMap((order) => order ?? [])));
    }
    return tabs.filter(holds);
  }

  // ── Building ─────────────────────────────────────────────────────────────

  #key(householdId, display) {
    return `${householdId ?? ''}|${display.id}`;
  }

  #orderOf(householdId, display) {
    const order = this.#held.get(this.#key(householdId, display))?.order;
    return order ? standing(display, order.titles) : null;
  }

  /** What fills a display, read again after a minute. Null when there is no such query. */
  #fillOf({ query }) {
    const kept = this.#fills.get(query);
    if (kept && this.#clock() - kept.at < QUERY_KEPT_MS) return kept.fill;
    let fill = null;
    try {
      fill = query ? this.#queries.fillOf(query) : null;
    } catch (error) {
      this.#logger.warn?.('media.displays.query_unreadable', { query, error: error.message });
      fill = kept?.fill ?? null;
    }
    this.#fills.set(query, { at: this.#clock(), fill });
    return fill;
  }

  /** What an order was made from: when this changes, it is made again. */
  #madeFrom(display, date) {
    const { query = null, turn = null, pins = [], leaveOut = [] } = display;
    return JSON.stringify([query, this.#fillOf(display)?.lines ?? null, turnPeriod(turn, date), pins, leaveOut]);
  }

  #due(householdId, display, date) {
    const held = this.#held.get(this.#key(householdId, display));
    return !held || held.key !== this.#madeFrom(display, date) || this.#clock() >= held.next;
  }

  /** An order for each of these to answer from: the one held, the one saved, else a new one. */
  async #ready(householdId, displays, date) {
    await Promise.all(displays.map(async (display) => {
      await this.#recall(householdId, display);
      if (!this.#held.has(this.#key(householdId, display))) await this.#build(householdId, display, date);
    }));
  }

  /** The order saved before the last restart, into memory. */
  async #recall(householdId, display) {
    const key = this.#key(householdId, display);
    if (this.#held.has(key)) return;
    let order = null;
    try {
      order = await this.#store.loadOrder(householdId, display.id);
    } catch (error) {
      this.#logger.warn?.('media.displays.order_unreadable', { display: display.id, error: error.message });
    }
    if (order && !this.#held.has(key)) this.#held.set(key, { order, key: order.madeFrom, next: order.builtAt + REBUILD_MS, partial: false });
  }

  /** Build what is due, tab after tab, once at a time. An answer does not wait for it. */
  #refresh(householdId, tabs, date) {
    const key = householdId ?? '';
    if (!this.#refreshing.has(key)) {
      const run = (async () => {
        for (const { displays } of tabs) {
          await Promise.all(displays.map(async (display) => {
            await this.#recall(householdId, display);
            if (this.#due(householdId, display, date)) await this.#build(householdId, display, date);
          }));
        }
      })().catch((error) => this.#logger.warn?.('media.displays.refresh_failed', { error: error.message }))
        .finally(() => this.#refreshing.delete(key));
      this.#refreshing.set(key, run);
    }
    return this.#refreshing.get(key);
  }

  /** One build per display at a time, for the household whoever set it off. Never rejects. */
  #build(householdId, display, date) {
    const key = this.#key(householdId, display);
    if (!this.#building.has(key)) {
      const run = Promise.resolve(this.#limits.unrestricted(() => this.#make(householdId, display, date)))
        .finally(() => this.#building.delete(key));
      this.#building.set(key, run);
    }
    return this.#building.get(key);
  }

  async #make(householdId, display, date) {
    const key = this.#key(householdId, display);
    const madeFrom = this.#madeFrom(display, date);
    const now = this.#clock();
    const held = this.#held.get(key);
    const good = held && !held.partial ? held.order : null;
    const log = { householdId: householdId ?? null, display: display.id };
    // Not good enough to save: served when there is nothing better, and tried again soon.
    const soon = (order) => this.#held.set(key, { order: good ?? order, key: madeFrom, next: now + RETRY_MS, partial: !good });

    let found;
    let failed;
    let titles;
    try {
      found = await this.#queries.titlesOf(display.query);
      if (!found) throw new Error(`there is no query "${display.query}"`);
      const pins = pinsToDescribe(display, found.titles);
      const pinned = pins.length ? await this.#queries.describe(pins) : { titles: [], failed: [] };
      failed = [...found.failed, ...pinned.failed];
      titles = shelfOrder({ display, titles: found.titles, pinned: pinned.titles, date });
    } catch (error) {
      this.#logger.warn?.('media.displays.build_failed', { ...log, kept: Boolean(good), error: error.message });
      soon({ titles: [], lines: [] });
      return;
    }
    if (failed.length) this.#logger.warn?.('media.displays.incomplete', { ...log, kept: Boolean(good), failed });
    // A line of a type nobody knows will not be there next time either: it holds nothing back.
    if (failed.some(({ reason }) => reason !== 'unsupported')) {
      soon({ titles, lines: found.lines });
      return;
    }

    let order = { builtAt: now, madeFrom, lines: found.lines, emptied: [], titles };
    const sameLines = good && good.lines.length === found.lines.length && good.lines.every(({ type }, i) => type === found.lines[i].type);
    const emptied = sameLines ? found.lines.flatMap(({ count }, i) => (count === 0 && good.lines[i].count > 0 ? [i] : [])) : [];
    if (emptied.some((line) => !(good.emptied ?? []).includes(line))) {
      this.#logger.warn?.('media.displays.line_emptied', { ...log, lines: emptied.map((line) => ({ line, had: good.lines[line].count, type: good.lines[line].type })) });
      order = { ...good, builtAt: now, madeFrom, emptied };
    }
    this.#held.set(key, { order, key: madeFrom, next: now + REBUILD_MS, partial: false });
    this.#logger.info?.('media.displays.built', { ...log, titles: order.titles.length, ms: this.#clock() - now });
    try {
      await this.#store.saveOrder(householdId, display.id, order);
    } catch (error) {
      this.#logger.warn?.('media.displays.save_failed', { ...log, error: error.message });
    }
  }
}

export default DisplaysService;
