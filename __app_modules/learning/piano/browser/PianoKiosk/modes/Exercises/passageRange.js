import { fileBar } from './barIndices.js';

/**
 * A passage as bar indices in the FILE, counted from 0, both included. `rangeIndices` counts the plan's bars, which skip
 * a bar of rests, and is read through `barIndices` (barIndices.js); `measures` are printed bar numbers counted from 1.
 * Null means the whole score.
 */
export function passageRange({ measures = null, rangeIndices = null, barIndices = null } = {}) {
  if (rangeIndices && Number.isInteger(rangeIndices.start) && Number.isInteger(rangeIndices.end)
    && rangeIndices.start >= 0 && rangeIndices.end >= rangeIndices.start) {
    return barIndices ? { start: fileBar(barIndices, rangeIndices.start), end: fileBar(barIndices, rangeIndices.end) } : rangeIndices;
  }
  if (!Array.isArray(measures) || measures.length !== 2) return null;
  const [start, end] = measures;
  if (!Number.isInteger(start) || !Number.isInteger(end) || start < 1 || end < start) return null;
  return { start: start - 1, end: end - 1 };
}
