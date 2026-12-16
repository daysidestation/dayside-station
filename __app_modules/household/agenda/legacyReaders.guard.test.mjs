/**
 * Standing test (Phase 10): nothing reads the legacy files any more. The
 * written lists (`plans/`), the held history (`history.yml`), the program
 * (`program.yml`) and the positional roster ids (`roster-<n>`) are named only
 * by the steps that archive and delete the legacy tree, and by the files
 * that spell a list's content id `<series>/plans/<planId>` (an address, not a
 * file). Phase 10's PR 3 deleted the one-way steps and the program store.
 * Shrink-only: every allowed file must still name what it is allowed to, and
 * nothing else may.
 */
import { describe, expect, it } from 'vitest';
import { readFileSync, readdirSync, statSync } from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const root = path.dirname(fileURLToPath(import.meta.url));
const FOLDERS = ['server', 'portable', 'browser', 'cli'];
const SOURCE = /\.(mjs|js|jsx)$/;
const isTest = (name) => /\.test\.(mjs|js|jsx)$/.test(name);
const LEGACY_WORDS = Object.freeze({
  'plans/': /plans\//,
  'history.yml': /history\.yml/,
  'program.yml': /program\.yml/,
  'roster-': /roster-/,
  // The written lists' folder named as a path segment on its own (`path.join(dir, 'plans')`).
  "'plans'": /(['"`])plans\1/,
  'series.yml': /series\.yml/,
  'program.digest': /program\.digest/,
});

const STEPS = 'server/adapters/housekeeping/steps';
const RETIRE = 'archives and deletes the legacy tree';
const ALLOWED = Object.freeze([
  { file: `${STEPS}/legacyRetirement.mjs`, words: ['plans/', 'history.yml', 'program.yml', 'series.yml', 'program.digest'], reason: RETIRE },
  { file: `${STEPS}/2026-12-31-series-options.mjs`, words: ['program.yml'], reason: RETIRE },
  { file: `${STEPS}/2026-12-31-remove-written-lists.mjs`, words: ['plans/'], reason: RETIRE },
  { file: `${STEPS}/2026-12-31-remove-program-files.mjs`, words: ['history.yml', 'program.yml', 'program.digest'], reason: RETIRE },
  { file: `${STEPS}/2026-12-31-remove-legacy-purged.mjs`, words: ['program.yml', 'series.yml'], reason: RETIRE },
  { file: `${STEPS}/2026-12-31-remove-legacy-series-files.mjs`, words: ['series.yml'], reason: RETIRE },
  // A list's content id may still be spelled `<series>/plans/<planId>` (an address, not a file).
  { file: 'portable/AgendaContentId.mjs', words: ['plans/', "'plans'"], reason: 'the `<series>/plans/<planId>` content id spelling' },
  { file: 'server/adapters/AgendaContentAdapter.mjs', words: ["'plans'"], reason: 'the `plans` route of a list content id' },
  { file: 'browser/admin/agendaBreadcrumbs.js', words: ["'plans'"], reason: 'the `plans` segment of the admin address' },
  { file: 'browser/admin/AgendaRoutes.jsx', words: ['plans/'], reason: 'the `content/agendas/:seriesId/plans/:planId` admin address' },
  { file: 'portable/agendaRoutes.mjs', words: ['plans/'], reason: 'the `content/agendas/:seriesId/plans/:planId` admin page route' },
  { file: 'server/testing/meetingNightRig.mjs', words: ['plans/'], reason: 'the `<series>/plans/<planId>` content id spelling' },
]);

function sourceFiles(folder, rel) {
  const found = [];
  for (const name of readdirSync(folder)) {
    if (name === 'node_modules' || name === '__fixtures__') continue;
    const full = path.join(folder, name);
    if (statSync(full).isDirectory()) found.push(...sourceFiles(full, `${rel}/${name}`));
    else if (SOURCE.test(name) && !isTest(name)) found.push(`${rel}/${name}`);
  }
  return found;
}

describe(`no legacy file readers: ${ALLOWED.length} allowed`, () => {
  const hits = FOLDERS.flatMap((folder) => sourceFiles(path.join(root, folder), folder)).flatMap((file) => {
    const text = readFileSync(path.join(root, file), 'utf8');
    return Object.entries(LEGACY_WORDS).filter(([, pattern]) => pattern.test(text)).map(([word]) => ({ file, word }));
  });
  const allowed = (hit) => ALLOWED.some((entry) => entry.file === hit.file && entry.words.includes(hit.word));

  it('nothing outside the allowed files names a legacy file', () => {
    expect(hits.filter((hit) => !allowed(hit)).map((hit) => `${hit.file}: ${hit.word}`)).toEqual([]);
  });

  it('every allowed file still names each word it is allowed, so the list only shrinks', () => {
    const named = new Set(hits.map((hit) => `${hit.file}: ${hit.word}`));
    const stale = ALLOWED.flatMap((entry) => entry.words.map((word) => `${entry.file}: ${word}`)).filter((key) => !named.has(key));
    expect(stale).toEqual([]);
  });
});
