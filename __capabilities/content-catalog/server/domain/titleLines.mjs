/**
 * The lines of a saved query that answer with titles to look at, not items to
 * play (QueryTitlesService reads them; QueryAdapter plays the other types).
 *
 *   { type: titles, ids: [...] }                     these, in this order
 *   { type: list, id }                               everything a container holds
 *   { type: newest, ids: [...] }                     the last title of each container
 *   { type: films, library, ratings?, notPlayedFor? | newest? }  films of one library: last played
 *                                                    more than some days ago, or the last few added
 *
 * @module content-catalog/domain/titleLines
 */
export const TITLE_LINE_TYPES = Object.freeze(['titles', 'list', 'newest', 'films']);

/** The type of a query's line; a one-line query file calls it `source` once read. */
export const lineTypeOf = (line) => line?.type ?? line?.source ?? null;

const WORDS = {
  titles: () => 'Chosen titles',
  list: () => 'Everything in the chosen lists',
  newest: () => 'The newest of each chosen series',
  films: ({ newest, notPlayedFor }) => (newest ? 'The newest films'
    : notPlayedFor ? `Films last played more than ${notPlayedFor} days ago` : 'All films of a library'),
};

/** What fills a query, each way once. No list, rating or number of titles is told: a content limit may hide them. */
export function linesInWords(lines) {
  return [...new Set((lines ?? []).map((line) => WORDS[lineTypeOf(line)]?.(line)).filter(Boolean))];
}

/** Whether a query has only title lines, so there is nothing in it to play. */
export function holdsOnlyTitleLines(query) {
  const lines = Array.isArray(query?.items) ? query.items : [];
  return lines.length > 0 && lines.every((line) => TITLE_LINE_TYPES.includes(lineTypeOf(line)));
}

const ID = /^[a-z][\w-]*:\S.*$/i;
const text = (value) => typeof value === 'string' && value.trim() !== '' && value.length <= 300;
const listOf = (is) => (value) => Array.isArray(value) && value.length > 0 && value.length <= 500 && value.every(is);
const id = (value) => text(value) && ID.test(value);
const whole = (value) => Number.isInteger(value) && value > 0;
/** Type → what each of its words must be. */
const LINE_WORDS = {
  titles: { ids: listOf(id) },
  list: { id },
  newest: { ids: listOf(id) },
  films: { library: (value) => whole(value) || text(value), ratings: listOf(text), newest: whole, notPlayedFor: whole },
};
const OPTIONAL = ['ratings', 'newest', 'notPlayedFor'];

/** What is wrong with a title line somebody wants to save, in words; null when nothing is. */
export function titleLineProblem(line) {
  const words = typeof line?.type === 'string' && Object.hasOwn(LINE_WORDS, line.type) ? LINE_WORDS[line.type] : null;
  if (!words) return `type: one of ${TITLE_LINE_TYPES.join(', ')}`;
  for (const key of Object.keys(line)) if (key !== 'type' && !Object.hasOwn(words, key)) return `${key}: not a word of a "${line.type}" line`;
  for (const [key, good] of Object.entries(words)) {
    if (line[key] === undefined && OPTIONAL.includes(key)) continue;
    if (!good(line[key])) return `${key}: cannot be used`;
  }
  return line.newest && line.notPlayedFor ? 'newest and notPlayedFor: only one of them' : null;
}
