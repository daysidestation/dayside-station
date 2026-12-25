import { extraNutrients } from '../health/nutrients.mjs';

/** Complete transport/persistence shape. Absence of settled means legacy. */
export function serializeFoodItem(item) {
  const fields = ['id', 'uuid', 'label', 'icon', 'grams', 'unit', 'amount', 'color',
    'calories', 'protein', 'carbs', 'fat', 'fiber', 'sugar', 'sodium', 'cholesterol',
    'kind', 'parentId', 'photoRef', 'settledBy', 'settledAt', 'microsSource',
    'foodId', 'nutrientProvenance', 'originalQuantity', 'manualFields', 'cleanupFields', 'review', 'captureEvidence', 'cleanupEvidence'];
  // Nutrients outside the core eight are written only when the food states some.
  const extras = extraNutrients(item.extraNutrients ?? item.nutrients);
  return {
    ...Object.fromEntries(fields.map(key => [key, item[key]])),
    ...(Object.keys(extras).length ? { nutrients: extras } : {}),
    ...(item.settled !== undefined ? { settled: item.settled } : {}),
  };
}
