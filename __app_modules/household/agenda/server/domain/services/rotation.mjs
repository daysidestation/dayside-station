/**
 * The rotation cursor rules (target model; H9, O5, O13). A held record keeps,
 * per item, the value it played and the cursor its rule continues from:
 *
 *   - an item that played moves its cursor to the value it played;
 *   - a `once` value shows but leaves the cursor where it was;
 *   - an item that played nothing leaves no entry.
 *
 * Only held dates count: a lapsed or skipped date moves no cursor, and a lapsed
 * date corrected to held counts from then on. Pure.
 */

/**
 * The `played` map of a date being held, from its items `[{itemId, value, once}]`
 * and the latest held `played` before it.
 */
export function playedOf(items, previous = {}) {
  const played = {};
  for (const { itemId, value, once = false } of items) {
    if (value === undefined || value === null) continue;
    const cursor = once ? (previous[itemId]?.cursor ?? null) : value;
    played[itemId] = { value, cursor };
  }
  return played;
}

/** Held occurrences, oldest first by the date they met on. */
function heldInOrder(occurrences) {
  return occurrences
    .filter((occurrence) => occurrence.status === 'held' && occurrence.held)
    .sort((a, b) => a.effectiveDate.compare(b.effectiveDate) || a.id.toString().localeCompare(b.id.toString()));
}

/** Per item, the `{value, cursor}` of the latest held date where it played. */
export function latestPlayed(occurrences) {
  const latest = {};
  for (const occurrence of heldInOrder(occurrences)) {
    Object.assign(latest, occurrence.held.played);
  }
  return latest;
}

/** Per item, the value it played at the latest held date where it played. */
export function heldValues(occurrences) {
  return Object.fromEntries(Object.entries(latestPlayed(occurrences)).map(([itemId, entry]) => [itemId, entry.value]));
}
