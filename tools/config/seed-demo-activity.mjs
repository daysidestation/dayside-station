#!/usr/bin/env node
/**
 * Refresh rolling synthetic calendar and journal activity for the rendered
 * demo household. No model or network calls are used; a fixed authored bank
 * plus the current local date determines the activity.
 */
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { parse, stringify } from 'yaml';
import { makeRandom, pick } from './demo/random.mjs';
import { localStamp, localToIso } from './demo/localTime.mjs';
import { scriptDay } from './demo/script.mjs';
import { openLedger, writeChanged } from './demo/personal-files.mjs';
import { seedFinance } from './demo/finance.mjs';
import { seedFitness } from './demo/fitness.mjs';
import { seedHealth } from './demo/health.mjs';
import { seedAdmin } from './demo/admin.mjs';
import { seedGames } from './demo/games.mjs';
import { seedMedia } from './demo/media.mjs';
import { seedPortraits } from './demo/portraits.mjs';
import { seedScreens } from './demo/screens.mjs';
import { seedHousehold } from './demo/household.mjs';
import { seedPersonal } from './demo/personal.mjs';
import { seedPiano } from './demo/piano.mjs';
import { seedSchool } from './demo/school.mjs';

/** One writer per area. Each returns the counts it wrote. */
const AREAS = { finance: seedFinance, fitness: seedFitness, health: seedHealth, piano: seedPiano, school: seedSchool, personal: seedPersonal, household: seedHousehold, media: seedMedia, screens: seedScreens, games: seedGames, admin: seedAdmin, portraits: seedPortraits };

const TOO_YOUNG_TO_WRITE = 'winnie';
const MARKER_NAME = 'demo-seed.marker';
const MARKER_VALUE = 'dayside-demo-seed-v1';
const SEED_ID_PREFIX = 'dayside-demo-seed__';
const DEFAULT_PAST_DAYS = 14;
const DEFAULT_FUTURE_DAYS = 14;

const DAILY_BANK = {
  0: [
    { summary: 'Weekly plan', time: '17:30', minutes: 30, colorId: '#33b679' },
    { summary: 'Family reading hour', time: '10:30', minutes: 45, colorId: '#7986cb' },
    { summary: 'Art and sketching', time: '15:00', minutes: 60, colorId: '#e67c73' },
  ],
  1: [
    { summary: 'School reading', time: '16:00', minutes: 40, colorId: '#4285f4' },
    { summary: 'Piano practice', time: '17:00', minutes: 30, colorId: '#8e24aa' },
    { summary: 'Evening walk', time: '18:00', minutes: 35, colorId: '#33b679' },
  ],
  2: [
    { summary: 'Creative writing', time: '16:15', minutes: 45, colorId: '#7986cb' },
    { summary: 'Fitness circuit', time: '17:30', minutes: 35, colorId: '#4285f4' },
    { summary: 'Library visit', time: '15:30', minutes: 60, colorId: '#e67c73' },
  ],
  3: [
    { summary: 'Piano practice', time: '16:30', minutes: 35, colorId: '#8e24aa' },
    { summary: 'Science project', time: '17:00', minutes: 45, colorId: '#4285f4' },
    { summary: 'Family game', time: '18:00', minutes: 50, colorId: '#f4511e' },
  ],
  4: [
    { summary: 'Lesson review', time: '16:00', minutes: 40, colorId: '#4285f4' },
    { summary: 'Stretch and move', time: '17:30', minutes: 30, colorId: '#33b679' },
    { summary: 'Art workshop', time: '15:45', minutes: 50, colorId: '#e67c73' },
  ],
  5: [
    { summary: 'Week in review', time: '17:00', minutes: 25, colorId: '#7986cb' },
    { summary: 'Music practice', time: '16:30', minutes: 35, colorId: '#8e24aa' },
    { summary: 'Movie night', time: '19:00', minutes: 100, colorId: '#f4511e' },
  ],
  6: [
    { summary: 'Park walk', time: '10:30', minutes: 50, colorId: '#33b679' },
    { summary: 'Piano practice', time: '14:00', minutes: 35, colorId: '#8e24aa' },
    { summary: 'Reading hour', time: '15:30', minutes: 45, colorId: '#7986cb' },
  ],
};

const EXTRA_BANK = [
  { summary: 'Garden project', time: '11:00', minutes: 45, colorId: '#33b679' },
  { summary: 'Board game session', time: '16:00', minutes: 50, colorId: '#f4511e' },
  { summary: 'Listening practice', time: '18:00', minutes: 25, colorId: '#8e24aa' },
  { summary: 'Nature journal', time: '15:00', minutes: 30, colorId: '#7986cb' },
  { summary: 'Movement break', time: '13:30', minutes: 20, colorId: '#4285f4' },
];

const JOURNAL_BANK = [
  'I finished a focused reading session and saved one idea to revisit.',
  'I practiced a short music passage and noticed a smoother transition.',
  'I tried a new movement routine and recorded how it felt.',
  'I worked through a lesson and wrote down the next small step.',
  'I spent time making something and noted what I want to try next.',
  'I reviewed the week and picked one goal for tomorrow.',
  'I listened to a new piece of music and wrote down what stood out.',
  'I took a walk and saved a few observations from the day.',
  'I tried a puzzle and wrote down the strategy that helped.',
  'I read a chapter and marked a passage to discuss later.',
  'I practiced a skill slowly, then repeated it at a comfortable pace.',
  'I made a simple plan for the next few days.',
];

function usage() {
  return [
    'Usage: node tools/config/seed-demo-activity.mjs --data-dir <rendered-demo-data> [options]',
    '',
    'Options:',
    '  --media-dir=<folder>   Also write generated pictures, sounds and clips here',
    '  --seed=<text>          Authored-bank selection seed (default: dayside-demo-v1)',
    '  --now=<date and time>  Generate as if it were this moment (default: now)',
    '  --today=YYYY-MM-DD     Generate as if it were 9 pm on this date',
    '  --past-days=<number>   Calendar days before today (default: 14)',
    '  --future-days=<number> Calendar days after today (default: 14)',
    '  --areas=<names>        Only these areas, comma separated: ' + Object.keys(AREAS).join(', '),
    '  --dry-run              Print counts without writing files',
  ].join('\n');
}

function parseArgs(argv) {
  const options = {
    dataDir: null,
    mediaDir: null,
    areas: Object.keys(AREAS),
    seed: 'dayside-demo-v1',
    today: null,
    now: null,
    pastDays: DEFAULT_PAST_DAYS,
    futureDays: DEFAULT_FUTURE_DAYS,
    dryRun: false,
  };

  const args = [...argv];
  while (args.length > 0) {
    let arg = args.shift();
    // Accept "--name value" as well as "--name=value".
    if (/^--(data-dir|media-dir|areas|seed|today|now|past-days|future-days)$/.test(arg)) {
      if (args.length === 0 || args[0].startsWith('--')) throw new Error(arg + ' needs a value');
      arg += '=' + args.shift();
    }
    if (arg === '--help' || arg === '-h') {
      console.log(usage());
      process.exit(0);
    }
    if (arg === '--dry-run') {
      options.dryRun = true;
      continue;
    }
    const match = arg.match(/^--(data-dir|media-dir|areas|seed|today|now|past-days|future-days)=(.*)$/);
    if (!match) throw new Error('Unknown option: ' + arg);
    const [, key, value] = match;
    if (key === 'data-dir') options.dataDir = value;
    else if (key === 'media-dir') options.mediaDir = value;
    else if (key === 'areas') options.areas = value.split(',').map((name) => name.trim()).filter(Boolean);
    else if (key === 'seed') options.seed = value;
    else if (key === 'today') options.today = value;
    else if (key === 'now') options.now = value;
    else if (key === 'past-days') options.pastDays = Number(value);
    else if (key === 'future-days') options.futureDays = Number(value);
  }

  if (!options.dataDir) throw new Error('--data-dir is required');
  const unknown = options.areas.filter((name) => !Object.hasOwn(AREAS, name));
  if (unknown.length) throw new Error('Unknown area: ' + unknown.join(', ') + '. Choose from ' + Object.keys(AREAS).join(', '));
  for (const [name, value] of [['past-days', options.pastDays], ['future-days', options.futureDays]]) {
    if (!Number.isInteger(value) || value < 0 || value > 365) {
      throw new Error('--' + name + ' must be an integer from 0 to 365');
    }
  }
  if (options.today && !/^\d{4}-\d{2}-\d{2}$/.test(options.today)) {
    throw new Error('--today must use YYYY-MM-DD');
  }
  return options;
}

function readYaml(filePath, fallback) {
  if (!fs.existsSync(filePath)) return fallback;
  return parse(fs.readFileSync(filePath, 'utf8')) ?? fallback;
}

function datePartsInZone(date, timeZone) {
  const parts = new Intl.DateTimeFormat('en-CA', {
    timeZone,
    year: 'numeric',
    month: '2-digit',
    day: '2-digit',
  }).formatToParts(date);
  const value = Object.fromEntries(parts.map((part) => [part.type, part.value]));
  return value;
}

function todayInZone(now, timeZone) {
  const parts = datePartsInZone(now, timeZone);
  return parts.year + '-' + parts.month + '-' + parts.day;
}

function validateDate(date) {
  const parsed = new Date(date + 'T00:00:00.000Z');
  if (Number.isNaN(parsed.getTime()) || parsed.toISOString().slice(0, 10) !== date) {
    throw new Error('Invalid local date: ' + date);
  }
  return parsed;
}

function addDays(date, amount) {
  const next = new Date(date.getTime());
  next.setUTCDate(next.getUTCDate() + amount);
  return next.toISOString().slice(0, 10);
}

function zonedTimestamp(date, time, timeZone) {
  const [year, month, day] = date.split('-').map(Number);
  const [hour, minute] = time.split(':').map(Number);
  const target = Date.UTC(year, month - 1, day, hour, minute, 0);
  let guess = target;
  for (let iteration = 0; iteration < 3; iteration += 1) {
    const parts = new Intl.DateTimeFormat('en-CA', {
      timeZone,
      year: 'numeric',
      month: '2-digit',
      day: '2-digit',
      hour: '2-digit',
      minute: '2-digit',
      second: '2-digit',
      hourCycle: 'h23',
    }).formatToParts(new Date(guess));
    const values = Object.fromEntries(parts.map((part) => [part.type, part.value]));
    const represented = Date.UTC(
      Number(values.year),
      Number(values.month) - 1,
      Number(values.day),
      Number(values.hour),
      Number(values.minute),
      Number(values.second),
    );
    guess += target - represented;
  }
  return new Date(guess);
}

function formatCalendarDateTime(date, time, timeZone) {
  return zonedTimestamp(date, time, timeZone).toISOString();
}

function calendarEvent(date, template, slot, users, timeZone, random) {
  const duration = template.minutes;
  const [hour, minute] = template.time.split(':').map(Number);
  const endTotal = hour * 60 + minute + duration;
  const endTime = String(Math.floor(endTotal / 60) % 24).padStart(2, '0')
    + ':' + String(endTotal % 60).padStart(2, '0');
  const attendeeCount = template.summary.startsWith('Family') && users.length > 1 ? 2 : 1;
  const attendeeUsers = [];
  while (attendeeUsers.length < Math.min(attendeeCount, users.length)) {
    const user = pick(random, users);
    if (!attendeeUsers.some((existing) => existing.id === user.id)) attendeeUsers.push(user);
  }
  return {
    id: SEED_ID_PREFIX + 'calendar__' + date + '__' + slot,
    summary: template.summary,
    start: { dateTime: formatCalendarDateTime(date, template.time, timeZone), timeZone },
    end: { dateTime: formatCalendarDateTime(date, endTime, timeZone), timeZone },
    attendees: attendeeUsers.map((user) => ({
      email: user.id + '@demo.local',
      displayName: user.name,
      responseStatus: 'accepted',
    })),
    colorId: template.colorId,
    status: 'confirmed',
  };
}

function generateCalendarEvents(today, options, users, timeZone) {
  const events = [];
  for (let offset = -options.pastDays; offset <= options.futureDays; offset += 1) {
    const date = addDays(today, offset);
    const random = makeRandom(options.seed + ':calendar:' + date);
    const weekday = new Date(date + 'T00:00:00.000Z').getUTCDay();
    const bank = DAILY_BANK[weekday];
    const selected = [pick(random, bank)];
    if (random() < 0.28) selected.push(pick(random, EXTRA_BANK));
    selected.forEach((template, index) => {
      events.push(calendarEvent(date, template, index, users, timeZone, random));
    });
  }
  return events.sort((a, b) => a.start.dateTime.localeCompare(b.start.dateTime));
}

function generateJournalMessages(today, now, options, users, timeZone) {
  const messages = [];
  const writers = users.filter((user) => user.id !== TOO_YOUNG_TO_WRITE);
  const days = Math.min(options.pastDays, 13);
  for (let offset = -days; offset <= 0; offset += 1) {
    const date = addDays(today, offset);
    const random = makeRandom(options.seed + ':journal:' + date);
    const writtenAt = zonedTimestamp(date, '19:00', timeZone);
    if (writtenAt > now) continue;
    // By date, so a past entry keeps its writer when the calendar moves on.
    const user = writers[scriptDay(date) % writers.length];
    const messageId = SEED_ID_PREFIX + 'journal__' + user.id + '__' + date + '__0';
    messages.push({
      id: messageId,
      role: 'user',
      content: pick(random, JOURNAL_BANK),
      senderId: user.id,
      senderName: user.name,
      timestamp: writtenAt.toISOString(),
    });
  }
  return messages.sort((a, b) => b.timestamp.localeCompare(a.timestamp));
}

function userProfiles(dataDir, household) {
  const ids = household.users ?? household.members;
  if (!Array.isArray(ids) || ids.length === 0) throw new Error('demo household has no users array');
  return ids.map((id) => {
    if (!/^[a-z0-9][a-z0-9-]*$/.test(id)) throw new Error('Unsafe demo username: ' + id);
    const profile = readYaml(path.join(dataDir, 'users', id, 'profile.yml'), {});
    return {
      id,
      name: profile.display_name || profile.name || id.replaceAll('-', ' '),
    };
  });
}

// Quoted, because the app's YAML reader turns a bare timestamp into a Date.
const toYaml = (value) => stringify(value, { defaultStringType: 'QUOTE_DOUBLE', defaultKeyType: 'PLAIN' });

function writeAtomically(filePath, contents) {
  fs.mkdirSync(path.dirname(filePath), { recursive: true });
  const temporaryPath = filePath + '.tmp-' + process.pid;
  fs.writeFileSync(temporaryPath, contents, { mode: 0o600 });
  fs.renameSync(temporaryPath, filePath);
}

function writeCalendar(dataDir, events, ledger, dryRun) {
  const filePath = path.join(dataDir, 'household', 'calendar', 'calendar.yml');
  const existing = readYaml(filePath, null);
  if (existing && !Array.isArray(existing)) throw new Error('Expected calendar.yml to contain an event array');
  const merged = ledger.merge('calendar', existing, events).sort((a, b) => {
    const aTime = a.start?.dateTime || a.start?.date || '';
    const bTime = b.start?.dateTime || b.start?.date || '';
    return aTime.localeCompare(bTime);
  });
  if (!dryRun) writeChanged(existing, merged, (rows) => writeAtomically(filePath, toYaml(rows)));
  return { filePath, kept: Math.max(0, merged.length - events.length), generated: events.length };
}

function writeJournals(dataDir, messages, users, ledger, dryRun) {
  const generatedByUser = new Map();
  for (const message of messages) {
    if (!generatedByUser.has(message.senderId)) generatedByUser.set(message.senderId, []);
    generatedByUser.get(message.senderId).push(message);
  }
  const results = [];
  for (const user of users) {
    const generated = generatedByUser.get(user.id) || [];
    const filePath = path.join(dataDir, 'users', user.id, 'lifelog', 'journalist', 'messages.yml');
    const exists = fs.existsSync(filePath);
    if (!exists && generated.length === 0) continue;
    const document = readYaml(filePath, { messages: [] });
    if (!Array.isArray(document.messages)) throw new Error('Expected messages.yml to contain a messages array: ' + filePath);
    const before = exists ? document : null;
    const merged = ledger.merge('journal/' + user.id, before?.messages, generated).sort((a, b) => b.timestamp.localeCompare(a.timestamp));
    if (!dryRun && (exists || generated.length > 0)) {
      writeChanged(before, { ...document, messages: merged }, (value) => writeAtomically(filePath, toYaml(value)));
    }
    results.push({ filePath, kept: Math.max(0, merged.length - generated.length), generated: generated.length });
  }
  return results;
}

/** "3 songs, 2 films"; an area made of parts lists each part's own counts. */
function describeCounts(counts) {
  return Object.entries(counts ?? {}).map(([what, count]) => (
    count && typeof count === 'object' ? what + ' (' + describeCounts(count) + ')' : count + ' ' + what
  )).join(', ');
}

async function main() {
  const options = parseArgs(process.argv.slice(2));
  const dataDir = path.resolve(options.dataDir);
  const marker = path.join(dataDir, MARKER_NAME);
  if (!fs.existsSync(marker) || fs.readFileSync(marker, 'utf8').trim() !== MARKER_VALUE) {
    throw new Error('Refusing to seed: rendered demo marker is missing or invalid: ' + marker);
  }
  const householdPath = path.join(dataDir, 'household', 'household.yml');
  if (!fs.existsSync(householdPath)) throw new Error('Rendered demo household is missing household/household.yml');
  const household = readYaml(householdPath, {});
  const system = readYaml(path.join(dataDir, 'system', 'config', 'system.yml'), {});
  const timeZone = system.timezone || 'America/Los_Angeles';
  try {
    new Intl.DateTimeFormat('en-CA', { timeZone });
  } catch {
    throw new Error('Invalid household time zone: ' + timeZone);
  }
  // --now fixes the moment; --today alone means that day's evening; neither means this moment.
  const now = options.now ? new Date(options.now) : options.today ? null : new Date();
  if (now && Number.isNaN(now.getTime())) throw new Error('--now must be a date and time, such as 2026-12-22T13:00:00-05:00');
  const today = options.today || todayInZone(now, timeZone);
  const todayDate = validateDate(today);

  const users = userProfiles(dataDir, household);
  const events = generateCalendarEvents(todayDate, options, users, timeZone);
  const moment = now ?? new Date(localToIso(localStamp(today, 21 * 60), timeZone));
  const messages = generateJournalMessages(todayDate, moment, options, users, timeZone);
  const ledger = openLedger(dataDir, 'activity');
  const calendarResult = writeCalendar(dataDir, events, ledger, options.dryRun);
  const journalResults = writeJournals(dataDir, messages, users, ledger, options.dryRun);
  if (!options.dryRun) ledger.save();

  const context = {
    dataDir, mediaDir: options.mediaDir ? path.resolve(options.mediaDir) : undefined,
    today, now: moment, seed: options.seed, timeZone, users, dryRun: options.dryRun,
  };
  const areas = {};
  const failed = [];
  for (const [name, write] of Object.entries(AREAS)) {
    if (!options.areas.includes(name)) continue;
    // One broken area leaves the others with today's data.
    try { areas[name] = await write(context); } catch (error) { failed.push(name + ': ' + error.message); }
  }

  console.log((options.dryRun ? 'Would write' : 'Wrote') + ' rolling demo activity');
  console.log('  local date: ' + today + ' (' + timeZone + ')');
  console.log('  calendar: ' + calendarResult.generated + ' generated, ' + calendarResult.kept + ' preserved');
  console.log('  journal: ' + messages.length + ' generated across ' + journalResults.length + ' users');
  for (const [name, counts] of Object.entries(areas)) {
    console.log('  ' + name + ': ' + describeCounts(counts));
  }
  console.log('  seed: ' + options.seed);
  if (failed.length) throw new Error(failed.join('; '));
}

try {
  await main();
} catch (error) {
  console.error('Demo activity seed failed: ' + error.message);
  process.exitCode = 1;
}
