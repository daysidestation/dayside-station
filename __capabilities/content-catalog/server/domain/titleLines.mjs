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

/** Whether a query has only title lines, so there is nothing in it to play. */
export function holdsOnlyTitleLines(query) {
  const lines = Array.isArray(query?.items) ? query.items : [];
  return lines.length > 0 && lines.every((line) => TITLE_LINE_TYPES.includes(lineTypeOf(line)));
}
