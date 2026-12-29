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
