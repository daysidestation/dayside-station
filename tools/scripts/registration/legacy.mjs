// Preserve original positions while registrations move one owner at a time.
export function mergeRows(oldRows, newRows, key, order) {
  const rows = [...oldRows, ...newRows];
  const seen = new Set();
  for (const row of rows) {
    const id = key(row);
    if (seen.has(id)) throw new Error('Duplicate registration ' + id);
    seen.add(id);
  }
  return rows.sort((a, b) => order(a) - order(b) || (key(a) < key(b) ? -1 : 1));
}

// Browser search order differs from the portable screen list in two pairs.
export function mergeLaunches(legacy, launches, screenIds) {
  const browserOrder = {lesson: 11, 'party-games': 12, bank: 14, controllers: 15};
  return Object.fromEntries(mergeRows(Object.entries(legacy), Object.entries(launches),
    ([id]) => id, ([id]) => browserOrder[id] ?? screenIds.indexOf(id)));
}
