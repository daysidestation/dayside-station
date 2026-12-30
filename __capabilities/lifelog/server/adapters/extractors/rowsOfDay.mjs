const indexes = new WeakMap(); // a source's loaded rows -> Map(day -> rows)

/**
 * The rows of one day. The day of every row is worked out once per loaded
 * file: a range asks for its days one by one, and going through a whole music
 * history for each of them held up the server for seconds.
 * @param {Array} rows - as loaded; not changed afterwards
 * @param {string} date - 'YYYY-MM-DD'
 * @param {(row: object) => string|null|undefined} dayOf
 */
export function rowsOfDay(rows, date, dayOf) {
  let days = indexes.get(rows);
  if (!days) {
    days = new Map();
    for (const row of rows) {
      const day = dayOf(row);
      if (!day) continue;
      if (days.has(day)) days.get(day).push(row);
      else days.set(day, [row]);
    }
    indexes.set(rows, days);
  }
  return days.get(date) ?? [];
}
