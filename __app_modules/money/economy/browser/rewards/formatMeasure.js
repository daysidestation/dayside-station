const plural = (n, one, many = `${one}s`) => `${n.toLocaleString('en-US')} ${n === 1 ? one : many}`;

/** A race time in seconds as a clock reads it: 314 → "5:14", 3725 → "1:02:05". */
export function clockTime(seconds) {
  const total = Math.round(Number(seconds));
  if (!Number.isFinite(total) || total < 0) return null;
  const h = Math.floor(total / 3600);
  const m = Math.floor((total % 3600) / 60);
  const s = String(total % 60).padStart(2, '0');
  return h ? `${h}:${String(m).padStart(2, '0')}:${s}` : `${m}:${s}`;
}

/**
 * A contest value in words, by its unit (rewards.mjs `contestEntry`):
 * seconds → "5:14", metres → "2,340 m", rings → "1,260 rings",
 * in-a-row → "17 in a row", rings-vs-usual → "36 more rings than usual" / "120 fewer than usual",
 * anything else → a whole number with separators.
 */
export function formatMeasure(value, unit) {
  const n = value == null || value === '' ? NaN : Number(value);
  if (!Number.isFinite(n)) return null;
  switch (unit) {
    case 'seconds': return clockTime(n);
    case 'metres': return `${Math.round(n).toLocaleString('en-US')} m`;
    case 'in-a-row': return `${Math.round(n).toLocaleString('en-US')} in a row`;
    case 'rings': return plural(Math.round(n), 'ring');
    case 'rings-vs-usual': {
      const r = Math.round(n);
      if (r > 0) return `${plural(r, 'ring')} more than usual`;
      if (r < 0) return `${plural(-r, 'ring')} fewer than usual`;
      return 'same as usual';
    }
    default: return Math.round(n).toLocaleString('en-US');
  }
}
