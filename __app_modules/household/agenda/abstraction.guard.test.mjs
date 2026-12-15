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
  'server/domain/contracts.mjs',
  'server/application/AgendaMigration.mjs',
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
 * name no file, folder, digest or write lane. Shrink-only: today's hits, each
 * with the phase that removes it. Comments count, so a stale explanation goes too.
 */
const STORAGE_WORDS = Object.freeze({
  '.yml': /\.yml\b/,
  'plans/': /plans\//,
  digest: /digest/i,
  withSeriesLane: /withSeriesLane/,
});
const ABOVE_ADAPTERS = ['server/domain', 'server/application', 'server/api'];
const STORAGE_ALLOWED = Object.freeze([
  { file: 'server/application/OccurrenceWriter.mjs', word: '.yml', reason: 'explains the written-list files it feeds; goes with the date files (Phase 6)' },
  { file: 'server/application/OccurrenceWriter.mjs', word: 'plans/', reason: 'explains the written-list files it feeds; goes with the date files (Phase 6)' },
  { file: 'server/application/OccurrenceWriter.mjs', word: 'digest', reason: "a written list's content digest marks hand edits; replaced by versioned saves (Phase 6)" },
  { file: 'server/application/AgendaProgramService.mjs', word: '.yml', reason: 'writes the meeting day into series.yml; the Series aggregate replaces it (Phase 8)' },
  { file: 'server/application/AgendaProgramService.mjs', word: 'plans/', reason: 'reports lists moved aside (plans/_broken, _rescheduled); goes with the date files (Phase 6)' },
  { file: 'server/application/AgendaProgramService.mjs', word: 'digest', reason: 'series ETag and journal digests; versions replace them (Phases 6 and 8)' },
  { file: 'server/application/AgendaProgramService.mjs', word: 'withSeriesLane', reason: 'reads take the series lane until reads stop writing (Phase 3)' },
  { file: 'server/application/AgendaPlanningService.mjs', word: 'withSeriesLane', reason: 'series creation holds the lane; moves into ApplyCommands (Phase 7)' },
  { file: 'server/application/heldHistory.mjs', word: '.yml', reason: 'names history.yml; held records move onto the occurrence (Phase 6)' },
  { file: 'server/application/ProgramMigration.mjs', word: '.yml', reason: 'the weekly-plan migration moves files (Phase 10)' },
  { file: 'server/application/ProgramMigration.mjs', word: 'plans/', reason: 'the weekly-plan migration moves files (Phase 10)' },
  { file: 'server/application/ProgramMigration.mjs', word: 'digest', reason: 'the weekly-plan migration checks file digests (Phase 10)' },
  { file: 'server/application/ProgramMigration.mjs', word: 'withSeriesLane', reason: 'the weekly-plan migration holds the lane (Phase 10)' },
  { file: 'server/application/AgendaMigration.mjs', word: 'digest', reason: 'the series migration review digest (Phase 10)' },
  { file: 'server/api/agendaMigration.mjs', word: 'digest', reason: 'the series migration review digest (Phase 10)' },
  { file: 'server/api/adminAgendas.mjs', word: 'plans/', reason: 'the retired weekly-plan read route (Phase 10)' },
  { file: 'server/domain/migrationValues.mjs', word: 'digest', reason: 'the series migration hash (Phase 10)' },
  { file: 'server/domain/programContract.mjs', word: 'digest', reason: "the written list's written_from.digest field (Phase 6)" },
  { file: 'server/application/AgendaMenuProjector.mjs', word: 'digest', reason: "the launch ref's targetDigest; the ref becomes (occurrence, item, action) (Phase 8)" },
  { file: 'server/application/AgendaParticipantContextProvider.mjs', word: 'digest', reason: "checks the launch ref's targetDigest; the ref becomes (occurrence, item, action) (Phase 8)" },
  { file: 'server/api/adminAgendas.mjs', word: 'digest', reason: "a meeting-day move's reviewed dry-run digest; ChangeRecurrence replaces it (Phase 7)" },
]);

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
