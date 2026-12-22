// Both positions must belong to one range. A seek across a gap can stall again.
export function nudgeTarget(t, ranges) {
  if (!Number.isFinite(t)) return null;
  const target = t - 0.001;
  if (target < 0 || target >= t) return null;
  for (let i = 0; i < ranges?.length; i++) {
    if (ranges.start(i) <= target && t <= ranges.end(i)) return target;
  }
  return null;
}
