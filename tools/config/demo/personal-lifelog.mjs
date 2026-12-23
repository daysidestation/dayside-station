/** Four weeks of calendar, todos, music, check-ins, mail and shopping for the Life log. */
import { makeRandom, pick, shiftDate } from './random.mjs';
import { readContent } from './content.mjs';
import { PREFIX, isoAt, weekdayOf, writeChanged } from './personal-files.mjs';
import { HISTORY_DAYS, scriptDay } from './script.mjs';

/** Life measures where time went from these people's calendars, so theirs go back further. */
const LIFE_DAYS = 98;
const HAS_LIFE_PLAN = new Set(['organizer', 'rider', 'archer']);
const { calendars: CALENDARS, coming_up: COMING_UP } = readContent('personal/calendars');
const LOG = readContent('personal/lifelog');
const WEEKDAYS = ['Monday', 'Tuesday', 'Wednesday', 'Thursday', 'Friday', 'Saturday', 'Sunday'];
const parentOf = (role) => role === 'organizer' || role === 'rider';

const add = (days, date, row) => { (days[date] ??= []).push(row); };

function buildFor(role, { today, seed, timeZone, happened }) {
  const out = { calendar: {}, todoist: {}, gmail: {}, lastfm: [], checkins: [], receipts: [] };
  const parent = parentOf(role);
  const past = HAS_LIFE_PLAN.has(role) ? LIFE_DAYS : HISTORY_DAYS;
  for (let offset = 1 - past; offset <= 0; offset += 1) {
    const date = shiftDate(today, offset);
    // Each day has its own draw, so a past day never changes when the window moves.
    const random = makeRandom(`${seed}:lifelog:${role}:${date}`);
    const id = (kind, slot) => `${PREFIX}${kind}__${role}__${date}__${slot}`;
    const by = (time) => happened(isoAt(date, time, timeZone));
    const weekend = [0, 6].includes(weekdayOf(date));
    CALENDARS[role].forEach(({ calendar: calendarName, chance, weekdays_only: weekdaysOnly, events }, slot) => {
      if (random() >= chance || (weekend && weekdaysOnly)) return;
      const { summary, time, hours: duration, place: location } = pick(random, events);
      add(out.calendar, date, { id: id('event', slot), date, time, summary, duration, location, calendarName, allday: false });
    });
    if (offset <= -HISTORY_DAYS) continue;
    if (random() < 0.5) {
      const action = random() < 0.7 ? 'completed' : 'created';
      const row = { id: id('todo', 0), content: pick(random, LOG.todos[role]), action, time: isoAt(date, pick(random, ['09:10', '13:40', '16:20']), timeZone) };
      if (happened(row.time)) add(out.todoist, date, row);
    }
    if (random() < 0.35) {
      const count = 1 + Math.floor(random() * 3);
      for (let slot = 0; slot < count; slot += 1) {
        const { title, artist, album } = pick(random, LOG.music);
        if (by(`19:${10 + slot * 6}`)) out.lastfm.push({ id: id('track', slot), timestamp: Date.parse(isoAt(date, `19:${10 + slot * 6}`, timeZone)) / 1000, title, artist, album });
      }
    }
    if (random() < 0.2) {
      const { name, category, comment: shout } = pick(random, LOG.places);
      if (by('15:40')) out.checkins.push({ id: id('place', 0), date, createdAt: isoAt(date, '15:40', timeZone), venue: { name, category }, location: { address: null, city: 'The village', state: null }, shout, photos: [] });
    }
    if (!parent) continue;
    if (random() < 0.3) {
      const { direction: category, name, address, subject, snippet } = pick(random, LOG.mail);
      if (by('10:00')) add(out.gmail, date, { id: id('mail', 0), category, [category === 'sent' ? 'to' : 'from']: `${name} <${address}>`, subject, snippet });
    }
    if (random() < 0.2) {
      const { shop: merchant, items, total } = pick(random, LOG.shopping);
      if (by('15:00')) out.receipts.push({ order_id: id('shop', 0), date, merchant, total, items: items.map((item) => ({ name: item })) });
    }
  }
  return out;
}

export async function seedLifelog(context) {
  const { data, today, timeZone, people, ledger, dryRun } = context;
  let entries = 0;
  for (const role of Object.keys(CALENDARS)) {
    const username = people[role];
    if (!username) continue;
    const built = buildFor(role, context);
    for (const rows of Object.values(built)) entries += Array.isArray(rows) ? rows.length : Object.values(rows).flat().length;
    if (dryRun) continue;
    const update = (file, merge) => {
      const before = data.user.read(file, username);
      writeChanged(before, merge(before, `${username}/${file}`), (value) => data.user.write(file, value, username));
    };
    for (const file of ['calendar', 'todoist', 'gmail']) {
      if (file !== 'gmail' || parentOf(role)) update(`lifelog/${file}`, (before, key) => ledger.mergeDays(key, before, built[file]));
    }
    update('lifelog/lastfm', (before, key) => ledger.merge(key, before, built.lastfm).sort((a, b) => b.timestamp - a.timestamp));
    update('lifelog/checkins', (before, key) => ledger.merge(key, before, built.checkins));
    if (parentOf(role)) update('lifelog/shopping', (before, key) => ({ ...before, receipts: ledger.merge(key, before?.receipts, built.receipts) }));
    if (role === 'organizer') {
      const upcoming = Array.from({ length: 14 }, (_, days) => shiftDate(today, days + 1)).flatMap((date) => COMING_UP
        .filter(({ week, weekday }) => (week - 1) * 7 + WEEKDAYS.indexOf(weekday) === scriptDay(date) % 14)
        .map(({ time, summary, calendar: calendarName }) => ({ id: `${PREFIX}upcoming__${date}`, date, time, summary, calendarName, allday: false, startDateTime: isoAt(date, time, timeZone) })));
      update('current/calendar', (before, key) => ledger.merge(key, before, upcoming));
    }
  }
  return { lifelogEntries: entries };
}
