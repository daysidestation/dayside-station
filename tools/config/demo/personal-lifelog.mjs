/** Four weeks of calendar, todos, music, check-ins, mail and shopping for the Life log. */
import { makeRandom, pick, shiftDate } from './random.mjs';
import { PREFIX, isoAt, weekdayOf, writeChanged } from './personal-files.mjs';
import { HISTORY_DAYS, scriptDay } from './script.mjs';

/** Life measures where time went from these people's calendars, so theirs go back further. */
const LIFE_DAYS = 98;
const HAS_LIFE_PLAN = new Set(['organizer', 'rider', 'archer']);
const WEEKDAYS_ONLY = new Set(['Teaching', 'Boatyard', 'School']);

// role: [calendar, chance per day, [[summary, time, hours, place]]]
const CALENDAR = {
  organizer: [
    ['Family', 0.62, [['Supper together', '6:00 PM', 1, 'Home'], ['Reading aloud', '7:30 PM', 0.5, 'Home'], ['Family meeting', '5:00 PM', 0.5, 'Kitchen table'], ['Board game night', '7:00 PM', 1.5, 'Home']]],
    ['Teaching', 0.5, [['Lesson planning', '8:30 AM', 1, 'Desk'], ['Fractions lesson', '10:00 AM', 1, 'School table'], ['Portfolio check', '2:00 PM', 1, 'School table']]],
    ['Neighbors', 0.2, [['Soup to a neighbor', '4:00 PM', 1, 'Next door'], ['Library volunteer hour', '3:00 PM', 1, 'Village library']]],
    ['Health', 0.3, [['Morning walk', '7:00 AM', 0.75, 'Harbor path'], ['Stretching', '6:45 AM', 0.25, 'Home']]],
    ['Rest', 0.12, [['An hour with a book', '8:30 PM', 1, 'Home'], ['Tea on the porch', '3:30 PM', 0.5, 'Porch']]],
  ],
  rider: [
    ['Rides', 0.45, [['Harbor loop', '6:15 AM', 1, 'Harbor path'], ['Hill repeats', '6:00 AM', 1, 'Lighthouse hill'], ['Easy spin', '6:30 AM', 0.75, 'Garage']]],
    ['Family', 0.4, [['Supper together', '6:00 PM', 1, 'Home'], ['Bike repair with the kids', '4:30 PM', 1, 'Garage'], ['Pancake duty', '7:30 AM', 1, 'Kitchen']]],
    ['Boatyard', 0.36, [['Hull inspection', '9:00 AM', 2, 'Boatyard'], ['Crew meeting', '8:00 AM', 0.5, 'Boatyard'], ['Sail loft visit', '1:00 PM', 1, 'Boatyard']]],
    ['Garden', 0.16, [['Weed the spinach bed', '5:00 PM', 0.5, 'Back garden'], ['Water the greens', '7:00 AM', 0.25, 'Back garden']]],
  ],
  archer: [
    ['Archery', 0.45, [['Target practice', '4:00 PM', 1, 'Far field'], ['Fletching repairs', '4:30 PM', 0.5, 'Garage']]],
    ['School', 0.6, [['History reading', '10:00 AM', 1, 'School table'], ['Geometry of an arc', '11:00 AM', 1, 'School table'], ['Essay draft', '1:00 PM', 1, 'School table']]],
    ['Giving', 0.16, [['Deliver coins to the food shelf', '3:00 PM', 0.5, 'Village hall'], ['Carry groceries for a neighbor', '3:30 PM', 0.5, 'Next door']]],
    ['Family', 0.3, [['Supper together', '6:00 PM', 1, 'Home'], ['Board game night', '7:00 PM', 1.5, 'Home']]],
  ],
  detective: [
    ['Chess', 0.35, [['Chess by the fire', '8:00 PM', 1, 'Guest room'], ['Endgame study', '9:00 AM', 1, 'Guest room']]],
    ['Inquiries', 0.3, [['Observe the biscuit tin', '2:00 PM', 1, 'Kitchen'], ['Interview the household', '11:00 AM', 1, 'Living room'], ['Compare boot prints', '10:00 AM', 0.5, 'Back step']]],
  ],
};
const TODOS = {
  organizer: ['Mail the electric bill', 'Order more graph paper', 'Label the lunch boxes', 'Book two dentist visits', 'Return library books', "Plan next week's lessons", 'Sort outgrown coats', 'Refill the first aid box'],
  rider: ['Oil the chain', 'Patch the spare tube', 'Pick spinach before it bolts', 'Sharpen the kitchen knives', 'Fix the squeaky gate', 'Order brake pads', 'Sweep the garage'],
  archer: ['Wax the bowstring', 'Find the arrow in the hedge', 'Finish the essay', 'Count the giving jar', 'Return the borrowed whetstone'],
  detective: ['Label the soil samples', 'Return the magnifying glass', 'Write up the biscuit matter', 'Solve the Sunday puzzle in ink'],
};
const MUSIC = [
  ['Clair de lune', 'Claude Debussy', 'Suite bergamasque'], ['Gymnopedie No. 1', 'Erik Satie', 'Three Gymnopedies'],
  ['The Entertainer', 'Scott Joplin', 'Rags for Piano'], ['Maple Leaf Rag', 'Scott Joplin', 'Rags for Piano'],
  ['Morning Mood', 'Edvard Grieg', 'Peer Gynt'], ['The Swan', 'Camille Saint-Saens', 'Carnival of the Animals'],
  ['Prelude in E minor', 'Frederic Chopin', 'Preludes'], ['Traumerei', 'Robert Schumann', 'Scenes from Childhood'],
];
const PLACES = [
  ['Village Library', 'Library', 'Left with more books than arms.'], ['Green Valley Market', 'Grocery', 'They had the good spinach.'],
  ['Harbor Overlook', 'Scenic lookout', 'Windy enough to steal a hat.'], ['Corner Bakery', 'Bakery', 'Honey rolls gone by nine.'],
  ['Lighthouse Hill', 'Trail', 'Up was slow. Down was not.'], ['Village Hall', 'Community center', 'The chairs squeak in two keys.'],
];
const MAIL = [
  ['received', 'Village Library', 'desk@library.example', 'Three holds are ready', 'Your books are on the shelf by the door until Friday.'],
  ['received', 'Music Studio', 'office@music-studio.example', 'Recital order for this month', 'Your pianist plays fourth, after the violin duet.'],
  ['sent', 'Music Studio', 'office@music-studio.example', 'Re: Recital order', 'Fourth is fine. There may be whistling.'],
  ['received', 'Boatyard Office', 'crew@boatyard.example', 'Tide table for next week', 'Low water moves to mid-morning, so we start early on Tuesday.'],
  ['sent', 'A neighbor', 'neighbor@village.example', 'Soup on the step', 'The pot is hot. The lid sticks. Keep the bread.'],
];
const SHOPS = [
  ['Green Valley Market', ['Spinach, three bunches', 'Oats', 'Milk', 'Honey, large jar'], 38.4], ['Paper Lane', ['Sketch pad', 'Soft pencils'], 14.25],
  ['Hardware & Home', ['Bike tube', 'Gate hinge', 'Chain oil'], 27.8], ['Corner Bakery', ['Honey rolls', 'Rye loaf'], 11.5],
];
// A two-week round of plans: day of the round (0 and 7 are Mondays), time, what, calendar.
const PLANS = [
  [1, '4:00 PM', 'Library books due', 'Family'], [3, '6:00 PM', 'Recital rehearsal', 'Family'], [4, '9:30 AM', 'Dentist for two', 'Health'],
  [7, '10:00 AM', 'Portfolio day', 'Teaching'], [11, '5:30 PM', 'Village potluck', 'Neighbors'], [12, '2:00 PM', 'Rowing practice', 'Neighbors'],
];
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
    CALENDAR[role].forEach(([calendarName, chance, events], slot) => {
      if (random() >= chance || (weekend && WEEKDAYS_ONLY.has(calendarName))) return;
      const [summary, time, duration, location] = pick(random, events);
      add(out.calendar, date, { id: id('event', slot), date, time, summary, duration, location, calendarName, allday: false });
    });
    if (offset <= -HISTORY_DAYS) continue;
    if (random() < 0.5) {
      const action = random() < 0.7 ? 'completed' : 'created';
      const row = { id: id('todo', 0), content: pick(random, TODOS[role]), action, time: isoAt(date, pick(random, ['09:10', '13:40', '16:20']), timeZone) };
      if (happened(row.time)) add(out.todoist, date, row);
    }
    if (random() < 0.35) {
      const count = 1 + Math.floor(random() * 3);
      for (let slot = 0; slot < count; slot += 1) {
        const [title, artist, album] = pick(random, MUSIC);
        if (by(`19:${10 + slot * 6}`)) out.lastfm.push({ id: id('track', slot), timestamp: Date.parse(isoAt(date, `19:${10 + slot * 6}`, timeZone)) / 1000, title, artist, album });
      }
    }
    if (random() < 0.2) {
      const [name, category, shout] = pick(random, PLACES);
      if (by('15:40')) out.checkins.push({ id: id('place', 0), date, createdAt: isoAt(date, '15:40', timeZone), venue: { name, category }, location: { address: null, city: 'The village', state: null }, shout, photos: [] });
    }
    if (!parent) continue;
    if (random() < 0.3) {
      const [category, name, address, subject, snippet] = pick(random, MAIL);
      if (by('10:00')) add(out.gmail, date, { id: id('mail', 0), category, [category === 'sent' ? 'to' : 'from']: `${name} <${address}>`, subject, snippet });
    }
    if (random() < 0.2) {
      const [merchant, items, total] = pick(random, SHOPS);
      if (by('15:00')) out.receipts.push({ order_id: id('shop', 0), date, merchant, total, items: items.map((name) => ({ name })) });
    }
  }
  return out;
}

export async function seedLifelog(context) {
  const { data, today, timeZone, people, ledger, dryRun } = context;
  let entries = 0;
  for (const role of Object.keys(CALENDAR)) {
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
      const upcoming = Array.from({ length: 14 }, (_, days) => shiftDate(today, days + 1)).flatMap((date) => PLANS
        .filter(([day]) => day === scriptDay(date) % 14)
        .map(([, time, summary, calendarName]) => ({ id: `${PREFIX}upcoming__${date}`, date, time, summary, calendarName, allday: false, startDateTime: isoAt(date, time, timeZone) })));
      update('current/calendar', (before, key) => ledger.merge(key, before, upcoming));
    }
  }
  return { lifelogEntries: entries };
}
