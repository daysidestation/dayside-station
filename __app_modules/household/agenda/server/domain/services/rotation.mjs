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

/**
 * The `played` map a date closing with `outcome` keeps, from what it resolved
 * to (`OccurrenceResolver`) and the cursors it continued from (owner ruling,
 * H9, O5, O13): only a held date counts, and in it only the series items that
 * were on (not hidden, not off) and had a value. One-off items never count,
 * so an extra meeting from nothing moves nothing, and one from the series
 * moves what it played. The cursor follows the value, except that a `once`
 * value leaves it where it was, and a `repeat` item's cursor only moves when
 * a value is carried (its own value is not a position).
 */
export function playedAtClose({ resolved, previous = {}, outcome }) {
  if (outcome !== 'held') return {};
  const played = {};
  for (const item of resolved.items) {
    if (item.scope !== 'series' || item.state !== 'on' || item.value === undefined || item.value === null) continue;
    const before = previous[item.itemId]?.cursor ?? null;
    let cursor = item.value;
    if (item.source === 'once') cursor = before;
    else if (item.source === 'rule' && item.ruleKind === 'repeat') cursor = before;
    played[item.itemId] = { value: item.value, cursor };
  }
  return played;
}
