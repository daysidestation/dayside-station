// The importer also stores single-element sentinel arrays for missing streams.
export function workoutPulse(stream) {
  if (!Array.isArray(stream) || stream.length < 2) return null;
  let count = 0, mean = 0, sumSquares = 0, low = Infinity, high = -Infinity;
  for (const bpm of stream) {
    if (!Number.isFinite(bpm) || bpm <= 0) continue;
    low = Math.min(low, bpm);
    high = Math.max(high, bpm);
    const delta = bpm - mean;
    mean += delta / ++count;
    sumSquares += delta * (bpm - mean);
  }
  return count > 1 ? { low, high, mean: +mean.toFixed(2), sd: +Math.sqrt(sumSquares / count).toFixed(2) } : null;
}
