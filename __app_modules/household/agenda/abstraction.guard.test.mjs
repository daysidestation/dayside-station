import { describe, it, expect } from 'vitest';
import { existsSync, readdirSync, readFileSync, statSync } from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

/**
 * Agenda knows no series by name. Every source file of the agenda module is
 * scanned, plus the shared-table files that carry the date columns. The
 * content catalog's own source-display code is not scanned: knowing content
 * sources is the catalog's job.
 */
const root = path.dirname(fileURLToPath(import.meta.url));
const repo = path.resolve(root, '../../..');
// Stems, matched anywhere in a word and in any case, so plurals and camelCase are caught.
const BANNED_STEMS = ['fhe', 'hymn', 'spotlight', 'lesson', 'clip', 'singalong', 'plex', 'family-selector'];
// Everyday words that happen to contain a stem.
const ALLOWED_WORDS = new Set(['complex', 'clipboard']);
const WORD = /[a-z0-9_-]+/gi;
const weekday = /\b(sunday|monday|tuesday|wednesday|thursday|friday|saturday)\b/i;
const SOURCE = /\.(mjs|js|jsx)$/;
const SKIPPED_FOLDERS = new Set(['node_modules', '__fixtures__']);

// The weekday enum, and the weekly-plan (Monday-week) code retired with the weekly-plan editors.
const weekdayAllowed = new Set([
  'portable/occurrences.mjs',
  'server/domain/calendar.mjs',
]);

// Shared-table files with the date-column behaviour; scanned when present on this branch.
const sharedTable = [
  '__capabilities/content-catalog/browser/admin/ListInputCell.jsx',
  '__capabilities/content-catalog/browser/admin/dateColumns.js',
];

/** The words in `text` that contain a banned stem, other than the allowed everyday words. */
function bannedTerms(text) {
  const words = text.match(WORD) || [];
  return words.filter((word) => {
    const lower = word.toLowerCase();
    if (ALLOWED_WORDS.has(lower)) {
      return false;
    }
    return BANNED_STEMS.some((stem) => lower.includes(stem));
  });
}

function isTest(name) {
  return /\.test\.(mjs|js|jsx)$/.test(name) || name === 'abstraction.guard.test.mjs';
}

function sourceFiles(folder, prefix = '') {
  const files = [];
  for (const name of readdirSync(folder).sort()) {
    const full = path.join(folder, name);
    const relative = prefix ? `${prefix}/${name}` : name;
    if (statSync(full).isDirectory()) {
      if (!SKIPPED_FOLDERS.has(name)) {
        files.push(...sourceFiles(full, relative));
      }
      continue;
    }
    if (SOURCE.test(name) && !isTest(name)) {
      files.push(relative);
    }
  }
  return files;
}

describe('the banned-term matcher', () => {
  it('finds a stem inside plurals, camelCase and compound names', () => {
    expect(bannedTerms('const hymns = [];')).toEqual(['hymns']);
    expect(bannedTerms('spotlightRow, LessonPlan')).toEqual(['spotlightRow', 'LessonPlan']);
    expect(bannedTerms('fheSeries')).toEqual(['fheSeries']);
    expect(bannedTerms('const plexId = 1;')).toEqual(['plexId']);
    expect(bannedTerms('// FHE night')).toEqual(['FHE']);
  });
  it('lets through only the listed everyday words that contain a stem', () => {
    expect(bannedTerms('a complex clipboard')).toEqual([]);
  });
});

describe('agenda code knows no series by name', () => {
  for (const file of sourceFiles(root)) {
    it(file, () => {
      const text = readFileSync(path.join(root, file), 'utf8');
      expect(bannedTerms(text)).toEqual([]);
      if (!weekdayAllowed.has(file)) {
        expect(text).not.toMatch(weekday);
      }
    });
  }

  for (const file of sharedTable.filter((entry) => existsSync(path.join(repo, entry)))) {
    it(`shared table: ${file}`, () => {
      const text = readFileSync(path.join(repo, file), 'utf8');
      expect(bannedTerms(text)).toEqual([]);
      expect(text).not.toMatch(weekday);
    });
  }
});

/**
 * Storage words stay in the adapters: the domain, the use cases and the API
 * name no file, folder, digest or write lane. Shrink-only, and empty since
 * Phase 11: a new hit is moved below the adapters, not listed here. Comments
 * count, so a stale explanation goes too.
 */
const STORAGE_WORDS = Object.freeze({
  '.yml': /\.yml\b/,
  'plans/': /plans\//,
  digest: /digest/i,
  withSeriesLane: /withSeriesLane/,
  _purged: /_purged/,
  'agendas/': /agendas\//,
  folder: /\bfolders?\b/i,
});
const ABOVE_ADAPTERS = ['server/domain', 'server/application', 'server/api'];
const STORAGE_ALLOWED = Object.freeze([]);

describe(`storage words above adapters: ${STORAGE_ALLOWED.length} allowed`, () => {
  const files = ABOVE_ADAPTERS.flatMap((folder) => sourceFiles(path.join(root, folder), folder));
  const hits = files.flatMap((file) => {
    const text = readFileSync(path.join(root, file), 'utf8');
    return Object.entries(STORAGE_WORDS).filter(([, pattern]) => pattern.test(text)).map(([word]) => ({ file, word }));
  });
  const allowedHit = (hit) => STORAGE_ALLOWED.some((entry) => entry.file === hit.file && entry.word === hit.word);

  it('no new storage word appears above the adapters', () => {
    expect(hits.filter((hit) => !allowedHit(hit)).map((hit) => `${hit.file}: ${hit.word}`)).toEqual([]);
  });

  it('every allowed entry is still a hit, so the list only shrinks', () => {
    const stale = STORAGE_ALLOWED.filter((entry) => !hits.some((hit) => hit.file === entry.file && hit.word === entry.word));
    expect(stale.map((entry) => `${entry.file}: ${entry.word}`)).toEqual([]);
  });
});

/**
 * The agendas directory is the config path resolver's answer, resolved once in
 * composition and handed to the adapters (`agendasDir`). No adapter joins the
 * folder name onto a household path, and none is handed the household root.
 * The housekeeping step rig builds its own fixture tree and is not scanned.
 */
describe('the agendas directory comes from composition', () => {
  const NOT_SCANNED = new Set(['server/adapters/housekeeping/stepRig.mjs']);
  const files = [...sourceFiles(path.join(root, 'server/adapters'), 'server/adapters'), 'server/composition.mjs']
    .filter((file) => !NOT_SCANNED.has(file));
  for (const file of files) {
    it(file, () => {
      const text = readFileSync(path.join(root, file), 'utf8');
      expect(text).not.toMatch(/['"]agendas['"]/);
      expect(text).not.toMatch(/\bpathForHousehold\b/);
    });
  }
});
