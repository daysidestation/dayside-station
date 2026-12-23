/** The made-up newspapers' stories: which came out when, and what they say. */
import { readContent } from './content.mjs';
import { dayNumber, isoAt } from './personal-files.mjs';
import { historyDates } from './script.mjs';

export const { papers: PAPERS, articles: ARTICLES } = readContent('personal/articles');
const { press_times: PRESS_TIMES } = readContent('personal/newspaper');
/** Days of news in the feed before the articles come round again. */
const FEED_DAYS = Math.floor(ARTICLES.length / PRESS_TIMES.length);
/** Article text is kept as long as a newspaper may link to it. */
const KEPT_DAYS = 16;

/** Three stories a day, in a fixed order, so a day's news never changes. */
export const storiesOn = (date) => PRESS_TIMES.map((_, index) => ARTICLES[(dayNumber(date) * PRESS_TIMES.length + index) % ARTICLES.length]);
export const linkFor = (source, date, slug) => `https://${PAPERS[source].host}/${date}/${slug}`;
export const paragraphs = (article) => article.text.split('\n');
const htmlOf = (article) => paragraphs(article).map((text) => `<p>${text}</p>`).join('');

/** Everything printed up to now, newest day first. `listed`: recent enough for a feed. */
export function published({ today, timeZone, happened }) {
  const stories = [];
  for (const [back, date] of historyDates(today, KEPT_DAYS).reverse().entries()) {
    storiesOn(date).forEach((article, index) => {
      const add = (source, title, time) => {
        const timestamp = isoAt(date, time, timeZone);
        if (!happened(timestamp)) return;
        stories.push({ source, title, summary: article.summary, html: htmlOf(article), link: linkFor(source, date, article.slug), timestamp, listed: back < FEED_DAYS });
      };
      add(article.paper, article.title, PRESS_TIMES[index].first);
      if (article.also) add(article.also.paper, article.also.title, PRESS_TIMES[index].second);
    });
  }
  return stories;
}
