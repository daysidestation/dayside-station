// browse/arrangeDates.js
// The dates something is on display, as Arrange shows and sends them: `MM-DD`, or a feast
// the server knows, with days added or taken off (`thanksgiving+1`). Pure.
export const MONTHS = Object.freeze(['January', 'February', 'March', 'April', 'May', 'June', 'July', 'August', 'September', 'October', 'November', 'December']);
// Every year has them, so no 29 February.
export const DAYS_IN = Object.freeze([31, 28, 31, 30, 31, 30, 31, 31, 30, 31, 30, 31]);
export const FEASTS = Object.freeze([['thanksgiving', 'Thanksgiving'], ['christmas', 'Christmas'], ['epiphany', 'Epiphany']]);

const two = (n) => String(n).padStart(2, '0');
export const asAnchor = (month, day) => `${two(month)}-${two(Math.min(day, DAYS_IN[month - 1]))}`;

/** `{month, day, feast}`; `feast` null for a plain date. */
export function partsOf(anchor) {
  const plain = /^(\d{2})-(\d{2})$/.exec(anchor ?? '');
  return plain ? { month: Number(plain[1]), day: Number(plain[2]), feast: null } : { month: 1, day: 1, feast: String(anchor) };
}

/** From a day for a month: somewhere to start. */
export function someDays(today) {
  const { month, day } = partsOf(today.slice(5));
  return { from: asAnchor(month, day), to: asAnchor(month === 12 ? 1 : month + 1, day) };
}

/** `2026-06-01` as "1 June". */
export const dayWords = (date) => `${Number(date.slice(8))} ${MONTHS[Number(date.slice(5, 7)) - 1]}`;

/** When a tab or display is up, in a word or two; null when it always is. */
export function whenWords({ hidden, now, until, from }) {
  if (hidden) return 'Hidden';
  if (!now) return from ? `Back ${dayWords(from)}` : null;
  return until ? `Until ${dayWords(until)}` : null;
}
