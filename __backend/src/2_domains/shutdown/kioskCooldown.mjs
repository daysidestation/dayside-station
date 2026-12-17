/** Pure cooldown rule for friction lockouts. `now` and `timezone` are parameters. */
const MINUTE = 60000;
const FIRST_MS = 10 * MINUTE;
const SECOND_MS = 30 * MINUTE;

/** The Nth lockout of a local day (1-based) from which the kiosk is held to midnight. */
export const HOLD_FROM_COUNT = 3;
export const isHold = (countToday) => Number(countToday) >= HOLD_FROM_COUNT;

function fmt(timezone) {
  return new Intl.DateTimeFormat('en-CA', {
    timeZone: timezone, year: 'numeric', month: '2-digit', day: '2-digit',
    hour: '2-digit', minute: '2-digit', second: '2-digit', hourCycle: 'h23',
  });
}
function wall(ms, timezone) {
  const v = Object.fromEntries(fmt(timezone).formatToParts(new Date(ms)).map((p) => [p.type, p.value]));
  return { y: +v.year, m: +v.month, d: +v.day, h: +v.hour, mi: +v.minute, s: +v.second };
}
function offsetMs(ms, timezone) {
  const w = wall(ms, timezone);
  return Date.UTC(w.y, w.m - 1, w.d, w.h, w.mi, w.s) - Math.floor(ms / 1000) * 1000;
}

export function localDayKey(now, timezone) {
  const w = wall(now, timezone);
  return `${String(w.y).padStart(4, '0')}-${String(w.m).padStart(2, '0')}-${String(w.d).padStart(2, '0')}`;
}

/** First instant of the next local day, correct across DST changes. */
export function nextLocalMidnight(now, timezone) {
  const w = wall(now, timezone);
  const target = Date.UTC(w.y, w.m - 1, w.d + 1);
  let guess = target - offsetMs(now, timezone);
  guess = target - offsetMs(guess, timezone);
  return guess;
}

export function cooldownUntil({ now, lockoutsToday, timezone }) {
  // lockoutsToday is the count BEFORE this lockout; this one is number lockoutsToday + 1.
  if (isHold(lockoutsToday + 1)) return { lockedUntil: nextLocalMidnight(now, timezone), hold: true };
  if (lockoutsToday <= 0) return { lockedUntil: now + FIRST_MS, hold: false };
  return { lockedUntil: now + SECOND_MS, hold: false };
}
