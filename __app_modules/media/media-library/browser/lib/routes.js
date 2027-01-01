// lib/routes.js
// Every address of the Library and the page it is: the only place either is written
// (__docs/reference/media/media-app.md "Addresses"). An address from before the pages
// had their own (`/library?view=…`) is read here too, for saved links; none is written.
import { gameCatalogSource, titlePath, libraryReference } from '../../../../../frontend/src/lib/contentIdPath.js';
import { canonicalBrowsePath } from '../browse/browsePath.js';

const ROOT = '/library';

/** Tab ids that On display's own pages take. A tab with one is reached as the first tab. */
export const RESERVED_TAB_IDS = Object.freeze(['shelf', 'arrange']);
/** Whether a part of an address is a word of ours: those are read in capitals too, an id is taken as it is. */
const is = (part, word) => part?.toLowerCase() === word;
const isReservedTab = (tab) => RESERVED_TAB_IDS.some((word) => is(tab, word));

const page = (view, params = {}) => ({ view, params });

/** Today's sections that open whole, by the section's id, and the page each is then. */
export const SECTION_PAGE = Object.freeze({
  'carry-on': page('today-section', { section: 'up-next' }), picks: page('today-section', { section: 'for-now' }), favourites: page('favourites'),
});

// ── Writing ────────────────────────────────────────────────────────────────

/** Segments as an address shows them, or null where one would be lost on the way. */
function join(...segments) {
  if (segments.some((segment) => !segment || segment === '.' || segment === '..' || segment.includes('/'))) return null;
  try {
    return [ROOT, ...segments.map((segment) => encodeURIComponent(segment).replace(/%3A/g, ':'))].join('/');
  } catch { return null; } // half a character
}

/** The parts of an id or a path: it may hold slashes. */
const parts = (id) => String(id ?? '').split('/');

/**
 * An item's address: its source, then the parts of its id. The colon between the two is a slash
 * here, because phone apps installed before 2027 take only letters, digits and `._~-` between
 * slashes in a page they keep. Both forms are read (`readId`).
 */
function itemUrl(area, contentId) {
  const path = titlePath(contentId);
  if (path.startsWith('games/')) return join(area, ...parts(path));
  const [, source, local] = /^([^:]*):(.+)$/s.exec(contentId ?? '') ?? [];
  return source ? join(area, source, ...parts(local)) : join(area, ...parts(contentId));
}

function catalogUrl({ path, shelf }) {
  if (shelf) return join('catalog', shelf);
  const clean = String(path ?? '').replace(/^\/+|\/+$/g, '');
  if (!clean) return join('catalog');
  const [source, ...rest] = parts(clean);
  if (rest.length && [gameCatalogSource, 'console', 'game'].includes(source)) return join('catalog', 'games', ...rest);
  if (!rest.length) return join('catalog', 'source', source);
  return source === 'source' ? null : join('catalog', source, ...rest);
}

function arrangeUrl({ tab, display }) {
  if (display && !tab) return join('on-display', 'shelf', display, 'arrange');
  return join('on-display', 'arrange', ...[tab, display].filter(Boolean));
}

const WRITE = Object.freeze({
  today: () => ROOT,
  'today-section': ({ section }) => join('today', section),
  favourites: () => join('favourites'),
  displays: ({ tab }) => (tab && !isReservedTab(tab) ? join('on-display', tab) : join('on-display')),
  display: ({ display }) => join('on-display', 'shelf', display),
  arrange: arrangeUrl,
  catalog: catalogUrl,
  item: ({ contentId }) => itemUrl('item', contentId),
  read: ({ contentId }) => itemUrl('read', contentId),
  picture: ({ contentId }) => itemUrl('picture', contentId),
  devices: () => join('devices'),
  'now-playing': () => join('devices', 'here'),
  device: ({ deviceId }) => (is(deviceId, 'here') ? null : join('devices', deviceId)),
  kept: ({ deviceId }) => (is(deviceId, 'here') ? null : join('devices', deviceId, 'kept')),
  history: () => join('history'),
  'house-devices': () => join('settings', 'devices'),
  'started-by-itself': () => join('settings', 'started-by-itself'),
  'not-found': ({ asked }) => asked ?? null,
});

/**
 * The address of a page.
 * @param {{view: string, params?: Object}} entry
 * @returns {string|null} null for one that has none: an id an address cannot hold
 */
export function toUrl({ view, params }) {
  return Object.hasOwn(WRITE, view) ? WRITE[view](params ?? {}) : null;
}

// ── Reading ────────────────────────────────────────────────────────────────

const SECTIONS = Object.values(SECTION_PAGE).map(({ params }) => params.section).filter(Boolean);
const only = (rest, entry) => (rest.length ? null : entry);

/** An item's id from its address; the one from before kept the colon after its source. */
const readId = (view) => ([first, ...rest]) => {
  if (!first) return null;
  if (first === 'games' && rest.length) {
    const id = libraryReference([first, ...rest].join('/'));
    return id ? page(view, { contentId: id }) : null;
  }
  const contentId = rest.length && !first.includes(':') ? `${first}:${rest.join('/')}` : [first, ...rest].join('/');
  return page(view, { contentId });
};

const READ = Object.freeze({
  today: ([section, ...rest]) => {
    if (!section) return page('today');
    const known = SECTIONS.find((word) => is(section, word));
    return known ? only(rest, page('today-section', { section: known })) : null;
  },
  favourites: (rest) => only(rest, page('favourites')),
  'on-display': ([first, ...rest]) => {
    if (!first) return page('displays');
    if (is(first, 'shelf') && rest.length) {
      const [display, what, ...more] = rest;
      if (!what) return page('display', { display });
      return is(what, 'arrange') ? only(more, page('arrange', { display })) : null;
    }
    if (is(first, 'arrange')) {
      const [tab, display, ...more] = rest;
      return only(more, page('arrange', { ...(tab && { tab }), ...(display && { display }) }));
    }
    return only(rest, page('displays', isReservedTab(first) ? {} : { tab: first }));
  },
  catalog: ([first, ...rest]) => {
    if (!first) return page('catalog');
    if (is(first, 'source')) return rest.length === 1 ? page('catalog', { path: rest[0] }) : null;
    if (!rest.length) return page('catalog', { shelf: first });
    const source = first === 'games' ? gameCatalogSource : first;
    return page('catalog', { path: canonicalBrowsePath([source, ...rest].join('/')) });
  },
  item: readId('item'),
  read: readId('read'),
  picture: readId('picture'),
  devices: ([deviceId, what, ...rest]) => {
    if (!deviceId) return page('devices');
    if (is(deviceId, 'here')) return what ? null : page('now-playing');
    if (!what) return page('device', { deviceId });
    return is(what, 'kept') ? only(rest, page('kept', { deviceId })) : null;
  },
  history: (rest) => only(rest, page('history')),
  settings: ([which, ...rest]) => {
    if (is(which, 'devices')) return only(rest, page('house-devices'));
    return is(which, 'started-by-itself') ? only(rest, page('started-by-itself')) : null;
  },
});

function readPath(pathname) {
  const path = pathname.slice(ROOT.length).replace(/^\/|\/$/g, '');
  if (!path) return page('today');
  let segments;
  try { segments = path.split('/').map(decodeURIComponent); } catch { return null; }
  if (segments.some((segment) => !segment)) return null;
  const [first, ...rest] = segments;
  const area = first.toLowerCase();
  return Object.hasOwn(READ, area) ? READ[area](rest) : null;
}

// ── Saved links from before ────────────────────────────────────────────────

const SAVED_KEYS = Object.freeze(['view', 'path', 'contentId', 'deviceId', 'section', 'tab', 'display']);
const withId = (view, key) => (params) => (params[key] ? page(view, { [key]: params[key] }) : null);
const SAVED = Object.freeze({
  home: () => page('today'),
  'home-section': ({ section }) => (Object.hasOwn(SECTION_PAGE, section ?? '') ? SECTION_PAGE[section] : page('today')),
  displays: ({ tab }) => page('displays', tab ? { tab } : {}),
  display: withId('display', 'display'),
  arrange: ({ tab, display }) => page('arrange', { ...(tab && { tab }), ...(display && { display }) }),
  browse: ({ path }) => {
    const clean = canonicalBrowsePath(String(path ?? '').replace(/^\/+|\/+$/g, ''));
    return page('catalog', clean ? { path: clean } : {});
  },
  detail: withId('item', 'contentId'),
  read: withId('read', 'contentId'),
  nowPlaying: () => page('now-playing'),
  fleet: () => page('devices'),
  peek: withId('device', 'deviceId'),
  'phone-keeps': withId('kept', 'deviceId'),
  screens: () => page('house-devices'),
  routines: () => page('started-by-itself'),
  history: () => page('history'),
});

/** A query without the parameters of a saved link. */
export function savedParamsRemoved(search) {
  const kept = String(search ?? '').replace(/^\?/, '').split('&').filter((pair) => pair && !SAVED_KEYS.includes(pair.split('=')[0]));
  return kept.length ? `?${kept.join('&')}` : '';
}

/** The parameters of a saved link, as they stand. */
function savedParams(search) {
  const own = String(search ?? '').replace(/^\?/, '').split('&').filter((pair) => SAVED_KEYS.includes(pair.split('=')[0]));
  return own.length ? `?${own.join('&')}` : '';
}

/**
 * The page an address is.
 * @param {{pathname: string, search: string}} location
 * @returns {{entry: {view: string, params: Object}, saved: boolean}} `saved`: an address from
 *   before, to be replaced by `toUrl(entry)`. One that leads nowhere is `not-found`, with what was `asked`.
 */
export function fromUrl({ pathname, search }) {
  const own = is(pathname.split('/').slice(0, 2).join('/'), ROOT) ? pathname : ROOT;
  const params = Object.fromEntries(new URLSearchParams(search || ''));
  const isRoot = is(own.replace(/\/$/, ''), ROOT);
  if (isRoot && params.view) {
    const entry = Object.hasOwn(SAVED, params.view) ? SAVED[params.view](params) : null;
    if (entry) return { entry, saved: true };
    return { entry: page('not-found', { asked: ROOT + savedParams(search) }), saved: false };
  }
  return { entry: readPath(own) ?? page('not-found', { asked: own }), saved: false };
}
