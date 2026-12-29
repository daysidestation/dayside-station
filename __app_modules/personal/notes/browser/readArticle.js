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
const MAX_COLUMNS = 40;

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
  const plain = page.createElement('table');
  grid.filter(row => row.some(cell => cell?.textContent.trim() || cell?.querySelector('img'))).forEach((row, y) => {
    const added = plain.insertRow();
    for (let x = 0; x < width; x += 1) {
      const cell = page.createElement(y === 0 && row.every(one => !one || one.tagName === 'TH') ? 'th' : 'td');
      cell.append(...(row[x]?.childNodes ?? []));
      for (const block of [...cell.querySelectorAll(BLOCKS)].reverse()) block.replaceWith(' ', ...block.childNodes, ' ');
      added.append(cell);
    }
  });
  // Inside another table's cell there is room for its words only.
  table.replaceWith(caption, table.parentElement.closest('table') ? ` ${[...plain.querySelectorAll('th, td')].map(cell => line(cell.textContent)).filter(Boolean).join(' ')} ` : plain);
}

const withoutHash = address => address.split('#')[0];

function toMarkdown(html, base) {
  const page = new DOMParser().parseFromString(html, 'text/html');
  for (const one of page.querySelectorAll('[title]')) one.removeAttribute('title');
  for (const link of page.querySelectorAll('a')) {
    const href = outside(link.getAttribute('href'), base);
    // A link around nothing, one that leads nowhere and one to another part of this same page is its words.
    if (href && !(href.includes('#') && withoutHash(href) === withoutHash(base)) && (link.textContent.trim() || link.querySelector('img'))) link.setAttribute('href', href); else link.replaceWith(...link.childNodes);
  }
  for (const image of page.querySelectorAll('img')) {
    const src = outside(image.getAttribute('src'), base);
    if (src) image.setAttribute('src', src); else image.remove();
  }
  // From the innermost out.
  for (const table of [...page.querySelectorAll('table')].reverse()) plainTable(table, page);
  const service = new TurndownService({ headingStyle: 'atx', bulletListMarker: '-', codeBlockStyle: 'fenced', emDelimiter: '*' });
  service.use(gfm);
  return service.turndown(page.body).replace(/\n{3,}/g, '\n\n').trim();
}

const WORDS_A_MINUTE = 230;

/**
 * The article in a page: `{ title, author, site, published, body, minutes }`, its body in Markdown, or null where the
 * page has none. Everything around it (menus, advertisements, comments) stays behind. The page is only read: it is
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
    minutes: Math.max(1, Math.round(words / WORDS_A_MINUTE)),
  };
}
