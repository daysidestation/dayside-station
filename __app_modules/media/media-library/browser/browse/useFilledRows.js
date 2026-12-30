// The order of a section whose answer came in two parts. Rows that were still
// asked for take the places kept for them, after the rows already drawn: no row
// a reader has seen moves to make room for one that came late. What the reader
// has just played themselves is the exception: it leads as soon as the list says so.
import { useEffect, useRef } from 'react';

const idOf = (row) => row?.contentId ?? row?.id;

/**
 * `rows` in the order to draw them.
 * @param {Object[]} rows - the section's rows as the server ranked them
 * @param {number} waiting - how many more places are kept for rows still asked for
 * @param {(row: Object) => boolean} [mine] - whether the reader's own play is the row's last one
 */
export function useFilledRows(rows, waiting, mine = () => false) {
  const last = useRef({ ids: null, waiting: false, played: new Map() });
  const { ids, waiting: wasWaiting, played } = last.current;
  // Kept while places are filled, and afterwards for as long as no other row comes.
  const keep = ids !== null && (wasWaiting || rows.every((row) => ids.includes(idOf(row))));
  // Played again since it was last drawn, by the reader: to the front.
  const again = (row) => played.has(idOf(row)) && row.lastPlayed && played.get(idOf(row)) !== row.lastPlayed && mine(row);
  const place = (row) => { if (again(row)) return -1; const at = ids.indexOf(idOf(row)); return at < 0 ? ids.length : at; };
  const drawn = keep ? [...rows].sort((a, b) => place(a) - place(b)) : rows;
  useEffect(() => {
    last.current = {
      ids: keep || waiting > 0 ? drawn.map(idOf) : null,
      waiting: waiting > 0,
      played: new Map(rows.map((row) => [idOf(row), row.lastPlayed])),
    };
  });
  return drawn;
}

export default useFilledRows;
