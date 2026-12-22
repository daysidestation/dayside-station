export function memoDuration(startedAt, endedAt) {
  if (!Number.isFinite(startedAt) || !Number.isFinite(endedAt)) return null;
  const elapsedMs = endedAt - startedAt;
  if (elapsedMs <= 0 || elapsedMs > 300000) return null;
  return Math.max(1, Math.round(elapsedMs / 1000));
}
