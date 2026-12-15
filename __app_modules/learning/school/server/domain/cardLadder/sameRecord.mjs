/**
 * Deep value equality for stored word records (plain data from the day and
 * status files: objects, arrays, primitives, the odd Date). The domain stays
 * free of Node built-ins, so this stands in for node:util's isDeepStrictEqual
 * over the shapes the card ladder actually stores: same keys (order ignored),
 * same values, arrays element by element, Object.is for primitives.
 *
 * PLAIN YAML RECORDS ONLY. It compares own enumerable string keys, so symbol
 * keys are ignored, and a Map or Set compares as an empty object (two Maps with
 * different entries read as equal). Stored records never hold either; a caller
 * that needs them wants a real deep-equality library, not this.
 */
export function sameRecord(a, b) {
  if (Object.is(a, b)) return true;
  if (typeof a !== 'object' || typeof b !== 'object' || a === null || b === null) return false;
  if (Object.getPrototypeOf(a) !== Object.getPrototypeOf(b)) return false;
  if (a instanceof Date) return Object.is(a.getTime(), b.getTime());
  if (Array.isArray(a)) {
    if (a.length !== b.length) return false;
    return a.every((value, i) => sameRecord(value, b[i]));
  }
  const keys = Object.keys(a);
  if (keys.length !== Object.keys(b).length) return false;
  return keys.every((key) => Object.prototype.hasOwnProperty.call(b, key) && sameRecord(a[key], b[key]));
}
