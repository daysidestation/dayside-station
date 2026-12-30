/**
 * Arranging what is on display: the tabs, the displays on each, and one display's
 * settings and titles. Rules: ../domain/arranging.mjs. What fills a display and who may
 * see it: DisplaysService. See __docs/reference/media/media-app-technical.md §2.9c.
 *
 * Every answer carries a `revision`: the mark of what this caller was shown. A change
 * names the one it was made from. When what they would be shown has changed since, it is
 * refused with what changed; when only something they are not shown has, that stays as it is.
 *
 * Content limits: a tab or display with nothing for the caller is not told, and neither
 * is a pin, a title left out, a line or a number that counts what they may not see.
 * While that cannot be checked an answer is `pending` and a change is refused.
 *
 * One change at a time for a household. A file somebody edits by hand in between is
 * found by its text, and refused the same way.
 *
 * A second one of these arranges a person's own displays: its `store` is `ownDisplaysDatastore`, and
 * every call then also names the `person` the caller proved to be. Its tabs are the household's of today, as
 * they see them, each with which of theirs stand on it, and behind those their own.
 */
import { isOwn, shelfOrder } from '../domain/displays.mjs';
import {
  arrangedFile, arrangementMark, changesBetween, checkedDisplay, checkedPlaces, checkedTabs, idMaker, same, shownLine, whenUp,
  withDisplay, withLines, withPlaces, withTabList, withoutDisplay, withoutEmptyPlaces,
} from '../domain/arranging.mjs';

const SEEN_KEPT = 100;
const UNDO_KEPT = 50;
const ON_A_ROW = 3;
const TRIED_AT_ONCE = 12;

const refuse = (code, message, details) => Object.assign(new Error(message), { code, ...(details && { details }) });
const drawn = ({ id, title, type, parentTitle, art }) => ({ id, title, type, parentTitle, art });
const TURNS = ['never', 'daily', 'weekly'];

/** What a line reads by name: its list, or the containers it takes the newest of. */
const listedIn = (line) => (line?.type === 'list' || line?.type === 'newest' ? [line.ids ?? line.id ?? []].flat() : []);
const namesIn = (ids, known) => ids.map((id) => ({ title: known.get(id)?.title ?? null, type: known.get(id)?.type ?? null }));

/** The last few of a kind, by key. */
function keep(map, key, value, most) {
  map.delete(key);
  map.set(key, value);
  if (map.size > most) map.delete(map.keys().next().value);
}

/** Whose arrangement: the household's, or with `person` that person's. `at`: what the store calls it. */
const placeOf = ({ householdId, person = null }) => ({ householdId, person, at: person ?? householdId, key: `${householdId ?? ''}|${person ?? ''}` });

/** A person's entries for the household's tabs, in the household's order and by its names, then their own tabs. */
const placesOf = (entries, household) => [
  ...household.map(({ id, name }) => ({ ...entries.find((entry) => entry.id === id), id, name, up: null, hidden: false })),
  ...entries.filter(({ id }) => isOwn(id)),
];

export class DisplayArrangementService {
  #store;
  #queries;
  #displays;
  #limited;
  #usedByPeople;
  #clock;
  #logger;
  #salt;
  /** household|person|revision → what was shown under it, to say what changed since */
  #seen = new Map();
  /** household|revision after a change → the texts to undo it; the same arrangement can come back, so there may be several */
  #undo = new Map();
  /** household → the change under way */
  #writing = new Map();

  /**
   * @param {Object} deps
   * @param {{open: Function, usedElsewhere: Function, replace: Function, putBack: Function}} deps.store - YamlDisplaysDatastore
   * @param {{fillOf: Function, describe: Function, titlesIn: Function, filmLibraries: Function, problemOf: Function, saveLines: Function, putBack: Function}} deps.queries - the catalog's QueryTitlesService
   * @param {{filled: Function, allowed: Function, forgetQuery: Function, today: Function}} deps.displays - DisplaysService; `tabsNow` too for a person's own
   * @param {() => boolean} deps.limited - whether the current caller has content limits
   * @param {(query: string) => boolean|null} [deps.usedByPeople] - whether a display of somebody's own names this query; null when nobody can say
   * @param {() => number} [deps.clock]
   * @param {Object} [deps.logger]
   * @param {string} [deps.salt] - secret, of this process
   */
  constructor({ store, queries, displays, limited, usedByPeople = () => false, clock = () => Date.now(), logger = console, salt = globalThis.crypto.randomUUID() }) {
    if (!store?.replace) throw new TypeError('DisplayArrangementService requires store');
    if (!queries?.saveLines) throw new TypeError('DisplayArrangementService requires queries');
    if (!displays?.filled) throw new TypeError('DisplayArrangementService requires displays');
    if (typeof limited !== 'function') throw new TypeError('DisplayArrangementService requires limited');
    this.#store = store;
    this.#queries = queries;
    this.#displays = displays;
    this.#limited = limited;
    this.#usedByPeople = usedByPeople;
    this.#clock = clock;
    this.#logger = logger;
    this.#salt = salt;
  }

  // ── Reading ──────────────────────────────────────────────────────────────

  /**
   * Every tab and display, hidden and out of date too. `pending`: some are not read yet, or cannot
   * be checked for this caller, so ask again; a caller with limits is then told nothing.
   * @returns {Promise<{date: string, pending: boolean, revision: string|null,
   *   tabs: Array<{id, name, up, hidden, now, until, from, displays: string[]}>,
   *   displays: Array<{id, name, up, now, until, from, total: number|null, titles: Object[]}>, unread?: ['house']}>}
   *   `now`: up today; `until`: the last day; `from`: when it comes back; `titles`: the first few;
   *   `unread`: of a person's own, when the household's tabs cannot be read
   */
  async arrangement({ title = null, ...of } = {}) {
    return this.#overview(await this.#look(placeOf(of)), title);
  }

  #overview(seen, title = null) {
    const { date } = seen;
    if (!seen.sure) return { date, pending: true, revision: null, tabs: [], displays: [] };
    return {
      date, pending: seen.shown.some(({ titles }) => !titles), revision: seen.revision, ...(seen.unread && { unread: ['house'] }),
      tabs: seen.tabs.map((tab) => ({ ...tab, ...whenUp(tab, date) })),
      displays: seen.shown.map(({ settings: { id, name, up }, titles }) => ({
        id, name, up, ...whenUp({ up }, date), total: titles?.length ?? null, titles: (titles ?? []).slice(0, ON_A_ROW).map(drawn),
        ...(title && { holds: titles ? titles.some((each) => each.id === title) : null }),
      })),
    };
  }

  /**
   * One display to arrange. Null for one that does not exist or has nothing for the caller;
   * `{date, id, pending: true}` while that cannot be said.
   * @param {{householdId?: string, id: string, take?: number, has?: string[]}} q - `has`: ids to say of whether they are on it
   * @returns {Promise<{date, id, pending: false, revision: string, name, note, up, now, until, from, turn, rows: 1|2,
   *   tabs: string[], lines: Array<{line: Object, lists: Array<{title: string|null, type: string|null}>, count: number|null}>,
   *   pins: string[], leaveOut: Object[], total: number, titles: Object[], has?: Object<string, boolean>}|{date, id, pending: true}|null>}
   *   `line` is what a change sends back for a line that stays; `lists`: what a `list` or `newest` line reads, by name; `leaveOut`: titles; `pins`: ids, their titles first in `titles`
   */
  async display({ id, take = 60, has = null, ...of }) {
    return this.#settings(await this.#look(placeOf(of), id), id, take, { has });
  }

  async #settings(seen, id, take, { made = false, has = null } = {}) {
    const { date } = seen;
    if (!seen.sure) return { date, id, pending: true };
    const one = seen.all.get(id);
    if (!one || (!one.shown && !made)) return null;
    const parts = await this.#parts(one);
    if (!parts.sure) return { date, id, pending: true };
    const { settings, titles } = one;
    return {
      date, id, pending: false, revision: seen.revision,
      name: settings.name, note: settings.note, up: settings.up, ...whenUp(settings, date), turn: settings.turn, rows: settings.rows,
      tabs: seen.tabs.filter((tab) => tab.displays.includes(id)).map((tab) => tab.id),
      lines: parts.lines.map(({ line, lists: held, count }) => line && { line, lists: held, count }).filter(Boolean),
      pins: parts.pins, leaveOut: parts.leaveOut.map((left) => drawn(parts.known.get(left) ?? { id: left, title: null, type: null, parentTitle: null, art: { url: null, shape: null } })),
      total: titles?.length ?? 0, titles: (titles ?? []).slice(0, take).map(drawn),
      // Of its whole order, as this caller may see it. Not said while that is not read.
      ...(has && titles && { has: Object.fromEntries(has.map((asked) => [asked, titles.some((title) => title.id === asked)])) }),
    };
  }

  /**
   * What lines would bring, before they are added.
   * @param {Object[]} lines
   * @returns {Promise<{lines: Array<{line: Object, lists: Array<{title: string|null, type: string|null}>, count: number|null, titles: Object[]}>}>}
   *   `count`: null when it could not be read; `titles`: the first few
   */
  async tryLines(lines) {
    if (!Array.isArray(lines) || !lines.length || lines.length > TRIED_AT_ONCE) throw refuse('INVALID_LINE', `lines: 1 to ${TRIED_AT_ONCE} of them`);
    lines.forEach((line, i) => {
      const problem = this.#queries.problemOf(line);
      if (problem) throw refuse('INVALID_LINE', problem, { line: i });
    });
    return { lines: await Promise.all(lines.map(async (line) => {
      const listed = listedIn(line);
      const [found, { known }] = await Promise.all([this.#queries.titlesIn([line]), this.#titles(listed, new Map())]);
      const { titles, sure } = await this.#displays.allowed(found.titles);
      const whole = sure && !found.failed.length;
      return { line, lists: namesIn(listed.filter((id) => !this.#limited() || known.has(id)), known), count: whole ? titles.length : titles.length || null, titles: titles.slice(0, ON_A_ROW).map(drawn) };
    })) };
  }

  /**
   * The libraries films can be chosen from by rule. A caller with limits is told only of those that hold
   * something for them, with the ratings of that.
   * @returns {Promise<{libraries: Array<{library: number, name: string, ratings: string[]}>}>}
   */
  async filmLibraries() {
    let libraries;
    try {
      libraries = await this.#queries.filmLibraries();
    } catch (error) {
      this.#logger.warn?.('media.displays.film_libraries_failed', { error: error.message });
      throw this.#cannotCheck();
    }
    if (!this.#limited()) return { libraries };
    const own = await Promise.all(libraries.map(async ({ library, name, ratings }) => {
      const found = await this.#queries.titlesIn([{ type: 'films', library }]);
      const { titles, sure } = await this.#displays.allowed(found.titles);
      // Not read or not checked is not the same as nothing for them.
      if (!sure || found.failed.length) throw this.#cannotCheck();
      const has = new Set(titles.map(({ facts }) => facts?.contentRating));
      return titles.length ? { library, name, ratings: ratings.filter((rating) => has.has(rating)) } : null;
    }));
    return { libraries: own.filter(Boolean) };
  }

  // ── Changing ─────────────────────────────────────────────────────────────

  /**
   * The whole list of tabs as it shall be. One without an id is new; one that is not there any more
   * is removed, its displays stay. What a tab does not name stays as it is.
   * @returns {Promise<Object>} the `arrangement` after it
   */
  async saveTabs({ revision, tabs, ...of }) {
    const place = placeOf(of);
    const sent = checkedTabs(tabs);
    return this.#change(place, 'tabs', async () => {
      const seen = await this.#same(place, revision);
      const file = withTabList(seen.file, { tabs: seen.tabs, displays: seen.shown.map(({ settings }) => settings) }, place.person ? checkedPlaces(seen.tabs, sent) : sent, this.#fresh(), idMaker(place.person));
      this.#write(place, seen, { file });
      return this.#done(place, seen, async (after) => this.#overview(after));
    });
  }

  /** A new display. It gets its id here. @returns {Promise<Object>} as `saveDisplay` */
  async makeDisplay({ householdId, person, revision, take, ...changes }) {
    const sent = checkedDisplay(changes);
    if (!sent.name) throw refuse('INVALID_ARRANGEMENT', 'name: a new display needs one', { field: 'name' });
    return this.#saveDisplay({ place: placeOf({ householdId, person }), revision, take, id: null, sent: { lines: [], ...sent } });
  }

  /**
   * Changes to one display: what is sent; the rest stays. `lines` and `tabs` are whole lists.
   * @returns {Promise<Object>} the `display` after it, and `empty`: the places of the sent lines that
   *   answer with nothing this caller may see
   */
  async saveDisplay({ householdId, person, revision, id, take, ...changes }) {
    return this.#saveDisplay({ place: placeOf({ householdId, person }), revision, id, take, sent: checkedDisplay(changes) });
  }

  #saveDisplay({ place, revision, id: asked, take = 60, sent }) {
    return this.#change(place, asked === null ? 'display_made' : 'display', async () => {
      const seen = await this.#same(place, revision, asked);
      const known = asked !== null && seen.all.get(asked)?.shown ? seen.all.get(asked) : null;
      if (asked !== null && !known) throw refuse('DISPLAY_NOT_FOUND', 'Nothing on display under this name');
      const id = asked ?? idMaker(place.person)(sent.name, this.#fresh(), new Set(seen.ids));
      const parts = known ? await this.#parts(known) : { sure: true, known: new Map(), pins: [], leaveOut: [], lines: [] };
      if (!parts.sure) throw this.#cannotCheck();

      const { lines, ...changes } = sent;
      const change = lines && withLines(known?.lines ?? [], parts.lines.map(({ line }) => line), lines);
      for (const line of change?.added ?? []) {
        const problem = this.#queries.problemOf(line);
        if (problem) throw refuse('INVALID_LINE', problem, { line: lines.indexOf(line) });
      }
      // Beside an id goes its title, as somebody would write it there; and none this caller may not see.
      const told = await this.#titles([...(sent.pins ?? []), ...(sent.leaveOut ?? []), ...(change?.added ?? []).flatMap((line) => line.ids ?? line.id ?? [])], parts.known);
      const comments = Object.fromEntries([...told.known].map(([title, held]) => [title, held.title]));

      const shown = known
        ? { ...known.settings, pins: parts.pins, leaveOut: parts.leaveOut }
        : { pins: [], leaveOut: [], turn: 'never', rows: 1, note: null, up: null };
      // The file must take the change before a query is written.
      const fileWith = (query) => withDisplay(seen.file, id, shown, { ...changes, ...(query && { query }) }, seen.tabs.map((tab) => tab.id));
      fileWith(null);
      let saved = null;
      const relined = change && (!known || !same(change.lines, known.lines));
      if (relined && place.person) {
        // In their own file, and not in a query: any member's page could read one by its name.
        this.#unchanged(place, seen, known);
        changes.lines = change.lines;
        changes.query = null;
      } else if (relined) {
        // A query that something else may use is left alone: the display gets its own.
        const { query = null } = known?.settings ?? {};
        const used = [this.#store.usedElsewhere(place.householdId, query), this.#usedByPeople(query)];
        // While a file cannot be read, one made here for this display alone is as good as its own.
        const madeForIt = query?.startsWith(`display-${id}-`) && /^\d+$/.test(query.slice(`display-${id}-`.length));
        const shared = !query?.startsWith('display-') || used.includes(true) || (used.includes(null) && !madeForIt)
          || [...seen.all.values()].some((one) => one !== known && one.settings.query === query);
        this.#unchanged(place, seen, known);
        saved = this.#saveLines({ name: query, shared, fresh: `display-${id}`, title: changes.name ?? shown.name, lines: change.lines, comments });
      }
      this.#write(place, seen, { file: fileWith(saved && saved.name !== known?.settings.query ? saved.name : null), comments, query: saved, id });
      return this.#done(place, seen, async (after) => {
        const answer = await this.#settings(after, id, take, { made: true });
        if (!answer || answer.pending) return { ...answer, id, revision: after.revision, empty: [] };
        const now = change ? (await this.#parts(after.all.get(id))).lines : [];
        return { ...answer, empty: (change?.at ?? []).flatMap((place, i) => (now[place] && (!now[place].line || now[place].count === 0) ? [i] : [])) };
      }, id);
    });
  }

  /** Takes a display off every tab and out of the file. Its query stays. @returns {Promise<Object>} the `arrangement` after it */
  async removeDisplay({ revision, id, ...of }) {
    const place = placeOf(of);
    return this.#change(place, 'display_removed', async () => {
      const seen = await this.#same(place, revision);
      if (!seen.all.get(id)?.shown) throw refuse('DISPLAY_NOT_FOUND', 'Nothing on display under this name');
      this.#write(place, seen, { file: withoutDisplay(seen.file, id), id });
      return this.#done(place, seen, async (after) => this.#overview(after));
    });
  }

  /**
   * Undoes the change that answered with this revision, while nothing has changed since and the
   * server has not started again. The files before each change are also kept beside them.
   * @returns {Promise<Object>} the `arrangement` after it
   */
  async undo({ revision, ...of }) {
    const place = placeOf(of);
    return this.#change(place, 'undone', async () => {
      const key = `${place.key}|${revision}`;
      const changes = this.#undo.get(key);
      if (!changes) throw refuse('NOTHING_TO_UNDO', 'There is nothing to undo any more');
      const seen = await this.#same(place, revision);
      const change = changes.findLast(({ now }) => now === seen.text);
      if (!change) throw this.#changedSince(seen, revision);
      const { query } = change;
      let back = false;
      try {
        if (query) this.#queries.putBack(query);
        back = Boolean(query && query.was !== null);
        this.#store.putBack(place.at, { expect: change.now, text: change.was });
      } catch (error) {
        if (back) this.#queryBack(place, { ...query, was: query.now, now: query.was }, error, 'the old lines are in the query; displays.yml is as it was before the undo');
        throw error.code === 'YAML_CHANGED' ? this.#changedSince(seen, revision) : error;
      }
      if (query) this.#displays.forgetQuery(query.name);
      const left = changes.filter((one) => one !== change);
      if (left.length) this.#undo.set(key, left);
      else this.#undo.delete(key);
      return this.#overview(await this.#look(place));
    });
  }

  /** One after the other, so the second sees what the first did. */
  #change(place, what, work) {
    const { key } = place;
    const run = Promise.resolve(this.#writing.get(key)).catch(() => {}).then(work).then((answer) => {
      this.#logger.info?.('media.displays.arranged', { householdId: place.householdId ?? null, ...(place.person && { own: true }), what, id: answer?.id ?? null });
      return answer;
    });
    this.#writing.set(key, run);
    return run.finally(() => { if (this.#writing.get(key) === run) this.#writing.delete(key); });
  }

  #fresh() {
    return `${this.#salt}|${this.#clock()}`;
  }

  #cannotCheck() {
    return refuse('CANNOT_CHECK', 'Something could not be read just now. Try again');
  }

  /** What there is now, when it is still what the caller's change was made from. */
  async #same(place, revision, id = null) {
    if (typeof revision !== 'string' || !revision) throw refuse('INVALID_ARRANGEMENT', 'revision: say what the change was made from', { field: 'revision' });
    const seen = await this.#look(place, id);
    if (!seen.sure) throw this.#cannotCheck();
    if (seen.revision !== revision) throw this.#changedSince(seen, revision);
    return seen;
  }

  #changedSince(seen, revision) {
    const before = this.#seen.get(`${seen.key}|${revision}`);
    return refuse('ARRANGEMENT_CHANGED', 'Somebody else changed this in the meantime', {
      revision: seen.revision, changed: before ? changesBetween(before, seen.marked) : null,
    });
  }

  /** The file, and the query of a display, are still what was read. */
  #unchanged(place, seen, known) {
    const lines = known ? this.#linesOf(known.display) : null;
    if (this.#open(place).text !== seen.text || (known && !same(lines, known.lines))) throw this.#changedSince(seen, seen.revision);
  }

  #saveLines(query) {
    try {
      const saved = this.#queries.saveLines(query);
      this.#displays.forgetQuery(saved.name);
      return saved;
    } catch (error) {
      if (error.code !== 'QUERY_UNREADABLE') throw error;
      throw refuse('DISPLAYS_UNREADABLE', 'What fills this display cannot be read, so it cannot be changed here');
    }
  }

  /** Takes a query's text back when the other file of a change could not be written. `stands`: what is so when that fails too. */
  #queryBack(place, query, cause, stands) {
    try {
      this.#queries.putBack(query, { drop: true });
      this.#displays.forgetQuery(query.name);
    } catch (error) {
      this.#logger.error?.('media.displays.half_saved', { householdId: place.householdId ?? null, query: query.name, stands, cause: cause.message, error: error.message });
      throw refuse('HALF_SAVED', 'What fills this display was changed, but nothing else of it, and it could not be put back');
    }
  }

  #write(place, seen, { file, comments, query = null, id = null }) {
    let now;
    try {
      now = this.#store.replace(place.at, { expect: seen.text, file: place.person ? withoutEmptyPlaces(file) : file, comments });
    } catch (error) {
      if (query) this.#queryBack(place, query, error, query.was === null ? 'a new query nothing uses; displays.yml is as it was' : 'the new lines are in the query; displays.yml is as it was');
      if (error.code === 'YAML_CHANGED') throw this.#changedSince(seen, seen.revision);
      throw error;
    }
    seen.change = { was: seen.text, now, query, id };
  }

  async #done(place, seen, answer, id = null) {
    const after = await this.#look(place, id);
    const key = `${place.key}|${after.revision}`;
    if (after.revision && (seen.change.was !== seen.change.now || seen.change.query)) keep(this.#undo, key, [...(this.#undo.get(key) ?? []), seen.change].slice(-UNDO_KEPT), UNDO_KEPT);
    return answer(after);
  }

  // ── What the caller is shown ─────────────────────────────────────────────

  #open(place) {
    try {
      return this.#store.open(place.at);
    } catch (error) {
      this.#logger.warn?.('media.displays.file_unreadable', { householdId: place.householdId ?? null, ...(place.person ? { own: true } : { error: error.message }), arranging: true });
      throw refuse('DISPLAYS_UNREADABLE', 'The file of what is on display cannot be read, so it cannot be changed here');
    }
  }

  /** The file as this caller may see it. `id`: a display to wait for when it is not read yet. */
  async #look(place, id = null) {
    const date = this.#displays.today();
    const opened = this.#open(place);
    const { text } = opened;
    const { person } = place;
    const household = person ? await this.#displays.tabsNow(place) : { tabs: [], sure: true };
    const file = person ? withPlaces(opened.file, household.tabs) : opened.file;
    const { tabs, displays } = arrangedFile(file, person);
    const waited = displays.filter((display) => display.id === id);
    if (waited.length) await this.#displays.filled({ householdId: place.householdId, displays: waited, wait: true });
    const filled = await this.#displays.filled({ householdId: place.householdId, displays });
    const limited = this.#limited();

    let { sure } = household;
    const all = new Map(await Promise.all(displays.map(async (display) => {
      const one = await this.#seenDisplay(display, filled.get(display.id), date, limited);
      if (!one.sure) sure = false;
      return [display.id, one];
    })));
    const shown = [...all.values()].filter((one) => one.shown);
    const known = new Set(shown.map(({ settings }) => settings.id));
    // A tab that holds only what is not for them is not told; one with nothing in it is.
    const own = (person ? placesOf(tabs, household.tabs) : tabs).map((tab) => ({ id: tab.id, name: tab.name, up: tab.up ?? null, hidden: tab.hidden, displays: [...new Set(tab.displays)].filter((held) => known.has(held)), ...(person && isOwn(tab.id) && { mine: true }), held: tab.displays.length }))
      .filter((tab) => !limited || (person && !tab.mine) || tab.displays.length || !tab.held).map(({ held, ...tab }) => tab);
    // A household tab where nothing of theirs stands is no part of a person's own arrangement.
    const marked = { tabs: person ? own.filter((tab) => tab.mine || tab.displays.length) : own, displays: shown.map(({ settings, marks }) => ({ ...settings, ...marks })) };
    const revision = sure ? arrangementMark(marked, limited ? this.#salt : '') : null;
    if (revision) keep(this.#seen, `${place.key}|${revision}`, marked, SEEN_KEPT);
    return { key: place.key, date, unread: household.unread, text, file, tabs: own, all, shown, sure, revision, marked, ids: displays.map((display) => display.id) };
  }

  /** The lines that fill a display: its own, or its query's. */
  #linesOf({ query, lines }) {
    return (query === null ? lines : this.#queries.fillOf(query)?.lines) ?? [];
  }

  async #seenDisplay(display, filled, date, limited) {
    const settings = {
      id: display.id, name: display.name, note: display.note, up: display.up ?? null, query: display.query,
      turn: TURNS.includes(display.turn) ? display.turn : 'never', rows: display.rows === 2 ? 2 : 1,
    };
    const lines = this.#linesOf(display);
    const shelf = filled?.shelf ?? null;
    const base = { settings, display, lines, shelf, partial: Boolean(filled?.partial) };
    const order = (titles) => (shelf ? shelfOrder({ display, titles: shelf.titles.filter(titles), pinned: shelf.pinned.filter(titles), date }) : null);
    if (!limited) return { ...base, sure: true, shown: true, own: null, titles: order(() => true), marks: { pins: display.pins, leaveOut: display.leaveOut, lines } };
    const nothingIn = !lines.length && !display.pins.length && !display.leaveOut.length;
    if (!shelf) return { ...base, sure: false, shown: false, own: new Set(), titles: null, marks: {} };
    const held = await this.#displays.allowed([...shelf.titles, ...shelf.pinned]);
    const own = new Set(held.titles.map(({ id }) => id));
    const is = (id) => own.has(id);
    return {
      ...base, sure: held.sure, shown: own.size > 0 || nothingIn, own, titles: order(({ id }) => own.has(id)),
      marks: { pins: display.pins.filter(is), leaveOut: display.leaveOut.filter(is), lines: lines.map((line, i) => (this.#count(shelf, i, own) ? shownLine(line, [...own]) : null)).filter(Boolean) },
    };
  }

  /** How many titles of a line are the caller's; null when nobody can say. */
  #count(shelf, i, own) {
    const line = shelf?.lines[i];
    if (!line) return null;
    if (!own) return line.count;
    return Array.isArray(line.ids) ? line.ids.filter((id) => own.has(id)).length : null;
  }

  /** The titles of these ids this caller may see: those held, else described. */
  async #titles(ids, known) {
    const missing = [...new Set(ids)].filter((id) => typeof id === 'string' && !known.has(id));
    if (!missing.length) return { known, sure: true };
    const { titles, failed } = await this.#queries.describe(missing);
    const held = await this.#displays.allowed(titles);
    return { known: new Map([...known, ...held.titles.map((title) => [title.id, title])]), sure: held.sure && !(this.#limited() && failed.length) };
  }

  /** A display's pins, titles left out and lines, with their names, as this caller may see them. */
  async #parts({ display, lines, shelf, partial, own }) {
    const held = [...(shelf?.titles ?? []), ...(shelf?.pinned ?? [])].filter(({ id }) => !own || own.has(id));
    // Held, but not for them: that is known, and needs no asking.
    const refused = new Set(own ? [...(shelf?.titles ?? []), ...(shelf?.pinned ?? [])].map(({ id }) => id).filter((id) => !own.has(id)) : []);
    const lists = lines.flatMap(listedIn);
    const { known, sure } = await this.#titles([...display.pins, ...display.leaveOut, ...lists].filter((id) => !refused.has(id)), new Map(held.map((title) => [title.id, title])));
    const may = (id) => !own || known.has(id);
    return {
      sure, known, pins: display.pins.filter(may), leaveOut: display.leaveOut.filter(may),
      lines: lines.map((line, i) => {
        const count = this.#count(shelf, i, own);
        const named = [line?.ids ?? line?.id ?? []].flat();
        const listed = listedIn(line);
        const visible = !own || (count > 0 && (!listed.length || listed.some(may)));
        return {
          line: visible ? shownLine(line, own && named.filter(may)) : null,
          lists: namesIn(listed.filter(may), known),
          count: partial ? count || null : count,
        };
      }),
    };
  }
}

export default DisplayArrangementService;
