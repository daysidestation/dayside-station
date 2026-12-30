// browse/letterIndex.js
// A library's jump index: the first letters its titles are filed under, as
// the library itself reports them (`…/firstCharacter`), and the page that
// lists one letter (`…/firstCharacter/M`). A long library is reached by its
// letter in one step; its whole list still reads from the top.

const ALL = /^\/?(plex\/library\/sections\/\d+)\/all\/?$/;
const LETTER = /^\/?(plex\/library\/sections\/\d+)\/firstCharacter\/([^/]+)\/?$/;

/** The path that lists a library's letters, for the library's whole list; else null. */
export function letterIndexPathOf(path) {
  const match = ALL.exec(String(path ?? ''));
  return match ? `${match[1]}/firstCharacter` : null;
}

/** A page of one letter: `{ letter, indexPath, allPath }`; null for any other path. */
export function letterPageOf(path) {
  const match = LETTER.exec(String(path ?? ''));
  if (!match) return null;
  let letter = match[2];
  try { letter = decodeURIComponent(decodeURIComponent(match[2])); } catch { /* as written */ }
  return { letter, indexPath: `${match[1]}/firstCharacter`, allPath: `${match[1]}/all` };
}

/**
 * The path of one letter's page. The library's own id for a letter is its
 * encoded form (`plex:%23` for "#"), and a browse path goes into a request
 * address as written, so the letter is encoded once for the id and once more
 * for the address: sent bare, "#" is read as a fragment and the server lists
 * the index again.
 */
export function letterPathOf(indexPath, letter) {
  return `${indexPath}/${encodeURIComponent(encodeURIComponent(letter))}`;
}

/** The letters a library files its titles under, for as long as it has not said which of them it has. */
export const USUAL_LETTERS = ['#', ...'ABCDEFGHIJKLMNOPQRSTUVWXYZ'];

/** The letters of an index list, in its order. */
export function lettersOf(items) {
  if (!Array.isArray(items)) return [];
  const seen = new Set();
  return items.map((item) => String(item?.title ?? '').trim()).filter((letter) => {
    if (!letter || seen.has(letter)) return false;
    seen.add(letter);
    return true;
  });
}

/**
 * The letter a title is filed under: its first character once a leading
 * article is set aside, when the library has that letter; a title that starts
 * with a digit or a mark is under "#".
 */
export function letterOfTitle(title, letters) {
  const text = String(title ?? '').trim().replace(/^(the|an|a)\s+/i, '');
  const first = text.charAt(0).toUpperCase();
  if (first && letters.includes(first) && first !== '#') return first;
  if (/^[A-Z]$/.test(first)) return null;
  return letters.includes('#') ? '#' : null;
}

/**
 * Where each letter starts in a list that is in the library's order:
 * `Map<rowId, letter>` for the first row of each letter. A letter only ever
 * moves forward, so a title filed out of its spelling's place (its own sort
 * name) stays under the letter around it.
 */
export function letterStarts(rows, letters) {
  const starts = new Map();
  if (!Array.isArray(rows) || letters.length < 2) return starts;
  let at = -1;
  for (const row of rows) {
    const id = row?.id ?? row?.itemId;
    if (id == null) continue;
    const next = letters.indexOf(letterOfTitle(row.title, letters));
    if (next > at) { at = next; starts.set(String(id), letters[next]); }
  }
  return starts;
}

/** The letter each row sits under: `Map<rowId, letter>`. */
export function letterOfRows(rows, letters) {
  const starts = letterStarts(rows, letters);
  const under = new Map();
  let current = null;
  for (const row of rows ?? []) {
    const id = row?.id ?? row?.itemId;
    if (id == null) continue;
    current = starts.get(String(id)) ?? current;
    if (current) under.set(String(id), current);
  }
  return under;
}
