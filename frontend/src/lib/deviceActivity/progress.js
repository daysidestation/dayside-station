/**
 * Reading the one progress of an activity (device-snapshot.md, "One progress"). Every browser view of another device
 * says how far something is with these, whatever it is counted in.
 */
export function clock(seconds) {
  const whole = Math.max(0, Math.floor(seconds));
  const [h, m, s] = [Math.floor(whole / 3600), Math.floor(whole / 60) % 60, whole % 60];
  return `${h ? `${h}:${String(m).padStart(2, '0')}` : m}:${String(s).padStart(2, '0')}`;
}

/** Where it is now: as it was read at `readAt`, moved on by its own speed. Whole things wait for the next report. */
export function currentAt(progress, readAt, now) {
  const { current, total, unit, direction, advancing, rate } = progress;
  if (!Number.isFinite(current)) return null;
  const moved = advancing && unit === 'seconds' ? Math.max(0, now - readAt) / 1000 * rate : 0;
  if (direction === 'down') return Math.max(0, current - moved);
  return total === undefined ? current + moved : Math.min(current + moved, total);
}

const NAMES = { pages: 'page', items: null, rounds: 'round', tasks: 'task', rings: 'ring' };
const COUNTED = new Set(['tasks', 'rings']); // so many done, where the others say which one is showing
const plural = (noun, many) => (many ? `${noun}s` : noun);
const capital = word => word[0].toUpperCase() + word.slice(1);

/** In words: `1:42 of 4:10`, `Pages 4–5 of 52`, `Photo 3 of 40`, `2 of 5 tasks`. Null when nothing is counted. */
export function progressText(progress, at = progress?.current) {
  if (!progress || !Number.isFinite(at)) return null;
  const { unit, direction, total, to, noun } = progress;
  if (unit === 'seconds') {
    if (direction === 'down') return `${clock(at)} left`;
    return total === undefined ? clock(at) : `${clock(at)} of ${clock(total)}`;
  }
  const name = noun ?? NAMES[unit];
  const end = total === undefined ? '' : ` of ${total}`;
  if (COUNTED.has(unit)) return `${at}${end} ${plural(name, (total ?? at) !== 1)}`;
  const several = to > at;
  const span = several ? `${at}–${to}` : `${at}`;
  return `${name ? `${capital(plural(name, several))} ` : ''}${span}${end}`;
}
