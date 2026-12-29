#!/usr/bin/env node
/**
 * Proposes which game of the household catalog (`retroarch:<console>/<game>`) is which game of the web
 * library, for a person to confirm and paste into the manifests. It only reads, and writes no file.
 * __docs/reference/gaming/arcade-consoles.md
 */
import { pathToFileURL } from 'node:url';
import { readTextFromPath } from '#system/utils/FileIO.mjs';

const USAGE = `Usage: propose-catalog-links --library <file> --catalog <file>
       propose-catalog-links --base <address>

  --library  a saved answer of GET /api/v1/emulator/library
  --catalog  JSON { "items": [{ "id": "retroarch:<console>/<game>", "title": "..." }] }
  --base     read both lists from a running station, with GET only
`;
const PREFIX = 'retroarch:';
/** Words that one list writes and the other leaves out. Not "a": it can tell two games apart ("Sample", "Sample A"). */
const SMALL_WORDS = new Set(['an', 'the', 'and']);

function parseArgs(argv) {
  const options = {};
  for (let index = 0; index < argv.length; index += 2) {
    const name = argv[index].replace(/^--/, '');
    const value = argv[index + 1];
    if (!['--library', '--catalog', '--base'].includes(argv[index]) || !value || value.startsWith('--')) return null;
    options[name] = value;
  }
  const files = Boolean(options.library && options.catalog);
  const partOfFiles = Boolean(options.library || options.catalog);
  return options.base ? (partOfFiles ? null : options) : (files ? options : null);
}

/** The rows of a list, or an error that names where it was read from. */
function rowsOf(answer, field, from) {
  const rows = answer?.[field];
  if (!Array.isArray(rows) || !rows.every(row => typeof row?.id === 'string')) throw new Error(`${from}: no list of ${field}`);
  return rows;
}

function readFile(file, field) {
  let answer;
  try { answer = JSON.parse(readTextFromPath(file)); } catch (error) { throw new Error(`${file}: ${error.message}`); }
  return rowsOf(answer, field, file);
}

async function readStation(base, fetch) {
  const get = async (route, field) => {
    const url = new URL(route, base).href;
    let answer;
    try {
      const response = await fetch(url);
      if (!response.ok) throw new Error(`answered ${response.status}`);
      answer = await response.json();
    } catch (error) { throw new Error(`${url}: ${error.message}`); }
    return rowsOf(answer, field, url);
  };
  const games = await get('/api/v1/emulator/library', 'games');
  const items = [];
  for (const { id } of await get('/api/v1/list/retroarch', 'items')) items.push(...await get(`/api/v1/list/${id}`, 'items'));
  return { games, items };
}

/** A title's words. Bracketed tags such as `(USA, Europe) (Rev 1)` are not part of it. */
function wordsOf(title) {
  const plain = String(title ?? '').replace(/\([^)]*\)|\[[^\]]*\]/g, ' ')
    .normalize('NFKD').replace(/\p{M}/gu, '').toLowerCase();
  return (plain.match(/[\p{L}\p{N}]+/gu) ?? []).filter(word => !SMALL_WORDS.has(word));
}

/** The words of `words` that `others` does not have. A word written twice there and once here is one word more. */
function wordsBeyond(words, others) {
  const left = [...others];
  return words.filter(word => {
    const at = left.indexOf(word);
    if (at >= 0) left.splice(at, 1);
    return at < 0;
  });
}

/** How well a catalog title fits a library title: lower is better, 0 is the same title, null is no match. */
function distance(wanted, found) {
  if (!wanted.length) return null;
  if (wanted.join(' ') === found.join(' ')) return 0;
  return wordsBeyond(wanted, found).length ? null : 1 + found.length - wanted.length;
}

/** One proposal per library game. The game's own system comes first, then the closest title. */
export function proposeLinks(games, items) {
  const catalog = items.map(({ id, title }) => {
    const catalogId = id.replace(PREFIX, '');
    return { catalogId, system: catalogId.split('/')[0], words: wordsOf(title) };
  });
  return games.map(({ system, id, title }) => {
    const wanted = wordsOf(title);
    const candidates = catalog
      .map(entry => ({ ...entry, otherSystem: entry.system !== system, distance: distance(wanted, entry.words) }))
      .filter(entry => entry.distance !== null)
      .sort((a, b) => a.otherSystem - b.otherSystem || a.distance - b.distance);
    const [best] = candidates;
    if (!best) return { system, id, catalogId: null, match: null, checks: [] };
    const extra = wordsBeyond(best.words, wanted);
    const passedOver = best.otherSystem ? [] : candidates.filter(entry => entry.otherSystem && entry.distance === 0);
    const ties = candidates.slice(1).filter(entry => entry.otherSystem === best.otherSystem && entry.distance === best.distance);
    return {
      system, id, catalogId: best.catalogId, match: best.distance === 0 ? 'same title' : 'close title',
      checks: [
        ...(best.otherSystem ? ['different system'] : []),
        ...(extra.length ? [`extra words: ${extra.join(' ')}`] : []),
        ...(passedOver.length ? [`same title on another system: ${passedOver.map(entry => entry.catalogId).join(', ')}`] : []),
        ...(ties.length ? [`ties with ${ties.map(entry => entry.catalogId).join(', ')}`] : []),
      ],
    };
  });
}

const checkMark = ({ checks }) => (checks.length ? `CHECK: ${checks.join('; ')}` : '');

function renderTable(proposals) {
  const rows = proposals.map(row => [
    `${row.system}/${row.id}`, row.catalogId ?? '-', row.match ?? 'no candidate', checkMark(row),
  ]);
  const widths = [0, 1, 2].map(column => Math.max(0, ...rows.map(row => row[column].length)));
  return rows.map(row => row.map((cell, column) => cell.padEnd(widths[column] ?? 0)).join('  ').trimEnd()).join('\n');
}

function renderPaste(proposals) {
  const bySystem = Map.groupBy(proposals.filter(row => row.catalogId), row => row.system);
  return [...bySystem].map(([system, rows]) => [
    `${system}:`,
    ...rows.map(row => `  # ${row.id}${row.checks.length ? ` (${checkMark(row)})` : ''}\n    catalog_id: ${row.catalogId}`),
  ].join('\n')).join('\n\n');
}

/** @returns {Promise<number>} the exit code: 0 with a row per library game, 2 when a list cannot be read */
export async function runCli(argv, {
  fetch = globalThis.fetch, stdout = text => process.stdout.write(text), stderr = text => process.stderr.write(text),
} = {}) {
  const options = parseArgs(argv);
  if (!options) { stderr(USAGE); return 2; }
  let lists;
  try {
    lists = options.base ? await readStation(options.base, fetch)
      : { games: readFile(options.library, 'games'), items: readFile(options.catalog, 'items') };
  } catch (error) {
    stderr(`Cannot read a list. ${error.message}\n`);
    return 2;
  }
  const proposals = proposeLinks(lists.games, lists.items);
  stdout(`${renderTable(proposals)}\n\nLines to paste, one under each game in its system's manifest, after a person has checked them:\n\n${renderPaste(proposals)}\n`);
  return 0;
}

export async function runCliEntry() { process.exitCode = await runCli(process.argv.slice(2)); }

if (import.meta.url === pathToFileURL(process.argv[1] || '').href) { await runCliEntry(); }
