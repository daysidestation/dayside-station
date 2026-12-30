// The order of a section whose answer came in two parts. Rows that were still
// asked for take the places kept for them, after the rows already drawn: no row
// a reader has seen moves to make room for one that came late.
import { useEffect, useRef } from 'react';

const idOf = (row) => row?.contentId ?? row?.id;

/**
 * `rows` in the order to draw them.
 * @param {Object[]} rows - the section's rows as the server ranked them
 * @param {number} waiting - how many more places are kept for rows still asked for
 */
export function useFilledRows(rows, waiting) {
  const last = useRef({ ids: null, waiting: false });
  const { ids, waiting: wasWaiting } = last.current;
  // Kept while places are filled, and afterwards for as long as no other row comes.
  const keep = ids !== null && (wasWaiting || rows.every((row) => ids.includes(idOf(row))));
  const place = (row) => { const at = ids.indexOf(idOf(row)); return at < 0 ? ids.length : at; };
  const drawn = keep ? [...rows].sort((a, b) => place(a) - place(b)) : rows;
  useEffect(() => {
    last.current = { ids: keep || waiting > 0 ? drawn.map(idOf) : null, waiting: waiting > 0 };
  });
  return drawn;
}

export default useFilledRows;
