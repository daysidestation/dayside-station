import { Readability } from '@mozilla/readability';
import { line, outside, toMarkdown } from './toMarkdown.js';

const A_HEADING_LAST = /(\n+#{1,6} [^\n]*)+$/;

const WORDS_A_MINUTE = 230;
const SENTENCE = 80, MOSTLY_LINKS = .7, LITTLE_TO_READ = .25;

/** Search results, a shop's shelf or a front page: links and short lines, with next to nothing to read in between. */
function isListing(html) {
  const page = new DOMParser().parseFromString(html, 'text/html');
  const all = line(page.body.textContent).length || 1;
  const linked = [...page.querySelectorAll('a')].reduce((sum, link) => sum + line(link.textContent).length, 0);
  const parts = 'p, div, li, dd, td, th, blockquote, pre, section, article, h1, h2, h3, h4, h5, h6';
  const text = [...page.querySelectorAll(parts)].filter(part => !part.querySelector(parts)).map(part => line(part.textContent).length);
  const read = text.filter(length => length >= SENTENCE).reduce((sum, length) => sum + length, 0);
  return linked / all > MOSTLY_LINKS || read / all < LITTLE_TO_READ;
}

/** What a page says of itself for whoever links to it: `{ title, text, image }`, each empty where it says nothing. */
export function readBookmark(html, url) {
  const page = new DOMParser().parseFromString(html, 'text/html');
  const says = (...names) => names.map(name => line(page.querySelector(`meta[property="${name}"], meta[name="${name}"]`)?.getAttribute('content'))).find(Boolean) ?? '';
  return {
    title: says('og:title') || line(page.querySelector('title')?.textContent),
    text: Array.from(says('og:description', 'description', 'twitter:description')).slice(0, 400).join(''),
    image: outside(says('og:image', 'og:image:url', 'twitter:image'), url) ?? '',
  };
}

/**
 * The article in a page: `{ title, author, published, body, minutes, opening, listing }`, its body in Markdown, or null where
 * the page has none. `opening`: its first words. `listing`: it is a list of links more than something to read. Everything around it (menus, advertisements, comments) stays behind. The page is only read: it is
 * parsed without being shown, so none of its scripts run and none of its pictures load.
 */
export function readArticle(html, url) {
  const page = new DOMParser().parseFromString(html, 'text/html');
  const base = page.createElement('base');
  base.href = url;
  page.head.prepend(base);
  const found = new Readability(page, { charThreshold: 200 }).parse();
  // A heading with nothing under it, as Related above links that stayed behind, is not the article's end.
  const body = found?.content ? toMarkdown(found.content, url).replace(A_HEADING_LAST, '') : '';
  const words = line(found?.textContent).split(' ').length;
  if (!body || words < 40) return null;
  const at = found.publishedTime ? new Date(found.publishedTime) : null;
  return {
    title: line(found.title) || new URL(url).hostname,
    // Some pages give an address, or the site's own name, as their author.
    author: /^https?:/i.test(line(found.byline)) || line(found.byline) === line(found.siteName) ? '' : line(found.byline).replace(/^by\s+/i, '').slice(0, 120),
    published: at && !Number.isNaN(at.getTime()) ? at.toLocaleDateString(undefined, { dateStyle: 'long' }) : '',
    body,
    opening: Array.from(line(found.excerpt)).slice(0, 400).join(''),
    listing: isListing(found.content),
    minutes: Math.max(1, Math.round(words / WORDS_A_MINUTE)),
  };
}
