/**
 * A passage as measure indices in the whole score, counted from 0, both included. `rangeIndices` already is; `measures`
 * are printed bar numbers counted from 1. Null means the whole score.
 */
export function passageRange({ measures = null, rangeIndices = null } = {}) {
  if (rangeIndices && Number.isInteger(rangeIndices.start) && Number.isInteger(rangeIndices.end)
    && rangeIndices.start >= 0 && rangeIndices.end >= rangeIndices.start) return rangeIndices;
  if (!Array.isArray(measures) || measures.length !== 2) return null;
  const [start, end] = measures;
  if (!Number.isInteger(start) || !Number.isInteger(end) || start < 1 || end < start) return null;
  return { start: start - 1, end: end - 1 };
}
