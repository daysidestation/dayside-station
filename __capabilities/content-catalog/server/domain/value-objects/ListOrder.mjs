/**
 * The order a list's items are shown in, chosen by the person (`?sort=`) or by
 * the list's own kind: a collection reads by year unless another order is asked.
 * Pure and source-blind: it orders the items any source gives, by the facts
 * every source's items carry (`metadata.year`, `metadata.addedAt`,
 * `metadata.rating`, the title).
 */

/** Every order a list can be asked for, in the order a picker offers them. */
export const LIST_ORDERS = Object.freeze(['year', 'newest', 'title', 'added', 'rating']);

/** What each order is called where a person chooses it. */
export const LIST_ORDER_LABELS = Object.freeze({
  year: 'Year',
  newest: 'Newest first',
  title: 'Title',
  added: 'Recently added',
  rating: 'Rating',
});

/**
 * An asked order, or null when none (or an unknown one) is asked.
 * @param {*} raw - the `sort` query value
 * @returns {string|null}
 */
export function parseListOrder(raw) {
  const word = typeof raw === 'string' ? raw.trim().toLowerCase() : '';
  return LIST_ORDERS.includes(word) ? word : null;
}

/**
 * The order a list is shown in: the asked one, else the list's own (a
 * collection by year), else none (the source's own order stands).
 * @param {string|null} asked - parseListOrder's answer
 * @param {{type?: string}|null} info - the container's info
 * @returns {string|null}
 */
export function listOrderFor(asked, info) {
  if (asked) return asked;
  return info?.type === 'collection' ? 'year' : null;
}

const LEADING_ARTICLE = /^(the|a|an)\s+/i;

function yearOf(item) {
  const y = Number(item?.metadata?.year ?? item?.year);
  return Number.isFinite(y) && y > 0 ? y : null;
}

function addedOf(item) {
  const t = Date.parse(item?.metadata?.addedAt ?? item?.addedAt ?? '');
  return Number.isFinite(t) ? t : null;
}

function ratingOf(item) {
  const r = Number(item?.metadata?.rating ?? item?.rating);
  return Number.isFinite(r) && item?.metadata?.rating != null ? r : null;
}

function titleKey(item) {
  return String(item?.title ?? item?.label ?? '').replace(LEADING_ARTICLE, '').toLocaleLowerCase();
}

/** Ascending by `value`, the missing last whatever the direction; ties by title. */
function by(value, descending) {
  return (a, b) => {
    const x = value(a), y = value(b);
    if (x == null || y == null) {
      if (x != null) return -1;
      if (y != null) return 1;
    } else if (x !== y) {
      return descending ? y - x : x - y;
    }
    return titleKey(a).localeCompare(titleKey(b));
  };
}

const COMPARE = {
  year: by(yearOf, false),
  newest: by(yearOf, true),
  added: by(addedOf, true),
  rating: by(ratingOf, true),
  title: (a, b) => titleKey(a).localeCompare(titleKey(b)),
};

/**
 * The items in `order` (a new array); as given for no order or an unknown one.
 * @param {Object[]} items
 * @param {string|null} order
 * @returns {Object[]}
 */
export function orderItems(items, order) {
  const compare = COMPARE[order];
  if (!compare || !Array.isArray(items)) return items;
  return [...items].sort(compare);
}
