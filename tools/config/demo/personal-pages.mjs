/** Gratitude, weekly review recordings, notes and triage. */
import path from 'node:path';
import { YamlGratitudeDatastore } from '../../../__app_modules/personal/gratitude/server/adapters/persistence/YamlGratitudeDatastore.mjs';
import { FilesystemWeeklyReviewStore } from '../../../__app_modules/personal/weekly-review/server/adapters/persistence/FilesystemWeeklyReviewStore.mjs';
import { createYamlTriageStore } from '../../../__app_modules/personal/triage/server/adapters/YamlTriageStore.mjs';
import { cardIdFor, refId } from '../../../__app_modules/personal/triage/server/domain/triageItem.mjs';
import { NOTES_PATH } from '../../../__app_modules/personal/notes/server/adapters/YamlNotesAdapter.mjs';
import { NOTES } from './personal-notes-text.mjs';
import { PREFIX, SEED_MARK, hexId, isoAt, mergeRows, noLogger, weekdayOf } from './personal-files.mjs';
import { makeRandom, pick, shiftDate } from './random.mjs';

const THANKS = {
  organizer: ['Supper with every chair full', 'The library holding my books an extra day', 'A walk before the phone rang', 'Someone else did the dishes', 'A good question about fractions'],
  rider: ['Dry roads', 'Spinach coming up in rows', 'The gate, briefly not squeaking', 'A tailwind both ways, almost', 'Strong coffee and a slow morning'],
  archer: ['Six good arrows', 'The food shelf lady remembered my name', 'Getting the end piece of bread', 'No wind at four o\'clock', 'A borrowed whetstone'],
  pianist: ['The piano being in tune', 'Two whole coins', 'A new song by ear', 'Pancakes shaped like boats', 'Whistling in the stairwell'],
  little: ['Honey', 'A small jar', 'A bigger jar', 'My warm sock', 'The button I found', 'One bee, far away', 'Toast corners', 'A puddle that fit my boots', 'Humming with nobody stopping me'],
  detective: ['A sharp pencil', 'An honorable game of chess', 'The pattern on the wallpaper', 'A cup of tea at the right moment'],
  visitor: ['A film with a storm in it', 'Knowing all the words', 'The spare room window', 'A letter from home'],
};
const HOPES = {
  organizer: ['A calm portfolio day', 'One evening with no list'], rider: ['A fourth ride this week', 'Dry weather for the boat race'],
  archer: ['Eight out of ten', 'A full jar by the end of the month'], pianist: ['To play the fast part fast', 'Enough coins for the game'],
  little: ['More honey', 'A very small boat'], detective: ['A proper mystery', 'Better light in the kitchen'], visitor: ['Another singalong', 'Snow, but only once'],
};
const OPTIONS = {
  gratitude: ['Clean sheets', 'A joke at supper', 'The smell of rain', 'A phone call from a friend', 'Finding the lost library book', 'New pencils', 'A nap', 'Warm bread', 'The porch light', 'Music from another room', 'A kind note', 'Finishing early'],
  hopes: ['A picnic by the harbor', 'A visit from friends', 'A new book in the series', 'A day with no errands', 'Good news in the mail', 'A long bike ride together'],
};

function chosen(category, bank, chance, { today, seed, timeZone, people }) {
  const rows = [];
  for (let offset = -89; offset <= 0; offset += 1) {
    const date = shiftDate(today, offset);
    for (const role of Object.keys(bank)) {
      if (!people[role]) continue;
      const random = makeRandom(`${seed}:${category}:${role}:${date}`);
      // The youngest is thankful for small things, and often.
      if (random() >= (role === 'little' ? chance * 2.5 : chance)) continue;
      const text = pick(random, bank[role]);
      const minute = 10 + Math.floor(random() * 45);
      rows.push({ id: `${PREFIX}${category}__${role}__${date}`, userId: people[role], item: { id: hexId(`${category}:${text}`), text }, datetime: isoAt(date, `${offset === 0 ? '07' : '18'}:${minute}`, timeZone), printed: [] });
    }
  }
  return rows.reverse();
}

async function seedGratitude(context) {
  const { data, dryRun } = context;
  const picks = { gratitude: chosen('gratitude', THANKS, 0.28, context), hopes: chosen('hopes', HOPES, 0.07, context) };
  if (!dryRun) {
    const store = new YamlGratitudeDatastore({ dataService: data, logger: noLogger });
    for (const category of ['gratitude', 'hopes']) {
      const file = `gratitude/selections.${category}.yml`;
      const merged = mergeRows(data.household.read(file), picks[category]).sort((a, b) => String(b.datetime).localeCompare(String(a.datetime)));
      data.household.write(file, merged);
      const options = OPTIONS[category].map((text) => ({ id: `${PREFIX}${hexId(`option:${text}`)}`, text }));
      await store.setOptions(null, `options.${category}`, mergeRows(data.household.read(`gratitude/options.${category}.yml`), options));
    }
  }
  return picks.gratitude.length + picks.hopes.length;
}

const TALKS = [
  'We started with the best part of the week. Three people said supper on Tuesday. One said honey. We agreed the ride schedule needs a Saturday that is truly free. Next week: portfolio pages, and somebody oils the gate.',
  'The week was louder than planned. The recital piece is nearly ready and has been whistled in every room. The giving jar is half full. Next week we try an earlier bedtime and see who complains.',
  'Good week for lessons, slow week for laundry. The biscuit question was settled without lawyers. We are thankful for dry weather. Next week: library day moves to Thursday.',
  'We counted four suppers together. The hill was climbed. The tallest pile of books in the hall fell over, twice. Next week we return some of them.',
  'Rain most days, so we learned two new card games. One guest won both. The youngest hummed a tune that nobody knows and everybody now has. Next week: outside, whatever the sky says.',
];

function seedWeeklyReviews({ data, mediaDir, dataDir, today, seed, timeZone, dryRun }) {
  const sundays = Array.from({ length: 90 }, (_, index) => shiftDate(today, -1 - index)).filter((date) => weekdayOf(date) === 0);
  if (dryRun) return sundays.length;
  const store = new FilesystemWeeklyReviewStore({ householdDir: data.household.resolveDir(''), mediaPath: mediaDir || path.join(dataDir, 'media'), logger: noLogger });
  for (const sunday of sundays) {
    // The app files a review under the first day of its window, seven days before the talk.
    const week = shiftDate(sunday, -7);
    if (store.getRecordingStatus(week).exists) continue;
    const random = makeRandom(`${seed}:weekly-review:${week}`);
    const text = pick(random, TALKS);
    const recordedAt = isoAt(sunday, '19:30', timeZone);
    const duration = 240 + Math.floor(random() * 480);
    store.saveTranscript(week, { week, recordedAt, duration, transcriptRaw: text, transcriptClean: text }, { week, generatedAt: recordedAt, duration });
  }
  return sundays.length;
}

function seedNotes({ data, today, timeZone, people, dryRun }) {
  let count = 0;
  for (const [role, notebooks] of Object.entries(NOTES)) {
    const username = people[role];
    if (!username) continue;
    const books = Object.keys(notebooks).map((title) => ({ id: hexId(`notebook:${role}:${title}`), parent_id: '', title, seed: SEED_MARK }));
    const notes = Object.entries(notebooks).flatMap(([book, rows], index) => rows.map(([days, title, body]) => {
      const time = Date.parse(isoAt(shiftDate(today, -days), '20:10', timeZone));
      return { id: hexId(`note:${role}:${book}:${title}`), parent_id: books[index].id, title, body, created_time: time, updated_time: time, seed: SEED_MARK };
    }));
    count += notes.length;
    if (dryRun) continue;
    const existing = data.user.readStrict(NOTES_PATH, username) ?? {};
    const trashed = new Set((existing.trash ?? []).map((note) => note.id));
    const current = notes.filter((note) => !trashed.has(note.id));
    data.user.writeAtomic(NOTES_PATH, { ...existing, notebooks: mergeRows(existing.notebooks, books), notes: mergeRows(existing.notes, current) }, username);
  }
  return count;
}

const EMAIL_CHOICES = [['archive', 'Archive'], ['reply', 'Reply (draft)'], ['task', 'Make a todo'], ['keep', 'Keep in inbox']];
const TODO_CHOICES = [['do_week', 'Do it this week'], ['push', 'Push to next month'], ['drop', 'Drop it'], ['shrink', 'Turn into a smaller next step…']];
const CARDS = [
  { kind: 'email', step: 'reply', urgent: true, slug: 'recital', suggested: 'reply', why: 'Asks a question and names a day', title: 'Can your pianist go third instead?', from: ['Music Studio', 'office@music-studio.example'], snippet: 'The violin duet has one violin this week. Could your pianist play third? We print the program tomorrow.', draftBody: 'Third is fine. The whistling will be kept to the hallway.\n\nThank you for asking first.' },
  { kind: 'email', step: 'reply', slug: 'boat-race', suggested: 'reply', why: 'From someone you have written to', title: 'Socks and sandwiches for the boat race', from: ['A neighbor', 'neighbor@village.example'], snippet: 'I can bring dry socks if you bring sandwiches. Or the other way around.', draftBody: 'We will bring sandwiches, and a few extra socks to be safe.' },
  { kind: 'email', step: 'unsure', slug: 'library-sale', suggested: 'keep', why: 'Could be useful, no reply asked for', title: 'Library book sale: helpers wanted', from: ['Village Library', 'desk@library.example'], snippet: 'Two hours on Saturday. Cookies are provided. Lifting is involved.' },
  { kind: 'todo', step: 'todo', slug: 'kettle', suggested: 'drop', why: 'Open for 70 days', title: 'Compare new kettles', snippet: 'The old one still whistles.', source: 'Household' },
  { kind: 'todo', step: 'todo', slug: 'coats', suggested: 'shrink', why: 'Moved three times', title: 'Sort all the outgrown coats', snippet: 'Hall closet, attic, and the box marked "maybe".', source: 'Household' },
];
const DONE = [
  [1, 'email', 'archive', 'Your tide table is ready'], [1, 'email', 'archive', 'Weekly seed catalog'], [2, 'email', 'keep', 'Dentist reminder for two'],
  [3, 'todo', 'complete', 'Buy graph paper (duplicate)'], [4, 'email', 'archive', 'Receipt: honey rolls'], [6, 'email', 'archive', 'Lost mitten found, not ours'],
];

/** The queue and log a finished pass leaves behind. `mode: off` keeps the scheduled pass from asking for a mailbox. */
async function seedTriage({ data, today, timeZone, people, dryRun }) {
  const username = people.organizer;
  if (!username) return 0;
  if (dryRun) return CARDS.length;
  if (!data.household.read('triage/config')) data.household.write('triage/config', { triage: { enabled: true, users: { [username]: { mode: 'off' } } } });
  const at = (days, time) => Date.parse(isoAt(shiftDate(today, -days), time, timeZone));
  const builtAt = at(0, '05:00');
  const passId = `${PREFIX}pass`;
  const refFor = (kind, slug) => ({ provider: kind === 'email' ? 'gmail' : 'todoist', accountId: 'demo', kind: kind === 'email' ? 'message' : 'task', id: `${PREFIX}${slug}` });
  const cards = CARDS.map((card, index) => {
    const ref = refFor(card.kind, card.slug);
    const itemId = refId(ref);
    const choices = (card.kind === 'email' ? EMAIL_CHOICES : TODO_CHOICES).map(([key, label]) => ({ key, label }));
    return {
      cardId: cardIdFor(itemId, '1'), passId, createdAt: builtAt + index, itemId, kind: card.kind, ref, itemVersion: '1', step: card.step, urgent: card.urgent === true,
      choices, suggested: card.suggested, confidence: 0.7, why: card.why, preDo: null, status: 'open', ...(card.draftBody ? { draftBody: card.draftBody } : {}),
      display: { title: card.title, ...(card.from ? { from: { name: card.from[0], address: card.from[1] } } : {}), snippet: card.snippet, at: at(1 + index, '14:15'), threadId: null, url: null, source: card.source ?? 'Mail' },
      seed: SEED_MARK,
    };
  });
  const store = createYamlTriageStore({ dataService: data, clock: () => builtAt });
  const queue = await store.readQueue(username);
  const latest = DONE.filter(([days]) => days === 1);
  await store.writeQueue(username, { ...queue, passId, builtAt, firstBuiltAt: queue.firstBuiltAt ?? builtAt, cards: mergeRows(queue.cards, cards), mailbox: null, preDone: { archived: latest.length, closed: 0, kept: 0 } });

  const months = {};
  DONE.forEach(([days, kind, action, title], index) => {
    const when = at(days, '05:00') + index;
    const ref = refFor(kind, `done-${index}`);
    (months[new Date(when).toISOString().slice(0, 7)] ??= []).push({ id: `${PREFIX}log__${index}`, at: when, actor: 'system', passId, itemId: refId(ref), kind, ref, itemVersion: '1', action, inverse: null, dryRun: false, undoneAt: null, title });
  });
  // An entry can cross a month boundary between runs, so both months are rewritten.
  for (const month of new Set([...Object.keys(months), today.slice(0, 7), shiftDate(today, -31).slice(0, 7)])) {
    const file = `apps/triage/log/${month}`;
    const existing = data.user.readStrict(file, username);
    if (!existing && !months[month]) continue;
    data.user.writeAtomic(file, mergeRows(existing, months[month] ?? []).sort((a, b) => a.at - b.at), username);
  }
  return cards.length;
}

export async function seedHouseholdPages(context) {
  return {
    gratitude: await seedGratitude(context),
    weeklyReviews: seedWeeklyReviews(context),
    notes: seedNotes(context),
    triageCards: await seedTriage(context),
  };
}
