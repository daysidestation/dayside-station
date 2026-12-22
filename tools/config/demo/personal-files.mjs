/** File helpers shared by the personal and reading apps' demo writers. */
import path from 'node:path';
import { createHash } from 'node:crypto';
import moment from 'moment-timezone';
import { DataService } from '../../../__backend/src/1_adapters/persistence/files/DataService.mjs';

/** Every generated row carries this in its id or `seed` field, so a rerun replaces only its own rows. */
export const PREFIX = 'dayside-demo-seed__';
export const SEED_MARK = 'dayside-demo';
export const noLogger = { debug() {}, info() {}, warn() {}, error() {}, child() { return this; } };

export function openData(dataDir, head) {
  return new DataService({
    configService: {
      getDataDir: () => dataDir,
      getHeadOfHousehold: () => head,
      getHouseholdPath: (relative) => path.join(dataDir, 'household', relative || ''),
    },
  });
}

export const hexId = (text) => createHash('md5').update(PREFIX + text).digest('hex');
/** The instant of a local time such as '07:20' or '6:00 PM'. */
export function isoAt(date, time, timeZone) {
  const instant = moment.tz(`${date} ${time}`, ['YYYY-MM-DD HH:mm', 'YYYY-MM-DD h:mm A'], true, timeZone);
  if (!instant.isValid()) throw new Error(`Not a local time: ${date} ${time}`);
  return instant.toISOString();
}
export const dayNumber = (date) => Math.round(Date.parse(`${date}T00:00:00Z`) / 86400000);
export const weekdayOf = (date) => new Date(`${date}T00:00:00Z`).getUTCDay();

const isOurs = (row) => row?.seed === SEED_MARK || String(row?.id ?? row?.order_id ?? '').startsWith(PREFIX);

/** Keep the rows people added, replace the generated ones. An edited row wins over ours. */
export function mergeRows(existing, generated) {
  const kept = (Array.isArray(existing) ? existing : []).filter((row) => !isOurs(row));
  const taken = new Set(kept.map((row) => row?.id).filter(Boolean));
  return [...kept, ...generated.filter((row) => !row.id || !taken.has(row.id))];
}

/** The same for a file keyed by date. */
export function mergeDays(existing, generated) {
  const days = {};
  for (const date of [...new Set([...Object.keys(existing ?? {}), ...Object.keys(generated)])].sort()) {
    const rows = mergeRows(existing?.[date], generated[date] ?? []);
    if (rows.length) days[date] = rows;
  }
  return days;
}
