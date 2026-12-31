// catalog/overview.js
// Everything the house has, by kind: the shelves of `GET /api/v1/library`
// (__docs/reference/media/library.md), read once and kept like the counts were
// (browse/shelfSummaries.js).

export const OVERVIEW_URL = 'api/v1/library';

/** The overview as the app keeps it: names, counts and where each shelf leads. No pictures. */
export function overviewOf(response) {
  const groups = (Array.isArray(response?.groups) ? response.groups : []).map(({ title, shelves }) => ({
    title,
    shelves: (Array.isArray(shelves) ? shelves : []).filter((shelf) => shelf?.key && shelf.title)
      .map(({ key, title: name, kind = null, count = null, opens = null, from = [] }) => ({ key, title: name, kind, count, opens, from })),
  }));
  return { groups: groups.filter(({ shelves }) => shelves.length > 0) };
}

export const shelvesOf = (overview) => (overview?.groups ?? []).flatMap(({ shelves }) => shelves);

export const shelfByKey = (overview, key) => shelvesOf(overview).find((shelf) => shelf.key === key) ?? null;

/** The shelf made of one library section and nothing else; null when there is none, or more than one. */
export function shelfOfSection(overview, section) {
  const made = shelvesOf(overview).filter(({ from }) => from.length === 1 && from[0] === `plex:${section}`);
  return made.length === 1 ? made[0] : null;
}

/** The one shelf that holds everything the shelves take from a source, from more than one of its folders ("All Games" for its consoles); else null. */
export function shelfOfSource(overview, source) {
  const shelves = shelvesOf(overview);
  const own = (id) => id.startsWith(`${source}:`);
  const ids = shelves.flatMap(({ from }) => from.filter(own));
  return shelves.find(({ from }) => from.length > 1 && from.every(own) && ids.every((id) => from.includes(id))) ?? null;
}

const SECTION = /^plex:(\d+)$/;

/** Whether a shelf is likely to have panels: only library sections do. */
export const mayHavePanels = (shelf) => !shelf || shelf.from.some((id) => SECTION.test(id));

/** The browse path that lists the one library section a shelf is made of, else null. */
export function sectionPathOf(shelf) {
  const section = shelf?.from?.length === 1 ? SECTION.exec(shelf.from[0])?.[1] : null;
  return section ? `plex/library/sections/${section}/all` : null;
}

// The household's own lists are chosen from, not played through.
const NOT_PLAYED = /^(?:[^:]+:|plex:playlists|komga:.*)$/;

/** What Play on a shelf plays: the one source it is made of. Null for several, for lists, and for something to read. */
export function playIdOf(shelf) {
  const section = sectionPathOf(shelf);
  if (section) return section.replace('/', ':');
  const [id] = shelf?.from?.length === 1 ? shelf.from : [];
  if (!id || NOT_PLAYED.test(id)) return null;
  return id.replace(/^plex:item:/, 'plex:');
}
