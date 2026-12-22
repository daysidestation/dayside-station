/**
 * The demo household's personal and reading apps: life plans, lifelog, gratitude,
 * weekly review, notes, triage, the feed and the newspaper.
 * To rename someone, change their username here. The text banks name nobody.
 */
import { seedLife } from './personal-life.mjs';
import { seedLifelog } from './personal-lifelog.mjs';
import { seedHouseholdPages } from './personal-pages.mjs';
import { seedReading } from './personal-reading.mjs';
import { dayNumber, isoAt, openData, openLedger } from './personal-files.mjs';
import { SCRIPT_DAYS } from './script.mjs';

export const PEOPLE = {
  organizer: 'olive', // parent, runs the house
  rider: 'popeye', // parent, rides and gardens
  archer: 'robin-hood', // 13, archery, gives coins away
  pianist: 'mickey', // 10, piano and whistling
  little: 'winnie', // 4, hums, honey
  detective: 'sherlock', // guest, thorough notes
  visitor: 'dorothy', // guest, films and singalongs
};

/**
 * Writes what has happened up to `now`. Run it as often as you like: each run adds what is
 * new, keeps what visitors added, changed or deleted, and leaves unchanged files alone.
 */
export async function seedPersonal({ dataDir, mediaDir, today, now, seed, timeZone, users, dryRun = false }) {
  const known = new Set(users.map((user) => user.id));
  const people = Object.fromEntries(Object.entries(PEOPLE).filter(([, id]) => known.has(id)));
  const time = now ? new Date(now).getTime() : Date.parse(isoAt(today, '21:00', timeZone));
  const ledger = openLedger(dataDir, 'personal');
  // Goals and reviews keep their dates while the demo runs, and start over with each new script.
  const age = ledger.facts.storyDay ? dayNumber(today) - dayNumber(ledger.facts.storyDay) : -1;
  if (age < 0 || age >= SCRIPT_DAYS) ledger.facts.storyDay = today;
  const context = {
    data: openData(dataDir, people.organizer), dataDir, mediaDir, today, storyDay: ledger.facts.storyDay, seed, timeZone, people, ledger, dryRun,
    happened: (iso) => Date.parse(iso) <= time,
  };
  // Life reads the lifelog to measure where time went, so the lifelog comes first.
  const lifelog = await seedLifelog(context);
  const life = await seedLife(context);
  const pages = await seedHouseholdPages(context);
  const reading = await seedReading(context);
  if (!dryRun) ledger.save();
  return { ...lifelog, ...life, ...pages, ...reading };
}
