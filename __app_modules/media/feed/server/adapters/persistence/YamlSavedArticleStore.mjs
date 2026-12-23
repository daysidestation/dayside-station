import { isPlainMapping } from './isPlainMapping.mjs';
import { sanitizeFeedHtml } from '../htmlSanitizer.mjs';

export const SAVED_ARTICLES_PATH = 'feed/articles';

/**
 * Article text kept in the household's own files (`household/feed/articles.yml`,
 * keyed by link), so an article opens without fetching its web page.
 */
export class YamlSavedArticleStore {
  #household;

  constructor({ dataService }) {
    if (!dataService?.household?.read) throw new Error('YamlSavedArticleStore requires dataService.household.read');
    this.#household = dataService.household;
  }

  /** The article in the shape the web reader returns, or null when it is not kept here. */
  find(url) {
    const articles = this.#household.read(SAVED_ARTICLES_PATH);
    if (!isPlainMapping(articles) || !Object.hasOwn(articles, url)) return null;
    const { title, html, description = null } = articles[url] ?? {};
    if (typeof title !== 'string' || typeof html !== 'string') return null;
    const wordCount = html.replace(/<[^>]+>/g, ' ').trim().split(/\s+/).length;
    return { title, content: sanitizeFeedHtml(html), wordCount, ogImage: null, ogDescription: description };
  }
}
