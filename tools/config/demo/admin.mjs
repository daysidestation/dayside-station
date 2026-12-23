/** What Admin shows that no single app owns: the record of notifications, and the times in the music box recordings. */
import path from 'node:path';
import { isDeepStrictEqual } from 'node:util';
import { readContent } from './content.mjs';
import { dayName, isSeeded, readYaml, scriptWeek, writeYaml } from './household/files.mjs';
import { demoNow, localToIso } from './localTime.mjs';
import { historyDates } from './script.mjs';
import { seedSegments } from './segments.mjs';

const DAY_MS = 86_400_000;
const KEPT = 200; // the ledger keeps this many itself
const COOLDOWN_DAYS = 7; // and forgets when a thing was last sent after this long
const NOTIFICATIONS = readContent('admin/notifications');

function notificationsFor({ today, until, timeZone, users }) {
  return historyDates(today).flatMap((day) => NOTIFICATIONS
    .filter(({ to, days }) => days[scriptWeek(day)]?.includes(dayName(day)) && users.some((user) => user.id === to))
    .map(({ id, to, category, time, held_back: reason }) => ({
      at: Date.parse(localToIso(`${day} ${time}:00`, timeZone)), username: to, category, dedupeKey: `demo-${id}-${day}`,
      delivered: !reason, suppressed: Boolean(reason), reason: reason ?? 'ok',
    })))
    .filter((event) => event.at <= until);
}

export async function seedAdmin({ dataDir, today, timeZone, now, users, dryRun = false }) {
  const until = demoNow({ now, today, timeZone }).getTime();
  const events = notificationsFor({ today, until, timeZone, users });
  const counts = { notifications: events.length, segmentRecordings: seedSegments({ dataDir, dryRun }) };
  if (dryRun) return counts;
  const file = path.join(dataDir, 'household/notifications/ledger.yml');
  const saved = readYaml(file, {});
  const recent = until - COOLDOWN_DAYS * DAY_MS;
  const seeded = (cooldownKey) => isSeeded(cooldownKey.split('|')[1]);
  const next = {
    cooldowns: Object.fromEntries([
      ...Object.entries(saved.cooldowns ?? {}).filter(([key]) => !seeded(key)),
      ...events.filter((event) => event.delivered && event.at >= recent).map((event) => [`${event.username}|${event.dedupeKey}`, event.at]),
    ]),
    // The screen reads the end of the list as the newest.
    events: [...(saved.events ?? []).filter((event) => !isSeeded(event.dedupeKey)), ...events].sort((a, b) => a.at - b.at).slice(-KEPT),
  };
  if (!isDeepStrictEqual(next, saved)) writeYaml(file, next);
  return counts;
}
