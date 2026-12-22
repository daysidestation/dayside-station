/** The feed (headlines, articles, books, tasks) and the village newspaper. */
import { YamlHeadlineCacheStore } from '../../../__backend/src/1_adapters/persistence/yaml/YamlHeadlineCacheStore.mjs';
import { SAVED_ARTICLES_PATH } from '../../../__app_modules/media/feed/server/adapters/persistence/YamlSavedArticleStore.mjs';
import { YamlEditionDatastore } from '../../../__app_modules/media/newsreporter/server/adapters/persistence/YamlEditionDatastore.mjs';
import { NewspaperRenderer } from '../../../__app_modules/media/newsreporter/server/rendering/NewspaperRenderer.mjs';
import { buildLayout, fitLayout } from '../../../__app_modules/media/newsreporter/server/application/edition/editionLayout.mjs';
import { parseEditionConfig } from '../../../__app_modules/media/newsreporter/server/application/edition/editionConfig.mjs';
import { ARTICLES, BOOKS, SOURCES, TASKS } from './personal-articles.mjs';
import { PREFIX, SEED_MARK, dayNumber, hexId, isoAt, noLogger, sameContent, writeChanged } from './personal-files.mjs';
import { historyDates, scriptDay } from './script.mjs';
import { makeRandom, pick, shiftDate } from './random.mjs';

const READERS = ['organizer', 'rider', 'archer', 'detective'];
// When each of a day's stories comes out, and when a second paper repeats it. The first makes the morning paper.
const PRESS_TIMES = [['05:20', '06:35'], ['12:15', '13:30'], ['17:40', '18:55']];
/** Days of news in the feed before the articles come round again. */
const FEED_DAYS = Math.floor(ARTICLES.length / PRESS_TIMES.length);
const EDITIONS = 14;
const PAPER_TIME = '05:30';
export const PAPER = 'village-lantern';

/** Three stories a day, in a fixed order, so a day's news never changes. */
const storiesOn = (date) => PRESS_TIMES.map((_, index) => ARTICLES[(dayNumber(date) * PRESS_TIMES.length + index) % ARTICLES.length]);
const linkFor = (source, date, slug) => `https://${SOURCES[source].host}/${date}/${slug}`;
const htmlOf = (article) => article.body.map((text) => `<p>${text}</p>`).join('');

/** Everything printed up to now. Article text is kept as long as a newspaper may link to it. */
function publish({ today, timeZone, happened }) {
  const bySource = Object.fromEntries(Object.keys(SOURCES).map((id) => [id, []]));
  const saved = [];
  const add = (source, article, title, date, time, listed) => {
    const timestamp = isoAt(date, time, timeZone);
    if (!happened(timestamp)) return;
    const link = linkFor(source, date, article.slug);
    if (listed) bySource[source].push({ id: `${PREFIX}${hexId(link)}`, source, title, desc: article.desc, link, timestamp });
    saved.push({ id: link, title, description: article.desc, html: htmlOf(article), seed: SEED_MARK });
  };
  for (const [back, date] of historyDates(today, EDITIONS + 2).reverse().entries()) {
    storiesOn(date).forEach((article, index) => {
      add(article.source, article, article.title, date, PRESS_TIMES[index][0], back < FEED_DAYS);
      if (article.also) add(article.also[0], article, article.also[1], date, PRESS_TIMES[index][1], back < FEED_DAYS);
    });
  }
  return { bySource, saved };
}

const FEED_CONFIG = {
  headline_pages: [{
    id: 'mainstream', label: 'The village', grid: { rows: ['News', 'Life'], cols: ['Papers', 'Harbor and home'] }, col_colors: ['#8a5a2b', '#2b6a8a'],
    sources: Object.entries(SOURCES).map(([id, { label }], index) => ({ id, label, row: Math.floor(index / 2), col: index % 2 })),
  }],
  headlines: { retention_hours: 8760, max_per_source: 10 },
  // The demo's stories are written once a day, so nothing here expires by age.
  scroll: {
    batch_size: 15, spacing: { max_consecutive: 1 },
    tiers: {
      wire: { color: '#5c7cfa', sources: { headlines: { max_age_hours: null } } },
      scrapbook: { color: '#8a5a2b', allocation: 3, sources: { journal: { max_age_hours: null }, goodreads: { max_age_hours: null } } },
      compass: { color: '#2b8a3e', allocation: 3, sources: { tasks: { max_age_hours: null }, gratitude: { max_age_hours: null } } },
    },
  },
};
const QUERIES = {
  headlines: { type: 'headlines', tier: 'wire', limit: 40 },
  journal: { type: 'journal', tier: 'scrapbook', limit: 2 },
  goodreads: { type: 'goodreads', tier: 'scrapbook', limit: 2 },
  tasks: { type: 'tasks', tier: 'compass', limit: 5, params: { filter: 'overdue_or_due_today' } },
  gratitude: { type: 'gratitude', tier: 'compass', limit: 3 },
};

function tasksFor(role, { today, storyDay, timeZone }) {
  if (!TASKS[role]) return [];
  const { daily, late } = TASKS[role];
  const task = (slot, [content, description, priority], due) => ({
    id: `${PREFIX}task__${slot}`, content, description, priority, due: { date: due }, projectId: null, labels: [], isCompleted: false, createdAt: isoAt(shiftDate(due, -5), '09:00', timeZone), url: null,
  });
  const days = [0, 1, 2].map((ahead) => shiftDate(today, ahead));
  return [...days.map((date) => task(date, daily[scriptDay(date) % daily.length], date)), task('late', late, shiftDate(storyDay, -3))];
}

async function seedFeed(context) {
  const { data, storyDay, people, ledger, dryRun } = context;
  const { bySource, saved } = publish(context);
  const headlines = Object.values(bySource).flat().length;
  const readers = READERS.filter((role) => people[role]);
  if (dryRun) return { feedReaders: readers.length, headlines };

  const articles = data.household.read(SAVED_ARTICLES_PATH);
  const rows = ledger.merge(SAVED_ARTICLES_PATH, articles && Object.entries(articles).map(([id, article]) => ({ id, ...article })), saved);
  writeChanged(articles, Object.fromEntries(rows.map(({ id, ...article }) => [id, article])), (value) => data.household.write(SAVED_ARTICLES_PATH, value));

  const store = new YamlHeadlineCacheStore({ dataService: data, logger: noLogger });
  for (const role of readers) {
    const username = people[role];
    const writeOnce = (file, value) => { if (!data.user.read(file, username)) data.user.write(file, value, username); };
    const update = (file, merge) => {
      const before = data.user.read(file, username);
      writeChanged(before, merge(before, `${username}/${file}`), (value) => data.user.write(file, value, username));
    };
    writeOnce('config/feed', FEED_CONFIG);
    for (const [key, query] of Object.entries(QUERIES)) writeOnce(`config/queries/${key}`, query);
    for (const [source, items] of Object.entries(bySource)) {
      const existing = await store.loadSource(source, username);
      const next = ledger.merge(`${username}/headlines/${source}`, existing ? JSON.parse(JSON.stringify(existing.items)) : null, items);
      if (existing && sameContent(existing.items, next)) continue;
      const lastHarvest = items.map((item) => item.timestamp).sort().at(-1) ?? existing?.lastHarvest;
      await store.saveSource(source, { source, label: SOURCES[source].label, lastHarvest, items: next }, username);
    }
    const books = (BOOKS[role] ?? []).map(([title, author, rating, review], index) => ({ id: `${PREFIX}book__${index}`, title, author, rating, review, readAt: shiftDate(storyDay, -8 - index * 15) }));
    if (books.length) update('lifelog/goodreads', (before, key) => ledger.merge(key, before, books));
    const tasks = tasksFor(role, context);
    if (tasks.length) update('current/todoist', (before, key) => ({ ...before, tasks: ledger.merge(key, before?.tasks, tasks) }));
  }
  return { feedReaders: readers.length, headlines };
}

const paperConfig = (user) => ({
  enabled: true, kind: 'edition', title: 'The Village Lantern', tagline: 'News, weather and honey rolls',
  // The demo writes its own papers. The schedule needs an AI service, so it is set to a day that comes once in four years.
  schedule: '0 5 29 2 *',
  deliver: { printer: 'office' },
  length: { target_cm: 45, max_cm: 60 },
  news: { user, pages: ['mainstream'], categories: [{ id: 'village', label: 'Village' }, { id: 'harbor', label: 'Harbor' }, { id: 'table', label: 'At the table' }, { id: 'discoveries', label: 'Small discoveries' }] },
  day: { weather: { show: 'always' }, reflective: { show: 'always', parts: ['gratitude'] } },
});
const SKIES = [['Mostly gray, then less so', 61, 48, 30], ['Bright, with a hat-stealing breeze', 66, 50, 5], ['Rain until lunch', 57, 46, 80], ['Fog in the harbor', 55, 47, 20], ['Clear and good for laundry', 68, 51, 0]];
const WEATHER_NOTES = ['Take the good umbrella.', 'Laundry may go out.', 'Bicycles should try the harbor side.', 'The bell will ring if it thickens.'];
const BRIEFS = ['The squeaky gate on Orchard Lane has been reported again.', 'Lost: one kite, last seen heading east.', 'Honey rolls sold out at 8:52, a new record.', 'The clock on the hall is right twice a day, and once more by accident.', 'Choir practice moves to the larger room.'];
const KIND_WORDS = ['A reader is thankful for dry socks.', 'A reader is thankful for a borrowed ladder.', 'A reader is thankful for whoever leaves the coins.', 'A reader is thankful for a small jar, and then a bigger one.'];

async function seedPaper({ data, mediaDir, today, seed, timeZone, people, happened, dryRun }) {
  if (!people.organizer) return { newspapers: 0 };
  const dates = historyDates(today, EDITIONS).filter((date) => happened(isoAt(date, PAPER_TIME, timeZone)));
  if (dryRun) return { newspapers: dates.length };
  const all = data.household.read('newsreporter/config') ?? {};
  if (!all[PAPER]) data.household.write('newsreporter/config', { ...all, [PAPER]: paperConfig(people.organizer) });
  const cfg = parseEditionConfig(all[PAPER] ?? paperConfig(people.organizer), PAPER);
  const store = new YamlEditionDatastore({ dataService: data, mediaDir, logger: noLogger });
  const renderer = new NewspaperRenderer();
  for (const date of dates) {
    const existing = await store.get(PAPER, date);
    if (existing && existing.seed !== SEED_MARK) continue;
    if (existing && (!mediaDir || await store.pngPath(PAPER, date))) continue;
    const random = makeRandom(`${seed}:paper:${date}`);
    // This morning's story leads, followed by the two days before.
    const printed = (day) => storiesOn(day).map((article) => ({ article, day }));
    const [lead] = printed(date);
    const rest = [-1, -2].flatMap((back) => printed(shiftDate(date, back)).reverse());
    const story = ({ article, day }, rank, length) => ({ headline: article.title, body: article.body.slice(0, length).join(' '), sources: [SOURCES[article.source].label], ids: [linkFor(article.source, day, article.slug)], rank });
    const sections = cfg.news.categories.map(({ id }) => ({ category: id, stories: rest.filter(({ article }) => SOURCES[article.source].section === id).slice(0, 2).map((entry, index) => story(entry, index + 1, 1)) })).filter((section) => section.stories.length);
    const [condition, highF, lowF, precipPct] = pick(random, SKIES);
    const written = {
      lead: story(lead, 1, 3), sections, briefs: [{ text: pick(random, BRIEFS), source: SOURCES.lantern.label, ids: [] }],
      day: { weather_note: pick(random, WEATHER_NOTES), notes: [] },
    };
    const layout = buildLayout({
      cfg, date, number: dayNumber(date) - 20000, modules: ['weather', 'reflective'],
      facts: { weather: { condition, highF, lowF, precipPct }, reflective: { label: 'Gratitude corner', text: pick(random, KIND_WORDS) } },
      written, composedLabel: '5:30 AM', headlineCount: 7,
    });
    const fit = await fitLayout(layout, (page) => renderer.measure(page), cfg.length.max_cm);
    const page = await renderer.render(fit.layout);
    if (mediaDir) await store.savePng(PAPER, date, page.canvas.toBuffer('image/png'));
    const used = fit.layout.blocks.flatMap((block) => (block.type === 'lead' ? [['lead', block]] : (block.stories ?? []).map((item) => [block.category, item])));
    await store.save(PAPER, date, {
      number: layout.masthead.number, status: 'composed', composedAt: isoAt(date, PAPER_TIME, timeZone), layout: fit.layout,
      inputs: { headlines: 7, pages: ['mainstream'], modules: ['weather', 'reflective'], missing: [], thin: 0 },
      stories: used.map(([category, item]) => ({ category, headline: item.headline, ids: item.ids, urls: item.ids, titles: [item.headline], sources: item.sources, interest: null })),
      deliveries: [], image: { width: page.width, height: page.height, heightCm: Math.round(page.heightCm * 10) / 10 },
      fit: { dropped: fit.dropped, overflow: fit.overflow }, costUsd: null, model: null, error: null, seed: SEED_MARK,
    });
  }
  return { newspapers: dates.length };
}

export async function seedReading(context) {
  return { ...await seedFeed(context), ...await seedPaper(context) };
}
