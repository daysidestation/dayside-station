/**
 * On display — pure rules for shelves of titles facing out.
 *
 * A **display** is a query plus how its titles are shown. A **tab** is a named,
 * ordered list of displays, and one tab is one page. The rules know nothing of
 * files, sources or who is asking.
 *
 *   {
 *     id, name,
 *     note,            what to say beside the name; absent: made from the dates or the turn
 *     up: {from, to},  when it is up (seasonCalendar anchors: `11-15`, `epiphany`); absent: always
 *     turn,            never | daily | weekly (from Monday): when the choice changes
 *     pins: [id],      face out first, in this order, whether or not the query holds them
 *     leaveOut: [id],  never shown, unless pinned
 *   }
 *   tab: { id, name, up, hidden, displays: [display id] }
 *
 * A person's own displays stand in a file of theirs with the same entries. There an id starts
 * with `~`, which no id of the household does; a display holds its `lines` itself (or names a
 * household query); and a tab with a household tab's id says which of their displays stand on it.
 *
 * Dates are `YYYY-MM-DD` and always come from the caller. The turn is worked out
 * from the date and the title's id, so every screen shows the same titles.
 *
 * @module media-library/domain/displays
 */
import { createHash } from 'node:crypto';
import { activeSeason, anchorDay } from '#shared/calendar/seasonCalendar.mjs';
import { seededRandom } from './mediaPicks.mjs';

/** The most titles one shelf sends to a page. */
export const FACING_OUT_MAX = 12;

const DAY_MS = 86400000;
const MONTHS = ['January', 'February', 'March', 'April', 'May', 'June', 'July', 'August', 'September', 'October', 'November', 'December'];

/** A date as its calendar day: {year, num}, num a day number as seasonCalendar counts. */
export function dayOf(date) {
  if (!/^\d{4}-\d{2}-\d{2}$/.test(String(date))) throw new Error(`displays: "${date}" is not a YYYY-MM-DD date`);
  const year = Number(date.slice(0, 4));
  return { year, num: anchorDay(date.slice(5), year) };
}

/** A day number as its date. */
export const dateOf = (num) => new Date(num * DAY_MS).toISOString().slice(0, 10);

/** The first of each id, in order. */
function uniqueById(list) {
  const seen = new Set();
  return (list ?? []).filter((entry) => {
    if (!entry?.id || seen.has(entry.id)) return false;
    seen.add(entry.id);
    return true;
  });
}

/** Words that stand where a tab's id does in the addresses of On display. */
export const NOT_TAB_IDS = Object.freeze(['shelf', 'arrange']);

const HOUSEHOLD_ID = /^[A-Za-z0-9][A-Za-z0-9_-]{0,95}$/;
const OWN_ID = /^~[A-Za-z0-9][A-Za-z0-9_-]{0,95}$/;
/** Whether an id is of a person's own display or tab. */
export const isOwn = (id) => OWN_ID.test(id);

/**
 * The household's file as the other rules need it. It is edited by hand: whatever
 * cannot be used is left out of the display or tab it stands in, and named. One id
 * without a list is a list of one.
 * @param {{tabs?: Array|null, displays?: Array}} file
 * @param {{own?: boolean}} [of] - `own`: it is a person's own file
 * @returns {{tabs: Object[]|null, displays: Object[], problems: Array<{id: string|null, message: string}>}}
 */
export function readableDisplays({ tabs = null, displays = [] }, { own = false } = {}) {
  const problems = [];
  const word = (value) => (typeof value === 'number' ? String(value) : typeof value === 'string' && value.trim() ? value.trim() : null);
  const one = (kind, read) => {
    const seen = new Set();
    return (entry, index) => {
      const id = word(entry?.id);
      const at = id ?? `${kind} ${index + 1}`;
      const say = (message) => { problems.push({ id: at, message }); };
      const good = own ? isOwn(id) || (kind === 'tab' && HOUSEHOLD_ID.test(id)) : HOUSEHOLD_ID.test(id);
      if (!id || !good) { say('id: letters, numbers, - and _ only'); return []; }
      if (seen.has(id)) { say(`${kind}: this id is used twice, the first counts`); return []; }
      seen.add(id);
      const text = (key) => {
        if (entry[key] === undefined || entry[key] === null) return null;
        const value = word(entry[key]);
        if (value === null) say(`${key}: not a text`);
        return value;
      };
      const ids = (key) => {
        const value = entry[key];
        if (value === undefined || value === null) return [];
        return (Array.isArray(value) ? value : [value]).flatMap((held) => {
          const good = typeof held === 'string' || kind === 'tab' ? word(held) : null;
          if (good === null) say(`${key}: ${JSON.stringify(held)} is not an id`);
          return good === null ? [] : [good];
        });
      };
      return read({ entry, id, say, text, ids });
    };
  };
  const display = one('display', ({ entry, id, say, text, ids }) => {
    const query = text('query');
    const lines = own && query === null ? { lines: Array.isArray(entry.lines) ? entry.lines : [] } : {};
    if (query === null && !own) { say('query: names no query'); return []; }
    const turn = text('turn');
    if (turn !== null && !['never', 'daily', 'weekly'].includes(turn)) say(`turn: "${turn}" is not never, daily or weekly`);
    return [{ ...entry, id, query, ...lines, turn, name: text('name') ?? id, note: text('note'), pins: ids('pins'), leaveOut: ids('leaveOut') }];
  });
  const tab = one('tab', ({ entry, id, say, text, ids }) => {
    if (NOT_TAB_IDS.includes(id)) say(`id: "${id}" is a word of the page's own addresses, so choose another`);
    const hidden = entry.hidden ?? false;
    if (typeof hidden !== 'boolean') say('hidden: not true or false, so it is hidden');
    return [{ ...entry, id, name: text('name') ?? id, hidden: hidden !== false, displays: ids('displays') }];
  });
  return { tabs: tabs && tabs.flatMap(tab), displays: displays.flatMap(display), problems };
}

/**
 * Whether a display is up on a date, and the last day it is. Throws when the
 * display's dates cannot be read.
 * @returns {{up: boolean, until: string|null}} `until`: null for one without dates
 */
export function upPeriod(display, date) {
  const today = dayOf(date);
  if (!display?.up) return { up: true, until: null };
  const season = activeSeason([display.up], today);
  return season ? { up: true, until: dateOf(season.end) } : { up: false, until: null };
}

/**
 * The displays up on a date, in the order given, each once.
 * @param {Object[]} displays - a page's displays, in its own order
 * @returns {{displays: Object[], problems: Array<{id: string, message: string}>}}
 *   `problems`: displays left out because their dates cannot be read
 */
export function pageOrder(displays, date) {
  dayOf(date);
  const problems = [];
  const up = uniqueById(displays).filter((display) => {
    try {
      return upPeriod(display, date).up;
    } catch (error) {
      problems.push({ id: display.id, message: error.message });
      return false;
    }
  });
  return { displays: up, problems };
}

/** The one tab of a household that names none: it holds every display. */
export const ONLY_TAB = Object.freeze({ id: 'all', name: 'On display' });

/**
 * The tabs of a date, in the order given: not hidden, up, and with a display that
 * is up. Without `tabs`, one tab with every display.
 * @param {{tabs?: Object[]|null, displays: Object[], date: string}} input
 * @returns {{tabs: Array<{id: string, name: string, displays: Object[]}>, problems: Array<{id: string, message: string}>}}
 *   `displays`: the tab's displays that are up, whole, in its order
 */
export function tabsUp({ tabs = null, displays, date }) {
  const { displays: up, problems } = pageOrder(displays, date);
  const known = new Set((displays ?? []).map((display) => display?.id));
  const wanted = Array.isArray(tabs) ? uniqueById(tabs) : [{ ...ONLY_TAB, displays: [...known] }];
  const out = [];
  for (const tab of wanted) {
    const ids = [...new Set(Array.isArray(tab.displays) ? tab.displays : [])];
    for (const id of ids) if (!known.has(id)) problems.push({ id: tab.id, message: `displays: there is no display "${id}"` });
    if (tab.hidden === true) continue;
    try {
      if (!upPeriod(tab, date).up) continue;
    } catch (error) {
      problems.push({ id: tab.id, message: error.message });
      continue;
    }
    const held = ids.map((id) => up.find((display) => display.id === id)).filter(Boolean);
    if (held.length) out.push({ id: tab.id, name: tab.name ?? tab.id, displays: held });
  }
  return { tabs: out, problems };
}

/**
 * The household's tabs of a date with a person's own displays behind the household's, then the
 * person's own tabs. One of theirs on a tab that is not among `tabs` stands nowhere now.
 * @param {{tabs: Object[], own: {tabs: Object[]|null, displays: Object[]}, date: string}} input - `tabs`: of `tabsUp`
 * @returns {Array<{id: string, name: string, mine?: true, displays: Object[]}>}
 */
export function withOwn({ tabs, own, date }) {
  const up = pageOrder(own.displays, date).displays;
  const on = (tab) => [...new Set(tab?.displays ?? [])].map((id) => up.find((display) => display.id === id)).filter(Boolean);
  const entries = own.tabs ?? [];
  return [
    ...tabs.map((tab) => ({ ...tab, displays: [...tab.displays, ...on(entries.find(({ id }) => id === tab.id))] })),
    ...entries.filter(({ id }) => isOwn(id)).map((tab) => ({ id: tab.id, name: tab.name, mine: true, displays: on(tab) })).filter((tab) => tab.displays.length),
  ];
}

/**
 * The first day of the period one choice holds for: the date itself (daily), the
 * Monday (weekly), or null for a display that does not turn.
 */
export function turnPeriod(turn, date) {
  const { num } = dayOf(date);
  if (turn === 'daily') return dateOf(num);
  // Day 0 (1970-01-01) was a Thursday.
  if (turn === 'weekly') return dateOf(num - ((num + 3) % 7));
  return null;
}

/** The short note beside a shelf's name, or null. */
export function noteOf(display, date) {
  if (typeof display?.note === 'string' && display.note.trim()) return display.note.trim();
  const { until } = upPeriod(display, date);
  if (until) return `Until ${Number(until.slice(8))} ${MONTHS[Number(until.slice(5, 7)) - 1]}`;
  if (display?.turn === 'daily') return 'Changes every day';
  if (display?.turn === 'weekly') return 'Changes every Monday';
  return null;
}

/** Pinned ids the query did not bring: the caller describes these for `shelfOrder`. */
export function pinsToDescribe(display, titles) {
  const held = new Set((titles ?? []).map((title) => title?.id));
  return [...new Set(display?.pins ?? [])].filter((id) => !held.has(id));
}

/**
 * Every title of a display in the order it faces out: pins, then the rest
 * without `leaveOut`, turned with the day or week. Each title has its own place
 * in a turn, so one that comes or goes during the week moves no other.
 * @param {{display: Object, titles: Object[], pinned?: Object[], date: string}} input
 *   `titles`: the query's; `pinned`: the described titles of `pinsToDescribe`
 *   (a pin nobody could describe is not shown)
 * @returns {Object[]}
 */
export function shelfOrder({ display, titles, pinned = [], date }) {
  const held = uniqueById([...(titles ?? []), ...pinned]);
  const byId = new Map(held.map((title) => [title.id, title]));
  const pins = [...new Set(display?.pins ?? [])].map((id) => byId.get(id)).filter(Boolean);
  const not = new Set([...pins.map(({ id }) => id), ...(display?.leaveOut ?? [])]);
  const rest = uniqueById(titles).filter(({ id }) => !not.has(id));
  const period = turnPeriod(display?.turn, date);
  if (!period) return [...pins, ...rest];
  const placed = rest.map((title) => ({ title, place: seededRandom(`${display.id}|${period}|${title.id}`)() }));
  placed.sort((a, b) => a.place - b.place || (a.title.id < b.title.id ? -1 : 1));
  return [...pins, ...placed.map(({ title }) => title)];
}

/** Marks an order by the titles a caller sees in it, so nothing they may not see changes the mark. */
export function orderMark(titles) {
  return createHash('sha256').update(titles.map(({ id }) => id).join('\n')).digest('base64url').slice(0, 16);
}

/**
 * One page: the shelves up on a date, each with the titles that face out. A title
 * faces out once per page, on the upper shelf. A shelf with none is left out.
 * @param {{displays: Object[], titles: Map<string, Object[]>, date: string, max?: number}} input
 *   `titles`: display id → its whole `shelfOrder`
 * @returns {{shelves: Array<{id, name, note, rows, total, titles: Object[]}>, problems: Array<{id, message}>}}
 *   `total` counts the whole display, not only what faces out; `rows`: 1 or 2
 */
export function arrangePage({ displays, titles, date, max = FACING_OUT_MAX }) {
  const { displays: up, problems } = pageOrder(displays, date);
  const out = new Set();
  const shelves = [];
  for (const display of up) {
    const all = titles.get(display.id) ?? [];
    const rows = display.rows === 2 ? 2 : 1;
    const facing = all.filter(({ id }) => !out.has(id)).slice(0, max * rows);
    if (!facing.length) continue;
    for (const { id } of facing) out.add(id);
    shelves.push({ id: display.id, name: display.name ?? display.id, note: noteOf(display, date), rows, total: all.length, titles: facing });
  }
  return { shelves, problems };
}
