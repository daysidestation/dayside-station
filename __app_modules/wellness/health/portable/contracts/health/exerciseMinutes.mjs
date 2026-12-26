// Preserve missing durations as gaps. A rest day alone adds up to zero.
export function exerciseMinutes(sessions) {
  let total = 0;
  for (const session of sessions) {
    const minutes = Number(session?.minutes ?? session?.duration_min);
    if (!Number.isFinite(minutes) || minutes <= 0) return null;
    total += minutes;
  }
  return Math.round(total);
}
