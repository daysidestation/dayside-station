export function summarizeSignal(frames, peak, active, running) {
  if (!running || frames < 10) return 'unknown';
  return peak < 0.01 || active < 2 ? 'quiet' : 'present';
}
