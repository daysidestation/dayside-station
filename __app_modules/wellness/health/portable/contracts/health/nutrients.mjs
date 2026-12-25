/**
 * The one list of nutrients Dayside knows by name.
 *
 * A food's nutrients are an open map of key to number. A key that is missing
 * (or null) means nobody stated that nutrient: unknown, never zero. A stated
 * zero is data and is kept.
 *
 * The first eight are the core: every stored food row has a field for each,
 * and the budget and day views read them by name. Calories, protein, carbs and
 * fat are required for an accepted food. Any other nutrient lives in the
 * row's `nutrients` map. The extras listed here have a unit and a label; a
 * key that is not listed is still kept, as long as it is a plain name and its
 * value is a number.
 */
export const NUTRIENTS = Object.freeze([
  { key: 'calories', unit: 'kcal', label: 'Calories', group: 'energy' },
  { key: 'protein', unit: 'g', label: 'Protein', group: 'macro' },
  { key: 'carbs', unit: 'g', label: 'Carbs', group: 'macro' },
  { key: 'fat', unit: 'g', label: 'Fat', group: 'macro' },
  { key: 'fiber', unit: 'g', label: 'Fiber', group: 'micro' },
  { key: 'sugar', unit: 'g', label: 'Sugar', group: 'micro' },
  { key: 'sodium', unit: 'mg', label: 'Sodium', group: 'micro' },
  { key: 'cholesterol', unit: 'mg', label: 'Cholesterol', group: 'micro' },
  { key: 'saturatedFat', unit: 'g', label: 'Saturated fat', group: 'extra' },
  { key: 'transFat', unit: 'g', label: 'Trans fat', group: 'extra' },
  { key: 'addedSugar', unit: 'g', label: 'Added sugar', group: 'extra' },
  { key: 'potassium', unit: 'mg', label: 'Potassium', group: 'extra' },
  { key: 'calcium', unit: 'mg', label: 'Calcium', group: 'extra' },
  { key: 'iron', unit: 'mg', label: 'Iron', group: 'extra' },
  { key: 'magnesium', unit: 'mg', label: 'Magnesium', group: 'extra' },
  { key: 'vitaminA', unit: 'mcg', label: 'Vitamin A', group: 'extra' },
  { key: 'vitaminC', unit: 'mg', label: 'Vitamin C', group: 'extra' },
  { key: 'vitaminD', unit: 'mcg', label: 'Vitamin D', group: 'extra' },
  { key: 'caffeine', unit: 'mg', label: 'Caffeine', group: 'extra' },
  { key: 'alcohol', unit: 'g', label: 'Alcohol', group: 'extra' },
].map(Object.freeze));

const keysOf = (...groups) => Object.freeze(NUTRIENTS.filter(({ group }) => groups.includes(group)).map(({ key }) => key));

export const MACRO_KEYS = keysOf('macro');
/** Fiber, sugar, sodium and cholesterol: the core nutrients a food may leave unstated. */
export const MICRO_KEYS = keysOf('micro');
/** The eight core nutrients, each a field of its own on a food row. */
export const NUTRIENT_KEYS = keysOf('energy', 'macro', 'micro');
export const REQUIRED_NUTRIENT_KEYS = keysOf('energy', 'macro');

const known = (value) => typeof value === 'number' && Number.isFinite(value) && value >= 0;
const PLAIN_KEY = /^[a-z][A-Za-z0-9]{0,39}$/;

/** The nutrients outside the core eight that a map states, as a new plain object. */
export function extraNutrients(map) {
  if (!map || typeof map !== 'object' || Array.isArray(map)) return {};
  return Object.fromEntries(Object.entries(map)
    .filter(([key, value]) => PLAIN_KEY.test(key) && !NUTRIENT_KEYS.includes(key) && known(value)));
}

/** Every nutrient a food row states: its core fields that hold a number, and its extras. */
export function statedNutrients(row) {
  if (!row || typeof row !== 'object') return {};
  const core = Object.fromEntries(NUTRIENT_KEYS.filter((key) => known(row[key])).map((key) => [key, row[key]]));
  return { ...core, ...extraNutrients(row.nutrients) };
}

/**
 * Reading rows written before unknown had its own value. They stored 0 for a
 * nutrient nobody stated. A stored 0 is kept only when something says it was
 * stated: provenance for that nutrient, a source for the row's micros, or the
 * person's own edit. Otherwise it is read as unknown (null). A group row is a
 * dish header whose zeros are its design, so it is left alone.
 */
export function readStoredMicros(row) {
  if (!row || typeof row !== 'object' || row.kind === 'group') return row;
  const edited = new Set([...(row.manualFields ?? []), ...(row.cleanupFields ?? [])]);
  let changed = null;
  for (const key of MICRO_KEYS) {
    if (row[key] !== 0) continue;
    if (row.microsSource || row.nutrientProvenance?.[key] || edited.has(key)) continue;
    (changed ??= { ...row })[key] = null;
  }
  return changed ?? row;
}
