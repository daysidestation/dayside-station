// intentOrder.js: search results in the order the server picked (the stream's
// `top` event): the leading rows first, as sent, then the rest under a heading
// per kind, the likeliest kind first. The server decides; this only draws it.
export const TOP_SECTION = 'Top results';
const APPS = 'Apps';

const groupOf = (item) => (item?.isApp ? APPS : item?.group ?? 'More');

/** Top rows, then the rest by group; the order inside a group is as given. */
export function orderByIntent(results, top) {
  if (!top?.items?.length) return results;
  const leading = new Set(top.items.map((item) => item.id));
  const rank = new Map([APPS, ...(top.groups ?? [])].map((title, index) => [title, index]));
  const rest = results
    .filter((item) => !leading.has(item?.id))
    .map((item, index) => ({ item, index, at: rank.get(groupOf(item)) ?? rank.size }))
    // A kind that arrived after the order was sent goes last, its rows together.
    .sort((a, b) => (a.at - b.at)
      || (a.at === rank.size ? groupOf(a.item).localeCompare(groupOf(b.item)) : 0)
      || (a.index - b.index))
    .map(({ item }) => item);
  return [...top.items, ...rest];
}

/**
 * The heading over each row (`section`). `lifted(id)`: rows this person picked for these
 * words before, which lead and count as top results.
 */
export function withSections(rows, top, lifted = () => false) {
  if (!top?.items?.length) return rows;
  const leading = new Set(top.items.map((item) => item.id));
  let inTop = true;
  return rows.map((item) => {
    if (inTop && !leading.has(item?.id) && !lifted(item?.id)) inTop = false;
    return { ...item, section: inTop ? TOP_SECTION : groupOf(item) };
  });
}

/** The heading to draw before `rows[index]`, or null when it is under the one above. */
export function headingBefore(rows, index) {
  const section = rows[index]?.section;
  return section && section !== rows[index - 1]?.section ? section : null;
}
