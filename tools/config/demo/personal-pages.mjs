/** Gratitude, weekly review recordings, notes and triage. */
import path from 'node:path';
import { YamlGratitudeDatastore } from '../../../__app_modules/personal/gratitude/server/adapters/persistence/YamlGratitudeDatastore.mjs';
import { FilesystemWeeklyReviewStore } from '../../../__app_modules/personal/weekly-review/server/adapters/persistence/FilesystemWeeklyReviewStore.mjs';
import { createYamlTriageStore } from '../../../__app_modules/personal/triage/server/adapters/YamlTriageStore.mjs';
import { cardIdFor, refId } from '../../../__app_modules/personal/triage/server/domain/triageItem.mjs';
import { NOTES_PATH } from '../../../__app_modules/personal/notes/server/adapters/YamlNotesAdapter.mjs';
import { DAY_NOTES, NOTES } from './personal-notes-text.mjs';
import { PREFIX, SEED_MARK, hexId, isoAt, noLogger, sameContent, weekdayOf, writeChanged } from './personal-files.mjs';
import { HISTORY_DAYS, historyDates, scriptDay } from './script.mjs';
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

function chosen(category, bank, chance, { today, seed, timeZone, people, happened }) {
  const rows = [];
  for (const date of historyDates(today)) {
    for (const role of Object.keys(bank)) {
      if (!people[role]) continue;
      const random = makeRandom(`${seed}:${category}:${role}:${date}`);
      // The youngest is thankful for something every morning.
      const daily = role === 'little' && category === 'gratitude';
      if (!daily && random() >= chance) continue;
      const text = pick(random, bank[role]);
      const hour = daily ? '07' : pick(random, ['08', '12', '16', '18']);
      const datetime = isoAt(date, `${hour}:${10 + Math.floor(random() * 45)}`, timeZone);
      if (!happened(datetime)) continue;
      rows.push({ id: `${PREFIX}${category}__${role}__${date}`, userId: people[role], item: { id: hexId(`${category}:${text}`), text }, datetime, printed: [] });
    }
  }
  return rows.reverse();
}

async function seedGratitude(context) {
  const { data, ledger, dryRun } = context;
  const picks = { gratitude: chosen('gratitude', THANKS, 0.5, context), hopes: chosen('hopes', HOPES, 0.15, context) };
  if (!dryRun) {
    const store = new YamlGratitudeDatastore({ dataService: data, logger: noLogger });
    for (const category of ['gratitude', 'hopes']) {
      const file = `gratitude/selections.${category}.yml`;
      const before = data.household.read(file);
      const merged = ledger.merge(file, before, picks[category]).sort((a, b) => String(b.datetime).localeCompare(String(a.datetime)));
      writeChanged(before, merged, (rows) => data.household.write(file, rows));

      const offered = data.household.read(`gratitude/options.${category}.yml`);
      const options = ledger.merge(`gratitude/options.${category}`, offered, OPTIONS[category].map((text) => ({ id: `${PREFIX}${hexId(`option:${text}`)}`, text })));
      if (offered == null || !sameContent(offered, options)) await store.setOptions(null, `options.${category}`, options);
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

function seedWeeklyReviews({ data, mediaDir, dataDir, today, seed, timeZone, happened, dryRun }) {
  const sundays = historyDates(today, HISTORY_DAYS + 1).filter((date) => weekdayOf(date) === 0 && happened(isoAt(date, '19:50', timeZone)));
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

const longDate = (date) => new Intl.DateTimeFormat('en-US', { weekday: 'long', month: 'long', day: 'numeric', timeZone: 'UTC' }).format(new Date(`${date}T00:00:00Z`));

/** The short notes people jot down on most days, up to now. */
function dayNotes(role, { today, seed, timeZone, happened }) {
  if (!DAY_NOTES[role]) return [];
  const [book, time, chance, bodies] = DAY_NOTES[role];
  return historyDates(today).flatMap((date) => {
    const at = isoAt(date, time, timeZone);
    if (!happened(at) || makeRandom(`${seed}:day-note:${role}:${date}`)() >= chance) return [];
    return [[book, longDate(date), bodies[scriptDay(date) % bodies.length], at, date]];
  });
}

function seedNotes(context) {
  const { data, storyDay, timeZone, people, ledger, dryRun } = context;
  let count = 0;
  for (const [role, notebooks] of Object.entries(NOTES)) {
    const username = people[role];
    if (!username) continue;
    const bookId = (title) => hexId(`notebook:${role}:${title}`);
    const books = Object.keys(notebooks).map((title) => ({ id: bookId(title), parent_id: '', title, seed: SEED_MARK }));
    const story = Object.entries(notebooks).flatMap(([book, rows]) => rows.map(([days, title, body]) => [book, title, body, isoAt(shiftDate(storyDay, -days), '20:10', timeZone), '']));
    const notes = [...story, ...dayNotes(role, context)].map(([book, title, body, at, date]) => (
      { id: hexId(`note:${role}:${book}:${date || title}`), parent_id: bookId(book), title, body, created_time: Date.parse(at), updated_time: Date.parse(at), seed: SEED_MARK }));
    count += notes.length;
    if (dryRun) continue;
    const before = data.user.readStrict(NOTES_PATH, username);
    const after = { ...before, notebooks: ledger.merge(`${username}/notebooks`, before?.notebooks, books), notes: ledger.merge(`${username}/notes`, before?.notes, notes) };
    writeChanged(before, after, (value) => data.user.writeAtomic(NOTES_PATH, value, username));
  }
  return count;
}

const EMAIL_CHOICES = [['archive', 'Archive'], ['reply', 'Reply (draft)'], ['task', 'Make a todo'], ['keep', 'Keep in inbox']];
const TODO_CHOICES = [['do_week', 'Do it this week'], ['push', 'Push to next month'], ['drop', 'Drop it'], ['shrink', 'Turn into a smaller next step…']];
const CARDS = [
  { kind: 'email', step: 'reply', urgent: true, slug: 'recital', suggested: 'reply', why: 'Asks a question and names a day', title: 'Can your pianist go third instead?', from: ['Music Studio', 'office@music-studio.example'], snippet: 'The violin duet has one violin this week. Could your pianist play third? We print the program tomorrow.', draftBody: 'Third is fine. The whistling will be kept to the hallway.\n\nThank you for asking first.' },
  { kind: 'email', step: 'reply', slug: 'boat-race', suggested: 'reply', why: 'From someone you have written to', title: 'Socks and sandwiches for the boat race', from: ['A neighbor', 'neighbor@village.example'], snippet: 'I can bring dry socks if you bring sandwiches. Or the other way around.', draftBody: 'We will bring sandwiches, and a few extra socks to be safe.' },
  { kind: 'email', step: 'unsure', slug: 'library-sale', suggested: 'keep', why: 'Could be useful, no reply asked for', title: 'Library book sale: helpers wanted', from: ['Village Library', 'desk@library.example'], snippet: 'Two hours on Saturday. Cookies are provided. Lifting is involved.' },
  { kind: 'email', step: 'reply', slug: 'ladder', suggested: 'reply', why: 'Asks a question', title: 'Is my ladder at your house?', from: ['A neighbor', 'neighbor@village.example'], snippet: 'It is blue, about ten feet, and was last seen heading toward your gutters.', draftBody: 'It is, and it has been very helpful. We will walk it back this evening.' },
  { kind: 'email', step: 'unsure', slug: 'choir', suggested: 'keep', why: 'Could be useful, no reply asked for', title: 'Choir: low voices still needed', from: ['Village Hall', 'hall@village.example'], snippet: 'Humming accepted. Thursday evening. Cake after.' },
  { kind: 'email', step: 'reply', slug: 'tide', suggested: 'reply', urgent: true, why: 'Names a time and needs an answer', title: 'Early start at the boatyard?', from: ['Boatyard Office', 'crew@boatyard.example'], snippet: 'Low water moved up. Can your rower be here at seven?', draftBody: 'Yes, at seven. Please have the coffee ready.' },
  { kind: 'todo', step: 'todo', slug: 'kettle', suggested: 'drop', why: 'Open for 70 days', title: 'Compare new kettles', snippet: 'The old one still whistles.', source: 'Household' },
  { kind: 'todo', step: 'todo', slug: 'coats', suggested: 'shrink', why: 'Moved three times', title: 'Sort all the outgrown coats', snippet: 'Hall closet, attic, and the box marked "maybe".', source: 'Household' },
  { kind: 'todo', step: 'todo', slug: 'photos', suggested: 'push', why: 'No date, and the week is full', title: 'Print the picnic photos', snippet: 'Only the ones where everybody is looking somewhere near the camera.', source: 'Household' },
  { kind: 'todo', step: 'todo', slug: 'seeds', suggested: 'do_week', why: 'Planting time is close', title: 'Order spinach seeds', snippet: 'Twice as many as last year.', source: 'Garden' },
];
const DONE = [
  ['email', 'archive', 'Your tide table is ready'], ['email', 'archive', 'Weekly seed catalog'], ['email', 'keep', 'Dentist reminder for two'],
  ['todo', 'complete', 'Buy graph paper (duplicate)'], ['email', 'archive', 'Receipt: honey rolls'], ['email', 'archive', 'Lost mitten found, not ours'], ['email', 'archive', 'Library hours this week'],
];
const PASS_TIME = '05:00';
const CARD_DAYS = 3;
const turn = (rows, date) => rows[scriptDay(date) % rows.length];

/**
 * The queue and log that each morning's pass leaves behind: one mail and one todo a day.
 * `mode: off` keeps the scheduled pass from asking for a mailbox.
 */
async function seedTriage({ data, today, timeZone, people, ledger, happened, dryRun }) {
  const username = people.organizer;
  if (!username) return 0;
  const passes = historyDates(today).filter((date) => happened(isoAt(date, PASS_TIME, timeZone))).reverse();
  const at = (date, time) => Date.parse(isoAt(date, time, timeZone));
  const refFor = (kind, slug) => ({ provider: kind === 'email' ? 'gmail' : 'todoist', accountId: 'demo', kind: kind === 'email' ? 'message' : 'task', id: `${PREFIX}${slug}` });
  const cards = passes.slice(0, CARD_DAYS).flatMap((date) => ['email', 'todo'].map((kind, index) => {
    const card = turn(CARDS.filter((row) => row.kind === kind), date);
    const ref = refFor(kind, `${card.slug}__${date}`);
    const itemId = refId(ref);
    const choices = (kind === 'email' ? EMAIL_CHOICES : TODO_CHOICES).map(([key, label]) => ({ key, label }));
    return {
      cardId: cardIdFor(itemId, '1'), passId: `${PREFIX}pass__${date}`, createdAt: at(date, PASS_TIME) + index, itemId, kind, ref, itemVersion: '1', step: card.step, urgent: card.urgent === true,
      choices, suggested: card.suggested, confidence: 0.7, why: card.why, preDo: null, status: 'open', ...(card.draftBody ? { draftBody: card.draftBody } : {}),
      display: { title: card.title, ...(card.from ? { from: { name: card.from[0], address: card.from[1] } } : {}), snippet: card.snippet, at: at(shiftDate(date, -1), '14:15'), threadId: null, url: null, source: card.source ?? 'Mail' },
      seed: SEED_MARK,
    };
  }));
  if (dryRun) return cards.length;
  if (!data.household.read('triage/config')) data.household.write('triage/config', { triage: { enabled: true, users: { [username]: { mode: 'off' } } } });

  const builtAt = at(passes[0], PASS_TIME);
  const store = createYamlTriageStore({ dataService: data, clock: () => builtAt });
  const before = await store.readQueue(username);
  const after = {
    ...before, passId: cards[0].passId, builtAt, firstBuiltAt: before.firstBuiltAt ?? builtAt,
    cards: ledger.merge(`${username}/triage-cards`, before.builtAt ? before.cards : null, cards, (card) => card.cardId), mailbox: null,
    preDone: { archived: turn(DONE, passes[0])[1] === 'archive' ? 1 : 0, closed: 0, kept: 0 },
  };
  if (!sameContent(before, after)) await store.writeQueue(username, after);

  const months = {};
  for (const date of passes) {
    const [kind, action, title] = turn(DONE, date);
    const ref = refFor(kind, `done__${date}`);
    const when = at(date, PASS_TIME);
    (months[new Date(when).toISOString().slice(0, 7)] ??= []).push({ id: `${PREFIX}log__${date}`, at: when, actor: 'system', passId: `${PREFIX}pass__${date}`, itemId: refId(ref), kind, ref, itemVersion: '1', action, inverse: null, dryRun: false, undoneAt: null, title });
  }
  // The window can leave a month between runs, so last month's file is checked too.
  for (const month of new Set([...Object.keys(months), today.slice(0, 7), shiftDate(today, -31).slice(0, 7)])) {
    const file = `apps/triage/log/${month}`;
    const existing = data.user.readStrict(file, username);
    if (!existing && !months[month]) continue;
    writeChanged(existing, ledger.merge(`${username}/${file}`, existing, months[month] ?? []).sort((a, b) => a.at - b.at), (rows) => data.user.writeAtomic(file, rows, username));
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
