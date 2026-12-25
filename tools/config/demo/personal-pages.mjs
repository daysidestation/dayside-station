/** Gratitude, weekly review recordings, notes and triage. */
import path from 'node:path';
import { YamlGratitudeDatastore } from '../../../__app_modules/personal/gratitude/server/adapters/persistence/YamlGratitudeDatastore.mjs';
import { FilesystemWeeklyReviewStore } from '../../../__app_modules/personal/weekly-review/server/adapters/persistence/FilesystemWeeklyReviewStore.mjs';
import { createYamlTriageStore } from '../../../__app_modules/personal/triage/server/adapters/YamlTriageStore.mjs';
import { cardIdFor, refId } from '../../../__app_modules/personal/triage/server/domain/triageItem.mjs';
import { NOTES_PATH } from '../../../__app_modules/personal/notes/server/adapters/YamlNoteRepository.mjs';
import { dateOf, readContent } from './content.mjs';
import { ACCOUNT, DOMAIN, PASS_TIME, triageItems, versionOf, writeMailbox } from './mailAndTodos.mjs';
import { PREFIX, SEED_MARK, hexId, isoAt, noLogger, sameContent, weekdayOf, writeChanged } from './personal-files.mjs';
import { HISTORY_DAYS, historyDates, scriptDay } from './script.mjs';
import { makeRandom, pick, shiftDate } from './random.mjs';

const GRATITUDE = readContent('personal/gratitude');
const { talks: TALKS } = readContent('personal/weekly-reviews');
const NOTES = readContent('personal/notes');
const TRIAGE = readContent('personal/triage');

function chosen(category, chance, { today, seed, timeZone, people, happened }) {
  const bank = GRATITUDE[category];
  const rows = [];
  for (const date of historyDates(today)) {
    for (const role of Object.keys(bank)) {
      if (!people[role]) continue;
      const random = makeRandom(`${seed}:${category}:${role}:${date}`);
      const daily = category === 'gratitude' && GRATITUDE.every_morning.includes(role);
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
  const picks = { gratitude: chosen('gratitude', 0.5, context), hopes: chosen('hopes', 0.15, context) };
  if (!dryRun) {
    const store = new YamlGratitudeDatastore({ dataService: data, logger: noLogger });
    for (const category of ['gratitude', 'hopes']) {
      const file = `gratitude/selections.${category}.yml`;
      const before = data.household.read(file);
      const merged = ledger.merge(file, before, picks[category]).sort((a, b) => String(b.datetime).localeCompare(String(a.datetime)));
      writeChanged(before, merged, (rows) => data.household.write(file, rows));

      const offered = data.household.read(`gratitude/options.${category}.yml`);
      const options = ledger.merge(`gratitude/options.${category}`, offered, GRATITUDE.suggestions[category].map((text) => ({ id: `${PREFIX}${hexId(`option:${text}`)}`, text })));
      if (offered == null || !sameContent(offered, options)) await store.setOptions(null, `options.${category}`, options);
    }
  }
  return picks.gratitude.length + picks.hopes.length;
}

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

/** The one whose turn it is on a day. */
const turn = (rows, date) => rows[scriptDay(date) % rows.length];
const longDate = (date) => new Intl.DateTimeFormat('en-US', { weekday: 'long', month: 'long', day: 'numeric', timeZone: 'UTC' }).format(new Date(`${date}T00:00:00Z`));

/** The short notes people jot down on most days, up to now. */
function dayNotes(role, { today, seed, timeZone, happened }) {
  if (!NOTES[role].short_notes) return [];
  const { notebook, time, chance, bodies } = NOTES[role].short_notes;
  return historyDates(today).flatMap((date) => {
    const at = isoAt(date, time, timeZone);
    if (!happened(at) || makeRandom(`${seed}:day-note:${role}:${date}`)() >= chance) return [];
    return [{ notebook, title: longDate(date), body: turn(bodies, date), at, date }];
  });
}

function seedNotes(context) {
  const { data, storyDay, timeZone, people, ledger, dryRun } = context;
  let count = 0;
  for (const [role, { notebooks }] of Object.entries(NOTES)) {
    const username = people[role];
    if (!username) continue;
    const bookId = (title) => hexId(`notebook:${role}:${title}`);
    const books = notebooks.map(({ title }) => ({ id: bookId(title), parent_id: '', title, seed: SEED_MARK }));
    const story = notebooks.flatMap(({ title: notebook, notes: rows }) => rows.map(({ title, date, body }) => ({ notebook, title, body, at: isoAt(dateOf(date, storyDay), '20:10', timeZone) })));
    const notes = [...story, ...dayNotes(role, context)].map(({ notebook, title, body, at, date }) => (
      { id: hexId(`note:${role}:${notebook}:${date ?? title}`), parent_id: bookId(notebook), title, body, created_time: Date.parse(at), updated_time: Date.parse(at), seed: SEED_MARK }));
    count += notes.length;
    if (dryRun) continue;
    const before = data.user.readStrict(NOTES_PATH, username);
    const after = { ...before, notebooks: ledger.merge(`${username}/notebooks`, before?.notebooks, books), notes: ledger.merge(`${username}/notes`, before?.notes, notes) };
    writeChanged(before, after, (value) => data.user.writeAtomic(NOTES_PATH, value, username));
  }
  return count;
}

/**
 * The queue and log that each morning's pass leaves behind: one mail and one todo a day.
 * `mode: off` keeps the scheduled pass from asking for a mailbox.
 */
async function seedTriage(context) {
  const { data, dataDir, today, timeZone, people, ledger, happened, dryRun } = context;
  const username = people.organizer;
  if (!username) return 0;
  const passes = historyDates(today).filter((date) => happened(isoAt(date, PASS_TIME, timeZone))).reverse();
  const at = (date, time) => Date.parse(isoAt(date, time, timeZone));
  const refFor = (kind, id) => (kind === 'email'
    ? { provider: 'gmail', accountId: username, kind: 'message', id }
    : { provider: 'todoist', accountId: ACCOUNT, kind: 'task', id });
  const items = triageItems(context);
  const cards = await Promise.all(items.map(async ({ kind, date, card, id, row, arrived }) => {
    const ref = refFor(kind, id);
    const itemId = refId(ref);
    const itemVersion = await versionOf({ kind, row }, { username, timeZone });
    return {
      cardId: cardIdFor(itemId, itemVersion), passId: `${PREFIX}pass__${date}`, createdAt: at(date, PASS_TIME) + (kind === 'todo' ? 1 : 0), itemId, kind, ref, itemVersion, step: card.step, urgent: card.urgent === true,
      choices: TRIAGE.choices[kind].map((choice) => ({ ...choice })), suggested: card.suggested, confidence: 0.7, why: card.why, preDo: null, status: 'open', ...(card.draft_reply ? { draftBody: card.draft_reply } : {}),
      ...(kind === 'todo' ? { domainId: DOMAIN } : {}),
      display: { title: card.title, ...(card.from ? { from: card.from } : {}), snippet: card.snippet, at: Date.parse(arrived), threadId: kind === 'email' ? id : null, url: null, source: card.source ?? 'Mail' },
      seed: SEED_MARK,
    };
  }));
  if (dryRun) return cards.length;
  writeMailbox(dataDir, username, items);
  if (!data.household.read('triage/config')) data.household.write('triage/config', { triage: { enabled: true, users: { [username]: { mode: 'off' } } } });

  const builtAt = at(passes[0], PASS_TIME);
  const store = createYamlTriageStore({ dataService: data, clock: () => builtAt });
  const before = await store.readQueue(username);
  const after = {
    ...before, passId: cards[0].passId, builtAt, firstBuiltAt: before.firstBuiltAt ?? builtAt,
    cards: ledger.merge(`${username}/triage-cards`, before.builtAt ? before.cards : null, cards, (card) => card.cardId), mailbox: null,
    preDone: { archived: turn(TRIAGE.already_done, passes[0]).action === 'archive' ? 1 : 0, closed: 0, kept: 0 },
  };
  if (!sameContent(before, after)) await store.writeQueue(username, after);

  const months = {};
  for (const date of passes) {
    const { kind, action, title } = turn(TRIAGE.already_done, date);
    const ref = refFor(kind, `${PREFIX}done__${date}`);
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
