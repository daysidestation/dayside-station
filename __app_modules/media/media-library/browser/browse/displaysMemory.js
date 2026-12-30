// browse/displaysMemory.js
// On display in this browser: the addresses it reads, whose answers are kept,
// and the little that outlasts a visit. See media-app-technical.md §2.9c.
//
// Answers stay in memory for the visit, each under the key of the person it was given
// to, so nobody is ever shown another's. The key is the address's fragment, which a
// browser does not send. On the device stays only whether
// there was anything on display, the tabs' ids, the one last open today, and the shapes
// of the covers on each (never a title), so that waiting has the page's own size.
import { browserPreference } from '../../../../../frontend/src/lib/browserPreference.js';

const BASE = 'api/v1/media/displays';
export const PAGE_SIZE = 60;
/** Where the household's arrangement is read and changed, and where a person's own is. */
const HOUSE = Object.freeze({ tabs: 'api/v1/media/display-tabs', displays: BASE });
const OWN = Object.freeze({ tabs: 'api/v1/media/my-display-tabs', displays: 'api/v1/media/my-displays' });
/** What the two is called where it is chosen. */
export const FOR_WHOM = Object.freeze({ house: 'For everyone', mine: 'Only for me' });
/** What the displays of each are called when they could not be read. */
export const DISPLAYS_OF = Object.freeze({ house: 'the displays for everyone', mine: 'the displays only for you' });
/** Whether an id is of somebody's own display or tab: a household's never starts so. */
export const isOwnId = (id) => String(id ?? '').startsWith('~');
/** The `person` of whoever is not signed in: the next one may be somebody else. */
export const NOBODY = JSON.stringify([null, null]);
/** The pauses before asking again while an answer is `pending`; after the last one it counts as failed. */
export const ASK_AGAIN_MS = Object.freeze([1000, 2000, 4000, 8000, 15000, 30000]);

/** One tab; without an id the first. */
export const displaysPath = (tab = null) => (tab ? `${BASE}?tab=${encodeURIComponent(tab)}` : BASE);

/** One page of an opened shelf. */
export function displayPath(id, { skip = 0, order = null } = {}) {
  const query = new URLSearchParams({ skip: String(skip), take: String(PAGE_SIZE), ...(order ? { order } : {}) });
  return `${BASE}/${encodeURIComponent(id)}?${query}`;
}

// Answers key and shelf id → the shelf's name, for its heading while it is read.
const names = new Map();
const keys = new Map();
/** A short name for whose answers these are; says nothing about the person. */
export function answersKey(owner) {
  if (!keys.has(owner)) keys.set(owner, String(keys.size + 1));
  return keys.get(owner);
}

/** The local date, `YYYY-MM-DD`. */
export function localDay(now = new Date()) {
  const two = (n) => String(n).padStart(2, '0');
  return `${now.getFullYear()}-${two(now.getMonth() + 1)}-${two(now.getDate())}`;
}

const stored = browserPreference('media.displays', null, (raw) => {
  const value = JSON.parse(raw);
  return value && typeof value === 'object' && !Array.isArray(value) ? value : null;
});

/**
 * One person's On display: what this device remembers (another person's is as good as
 * nothing), and the addresses their answers are kept under.
 */
export function displaysVisit(person, key = '') {
  const own = (path) => (key ? `${path}#${key}` : path);
  const read = () => { const value = stored.read(); return value?.person === person ? value : {}; };
  const keep = (change) => {
    const was = read();
    const next = JSON.stringify({ ...was, ...change, person });
    if (next !== JSON.stringify(was)) stored.write(next);
  };
  /** What Arrange reads of one of the two; `at` is where it saves. */
  const arranged = (at) => ({
    at,
    /** Every tab and display, to arrange them. */
    arrangePath: own(at.tabs),
    /** The same, each display with whether it holds this title. */
    holdingPath: (title) => own(`${at.tabs}?title=${encodeURIComponent(title)}`),
    /** One display to arrange, with its first `take` titles. */
    settingsPath: (id, take = PAGE_SIZE) => own(`${at.displays}/${encodeURIComponent(id)}/settings?take=${take}`),
    /** The same with only the first title, and in `has` whether each of these ids is on it: the server knows its whole order. */
    hasPath: (id, ids) => own(`${at.displays}/${encodeURIComponent(id)}/settings?take=1&has=${encodeURIComponent(JSON.stringify(ids))}`),
  });
  const visit = {
    key,
    person,
    tabPath: (tab) => own(displaysPath(tab)),
    titlesPath: (id, page) => own(displayPath(id, page)),
    ...arranged(HOUSE),
    /** What lines would bring to a display, before they are added. */
    linesPath: (lines) => own(`api/v1/media/display-lines?lines=${encodeURIComponent(JSON.stringify(lines))}`),
    /** The libraries films can be chosen from by rule. */
    librariesPath: own('api/v1/media/film-libraries'),
    nameOf: (id) => names.get(`${key}|${id}`) ?? null,
    keepName: (id, name) => { names.set(`${key}|${id}`, name); },
    on: () => read().on === true,
    keepOn: (on) => keep({ on }),
    /** Whether they might arrange it: the entry has its place from the first paint. */
    mayArrange: () => read().mayArrange === true,
    keepMayArrange: (mayArrange) => keep({ mayArrange }),
    /** The same of displays only for them. */
    mayArrangeMine: () => read().mayArrangeMine === true,
    keepMayArrangeMine: (mayArrangeMine) => keep({ mayArrangeMine }),
    tab: (now) => { const { tab, day } = read(); return typeof tab === 'string' && day === localDay(now) ? tab : null; },
    keepTab: (tab, now) => keep({ tab, day: localDay(now) }),
    /** How many tabs there were. */
    tabCount: () => read().tabs?.length ?? 0,
    /** The covers of a tab's shelves (`frameCodes`); without an id the first tab's. */
    shapesOf: (tab) => { const { shapes, tabs } = read(); const kept = shapes?.[tab ?? tabs?.[0]]; return Array.isArray(kept) && kept.length ? kept : null; },
    /** `tabs`: the ids there are now; what is kept of any other goes. */
    keepShapes: (tab, shapes, tabs) => {
      const all = { ...read().shapes, [tab]: shapes };
      keep({ tabs, shapes: Object.fromEntries(tabs.filter((id) => all[id]).map((id) => [id, all[id]])) });
    },
  };
  /** The same visit, to arrange this person's own displays. */
  return { ...visit, mine: { ...visit, ...arranged(OWN) } };
}
