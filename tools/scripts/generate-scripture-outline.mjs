#!/usr/bin/env node
/**
 * Writes the read-along scripture collection's canon outline (_canon/outline.yml: a `_` folder, so the collection's listing never shows it as an item): its volumes, each
 * volume's books in canon order, and each book's chapters with the verse id each starts at. This is the one place
 * scripture knowledge enters the canon presentation (spec 2026-12-15): browse code reads the outline as data and
 * never names a book. Run once, and again only if the reference library changes.
 *
 *   node tools/scripts/generate-scripture-outline.mjs <collection dir>   (…/data/content/readalong/scripture)
 */
import fs from 'node:fs';
import path from 'node:path';
import yaml from 'js-yaml';
import { generateReference } from 'scripture-guide';

const VOLUMES = [
  { id: 'ot', last: 23145 },
  { id: 'nt', last: 31102 },
  { id: 'bom', last: 37706 },
  { id: 'dc', last: 41360 },
  { id: 'pgp', last: 42663 },
];
/** Books whose units are not chapters. */
const UNIT_WORDS = { 'Doctrine and Covenants': 'Section' };

export function slug(title) {
  return String(title).toLowerCase().normalize('NFKD').replace(/[̀-ͯ]/g, '')
    .replace(/&/g, 'and').replace(/[^a-z0-9]+/g, '-').replace(/^-+|-+$/g, '');
}

/** "Genesis 3:1" → {book: "Genesis", chapter: 3}; "Doctrine and Covenants 76:1" likewise. */
export function parseRef(ref) {
  const m = /^(.*\S)\s+(\d+):\d+$/.exec(String(ref ?? '').trim());
  return m ? { book: m[1], chapter: Number(m[2]) } : null;
}

/** The library throws on a verse id it has no reference for: that id is skipped. */
function referenceOf(id) {
  try { return generateReference([id]); } catch { return null; }
}

export function buildOutline(titles, reference = referenceOf) {
  const outline = [];
  let start = 1;
  for (const volume of VOLUMES) {
    const books = [];
    let book = null;
    for (let id = start; id <= volume.last; id += 1) {
      const at = parseRef(reference(id));
      if (!at) continue;
      if (!book || book.title !== at.book) {
        book = { id: slug(at.book), title: at.book, ...(UNIT_WORDS[at.book] ? { unit: UNIT_WORDS[at.book] } : {}), chapters: [] };
        books.push(book);
      }
      const last = book.chapters[book.chapters.length - 1];
      if (!last || last.n !== at.chapter) book.chapters.push({ n: at.chapter, first: id });
    }
    outline.push({
      id: volume.id,
      title: titles[volume.id] ?? volume.id,
      children: books.map(({ chapters, ...b }) => ({ ...b, count: chapters.length, first: chapters.map((c) => c.first) })),
    });
    start = volume.last + 1;
  }
  return outline;
}

if (import.meta.url === `file://${process.argv[1]}`) {
  const dir = process.argv[2];
  if (!dir || !fs.existsSync(path.join(dir, 'manifest.yml'))) {
    console.error('usage: generate-scripture-outline.mjs <collection dir with manifest.yml>');
    process.exit(2);
  }
  const manifest = yaml.load(fs.readFileSync(path.join(dir, 'manifest.yml'), 'utf8')) || {};
  const outline = buildOutline(manifest.volumeNames || manifest.volumeTitles || {});
  const header = '# Canon outline: volumes → books → chapters, the verse id each chapter starts at.\n'
    + '# Written by tools/scripts/generate-scripture-outline.mjs; edit the script, not this file.\n';
  fs.mkdirSync(path.join(dir, '_canon'), { recursive: true });
  fs.writeFileSync(path.join(dir, '_canon', 'outline.yml'), header + yaml.dump(outline, { flowLevel: 3, lineWidth: 200 }));
  const books = outline.reduce((n, v) => n + v.children.length, 0);
  const chapters = outline.reduce((n, v) => n + v.children.reduce((m, b) => m + b.count, 0), 0);
  console.log(`_canon/outline.yml: ${outline.length} volumes, ${books} books, ${chapters} chapters`);
}
