/**
 * Arranging what is on display: pure rules for a change to the household's file.
 * What an entry means is in ./displays.mjs.
 *
 * Whoever changes the file may not have been shown all of it: a content limit hides
 * titles, and an entry somebody wrote wrongly cannot be shown. What was not shown is
 * never told, and stays where it was.
 *
 * @module media-library/domain/arranging
 */
import { createHash } from 'node:crypto';
import { activeSeason, anchorDay } from '#shared/calendar/seasonCalendar.mjs';
import { NOT_TAB_IDS, ONLY_TAB, dateOf, dayOf, isOwn, readableDisplays } from './displays.mjs';

const TURNS = ['never', 'daily', 'weekly'];
const NAME_MAX = 60;
const LIST_MAX = 500;
const TITLE_ID = /^[a-z][\w-]*:\S.*$/i;

const refuse = (code, message, details) => Object.assign(new Error(message), { code, ...(details && { details }) });
const invalid = (field, message) => refuse('INVALID_ARRANGEMENT', `${field}: ${message}`, { field });
const plain = (value) => value !== null && typeof value === 'object' && !Array.isArray(value);

/** One text for equal values, whatever the order of their fields. */
function told(value) {
  if (Array.isArray(value)) return `[${value.map(told).join(',')}]`;
  if (!plain(value)) return JSON.stringify(value ?? null);
  return `{${Object.keys(value).filter((key) => value[key] !== undefined).sort().map((key) => `${JSON.stringify(key)}:${told(value[key])}`).join(',')}}`;
}
export const same = (a, b) => told(a) === told(b);

/** Marks what a caller was shown. `salt` keeps a caller with limits from working out what the mark was made of. */
export function arrangementMark(shown, salt = '') {
  return createHash('sha256').update(`${salt}|${told(shown)}`).digest('base64url').slice(0, 16);
}

/** An id for something new: its name, and a few letters that say nothing about what else there is. */
export function newId(name, salt, taken) {
  const word = String(name).normalize('NFD').replace(/[\u0300-\u036f]/g, '').toLowerCase().replace(/[^a-z0-9]+/g, '-').replace(/^-+|-+$/g, '').slice(0, 40) || 'new';
  for (let i = 0; ; i += 1) {
    const id = `${word}-${createHash('sha256').update(`${salt}|${name}|${i}`).digest('hex').slice(0, 5)}`;
    if (!taken.has(id)) return id;
  }
}

/** The same for a person's own: also the id, which stands in logs, says nothing of the name. */
const newOwnId = (name, salt, taken) => {
  const bare = new Set([...taken].map((id) => String(id).replace(/^~/, '')));
  return `~${newId('mine', `${salt}|${name}`, bare)}`;
};
export const idMaker = (own) => (own ? newOwnId : newId);

/** The file with the one tab of a household that names none. */
export function arrangedFile(raw, person = null) {
  const file = readableDisplays({ tabs: raw.tabs ?? null, displays: raw.displays ?? [] }, { own: Boolean(person) });
  // A person's own has no such tab, and each of its displays says whose it is.
  if (person) return { tabs: file.tabs ?? [], displays: file.displays.map((display) => ({ ...display, person })) };
  return { displays: file.displays, tabs: file.tabs ?? [{ ...ONLY_TAB, hidden: false, displays: file.displays.map(({ id }) => id) }] };
}

/**
 * A person's own file with an entry for each household tab they see, to put their displays on.
 * @param {Array<{id: string}>} tabs - the household's, as they see them
 */
export function withPlaces(raw, tabs) {
  const entries = raw.tabs ?? [];
  return { ...raw, tabs: [...entries, ...tabs.filter(({ id }) => !entries.some((entry) => idOf(entry) === id)).map(({ id }) => ({ id, displays: [] }))] };
}

/** That file without the entries that place nothing. */
export function withoutEmptyPlaces(raw) {
  const { tabs, ...rest } = raw;
  const held = (tabs ?? []).filter((entry) => !plain(entry) || isOwn(idOf(entry)) || listIn(entry.displays).length > 0);
  return held.length ? { tabs: held, ...rest } : rest;
}

/** Refuses a change to a household tab from somebody's own list of tabs, but for which of their displays stand on it. */
export function checkedPlaces(shown, sent) {
  const known = new Map(shown.filter(({ id }) => !isOwn(id)).map((tab) => [tab.id, tab]));
  for (const { id, displays: _displays, ...rest } of sent) {
    const tab = known.get(id);
    if (tab && Object.keys(rest).some((key) => !same(rest[key], tab[key]))) throw invalid('tabs', 'this tab is the household\'s');
  }
  return sent.map(({ id, displays, ...rest }) => (known.has(id) ? { id, ...(displays && { displays }) } : { id, ...(displays && { displays }), ...rest }));
}

/**
 * Whether something is up on a date, the last day it is, and when it comes back.
 * @returns {{now: boolean, until: string|null, from: string|null}} `from`: null while it is up, and for dates nobody can read
 */
export function whenUp({ up }, date) {
  if (!up) return { now: true, until: null, from: null };
  const today = dayOf(date);
  try {
    const season = activeSeason([up], today);
    if (season) return { now: true, until: dateOf(season.end), from: null };
    const start = anchorDay(up.from, today.year);
    return { now: false, until: null, from: dateOf(start > today.num ? start : anchorDay(up.from, today.year + 1)) };
  } catch {
    return { now: false, until: null, from: null };
  }
}

// ── What somebody sends ──────────────────────────────────────────────────────

function name(value, field = 'name') {
  if (typeof value !== 'string' || !value.trim() || value.trim().length > NAME_MAX) throw invalid(field, `1 to ${NAME_MAX} letters`);
  return value.trim();
}

function idList(field, is) {
  return (value) => {
    if (!Array.isArray(value) || value.length > LIST_MAX || !value.every((id) => typeof id === 'string' && id.length <= 300 && is(id))) throw invalid(field, 'not a list of ids');
    if (new Set(value).size !== value.length) throw invalid(field, 'one of them stands there twice');
    return value;
  };
}

function up(value) {
  if (value === null) return null;
  const good = plain(value) && Object.keys(value).every((key) => ['from', 'to'].includes(key)) && ['from', 'to'].every((key) => {
    if (typeof value[key] !== 'string') return false;
    const day = /^(\d{2})-(\d{2})/.exec(value[key]);
    // A leap year, so 02-29 is a day.
    if (day && dateOf(anchorDay(day[0], 2024)) !== `2024-${day[0]}`) return false;
    try { anchorDay(value[key], 2024); return true; } catch { return false; }
  });
  if (!good) throw invalid('up', 'from and to, each a day such as 11-15, christmas, epiphany or thanksgiving');
  return { from: value.from, to: value.to };
}

const oneOf = (field, values) => (value) => {
  if (!values.includes(value)) throw invalid(field, `one of ${values.join(', ')}`);
  return value;
};
const TAB = { name, up, hidden: oneOf('hidden', [true, false]), displays: idList('displays', () => true) };
const DISPLAY = {
  name, up,
  note: (value) => (value === null ? null : name(value, 'note')),
  turn: oneOf('turn', TURNS),
  rows: oneOf('rows', [1, 2]),
  pins: idList('pins', (id) => TITLE_ID.test(id)),
  leaveOut: idList('leaveOut', (id) => TITLE_ID.test(id)),
  tabs: idList('tabs', () => true),
  lines: (value) => {
    if (!Array.isArray(value) || value.length > 50 || !value.every(plain)) throw invalid('lines', 'not a list of lines');
    return value;
  },
};

function checked(sent, fields, also = []) {
  if (!plain(sent)) throw invalid('body', 'not an object');
  const out = {};
  for (const [key, value] of Object.entries(sent)) {
    if (also.includes(key)) continue;
    if (!Object.hasOwn(fields, key)) throw invalid(key, 'not something that can be set');
    if (value !== undefined) out[key] = fields[key](value);
  }
  return out;
}

/** The changes to one display, checked. What is not sent stays; null takes a date or note away. */
export const checkedDisplay = (sent) => checked(sent, DISPLAY, ['revision']);

/** A whole list of tabs, checked. One without an id is new. */
export function checkedTabs(sent) {
  if (!Array.isArray(sent) || sent.length > 50) throw invalid('tabs', 'not a list of tabs');
  const seen = new Set();
  return sent.map((tab) => {
    const id = tab?.id ?? null;
    if (id !== null && (typeof id !== 'string' || seen.has(id))) throw invalid('tabs', 'an id that is none, or stands there twice');
    seen.add(id ?? {});
    const own = checked(tab, TAB, ['id']);
    if (own.name === undefined && id === null) throw invalid('name', 'a new tab needs one');
    return { ...own, id };
  });
}

// ── The change ───────────────────────────────────────────────────────────────

/**
 * A list as somebody wants it, with what they were not shown put back behind what it stood behind.
 * @param {Array} was
 * @param {(entry: any) => boolean} shown
 * @param {Array} next
 */
export function keepUnshown(was, shown, next) {
  const out = [...next];
  was.forEach((entry, i) => {
    if (shown(entry) || out.includes(entry)) return;
    let at = 0;
    for (let before = i - 1; before >= 0; before -= 1) {
      const place = out.indexOf(was[before]);
      if (place >= 0) { at = place + 1; break; }
    }
    out.splice(at, 0, entry);
  });
  return out;
}

/** An entry with the changes that are changes; every other field as it is. */
function changed(entry, shown, changes) {
  const out = { ...entry };
  for (const [key, value] of Object.entries(changes)) {
    if (same(value, shown[key])) continue;
    const absent = value === null || (Array.isArray(value) && !value.length && key !== 'displays')
      || (key === 'hidden' && !value) || (key === 'turn' && value === 'never') || (key === 'rows' && value === 1);
    if (absent) delete out[key];
    else out[key] = value;
  }
  return out;
}

const idOf = (entry) => (plain(entry) ? String(entry.id ?? '').trim() : null);
const listIn = (value) => (value === undefined || value === null ? [] : Array.isArray(value) ? value : [value]);
/** The first entry with an id: the one that counts. */
const entryOf = (list, id) => list.find((entry) => idOf(entry) === id);
const without = (entry, id) => {
  const held = listIn(entry?.displays);
  return plain(entry) && held.some((one) => String(one) === id) ? { ...entry, displays: held.filter((one) => String(one) !== id) } : entry;
};

/** The tabs that stand in a file, or the one it stands for. */
const tabsIn = (raw) => raw.tabs ?? [{ ...ONLY_TAB, displays: readableDisplays({ displays: raw.displays ?? [] }).displays.map(({ id }) => id) }];
/** A file that named no tab goes on without while nothing about its one tab is changed. */
const withTabs = (raw, tabs) => (!raw.tabs && same(tabs, tabsIn(raw)) ? raw : { ...raw, tabs });

/**
 * The file with its tabs as somebody wants them.
 * @param {Object} raw - the file as it is written
 * @param {{tabs: Object[], displays: Array<{id: string}>}} shown - what they were shown of it
 * @param {Object[]} sent - `checkedTabs`
 * @param {(name: string, salt: string, taken: Set<string>) => string} [makeId]
 */
export function withTabList(raw, shown, sent, salt, makeId = newId) {
  const entries = tabsIn(raw);
  const known = new Map(shown.tabs.map((tab) => [tab.id, tab]));
  const displays = new Set(shown.displays.map(({ id }) => id));
  const taken = new Set([...NOT_TAB_IDS, ...entries.map(idOf)]);
  const own = new Map([...known.keys()].map((id) => [entryOf(entries, id), id]));
  const kept = new Map();
  const next = sent.map(({ id, ...changes }) => {
    if (id !== null && !known.has(id)) throw refuse('TAB_NOT_FOUND', 'There is no such tab');
    for (const display of changes.displays ?? []) if (!displays.has(display)) throw refuse('DISPLAY_NOT_FOUND', 'Nothing on display under this name');
    if (id === null) {
      const made = makeId(changes.name, salt, taken);
      taken.add(made);
      return changed({ id: made, name: changes.name, displays: [] }, { name: changes.name, displays: [], hidden: false }, changes);
    }
    const entry = entryOf(entries, id);
    const tab = known.get(id);
    const all = changes.displays && !same(changes.displays, tab.displays)
      ? { displays: keepUnshown(listIn(entry.displays).map(String), (one) => tab.displays.includes(one), changes.displays) } : { displays: tab.displays };
    kept.set(entry, changed(entry, tab, { ...changes, ...all }));
    return entry;
  });
  return withTabs(raw, keepUnshown(entries, (entry) => own.has(entry), next).map((entry) => kept.get(entry) ?? entry));
}

/**
 * The file with one display changed, or made when it does not hold `id`.
 * @param {Object} shown - the display as they were shown it, with `tabs`, the ids of the tabs it stands on
 * @param {Object} changes - `checkedDisplay` without its lines; `query` when that is another one
 * @param {string[]} shownTabs - the tabs they were shown
 */
export function withDisplay(raw, id, shown, { tabs, ...changes }, shownTabs) {
  const entry = entryOf(raw.displays ?? [], id);
  const lists = Object.fromEntries(['pins', 'leaveOut'].filter((key) => changes[key] && !same(changes[key], shown[key]))
    .map((key) => [key, keepUnshown(listIn(entry?.[key]), (one) => shown[key].includes(one), changes[key])]));
  const next = changed(entry ?? { id }, shown, { ...changes, ...lists });
  // A list that only hidden titles are left in is no change to it.
  const displays = entry ? raw.displays.map((one) => (one === entry ? next : one)) : [...(raw.displays ?? []), next];
  if (!tabs) return { ...raw, displays };
  for (const tab of tabs) if (!shownTabs.includes(tab)) throw refuse('TAB_NOT_FOUND', 'There is no such tab');
  const file = { ...raw, displays };
  const list = tabsIn(file);
  const firsts = new Map(shownTabs.map((tab) => [entryOf(list, tab), tab]));
  return withTabs(file, list.map((one) => {
    if (!firsts.has(one)) return one;
    if (!tabs.includes(firsts.get(one))) return without(one, id);
    const held = listIn(one.displays).map(String);
    return held.includes(id) ? one : { ...one, displays: [...held, id] };
  }));
}

/** The file without a display, on any tab. */
export function withoutDisplay(raw, id) {
  const next = { ...raw, displays: (raw.displays ?? []).filter((entry) => idOf(entry) !== id) };
  return raw.tabs ? { ...next, tabs: raw.tabs.map((tab) => without(tab, id)) } : next;
}

// ── The lines of a display's query ───────────────────────────────────────────

const LINE_FIELDS = ['type', 'id', 'ids', 'library', 'ratings', 'newest', 'notPlayedFor'];

/**
 * A line as a caller may see it, or null.
 * @param {string[]|null} allowed - the ids in it they may see; null: no limits
 */
export function shownLine(line, allowed) {
  if (!plain(line)) return null;
  const ids = Array.isArray(line.ids) ? line.ids : null;
  if (!allowed || !ids) return { type: line.type ?? line.source ?? null, ...Object.fromEntries(LINE_FIELDS.filter((key) => line[key] !== undefined).map((key) => [key, line[key]])) };
  const own = ids.filter((id) => allowed.includes(id));
  return own.length ? { type: line.type, ids: own } : null;
}

/**
 * The lines as somebody wants them.
 * @param {Object[]} was - as they are written
 * @param {Array<Object|null>} shown - for each, what they were shown
 * @param {Object[]} sent
 * @returns {{lines: Object[], at: number[], added: Object[]}} `at`: where each sent line stands; `added`: those to check
 */
export function withLines(was, shown, sent) {
  const free = new Set(was.map((_, i) => i).filter((i) => shown[i]));
  const take = (match) => {
    const found = [...free].find(match);
    if (found !== undefined) free.delete(found);
    return found;
  };
  const places = sent.map((line) => take((i) => same(shown[i], line)));
  const lines = new Map();
  const added = [];
  const next = sent.map((line, j) => {
    if (places[j] !== undefined) return places[j];
    added.push(line);
    const i = take((k) => shown[k].type === line.type && (line.type === 'list' ? shown[k].id === line.id : line.type !== 'films' || shown[k].library === line.library));
    const own = i === undefined ? {} : Object.fromEntries(Object.entries(was[i]).filter(([key]) => !LINE_FIELDS.includes(key)));
    const ids = i !== undefined && Array.isArray(was[i].ids) && Array.isArray(line.ids)
      ? { ids: keepUnshown(was[i].ids, (id) => shown[i].ids.includes(id), line.ids) } : {};
    const key = i ?? `new ${j}`;
    lines.set(key, { ...own, ...line, ...ids });
    return key;
  });
  const all = keepUnshown(was.map((_, i) => i), (i) => Boolean(shown[i]), next);
  return { lines: all.map((key) => lines.get(key) ?? was[key]), at: next.map((key) => all.indexOf(key)), added };
}

// ── Two people at once ───────────────────────────────────────────────────────

/**
 * What is different between two arrangements one caller was shown.
 * @returns {Array<{tab: string, name: string, how: string}|{display: string, name: string, how: string}>}
 *   `how`: added, changed, moved (a tab, in the row) or gone
 */
export function changesBetween(was, now) {
  const of = (kind, before, after) => {
    const old = new Map(before.map((entry) => [entry.id, entry]));
    const now_ = new Map(after.map((entry) => [entry.id, entry]));
    const both = (list, other) => list.filter(({ id }) => other.has(id)).map(({ id }) => id);
    const order = both(before, now_);
    const at = both(after, old);
    const how = ({ id }) => (!old.has(id) ? 'added' : !same(old.get(id), now_.get(id)) ? 'changed'
      : kind === 'tab' && order.indexOf(id) !== at.indexOf(id) ? 'moved' : null);
    return [
      ...after.map((entry) => ({ [kind]: entry.id, name: entry.name, how: how(entry) })).filter((change) => change.how),
      ...before.filter(({ id }) => !now_.has(id)).map(({ id, name: called }) => ({ [kind]: id, name: called, how: 'gone' })),
    ];
  };
  return [...of('tab', was.tabs, now.tabs), ...of('display', was.displays, now.displays)];
}
