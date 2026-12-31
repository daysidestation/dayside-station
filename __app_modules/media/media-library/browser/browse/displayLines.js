// browse/displayLines.js
// What fills a display, line by line, in words. Pure.
import { isContainer } from '../../../../../__capabilities/content-catalog/browser/combobox-state.mjs';
import { displayTitle } from '../search/resultPresentation.js';
import { kindLabel } from '../../../../../__capabilities/content-catalog/browser/kind-labels.mjs';

export const howMany = (total) => `${total} title${total === 1 ? '' : 's'}`;
const andList = (words) => (words.length > 1 ? `${words.slice(0, -1).join(', ')} and ${words.at(-1)}` : words.join(''));

const YEAR = 365;
const spanOf = (days) => (days % YEAR ? `${days} day${days === 1 ? '' : 's'}` : days === YEAR ? 'a year' : `${days / YEAR} years`);
const ruleOf = ({ newest, notPlayedFor, ratings }) => [newest ? `newest ${newest}` : notPlayedFor ? `not seen for ${spanOf(notPlayedFor)}` : 'all', ratings?.length ? andList(ratings) : null].filter(Boolean).join(', ');

const GONE = 'A list no longer in the library';
const nameOf = ({ title }) => title ?? GONE;

/** What a line is called, and its kind where the name does not say it. */
function named({ line, lists }) {
  if (line.type === 'titles') return ['Chosen titles'];
  if (line.type === 'films') return [`Films by rule: ${ruleOf(line)}`];
  if (line.type === 'newest') return [`Newest of ${lists.map(nameOf).join(', ')}`];
  if (line.type !== 'list') return ['A line this page cannot show'];
  if (lists.length === 1 && lists[0].type === 'menu' && lists[0].title) return [`The TV’s ${lists[0].title} menu`];
  const [first] = lists;
  return [lists.map(nameOf).join(', ') || GONE, first?.title ? kindLabel({ type: first.type }) ?? 'List' : null];
}

/** @returns {{name: string, facts: string}} of a line of a display's settings; `count` null: it could not be read */
export function lineWords({ line, lists, count }) {
  const [name, kind = null] = named({ line, lists });
  return { name, facts: [kind, count === null ? null : count ? howMany(count) : 'Nothing found'].filter(Boolean).join(' · ') };
}

// ---- What can be added ----
const RUNS = new Set(['show', 'series', 'season']);
const WORKS = new Set([...RUNS, 'album', 'artist', 'author', 'book', 'audiobook']);
const typeOf = (item) => item.metadata?.type ?? item.type ?? null;
/** Whether something has a cover of its own to stand on a shelf: not a list of others, a menu or a library. */
export const canFaceOut = (item) => typeof item?.id === 'string' && item.id.includes(':') && (!isContainer(item) || WORKS.has(typeOf(item)));

/** A row of the search, the catalog or an item's page as a title on display. */
export const titleOf = (item) => ({
  id: item.id, title: displayTitle(item), type: typeOf(item),
  parentTitle: item.metadata?.parentTitle ?? item.parentTitle ?? null, art: item.art ?? { url: null, shape: null },
});

/** The ways to fill a display from something that holds others: `{key, name, line}`. */
export function linesOf(item) {
  const { id } = item;
  const type = typeOf(item);
  return [
    { key: 'all', name: 'Everything in it', line: { type: 'list', id } },
    ...(RUNS.has(type) ? [{ key: 'newest', name: 'Only the newest', line: { type: 'newest', ids: [id] } }] : []),
    // It has a cover of its own, so it can stand on the shelf itself.
    ...(WORKS.has(type) ? [{ key: 'itself', name: 'The whole as one title', line: { type: 'titles', ids: [id] } }] : []),
  ];
}

/** Which films a rule can choose. */
export const FILM_CHOICES = [
  ...[12, 24, 48].map((newest) => ({ key: `newest ${newest}`, name: `The newest ${newest}`, rule: { newest } })),
  ...[1, 2, 5].map((years) => ({ key: `unseen ${years}`, name: `Not seen for ${spanOf(years * YEAR)}`, rule: { notPlayedFor: years * YEAR } })),
  { key: 'all', name: 'All', rule: {} },
];
/** The line of a rule, its words in the order the server gives them. */
export const filmsLine = ({ library, which, ratings }) => ({ type: 'films', library, ...(ratings.length && { ratings }), ...FILM_CHOICES.find(({ key }) => key === which).rule });
