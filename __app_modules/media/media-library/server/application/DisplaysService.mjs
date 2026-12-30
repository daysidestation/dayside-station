/**
 * On display: the tabs of today, the shelves of one tab, one shelf opened.
 * Rules: ../domain/displays.mjs. See __docs/reference/media/media-app-technical.md §2.9c.
 *
 * What fills a display (its query's titles and its pins) is read once, on however many
 * tabs it stands, and kept in memory and in one file. An answer comes from that memory;
 * the order is worked out from it, so a new day or week, a pin or a title left out needs
 * no source. It is read again when the display's query or pins change, and six hours
 * after the last time; what was there is served meanwhile.
 *
 *   A source that fails never replaces good titles: the next try comes in minutes.
 *   A line that had titles and comes back with none (a series that is gone reads as
 *   an empty list) is believed when it is still so six hours later. While a line holds
 *   nothing it is read each hour, so what comes back is soon there.
 *   Titles of another query, or of other lines, are never shown under this one's name.
 *
 * Content limits: what is kept is the household's, read without anyone's limits
 * whoever asked. Every answer is checked for its caller BEFORE it is arranged, counted
 * or cut into pages, and is not kept. The facts the check reads, and what went wrong,
 * stay here. A check that got no answer in time makes the answer `pending`, never empty.
 *
 * A person's own displays come from a file of theirs, behind the household's on a tab or on a
 * tab of their own. `person` is who the caller proved to be; without one an answer is the
 * household's alone. In here such a display carries its `person`, and all that is kept of it
 * is kept under them. The log names neither them nor what is theirs.
 */
import { arrangePage, isOwn, noteOf, orderMark, pageOrder, pinsToDescribe, readableDisplays, shelfOrder, tabsUp, turnPeriod, withOwn } from '../domain/displays.mjs';

const REBUILD_MS = 6 * 60 * 60 * 1000;
const EMPTY_LINE_MS = 60 * 60 * 1000;
const RETRY_MS = 5 * 60 * 1000;
const QUERY_KEPT_MS = 60 * 1000;
// Somebody halfway down a shelf finishes in the order they began.
const OLD_ORDER_MS = 30 * 60 * 1000;
const OLD_ORDERS = 3;
// To know that a tab has something for a caller, this many of each display are checked before all of them.
const PROBE = 24;

const shown = ({ id, title, type, parentTitle, art }) => ({ id, title, type, parentTitle, art });
const sameIds = (a, b) => a.length === b.length && a.every(({ id }, i) => id === b[i].id);

/** What is kept of a display, and what runs for it, by whose it is. */
const placeOf = (householdId, person) => (person ? `~${person}` : householdId ?? '');

export class DisplaysService {
  #store;
  #ownStore;
  #queries;
  #limits;
  #nowLocal;
  #clock;
  #logger;
  /** household → the last displays file that could be read, made readable */
  #files = new Map();
  /** what was last said about a file, so it is said once */
  #said = new Map();
  /** household|display → { shelf, key, next, partial }: what fills it, and what it was read for */
  #held = new Map();
  /** household|display → the shelf as it is in its file */
  #saved = new Map();
  /** household|display → { shelf, rule, source, now: {titles}, past: [{titles, until}] } */
  #orders = new Map();
  /** household|display → { key, run }: the build under way */
  #building = new Map();
  /** query name → { at, fill } */
  #fills = new Map();
  /** household → the refresh under way */
  #refreshing = new Map();

  /**
   * @param {Object} deps
   * @param {{load: Function, loadShelf: Function, saveShelf: Function}} deps.store - YamlDisplaysDatastore
   * @param {{load: Function, loadShelf: Function, saveShelf: Function}} [deps.ownStore] - the same for a person's own
   * @param {{titlesOf: Function, titlesIn: Function, describe: Function, fillOf: Function, fillOfLines: Function}} deps.queries - the catalog's QueryTitlesService
   * @param {{permitted: Function, limited: () => boolean, unrestricted: Function}} deps.callerContent - the catalog's createCallerContent
   * @param {() => string} deps.nowLocal - local `YYYY-MM-DD HH:mm:ss`
   * @param {() => number} [deps.clock]
   * @param {Object} [deps.logger]
   */
  constructor({ store, ownStore = null, queries, callerContent, nowLocal, clock = () => Date.now(), logger = console }) {
    if (!store?.loadShelf) throw new TypeError('DisplaysService requires store');
    if (!queries?.titlesOf) throw new TypeError('DisplaysService requires queries');
    // Without it nobody's limits would hold, so there is no default.
    if (!callerContent?.permitted) throw new TypeError('DisplaysService requires callerContent');
    if (typeof nowLocal !== 'function') throw new TypeError('DisplaysService requires nowLocal');
    this.#store = store;
    this.#ownStore = ownStore;
    this.#queries = queries;
    this.#limits = callerContent;
    this.#nowLocal = nowLocal;
    this.#clock = clock;
    this.#logger = logger;
  }

  /**
   * One tab as this caller sees it. No `tab`, or one not up or with nothing for them: the first.
   * `pending`: something could not be checked for them yet, so ask again. What is known is
   * there; with nothing known, `tab` is null.
   * @param {{householdId?: string, person?: string|null, tab?: string|null}} [q]
   * @returns {Promise<{date: string, pending: boolean, tab: string|null, tabs: Array<{id: string, name: string, mine?: true}>,
   *   displays: Array<{id: string, name: string, mine?: true, note: string|null, total: number, titles: Object[]}>,
   *   unread?: Array<'house'|'mine'>}>} `unread`: with a `person`, whose displays could not be read; the other's are there
   */
  async page({ householdId, person = null, tab: asked = null } = {}) {
    const date = this.#today();
    const { found: household, error } = await this.#without([], person, () => this.#tabs(householdId, date));
    const own = person ? await this.#ownFile(person) : null;
    const up = own ? withOwn({ tabs: household, own, date }) : household;
    try {
      const page = await this.#page(householdId, up, asked, date);
      // With nothing of their own to show, it is as for anybody.
      if (error && !page.tab && !page.pending) throw error;
      const unread = [error && 'house', own?.unread && 'mine'].filter(Boolean);
      return { ...page, ...(unread.length && { unread }) };
    } finally {
      this.#refresh(householdId, up, person);
    }
  }

  async #page(householdId, up, asked, date) {
    const nothing = { date, pending: false, tab: null, tabs: [], displays: [] };
    for (let tabs = up; tabs.length;) {
      const open = tabs.find(({ id }) => id === asked) ?? tabs[0];
      await this.#ready(householdId, open.displays);
      const checked = await Promise.all(open.displays.map(async (display) => [
        display.id, await this.#allowed(this.#order(householdId, display, date)?.titles ?? []),
      ]));
      const pending = checked.some(([, { sure }]) => !sure);
      const titles = new Map(checked.map(([id, held]) => [id, held.sure ? held.titles : []]));
      const { shelves } = arrangePage({ displays: open.displays, titles, date });
      // A household tab with nothing of the household's for them is not told because of a display of their own.
      if (shelves.some(({ id }) => open.mine || !isOwn(id))) {
        const listed = await this.#listed(householdId, tabs, open, date);
        return {
          date,
          pending: pending || !listed.sure,
          tab: open.id,
          tabs: listed.tabs.map(({ id, name, mine }) => ({ id, name, ...(mine && { mine }) })),
          displays: shelves.map((shelf) => ({ ...shelf, ...(isOwn(shelf.id) && { mine: true }), titles: shelf.titles.map(shown) })),
        };
      }
      // Which tab it is may not be for them to know: nothing is named.
      if (pending) return { ...nothing, pending: true };
      tabs = tabs.filter((tab) => tab !== open);
    }
    return nothing;
  }

  /**
   * One display opened: a page of all its titles. `order` marks the order they stand in: sent
   * back with the next page, that page continues the same order. Throws ORDER_CHANGED for a
   * mark no longer kept. Null for one that does not exist, is not up, or has nothing for the
   * caller. `{date, id, pending: true}` while it cannot be checked for them, and then also for
   * those: they are never told apart.
   * @param {{householdId?: string, person?: string|null, id: string, skip?: number, take?: number, order?: string|null}} q
   * @returns {Promise<{date: string, id: string, pending: false, name: string, note: string|null, filledWith: string[],
   *   order: string, total: number, skip: number, take: number, titles: Object[]}|{date: string, id: string, pending: true}|null>}
   */
  async display({ householdId, person = null, id, skip = 0, take = 60, order: asked = null }) {
    const date = this.#today();
    // Of the household's displays nothing can be said while its file cannot be read.
    const { found: { displays } } = await this.#without({ displays: [] }, isOwn(id) ? person : null, () => this.#file(householdId));
    const own = person ? (await this.#ownFile(person)).displays : [];
    const up = pageOrder([...displays, ...own], date).displays;
    const display = up.find((entry) => entry.id === id);
    const pending = { date, id, pending: true };
    if (!display) return await this.#unsure(householdId, up, date) ? pending : null;
    await this.#ready(householdId, [display]);
    let held = await this.#allowed(this.#order(householdId, display, date)?.titles ?? []);
    if (this.#due(householdId, display)) this.#build(householdId, display);
    if (held.sure && !held.titles.length) return await this.#unsure(householdId, up, date) ? pending : null;
    if (held.sure && asked && asked !== orderMark(held.titles)) {
      held = await this.#pastOrder(householdId, display, asked);
      if (!held) throw Object.assign(new Error('The order has changed: start again from the first page'), { code: 'ORDER_CHANGED' });
    }
    if (!held.sure) return pending;
    // Left out since that order was made: gone, without moving the rest to other pages.
    const out = new Set(display.leaveOut.filter((left) => !display.pins.includes(left)));
    return {
      date, id, pending: false, name: display.name, note: noteOf(display, date), filledWith: this.#fillOf(display)?.words ?? [],
      order: orderMark(held.titles), total: held.titles.length, skip, take,
      titles: held.titles.slice(skip, skip + take).filter((title) => !out.has(title.id)).map(shown),
    };
  }

  /** After a start: have every display that is up ready, the first tab's first. Never throws. */
  async warm({ householdId } = {}) {
    try {
      await this.#refresh(householdId, await this.#tabs(householdId, this.#today()));
    } catch (error) {
      this.#logger.warn?.('media.displays.warm_failed', { error: error.message });
    }
  }

  // ── For arranging (DisplayArrangementService) ─────────────────────────────

  /** The household's tabs as this person may see them today: `{tabs: [{id, name}], sure}`; none and `unread` while its file cannot be read. */
  async tabsNow({ householdId, person }) {
    const date = this.#today();
    const { found: up, error } = await this.#without(null, person, () => this.#tabs(householdId, date));
    if (error) return { tabs: [], sure: true, unread: true };
    const { tabs, sure } = await this.#listed(householdId, up, null, date);
    if (!sure) this.#refresh(householdId, up);
    return { tabs: tabs.map(({ id, name }) => ({ id, name })), sure };
  }

  /**
   * What fills each of these: id → `{shelf, partial}`, with every title of the household, so nothing of
   * it goes out unchecked. Null for one not read yet: it is read now (`wait`), or behind the answer.
   * `partial`: a source did not answer.
   */
  async filled({ householdId, displays, wait = false }) {
    await Promise.all(displays.map((display) => this.#recall(householdId, display)));
    if (wait) await Promise.all(displays.filter((display) => this.#due(householdId, display)).map((display) => this.#build(householdId, display)));
    const missing = displays.filter((display) => !this.#shelf(householdId, display));
    if (missing.length && !wait) this.#refresh(householdId, [{ displays: missing }], missing[0].person);
    return new Map(displays.map((display) => {
      const shelf = this.#shelf(householdId, display);
      return [display.id, shelf && { shelf, partial: Boolean(this.#held.get(this.#key(householdId, display))?.partial) }];
    }));
  }

  /** Of these titles, the caller's own: `{titles, sure}`. */
  allowed(titles) {
    return this.#allowed(titles);
  }

  /** A query was changed here: do not wait a minute to see it. */
  forgetQuery(name) {
    this.#fills.delete(name);
  }

  today() {
    return this.#today();
  }

  #today() {
    return String(this.#nowLocal()).slice(0, 10);
  }

  // ── The household's file ─────────────────────────────────────────────────

  /** What can be used of the file; while it cannot be read, as it was. */
  async #file(householdId) {
    const key = householdId ?? '';
    try {
      const file = readableDisplays(await this.#store.load(householdId));
      this.#files.set(key, file);
      this.#sayOnce('media.displays.file_problems', householdId, file.problems.length ? { problems: file.problems } : null);
      this.#sayOnce('media.displays.file_unreadable', householdId, null);
    } catch (error) {
      this.#sayOnce('media.displays.file_unreadable', householdId, { error: error.message, kept: this.#files.has(key) });
      if (!this.#files.has(key)) throw error;
    }
    return this.#files.get(key);
  }

  /** What `read` finds in the household's file. When it cannot be read a `person` still has their own: then `nothing`, and the error. */
  async #without(nothing, person, read) {
    try {
      return { found: await read(), error: null };
    } catch (error) {
      if (!person) throw error;
      return { found: nothing, error };
    }
  }

  /** What can be used of a person's own file, each display with whose it is. One nobody can read takes nothing from the household's page: `unread`. */
  async #ownFile(person) {
    const key = placeOf(null, person);
    try {
      const file = readableDisplays(await this.#ownStore.load(person), { own: true });
      this.#files.set(key, { ...file, displays: file.displays.map((display) => ({ ...display, person })) });
    } catch (error) {
      this.#logger.warn?.('media.displays.own_file_unreadable', { code: error.code ?? null });
    }
    return this.#files.get(key) ?? { tabs: null, displays: [], unread: true };
  }

  async #tabs(householdId, date) {
    const { tabs, problems } = tabsUp({ ...(await this.#file(householdId)), date });
    this.#sayOnce('media.displays.tab_problems', householdId, problems.length ? { problems } : null);
    return tabs;
  }

  /** Logged when it is new, not on every visit. `data` null: nothing is wrong. */
  #sayOnce(event, householdId, data) {
    const key = `${event}|${householdId ?? ''}`;
    const said = JSON.stringify(data);
    if (data && this.#said.get(key) !== said) this.#logger.warn?.(event, { householdId: householdId ?? null, ...data });
    this.#said.set(key, said);
  }

  // ── What the caller may see ──────────────────────────────────────────────

  /** Of these, the caller's own. `sure`: false when a source did not say, so some may be lacking. Nothing of it is kept. */
  async #allowed(titles) {
    if (!titles.length || !this.#limits.limited()) return { titles, sure: true };
    let sure = true;
    const held = await this.#limits.permitted(titles, { unanswered: () => { sure = false; } });
    return { titles: held, sure };
  }

  /** Whether something on display cannot be checked for this caller now. Then no display can be said not to be there. */
  async #unsure(householdId, displays, date) {
    if (!this.#limits.limited()) return false;
    const held = await Promise.all(displays.map(async (display) => {
      await this.#recall(householdId, display);
      return this.#allowed(this.#order(householdId, display, date)?.titles ?? []);
    }));
    return held.some(({ sure }) => !sure);
  }

  /**
   * The tabs that hold something for this caller. One whose titles are still being read is
   * listed for a caller without limits; with them, only what is known to be theirs.
   */
  async #listed(householdId, tabs, open, date) {
    const limited = this.#limits.limited();
    let sure = true;
    const holds = await Promise.all(tabs.map(async (tab) => {
      if (tab === open) return true;
      const counted = tab.displays.filter((display) => tab.mine || !display.person);
      await Promise.all(counted.map((display) => this.#recall(householdId, display)));
      const orders = counted.map((display) => this.#order(householdId, display, date)?.titles ?? null);
      if (!limited) return orders.some((titles) => !titles || titles.length > 0);
      const any = async (lists) => {
        const checked = await Promise.all(lists.map((titles) => this.#allowed(titles)));
        const found = checked.some(({ titles }) => titles.length > 0);
        return { found, sure: found || checked.every((held) => held.sure) };
      };
      if (orders.includes(null)) sure = false;
      const known = orders.filter(Boolean);
      const first = await any(known.map((titles) => titles.slice(0, PROBE)));
      const all = first.found || !first.sure ? first : await any(known.map((titles) => titles.slice(PROBE)));
      if (!all.sure) sure = false;
      return all.found;
    }));
    return { tabs: tabs.filter((_, i) => holds[i]), sure };
  }

  // ── Orders ───────────────────────────────────────────────────────────────

  /**
   * A display's titles in the order of the day. Null when nothing is read for it yet.
   * The orders before it are kept for a while.
   */
  #order(householdId, display, date) {
    const shelf = this.#shelf(householdId, display);
    if (!shelf) return null;
    const key = this.#key(householdId, display);
    const rule = JSON.stringify([turnPeriod(display.turn, date), display.pins, display.leaveOut]);
    const kept = this.#orders.get(key);
    if (kept?.shelf === shelf && kept.rule === rule) return kept.now;
    const titles = shelfOrder({ display, titles: shelf.titles, pinned: shelf.pinned, date });
    const source = JSON.stringify([shelf.query, shelf.filledBy]);
    const sameSource = kept?.source === source;
    const same = sameSource && sameIds(kept.now.titles, titles);
    const now = { titles };
    const past = !sameSource ? [] : same ? kept.past : [...kept.past, { ...kept.now, until: this.#clock() + OLD_ORDER_MS }].slice(-OLD_ORDERS);
    this.#orders.set(key, { shelf, rule, source, now, past });
    return now;
  }

  /** What the caller may see of the kept order that has this mark for them, or null. Not `sure` when that cannot be said. */
  async #pastOrder(householdId, display, mark) {
    const { past } = this.#orders.get(this.#key(householdId, display));
    const held = await Promise.all(past.filter(({ until }) => this.#clock() < until).map(({ titles }) => this.#allowed(titles)));
    return held.find(({ sure, titles }) => sure && orderMark(titles) === mark) ?? held.find(({ sure }) => !sure) ?? null;
  }

  // ── What fills a display ─────────────────────────────────────────────────

  #key(householdId, display) {
    return `${placeOf(householdId, display.person)}|${display.id}`;
  }

  /** Where what was built for a display is kept: the store, and what it calls the place. */
  #shelves(householdId, { person }) {
    return person ? [this.#ownStore, person] : [this.#store, householdId];
  }

  #warn(event, display, data) {
    const { error, failed, ...rest } = data;
    if (!display.person) this.#logger.warn?.(event, data);
    // What went wrong names titles and files: of a person's own only the kind is said.
    else this.#logger.warn?.(event, { ...rest, ...(failed && { failed: failed.map(({ type, source, reason }) => ({ type, source, reason })) }) });
  }

  /** What fills a display: its own lines, or its query, read again after a minute. Null when there is no such query. */
  #fillOf({ query, lines }) {
    if (query === null) return { words: this.#queries.fillOfLines(lines).words, lines: JSON.stringify(lines) };
    const kept = this.#fills.get(query);
    if (kept && this.#clock() - kept.at < QUERY_KEPT_MS) return kept.fill;
    let fill = null;
    try {
      const found = this.#queries.fillOf(query);
      fill = found && { words: found.words, lines: JSON.stringify(found.lines) };
    } catch (error) {
      this.#logger.warn?.('media.displays.query_unreadable', { query, error: error.message });
      fill = kept?.fill ?? null;
    }
    this.#fills.set(query, { at: this.#clock(), fill });
    return fill;
  }

  /** The titles held for a display as it is now: of its query, and of the lines that query has. */
  #shelf(householdId, display) {
    const shelf = this.#held.get(this.#key(householdId, display))?.shelf;
    if (!shelf || shelf.query !== display.query) return null;
    const fill = this.#fillOf(display);
    return !fill || shelf.filledBy === fill.lines ? shelf : null;
  }

  /** What a build is for: when this changes, the sources are read again. */
  #madeFor(display) {
    return JSON.stringify([display.query, this.#fillOf(display)?.lines ?? null, display.pins]);
  }

  #due(householdId, display) {
    const held = this.#held.get(this.#key(householdId, display));
    return !held || held.key !== this.#madeFor(display) || this.#clock() >= held.next;
  }

  /** Titles for each of these to answer from: those held, those saved, else read now. */
  async #ready(householdId, displays) {
    await Promise.all(displays.map(async (display) => {
      await this.#recall(householdId, display);
      if (!this.#shelf(householdId, display)) await this.#build(householdId, display);
    }));
  }

  /** What was saved before the last restart, into memory. */
  async #recall(householdId, display) {
    const key = this.#key(householdId, display);
    if (this.#held.has(key)) return;
    let shelf = null;
    try {
      const [store, place] = this.#shelves(householdId, display);
      shelf = await store.loadShelf(place, display.id);
    } catch (error) {
      this.#warn('media.displays.shelf_unreadable', display, { display: display.id, error: error.message });
    }
    if (!shelf || this.#held.has(key)) return;
    this.#held.set(key, { shelf, key: JSON.stringify([shelf.query, shelf.filledBy, shelf.pins]), next: this.#nextOf(shelf, shelf.builtAt), partial: false });
    this.#saved.set(key, this.#content(shelf));
  }

  /** Read what is due, tab after tab, once at a time. An answer does not wait for it. */
  #refresh(householdId, tabs, person = null) {
    const key = `${householdId ?? ''}|${placeOf('', person)}`;
    if (!this.#refreshing.has(key)) {
      const run = (async () => {
        for (const { displays } of tabs) {
          await Promise.all(displays.map(async (display) => {
            await this.#recall(householdId, display);
            if (this.#due(householdId, display)) await this.#build(householdId, display);
          }));
        }
      })().catch((error) => this.#warn('media.displays.refresh_failed', { person }, { error: error.message }))
        .finally(() => this.#refreshing.delete(key));
      this.#refreshing.set(key, run);
    }
    return this.#refreshing.get(key);
  }

  /** One build per display at a time, for the household whoever set it off; one for an older edit goes first. Never rejects. */
  #build(householdId, display) {
    const at = this.#key(householdId, display);
    const key = this.#madeFor(display);
    const under = this.#building.get(at);
    if (under?.key === key) return under.run;
    const build = {
      key,
      run: Promise.resolve(under?.run)
        .then(() => this.#limits.unrestricted(() => this.#make(householdId, display)))
        .catch((error) => this.#warn('media.displays.build_failed', display, { display: display.id, error: error.message }))
        .finally(() => { if (this.#building.get(at) === build) this.#building.delete(at); }),
    };
    this.#building.set(at, build);
    return build.run;
  }

  async #make(householdId, display) {
    const at = this.#key(householdId, display);
    const now = this.#clock();
    const key = this.#madeFor(display);
    const good = this.#held.get(at)?.partial ? null : this.#shelf(householdId, display);
    const log = { householdId: householdId ?? null, display: display.id };
    const base = { builtAt: now, query: display.query, filledBy: this.#fillOf(display)?.lines ?? null, pins: display.pins, lines: [], emptied: [], emptiedAt: null, titles: [], pinned: [] };
    // Not good enough to save: served when there is nothing better, and tried again soon.
    const soon = (shelf) => this.#held.set(at, { shelf: good ?? shelf, key, next: now + RETRY_MS, partial: !good });

    const about = display.person ? {} : { display: display.id };
    let found;
    let pinned = { titles: [], failed: [] };
    try {
      found = display.query === null ? await this.#queries.titlesIn(display.lines, about) : await this.#queries.titlesOf(display.query, about);
      if (!found) throw new Error(`there is no query "${display.query}"`);
      const pins = pinsToDescribe(display, found.titles);
      if (pins.length) pinned = await this.#queries.describe(pins, about);
    } catch (error) {
      this.#warn('media.displays.build_failed', display, { ...log, kept: Boolean(good), error: error.message });
      soon(base);
      return;
    }
    let shelf = { ...base, lines: found.lines, titles: found.titles, pinned: pinned.titles };
    const failed = [...found.failed, ...pinned.failed];
    if (failed.length) this.#warn('media.displays.incomplete', display, { ...log, kept: Boolean(good), failed });
    // A line of a type nobody knows will not be there next time either: it holds nothing back.
    if (failed.some(({ reason }) => reason !== 'unsupported')) {
      soon(shelf);
      return;
    }

    const emptied = found.lines.flatMap(({ count }, i) => (count === 0 && good?.lines[i]?.count > 0 ? [i] : []));
    if (emptied.length) {
      const known = emptied.every((line) => good.emptied.includes(line));
      const emptiedAt = known ? good.emptiedAt : now;
      if (now - emptiedAt < REBUILD_MS) {
        if (!known) this.#logger.warn?.('media.displays.line_emptied', { ...log, lines: emptied.map((line) => ({ line, had: good.lines[line].count, type: good.lines[line].type })) });
        // The pins are as they are now; the query's titles as they were.
        shelf = { ...shelf, lines: good.lines, titles: good.titles, emptied, emptiedAt };
      }
    }
    this.#held.set(at, { shelf, key, next: this.#nextOf(shelf, now), partial: false });
    this.#logger.info?.('media.displays.built', { ...log, titles: shelf.titles.length, ms: this.#clock() - now });
    await this.#save(householdId, display, shelf);
  }

  /** When a shelf read at `at` is read again: sooner while one of its lines holds nothing. */
  #nextOf({ lines, emptied, emptiedAt }, at) {
    if (emptied?.length) return Math.min(at + EMPTY_LINE_MS, emptiedAt + REBUILD_MS);
    return at + (lines.some(({ count }) => count === 0) ? EMPTY_LINE_MS : REBUILD_MS);
  }

  /** All of a shelf but when it was read. */
  #content({ builtAt, ...content }) {
    return JSON.stringify(content);
  }

  /** Written only when something in it changed: the folder is copied to other machines. */
  async #save(householdId, display, shelf) {
    const at = this.#key(householdId, display);
    const content = this.#content(shelf);
    if (this.#saved.get(at) === content) return;
    try {
      const [store, place] = this.#shelves(householdId, display);
      await store.saveShelf(place, display.id, shelf);
      this.#saved.set(at, content);
    } catch (error) {
      this.#warn('media.displays.save_failed', display, { display: display.id, error: error.message });
    }
  }
}

export default DisplaysService;
