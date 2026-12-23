/**
 * How far each part of the household's demo has been written. A run adds only
 * what has happened between the last run and now, so a repeat is cheap and
 * nothing a visitor changed or deleted is put back.
 */
import path from 'node:path';
import { shiftDate } from '../random.mjs';
import { HISTORY_DAYS } from '../script.mjs';
import { localStamp } from '../localTime.mjs';
import { readYaml, writeYaml } from './files.mjs';

/** What a wall clock in the time zone reads at an instant: `YYYY-MM-DD HH:mm:ss`. */
export const wallClock = (instant, timeZone) => new Intl.DateTimeFormat('sv-SE', {
  timeZone, year: 'numeric', month: '2-digit', day: '2-digit', hour: '2-digit', minute: '2-digit', second: '2-digit', hourCycle: 'h23',
}).format(instant);

/** Local time now; without `now`, nine in the evening of `today`. */
export const localNow = ({ today, now, timeZone }) => (now ? wallClock(now, timeZone) : `${today} 21:00:00`);

/**
 * The stretch of local time one part still has to write.
 * `includes(day, minute)` is true for a moment after the last run and not after now.
 */
export function openWindow(part, { dataDir, today, now, timeZone, days = HISTORY_DAYS }) {
  const file = path.join(dataDir, 'household', 'apps', 'demo', 'household-progress.yml');
  const until = localNow({ today, now, timeZone });
  const oldest = `${shiftDate(until.slice(0, 10), -days)} 00:00:00`;
  const written = readYaml(file, {})[part] ?? null;
  const after = written && written > oldest ? written : oldest;
  return {
    first: !written, until, today: until.slice(0, 10), startDay: after.slice(0, 10),
    includes(day, minute) {
      const stamp = localStamp(day, minute);
      return stamp > after && stamp <= until;
    },
    close() {
      const current = readYaml(file, {});
      if ((current[part] ?? '') < until) writeYaml(file, { ...current, [part]: until });
    },
  };
}
