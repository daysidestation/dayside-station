/**
 * On display — pure rules for shelves of titles facing out.
 *
 * A **display** is a query plus how its titles are shown. A **tab** is a named,
 * ordered list of displays, and one tab is one page: these rules take the
 * displays of a page and know nothing of tabs, files or sources.
 *
 *   {
 *     id, name,
 *     note,            what to say beside the name; absent: made from the dates or the turn
 *     up: {from, to},  when it is up (seasonCalendar anchors: `11-15`, `epiphany`); absent: always
 *     turn,            never | daily | weekly (from Monday): when the choice changes
 *     pins: [id],      face out first, in this order, whether or not the query holds them
 *     leaveOut: [id],  never shown, unless pinned
 *   }
 *
 * Dates are `YYYY-MM-DD` and always come from the caller. The turn is worked out
 * from the date and the title's id, so every screen shows the same titles.
 *
 * @module media-library/domain/displays
 */
import { activeSeason, anchorDay } from '#shared/calendar/seasonCalendar.mjs';
import { seededRandom } from './mediaPicks.mjs';

/** The most titles one shelf sends to a page. */
export const FACING_OUT_MAX = 12;

const DAY_MS = 86400000;
const MONTHS = ['January', 'February', 'March', 'April', 'May', 'June', 'July', 'August', 'September', 'October', 'November', 'December'];

/** A date as its calendar day: {year, num}, num a day number as seasonCalendar counts. */
function dayOf(date) {
  if (!/^\d{4}-\d{2}-\d{2}$/.test(String(date))) throw new Error(`displays: "${date}" is not a YYYY-MM-DD date`);
  const year = Number(date.slice(0, 4));
  return { year, num: anchorDay(date.slice(5), year) };
}

const dateOf = (num) => new Date(num * DAY_MS).toISOString().slice(0, 10);

/** The first of each id, in order. */
function uniqueById(list) {
  const seen = new Set();
  return (list ?? []).filter((entry) => {
    if (!entry?.id || seen.has(entry.id)) return false;
    seen.add(entry.id);
    return true;
  });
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
 * The displays up on a date, in page order: those with dates first, soonest to
 * end at the top; then the rest in the order given.
 * @param {Object[]} displays - a page's displays, in its own order
 * @returns {{displays: Object[], problems: Array<{id: string, message: string}>}}
 *   `problems`: displays left out because their dates cannot be read
 */
export function pageOrder(displays, date) {
  dayOf(date);
  const problems = [];
  const dated = [];
  const always = [];
  for (const display of uniqueById(displays)) {
    try {
      const { up, until } = upPeriod(display, date);
      if (up) (until ? dated : always).push({ display, until });
    } catch (error) {
      problems.push({ id: display.id, message: error.message });
    }
  }
  dated.sort((a, b) => a.until.localeCompare(b.until));
  return { displays: [...dated, ...always].map(({ display }) => display), problems };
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

/**
 * One page: the shelves up on a date, each with the titles that face out. A title
 * faces out once per page, on the upper shelf. A shelf with none is left out.
 * @param {{displays: Object[], titles: Map<string, Object[]>, date: string, max?: number}} input
 *   `titles`: display id → its whole `shelfOrder`
 * @returns {{shelves: Array<{id, name, note, total, titles: Object[]}>, problems: Array<{id, message}>}}
 *   `total` counts the whole display, not only what faces out
 */
export function arrangePage({ displays, titles, date, max = FACING_OUT_MAX }) {
  const { displays: up, problems } = pageOrder(displays, date);
  const out = new Set();
  const shelves = [];
  for (const display of up) {
    const all = titles.get(display.id) ?? [];
    const facing = all.filter(({ id }) => !out.has(id)).slice(0, max);
    if (!facing.length) continue;
    for (const { id } of facing) out.add(id);
    shelves.push({ id: display.id, name: display.name ?? display.id, note: noteOf(display, date), total: all.length, titles: facing });
  }
  return { shelves, problems };
}
