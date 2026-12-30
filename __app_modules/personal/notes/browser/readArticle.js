import { Readability } from '@mozilla/readability';
import TurndownService from 'turndown';
import { gfm } from '@joplin/turndown-plugin-gfm';

const line = value => String(value ?? '').replace(/\s+/g, ' ').trim();

/** A link or picture as an address of its own, or null. The station's own address is never one: opening it from a note could act there. */
function outside(value, base) {
  if (!value || !URL.canParse(value, base)) return null;
  const { protocol, origin, href } = new URL(value, base);
  return /^https?:$/.test(protocol) && origin !== globalThis.location?.origin ? href : null;
}

const BLOCKS = 'p, div, ul, ol, li, dl, dt, dd, blockquote, pre, figure, figcaption, section, article, details, summary, center, h1, h2, h3, h4, h5, h6, br, hr';
const MAX_COLUMNS = 40, A_FEW_LINES = 300;
const onOneLine = part => { for (const block of [...part.querySelectorAll(BLOCKS)].reverse()) block.replaceWith(' ', ...block.childNodes, ' '); };

/**
 * A Markdown table is a plain grid of lines; anything else would be kept as raw HTML, which Notes does not show. So
 * every table becomes one: a merged cell leaves blanks beside or below it, and what a cell holds is put on one line.
 * One column is no table: it is what it holds, in order.
 */
function plainTable(table, page) {
  const rows = [...table.rows], grid = rows.map(() => []);
  rows.forEach((row, y) => [...row.cells].forEach(cell => {
    let x = 0;
    while (grid[y][x] !== undefined) x += 1;
    const across = Math.min(cell.colSpan || 1, MAX_COLUMNS), down = Math.min(cell.rowSpan || 1, rows.length - y);
    for (let j = 0; j < down; j += 1) for (let i = 0; i < across; i += 1) grid[y + j][x + i] = i || j ? null : cell;
  }));
  const width = Math.max(0, ...grid.map(row => row.length));
  const caption = page.createElement('p');
  caption.append(...(table.caption?.childNodes ?? []));
  if (width < 2) {
    const parts = rows.flatMap(row => [...row.cells]).map(cell => { const part = page.createElement('div'); part.append(...cell.childNodes); return part; });
    return table.replaceWith(caption, ...parts);
  }
  const parts = [caption];
  let plain = null;
  for (const row of grid.filter(cells => cells.some(cell => cell?.textContent.trim() || cell?.querySelector('img')))) {
    // One cell across the whole width is a heading or a picture between the lines, not a line of the grid.
    if (row.length === width && row[0]?.colSpan >= width) {
      const part = page.createElement('div');
      part.append(...row[0].childNodes);
      if (line(part.textContent).length < A_FEW_LINES) onOneLine(part);
      parts.push(part);
      plain = null;
      continue;
    }
    if (!plain) parts.push(plain = page.createElement('table'));
    const heads = !plain.rows.length && row.every(cell => !cell || cell.tagName === 'TH');
    const added = plain.insertRow();
    for (let x = 0; x < width; x += 1) {
      const cell = page.createElement(heads ? 'th' : 'td');
      cell.append(...(row[x]?.childNodes ?? []));
      onOneLine(cell);
      added.append(cell);
    }
  }
  // Inside another table's cell there is room for its words only.
  const words = () => parts.flatMap(part => (part.tagName === 'TABLE' ? [...part.querySelectorAll('th, td')] : [part])).map(part => line(part.textContent)).filter(Boolean).join(' ');
  table.replaceWith(...(table.parentElement.closest('table') ? [` ${words()} `] : parts));
}

/**
 * A link is one line in Markdown. Shops and front pages wrap a whole box in one, whose brackets would end up lines
 * apart: its pictures go before it, and its words become that line. A box too long for a line is only its words.
 */
function plainLink(link, page) {
  if (!link.querySelector(BLOCKS)) return;
  for (const image of link.querySelectorAll('img')) {
    const part = page.createElement('p');
    part.append(image);
    link.before(part);
  }
  const words = line(link.textContent);
  if (!words) link.remove();
  else if (words.length < A_FEW_LINES) { onOneLine(link); const part = page.createElement('p'); link.replaceWith(part); part.append(link); }
  else link.replaceWith(...link.childNodes);
}

const withoutHash = address => address.split('#')[0];

function toMarkdown(html, base) {
  const page = new DOMParser().parseFromString(html, 'text/html');
  for (const one of page.querySelectorAll('[title]')) one.removeAttribute('title');
  for (const image of page.querySelectorAll('img')) {
    const src = outside(image.getAttribute('src'), base);
    // A picture this small is an icon of the site's, or counts its visitors.
    const small = ['width', 'height'].some(side => image.hasAttribute(side) && parseInt(image.getAttribute(side), 10) <= 32);
    if (src && !small) image.setAttribute('src', src); else image.remove();
  }
  for (const link of page.querySelectorAll('a')) {
    const href = outside(link.getAttribute('href'), base);
    // A link around nothing, one that leads nowhere and one to another part of this same page is its words.
    if (href && !(href.includes('#') && withoutHash(href) === withoutHash(base)) && (link.textContent.trim() || link.querySelector('img'))) link.setAttribute('href', href); else link.replaceWith(...link.childNodes);
  }
  for (const link of page.querySelectorAll('a')) plainLink(link, page);
  // From the innermost out.
  for (const table of [...page.querySelectorAll('table')].reverse()) plainTable(table, page);
  const service = new TurndownService({ headingStyle: 'atx', bulletListMarker: '-', codeBlockStyle: 'fenced', emDelimiter: '*' });
  service.use(gfm);
  // A heading with nothing under it, as Related above links that stayed behind, is not the article's end.
  return service.turndown(page.body).replace(/\n{3,}/g, '\n\n').trim().replace(/(\n+#{1,6} [^\n]*)+$/, '');
}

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
  const body = found?.content ? toMarkdown(found.content, url) : '';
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
