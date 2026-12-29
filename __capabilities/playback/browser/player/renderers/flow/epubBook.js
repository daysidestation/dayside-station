// An EPUB as the reader needs it: its chapters in order, its contents, and what a page number means.
//
// Text that flows has no pages of its own, so a page here is a fixed length of text (PAGE_LETTERS). It is the same on
// a phone, a computer and a television and at any text size, so a place saved on one opens on another.
import { openZip } from './zip.js';

export const PAGE_LETTERS = 1000;
const NOT_SHOWN = 'script, iframe, object, embed, link, meta, base, style, audio, video, title';

export const lettersIn = (text) => text.replace(/\s+/g, '').length;
const pagesFor = (letters) => Math.max(1, Math.ceil(letters / PAGE_LETTERS));

/** `href` as written in the file `from`, as a name in the zip and the place in that file. */
export function resolveHref(from, href) {
  if (/^[a-z][a-z0-9+.-]*:/i.test(href)) return null;
  const [path, anchor = null] = href.split('#');
  const decode = (text) => { try { return decodeURIComponent(text); } catch { return text; } };
  if (!path) return { path: from, anchor: anchor && decode(anchor) };
  const parts = path.startsWith('/') ? [] : from.split('/').slice(0, -1);
  for (const part of decode(path.split('?')[0]).split('/')) {
    if (part === '..') parts.pop();
    else if (part && part !== '.') parts.push(part);
  }
  return { path: parts.join('/'), anchor: anchor && decode(anchor) };
}

const parseXml = (text) => new DOMParser().parseFromString(text, 'application/xml');
const all = (node, name) => [...node.getElementsByTagNameNS('*', name)];
const textOf = (node) => node?.textContent.replace(/\s+/g, ' ').trim() ?? '';

/** A chapter's page. Written as XML, but books in the wild often are not quite. */
export function parsePage(text) {
  const page = new DOMParser().parseFromString(text, 'application/xhtml+xml');
  if (!page.getElementsByTagName('parsererror').length && page.body) return page;
  return new DOMParser().parseFromString(text, 'text/html');
}

/** The text of a page as it is counted, one node at a time. */
export function* textNodes(body) {
  const walker = body.ownerDocument.createTreeWalker(body, NodeFilter.SHOW_TEXT);
  while (walker.nextNode()) yield walker.currentNode;
}

function lettersBefore(body, target) {
  let count = 0;
  for (const node of textNodes(body)) {
    if (target === node || target.contains(node) || (target.compareDocumentPosition(node) & Node.DOCUMENT_POSITION_FOLLOWING)) break;
    count += lettersIn(node.data);
  }
  return count;
}

async function readContents(zip, items, spine) {
  const nav = items.find((item) => item.properties.includes('nav'));
  if (nav && zip.has(nav.path)) {
    const page = parsePage(await zip.text(nav.path));
    const lists = [...page.querySelectorAll('nav')];
    const list = lists.find((node) => (node.getAttribute('epub:type') ?? node.getAttributeNS('http://www.idpf.org/2007/ops', 'type')) === 'toc') ?? lists[0];
    const links = [...(list?.querySelectorAll('a[href]') ?? [])].map((a) => ({ title: textOf(a), ...resolveHref(nav.path, a.getAttribute('href')) }));
    if (links.length) return links;
  }
  const ncx = items.find((item) => item.id === spine.getAttribute('toc')) ?? items.find((item) => item.type === 'application/x-dtbncx+xml');
  if (!ncx || !zip.has(ncx.path)) return [];
  return all(parseXml(await zip.text(ncx.path)), 'navPoint').map((point) => ({
    title: textOf(all(point, 'text')[0]), ...resolveHref(ncx.path, all(point, 'content')[0]?.getAttribute('src') ?? ''),
  }));
}

/**
 * @param {ArrayBuffer} buffer
 * @returns {Promise<{ title, author, rtl, fixed, pageCount, sections: { path, firstPage, pages }[],
 *   contents: { title, page, section, anchor }[], zip, types: Map<string, string> }>}
 */
export async function openEpub(buffer) {
  const zip = openZip(buffer);
  const root = all(parseXml(await zip.text('META-INF/container.xml')), 'rootfile')[0]?.getAttribute('full-path');
  const pack = parseXml(await zip.text(root));
  const items = all(pack, 'item').map((item) => ({
    id: item.getAttribute('id'), type: item.getAttribute('media-type') ?? '', properties: (item.getAttribute('properties') ?? '').split(/\s+/),
    path: resolveHref(root, item.getAttribute('href') ?? '')?.path,
  }));
  const spine = all(pack, 'spine')[0];
  const order = all(spine, 'itemref').filter((ref) => ref.getAttribute('linear') !== 'no')
    .map((ref) => items.find((item) => item.id === ref.getAttribute('idref'))?.path).filter((path) => path && zip.has(path));
  if (!order.length) throw new Error('No chapters');

  const links = await readContents(zip, items, spine).catch(() => []);
  const sections = [];
  const contents = [];
  let firstPage = 1;
  for (const path of order) {
    const { body } = parsePage(await zip.text(path));
    body.querySelectorAll(NOT_SHOWN).forEach((node) => node.remove());
    const pages = pagesFor(lettersIn(body.textContent));
    for (const link of links) {
      if (link.path !== path || !link.title) continue;
      const target = link.anchor ? body.ownerDocument.getElementById(link.anchor) : null;
      const inside = target && body.contains(target) ? Math.floor(lettersBefore(body, target) / PAGE_LETTERS) : 0;
      contents.push({ title: link.title, page: firstPage + Math.min(inside, pages - 1), section: sections.length, anchor: link.anchor });
    }
    sections.push({ path, firstPage, pages });
    firstPage += pages;
  }
  return {
    title: textOf(all(pack, 'title')[0]), author: textOf(all(pack, 'creator')[0]),
    rtl: spine.getAttribute('page-progression-direction') === 'rtl',
    fixed: all(pack, 'meta').some((meta) => meta.getAttribute('property') === 'rendition:layout' && textOf(meta) === 'pre-paginated'),
    pageCount: firstPage - 1, sections, contents, zip, types: new Map(items.map((item) => [item.path, item.type])),
  };
}

export const sectionOf = (book, page) => Math.max(0, book.sections.findLastIndex((section) => section.firstPage <= page));

/** Addresses for the pictures and fonts inside a book, made once each and given back when it closes. */
export function createResources(book) {
  const urls = new Map();
  return {
    url(path) {
      if (!path || !book.zip.has(path)) return Promise.resolve(null);
      if (!urls.has(path)) {
        urls.set(path, book.zip.bytes(path).then((bytes) => URL.createObjectURL(new Blob([bytes], { type: book.types.get(path) ?? '' }))).catch(() => null));
      }
      return urls.get(path);
    },
    release() {
      for (const url of urls.values()) url.then((made) => made && URL.revokeObjectURL(made));
      urls.clear();
    },
  };
}

async function sheet(book, resources, path, text, depth = 0) {
  let css = text;
  if (depth < 4) {
    for (const [rule, quoted, bare] of [...css.matchAll(/@import\s+(?:url\(\s*)?(?:["']([^"']+)["']|([^"')\s;]+))\s*\)?[^;]*;/g)]) {
      const target = resolveHref(path, quoted ?? bare);
      const inner = target && book.zip.has(target.path) ? await sheet(book, resources, target.path, await book.zip.text(target.path), depth + 1) : '';
      css = css.replace(rule, () => inner);
    }
  }
  for (const [written, , href] of [...css.matchAll(/url\(\s*(["']?)([^"')]+)\1\s*\)/g)]) {
    if (/^(data|blob):/.test(href)) continue;
    const made = await resources.url(resolveHref(path, href)?.path);
    css = css.replace(written, () => (made ? `url("${made}")` : 'none'));
  }
  return css;
}

// Nothing in a book may run or reach the network. The frame it is shown in forbids scripts as well.
const POLICY = "default-src 'none'; img-src blob: data:; font-src blob: data:; style-src 'unsafe-inline'";
const escape = (text) => String(text).replace(/&/g, '&amp;').replace(/"/g, '&quot;').replace(/</g, '&lt;');

/** One chapter as a page that stands alone: its own styles and pictures, no scripts. */
export async function sectionPage(book, resources, index) {
  const { path } = book.sections[index];
  const page = parsePage(await book.zip.text(path));
  const viewport = page.querySelector('meta[name="viewport"]')?.getAttribute('content') ?? '';
  const size = [/width\s*=\s*(\d+)/, /height\s*=\s*(\d+)/].map((rule) => Number(viewport.match(rule)?.[1]));
  const styles = [];
  for (const node of page.querySelectorAll('link[href], style')) {
    if (node.localName === 'style') styles.push(await sheet(book, resources, path, node.textContent));
    else if (/stylesheet/i.test(node.getAttribute('rel') ?? '') && !/alternate/i.test(node.getAttribute('rel'))) {
      const target = resolveHref(path, node.getAttribute('href'));
      if (target && book.zip.has(target.path)) styles.push(await sheet(book, resources, target.path, await book.zip.text(target.path)));
    }
  }
  const { body } = page;
  body.querySelectorAll(NOT_SHOWN).forEach((node) => node.remove());
  for (const node of [body, ...body.querySelectorAll('*')]) {
    for (const { name, value } of [...node.attributes]) {
      if (/^on/i.test(name)) node.removeAttribute(name);
      else if (name === 'style' && /url\(/i.test(value)) node.setAttribute('style', await sheet(book, resources, path, value));
      else if ((name === 'src' || (node.localName === 'image' && /(^|:)href$/.test(name))) && !/^data:/.test(value)) {
        const made = await resources.url(resolveHref(path, value)?.path);
        if (made) node.setAttribute(name, made); else node.removeAttribute(name);
      }
    }
  }
  const clean = document.implementation.createHTMLDocument('');
  for (const { name, value } of [...body.attributes]) if (!name.includes(':')) clean.body.setAttribute(name, value);
  clean.body.append(...[...body.childNodes].map((node) => clean.importNode(node, true)));
  const lang = page.documentElement.getAttribute('lang') ?? page.documentElement.getAttribute('xml:lang');
  const html = `<!doctype html><html${lang ? ` lang="${escape(lang)}"` : ''}${book.rtl ? ' dir="rtl"' : ''}><head>`
    + `<meta charset="utf-8"><meta http-equiv="Content-Security-Policy" content="${POLICY}">`
    + `<style>${styles.join('\n').replace(/<\/style/gi, '')}</style><style id="reader-style"></style></head>${clean.body.outerHTML}</html>`;
  return { html, size: book.fixed && size[0] > 0 && size[1] > 0 ? { width: size[0], height: size[1] } : null };
}
