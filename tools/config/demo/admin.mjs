/** What Admin shows that no single app owns: the household's record of notifications. */
import path from 'node:path';
import { isDeepStrictEqual } from 'node:util';
import { isSeeded, readYaml, writeYaml } from './household/files.mjs';
import { demoNow, localToIso } from './localTime.mjs';
import { historyDates, scriptDay } from './script.mjs';

/** Who gets which notifications. A renamed person is one edit here. */
const PEOPLE = Object.freeze({
  planner: 'olive', // reviews her week, hears about school
  cook: 'popeye', // approves things from the galley, forgets the garage door
});

const DAY_MS = 86_400_000;
const KEPT = 200; // the ledger keeps this many itself
const COOLDOWN_DAYS = 7; // and forgets when a thing was last sent after this long
// key, person, category, time, script days (0, 7, 14 and 21 are Mondays), why it was held back
const SCRIPT = [
  ['morning-plan', PEOPLE.planner, 'ceremony', '07:16', [0, 1, 2, 3, 4, 7, 9, 11, 14, 15, 16, 18, 21, 23, 25]],
  ['school-digest', PEOPLE.planner, 'school', '15:34', [0, 1, 2, 3, 4, 7, 8, 9, 10, 14, 15, 16, 17, 18, 21, 22, 23, 24]],
  ['school-digest-again', PEOPLE.planner, 'school', '16:12', [3, 10, 22], 'cooldown'],
  ['screen-request', PEOPLE.cook, 'approval', '16:43', [1, 4, 5, 8, 12, 15, 19, 22, 26]],
  ['week-review', PEOPLE.planner, 'ceremony', '19:04', [6, 13, 20, 27]],
  ['garage-door', PEOPLE.cook, 'household_alert', '19:38', [2, 6, 9, 13, 17, 24]],
  ['garage-door-late', PEOPLE.cook, 'household_alert', '21:52', [2, 17], 'quiet_hours'],
];

function notificationsFor({ today, until, timeZone, users }) {
  return historyDates(today).flatMap((day) => SCRIPT
    .filter(([, username, , , days]) => days.includes(scriptDay(day)) && users.some((user) => user.id === username))
    .map(([key, username, category, time, , reason]) => ({
      at: Date.parse(localToIso(`${day} ${time}:00`, timeZone)), username, category, dedupeKey: `demo-${key}-${day}`,
      delivered: !reason, suppressed: Boolean(reason), reason: reason ?? 'ok',
    })))
    .filter((event) => event.at <= until);
}

export async function seedAdmin({ dataDir, today, timeZone, now, users, dryRun = false }) {
  const until = demoNow({ now, today, timeZone }).getTime();
  const events = notificationsFor({ today, until, timeZone, users });
  const counts = { notifications: events.length };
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
