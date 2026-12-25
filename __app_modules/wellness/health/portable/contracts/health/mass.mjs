/**
 * Body mass for display.
 *
 * Health stores and computes mass in pounds. A household chooses the unit it
 * reads and types: these functions are the only place the two meet. Convert
 * at the screen, never in stored data or in the math.
 */
const KG_PER_LB = 0.45359237;

export const MASS_UNITS = Object.freeze({
  lb: Object.freeze({ label: 'lb', plural: 'lbs', perPound: 1 }),
  kg: Object.freeze({ label: 'kg', plural: 'kg', perPound: KG_PER_LB }),
});
export const DEFAULT_MASS_UNIT = 'lb';

/** The household's unit, or pounds when the setting is absent or unknown. */
export function massUnit(setting) {
  const key = String(setting ?? '').trim().toLowerCase();
  if (['kg', 'kgs', 'kilogram', 'kilograms', 'metric'].includes(key)) return 'kg';
  return DEFAULT_MASS_UNIT;
}

const finite = (value) => typeof value === 'number' && Number.isFinite(value);

/** Stored pounds as a number in the display unit; null stays null. */
export function fromPounds(pounds, unit = DEFAULT_MASS_UNIT) {
  return finite(pounds) ? pounds * MASS_UNITS[massUnit(unit)].perPound : null;
}

/** A number typed in the display unit, as pounds for storage; null stays null. */
export function toPounds(value, unit = DEFAULT_MASS_UNIT) {
  return finite(value) ? value / MASS_UNITS[massUnit(unit)].perPound : null;
}

/** "lb" or "kg"; with `plural`, "lbs" or "kg". */
export function massLabel(unit = DEFAULT_MASS_UNIT, { plural = false } = {}) {
  const entry = MASS_UNITS[massUnit(unit)];
  return plural ? entry.plural : entry.label;
}

/** Stored pounds as text in the display unit, e.g. "81.6"; `fallback` when there is no number. */
export function formatMass(pounds, unit = DEFAULT_MASS_UNIT, { digits = 1, fallback = '—' } = {}) {
  const value = fromPounds(pounds, unit);
  return value == null ? fallback : value.toFixed(digits);
}

// The mass fields of one stored weight-history row. Percentages and calories are not mass.
const WEIGHT_ROW_MASS_FIELDS = ['lbs', 'measurement', 'lbs_adjusted_average', 'lbs_adjusted_average_7day_trend',
  'lbs_adjusted_average_14day_trend', 'lbs_adjusted_average_1day_trend', 'water_weight', 'lean_lbs', 'fat_lbs'];

/**
 * The stored weight history ({ [date]: row }, pounds) with every mass in the
 * display unit. Field names stay as stored. For a screen that plots the rows
 * directly; pounds comes back as the same object.
 */
export function weightHistoryIn(history, unit = DEFAULT_MASS_UNIT) {
  if (massUnit(unit) === DEFAULT_MASS_UNIT || !history || typeof history !== 'object') return history;
  return Object.fromEntries(Object.entries(history).map(([date, row]) => [date, !row || typeof row !== 'object' ? row : {
    ...row,
    ...Object.fromEntries(WEIGHT_ROW_MASS_FIELDS.filter((field) => finite(row[field])).map((field) => [field, fromPounds(row[field], unit)])),
  }]));
}
