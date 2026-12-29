import { studyDayForInstant, studyDayWindowForDate } from '../../../../../learning/school/server/domain-study-day.mjs';

/**
 * Household-time calendar for the market: weekday, minutes since local
 * midnight and day type, plus window starts for limits and the next week close.
 * dayTypeFor(dateStr) may come from the School calendar (holiday tiers);
 * without it, Saturday and Sunday are 'weekend' and other days 'school-day'.
 *
 * Every window edge is a wall-clock time on a calendar date, resolved to an
 * instant by School's study-day window. A day is never taken to be 24 hours,
 * so the edges hold across a clock change and agree with School's.
 */
const WEEKDAY = { Sun: 0, Mon: 1, Tue: 2, Wed: 3, Thu: 4, Fri: 5, Sat: 6 };

export function localParts(nowMs, timezone) {
  const f = new Intl.DateTimeFormat('en-US', { timeZone: timezone || 'UTC', hourCycle: 'h23', year: 'numeric', month: '2-digit', day: '2-digit', weekday: 'short', hour: '2-digit', minute: '2-digit', second: '2-digit' });
  const p = Object.fromEntries(f.formatToParts(new Date(nowMs)).map((x) => [x.type, x.value]));
  return { date: `${p.year}-${p.month}-${p.day}`, weekday: WEEKDAY[p.weekday], hour: +p.hour, minute: +p.minute, second: +p.second };
}

const addDays = (date, n) => new Date(Date.parse(`${date}T00:00:00.000Z`) + n * 86400000).toISOString().slice(0, 10);

export class MarketCalendar {
  #tz; #dayTypeFor; #getConfig; #boundaryHour;

  constructor({ timezone, dayTypeFor = null, getConfig, boundaryHour = 4 }) {
    this.#tz = timezone || 'UTC'; this.#dayTypeFor = dayTypeFor; this.#getConfig = getConfig; this.#boundaryHour = boundaryHour;
  }

  dayType(nowMs) {
    const p = localParts(nowMs, this.#tz);
    const fromSchool = this.#dayTypeFor?.(p.date);
    if (fromSchool) return fromSchool;
    return p.weekday === 0 || p.weekday === 6 ? 'weekend' : 'school-day';
  }

  at(nowMs) {
    const p = localParts(nowMs, this.#tz);
    return { weekday: p.weekday, minutes: p.hour * 60 + p.minute, dayType: this.dayType(nowMs), date: p.date };
  }

  /** The instant the household clock reads `hour` on a date. */
  #instant(date, hour = 0) { return studyDayWindowForDate(date, { timezone: this.#tz, boundaryHour: hour }).startAtMs; }

  #studyDay(nowMs) {
    const scope = { timezone: this.#tz, boundaryHour: this.#boundaryHour };
    return studyDayWindowForDate(studyDayForInstant(nowMs, scope), scope);
  }

  /** Start of a limit window containing nowMs: day | study-day | week | month | year | all. */
  windowStart(per, nowMs) {
    if (per === 'study-day') return this.#studyDay(nowMs).startAtMs;
    if (per === 'week') return this.#weekCloses(nowMs).last;
    const { date } = localParts(nowMs, this.#tz);
    if (per === 'day') return this.#instant(date);
    if (per === 'month') return this.#instant(`${date.slice(0, 7)}-01`);
    if (per === 'year') return this.#instant(`${date.slice(0, 4)}-01-01`);
    return 0;
  }

  /** The week closes on either side of nowMs (config week.closes: { weekday, hour }). */
  #weekCloses(nowMs) {
    const { weekday = 0, hour = 23 } = this.#getConfig()?.config?.week?.closes || {};
    const p = localParts(nowMs, this.#tz);
    const at = (days) => this.#instant(addDays(p.date, days), hour);
    const days = (weekday - p.weekday + 7) % 7;
    const next = at(days) > nowMs ? days : days + 7;
    return { last: at(next - 7), next: at(next) };
  }

  /** The next week close after nowMs. */
  weekCloseMs(nowMs) { return this.#weekCloses(nowMs).next; }

  studyDayEndMs(nowMs) { return this.#studyDay(nowMs).endAtMs; }
}
