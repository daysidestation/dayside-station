/** The feed (headlines, articles, books, tasks) and the village newspaper. */
import { YamlHeadlineCacheStore } from '../../../__backend/src/1_adapters/persistence/yaml/YamlHeadlineCacheStore.mjs';
import { SAVED_ARTICLES_PATH } from '../../../__app_modules/media/feed/server/adapters/persistence/YamlSavedArticleStore.mjs';
import { YamlEditionDatastore } from '../../../__app_modules/media/newsreporter/server/adapters/persistence/YamlEditionDatastore.mjs';
import { NewspaperRenderer } from '../../../__app_modules/media/newsreporter/server/rendering/NewspaperRenderer.mjs';
import { buildLayout, fitLayout } from '../../../__app_modules/media/newsreporter/server/application/edition/editionLayout.mjs';
import { parseEditionConfig } from '../../../__app_modules/media/newsreporter/server/application/edition/editionConfig.mjs';
import { readContent } from './content.mjs';
import { PREFIX, SEED_MARK, dayNumber, hexId, isoAt, noLogger, sameContent, writeChanged } from './personal-files.mjs';
import { historyDates, scriptDay } from './script.mjs';
import { makeRandom, pick, shiftDate } from './random.mjs';

const { papers: PAPERS, articles: ARTICLES } = readContent('personal/articles');
const FEED = readContent('personal/feed');
const { press_times: PRESS_TIMES, ...PRINTED } = readContent('personal/newspaper');
/** Days of news in the feed before the articles come round again. */
const FEED_DAYS = Math.floor(ARTICLES.length / PRESS_TIMES.length);
const EDITIONS = 14;
const PAPER_TIME = '05:30';
export const PAPER = 'village-lantern';

/** Three stories a day, in a fixed order, so a day's news never changes. */
const storiesOn = (date) => PRESS_TIMES.map((_, index) => ARTICLES[(dayNumber(date) * PRESS_TIMES.length + index) % ARTICLES.length]);
const linkFor = (source, date, slug) => `https://${PAPERS[source].host}/${date}/${slug}`;
const paragraphs = (article) => article.text.split('\n');
const htmlOf = (article) => paragraphs(article).map((text) => `<p>${text}</p>`).join('');

/** Everything printed up to now. Article text is kept as long as a newspaper may link to it. */
function publish({ today, timeZone, happened }) {
  const bySource = Object.fromEntries(Object.keys(PAPERS).map((id) => [id, []]));
  const saved = [];
  const add = (source, article, title, date, time, listed) => {
    const timestamp = isoAt(date, time, timeZone);
    if (!happened(timestamp)) return;
    const link = linkFor(source, date, article.slug);
    if (listed) bySource[source].push({ id: `${PREFIX}${hexId(link)}`, source, title, desc: article.summary, link, timestamp });
    saved.push({ id: link, title, description: article.summary, html: htmlOf(article), seed: SEED_MARK });
  };
  for (const [back, date] of historyDates(today, EDITIONS + 2).reverse().entries()) {
    storiesOn(date).forEach((article, index) => {
      add(article.paper, article, article.title, date, PRESS_TIMES[index].first, back < FEED_DAYS);
      if (article.also) add(article.also.paper, article, article.also.title, date, PRESS_TIMES[index].second, back < FEED_DAYS);
    });
  }
  return { bySource, saved };
}

/** The feed's settings, with every paper on the headline page. */
const FEED_CONFIG = {
  ...FEED.settings,
  headline_pages: FEED.settings.headline_pages.map((page) => ({
    ...page, sources: Object.entries(PAPERS).map(([id, { label }], index) => ({ id, label, row: Math.floor(index / 2), col: index % 2 })),
  })),
};

function tasksFor(role, { today, storyDay, timeZone }) {
  if (!FEED.tasks[role]) return [];
  const { daily, late } = FEED.tasks[role];
  const task = (slot, { content, description = null, priority }, due) => ({
    id: `${PREFIX}task__${slot}`, content, description, priority, due: { date: due }, projectId: null, labels: [], isCompleted: false, createdAt: isoAt(shiftDate(due, -5), '09:00', timeZone), url: null,
  });
  const days = [0, 1, 2].map((ahead) => shiftDate(today, ahead));
  return [...days.map((date) => task(date, daily[scriptDay(date) % daily.length], date)), task('late', late, shiftDate(storyDay, -3))];
}

async function seedFeed(context) {
  const { data, storyDay, people, ledger, dryRun } = context;
  const { bySource, saved } = publish(context);
  const headlines = Object.values(bySource).flat().length;
  const readers = FEED.readers.filter((role) => people[role]);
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
    for (const [key, query] of Object.entries(FEED.queries)) writeOnce(`config/queries/${key}`, query);
    for (const [source, items] of Object.entries(bySource)) {
      const existing = await store.loadSource(source, username);
      const next = ledger.merge(`${username}/headlines/${source}`, existing ? JSON.parse(JSON.stringify(existing.items)) : null, items);
      if (existing && sameContent(existing.items, next)) continue;
      const lastHarvest = items.map((item) => item.timestamp).sort().at(-1) ?? existing?.lastHarvest;
      await store.saveSource(source, { source, label: PAPERS[source].label, lastHarvest, items: next }, username);
    }
    const books = (FEED.books[role] ?? []).map((book, index) => ({ id: `${PREFIX}book__${index}`, ...book, readAt: shiftDate(storyDay, -8 - index * 15) }));
    if (books.length) update('lifelog/goodreads', (before, key) => ledger.merge(key, before, books));
    const tasks = tasksFor(role, context);
    if (tasks.length) update('current/todoist', (before, key) => ({ ...before, tasks: ledger.merge(key, before?.tasks, tasks) }));
  }
  return { feedReaders: readers.length, headlines };
}

const paperConfig = (user) => ({ ...PRINTED.settings, news: { user, ...PRINTED.settings.news } });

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
    const story = ({ article, day }, rank, length) => ({ headline: article.title, body: paragraphs(article).slice(0, length).join(' '), sources: [PAPERS[article.paper].label], ids: [linkFor(article.paper, day, article.slug)], rank });
    const sections = cfg.news.categories.map(({ id }) => ({ category: id, stories: rest.filter(({ article }) => PAPERS[article.paper].section === id).slice(0, 2).map((entry, index) => story(entry, index + 1, 1)) })).filter((section) => section.stories.length);
    const weather = pick(random, PRINTED.skies);
    const written = {
      lead: story(lead, 1, 3), sections, briefs: [{ text: pick(random, PRINTED.briefs), source: PAPERS.lantern.label, ids: [] }],
      day: { weather_note: pick(random, PRINTED.weather_notes), notes: [] },
    };
    const layout = buildLayout({
      cfg, date, number: dayNumber(date) - 20000, modules: ['weather', 'reflective'],
      facts: { weather, reflective: { label: 'Gratitude corner', text: pick(random, PRINTED.gratitude_corner) } },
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
