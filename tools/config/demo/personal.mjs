/**
 * The demo household's personal and reading apps: life plans, lifelog, gratitude,
 * weekly review, notes, triage, the feed and the newspaper.
 * To rename someone, change their username here. The text banks name nobody.
 */
import { seedLife } from './personal-life.mjs';
import { seedLifelog } from './personal-lifelog.mjs';
import { seedHouseholdPages } from './personal-pages.mjs';
import { seedReading } from './personal-reading.mjs';
import { openData } from './personal-files.mjs';

export const PEOPLE = {
  organizer: 'olive', // parent, runs the house
  rider: 'popeye', // parent, rides and gardens
  archer: 'robin-hood', // 13, archery, gives coins away
  pianist: 'mickey', // 10, piano and whistling
  little: 'winnie', // 4, hums, honey
  detective: 'sherlock', // guest, thorough notes
  visitor: 'dorothy', // guest, films and singalongs
};

export async function seedPersonal({ dataDir, mediaDir, today, seed, timeZone, users, dryRun = false }) {
  const known = new Set(users.map((user) => user.id));
  const people = Object.fromEntries(Object.entries(PEOPLE).filter(([, id]) => known.has(id)));
  const context = { data: openData(dataDir, people.organizer), dataDir, mediaDir, today, seed, timeZone, people, dryRun };
  // Life reads the lifelog to measure where time went, so the lifelog comes first.
  const lifelog = await seedLifelog(context);
  const life = await seedLife(context);
  const pages = await seedHouseholdPages(context);
  const reading = await seedReading(context);
  return { ...lifelog, ...life, ...pages, ...reading };
}
