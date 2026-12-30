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
 * in-a-row → "17 in a row", percent-vs-last-week → "27% more than last week" / "34% less than last week",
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
    case 'percent-vs-last-week': {
      if (n === 0) return 'Same as last week';
      // Under one percent keeps its decimal: a small lead must not read as none.
      const size = Math.abs(n) < 1 ? Math.abs(n) : Math.round(Math.abs(n));
      return `${size.toLocaleString('en-US')}% ${n > 0 ? 'more' : 'less'} than last week`;
    }
    default: return Math.round(n).toLocaleString('en-US');
  }
}
