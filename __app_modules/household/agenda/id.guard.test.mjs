import { describe, it, expect } from 'vitest';
import { existsSync, readdirSync, readFileSync, statSync } from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

/**
 * No agenda id is built or picked apart by hand anywhere in the repo: every
 * occurrence, content, scope and roster id comes from `portable/OccurrenceId.mjs`
 * and `portable/AgendaContentId.mjs`. On 2026-12-13 three hand-built spellings
 * of one id disagreed and every launch of the evening failed; this keeps a
 * fourth from appearing. Test files are scanned too.
 */
const root = path.dirname(fileURLToPath(import.meta.url));
const repo = path.resolve(root, '../../..');
const SCANNED = ['__app_modules', '__capabilities', '__backend/src', 'frontend/src', 'tools/cli'];
const SKIPPED_FOLDERS = new Set(['node_modules', '.claude', '.git', 'dist', 'build', 'coverage']);
const SOURCE = /\.(mjs|js|jsx)$/;

const PATTERNS = Object.freeze({
  'agenda content id template': /`agenda:\$\{/,
  'agenda content id concatenation': /['"]agenda:['"]\s*\+/,
  'plans path template': /\/plans\/\$\{/,
  'occurrence plan id template': /`occ-\$\{/,
  'quoted occurrence plan id': /['"]occ-/,
  'roster id template': /`roster-\$\{/,
  // A roster entry id (`roster-0`) or its bare prefix; not the `roster-…` event names other modules log.
  'quoted roster id': /['"]roster-(?:\d|['"])/,
  'occurrence id regex': /\/\^occ-|\\\.occ-/,
  // The 2026-12-13 spelling assembled by hand: `${series}.occ-${date}`, or a quoted '.occ-' fragment.
  // A whole id written out ('series-a.occ-2030-01-06') and a comment's `<series>.occ-<date>` pass.
  'series-qualified occurrence id': /`[^`\n]*\$\{[^`\n]*\.occ-|`[^`\n]*\.occ-[^`\n]*\$\{|['"]\.occ-/,
});

/** The two value objects and their tests: the only place these spellings live. */
const EXEMPT = new Set([
  '__app_modules/household/agenda/portable/OccurrenceId.mjs',
  '__app_modules/household/agenda/portable/OccurrenceId.test.mjs',
  '__app_modules/household/agenda/portable/AgendaContentId.mjs',
  '__app_modules/household/agenda/portable/AgendaContentId.test.mjs',
  '__app_modules/household/agenda/id.guard.test.mjs',
]);

/** Shrink-only: legacy code that goes with the legacy files. Each entry must still match. */
const LEGACY = Object.freeze([
  {
    path: '__app_modules/household/agenda/server/application/AgendaMigration.mjs',
    pattern: 'roster id template',
    reason: 'the weekly-plan migration names roster entries by position',
    removedIn: 'Phase 10',
  },
  {
    path: '__app_modules/household/agenda/server/application/AgendaMigration.test.mjs',
    pattern: 'quoted roster id',
    reason: 'migration fixture: the roster ids the migration writes',
    removedIn: 'Phase 10',
  },
  {
    path: '__app_modules/household/agenda/server/application/ProgramMigration.test.mjs',
    pattern: 'quoted roster id',
    reason: 'migration fixture: roster ids carried over from a weekly plan',
    removedIn: 'Phase 10',
  },
  {
    path: '__app_modules/household/agenda/server/application/ProgramMigration.mjs',
    pattern: 'plans path template',
    reason: "the weekly-plan migration's backup moves: storage paths in the legacy plans/ folder, not ids",
    removedIn: 'Phase 10',
  },
  {
    path: '__app_modules/household/agenda/server/adapters/housekeeping/steps/2026-12-14-remove-orphan-launch-ledgers.mjs',
    pattern: 'plans path template',
    reason: 'a shipped data step reads the legacy plans/ folder by storage path; it never runs again once done',
    removedIn: 'Phase 10',
  },
  {
    path: '__app_modules/household/agenda/server/adapters/MigrationOwnership.mjs',
    pattern: 'agenda content id template',
    reason: "the series migration's ownership manifest names its series by a looser id rule than the kernel's",
    removedIn: 'Phase 10',
  },
  {
    path: '__app_modules/household/agenda/server/adapters/MigrationOwnership.test.mjs',
    pattern: 'agenda content id template',
    reason: 'migration fixture: the ownership manifest the migration wrote',
    removedIn: 'Phase 10',
  },
  {
    path: '__app_modules/household/agenda/server/adapters/migrationConfiguration.mjs',
    pattern: 'agenda content id template',
    reason: "the series migration's alias registrations (menus/<id> to the series)",
    removedIn: 'Phase 10',
  },
  {
    path: '__app_modules/household/agenda/server/AgendaResourceAliases.mjs',
    pattern: 'agenda content id template',
    reason: "the series migration's alias registry, matched against its manifest's looser ids",
    removedIn: 'Phase 10',
  },
]);

/**
 * Shrink-only: text that matches a pattern but is not an agenda id, or is one
 * built by an owner that cannot import the agenda's kernel yet.
 */
const NOT_AGENDA = Object.freeze([
  {
    path: '__app_modules/learning/school/server/application/schoolcalc/SchoolCalcStudyOutcomeExecutor.mjs',
    pattern: 'agenda content id template',
    reason: "school's own study-session id namespace, not an agenda list",
  },
  {
    path: '__app_modules/learning/school/browser/bank/bankScreenModel.js',
    pattern: 'agenda content id template',
    reason: "a React key for school's own agenda section, not an agenda list",
  },
  {
    path: '__app_modules/media/media/server/adapters/occasions/ContentListsOccasionSource.mjs',
    pattern: 'agenda content id template',
    reason: 'media names a series as an occasion list; importing server/public.mjs would make an owner cycle (agenda browser imports the media menu), so it waits for the browser host split',
  },
]);

function sourceFiles(folder, relative) {
  if (!existsSync(folder)) return [];
  const files = [];
  for (const name of readdirSync(folder).sort()) {
    if (SKIPPED_FOLDERS.has(name)) continue;
    const full = path.join(folder, name);
    const rel = `${relative}/${name}`;
    if (statSync(full).isDirectory()) files.push(...sourceFiles(full, rel));
    else if (SOURCE.test(name)) files.push(rel);
  }
  return files;
}

/** The pattern names `text` matches. */
function matches(text) {
  return Object.entries(PATTERNS).filter(([, pattern]) => pattern.test(text)).map(([name]) => name);
}

const allowed = [...LEGACY, ...NOT_AGENDA];
const isAllowed = (file, name) => allowed.some((entry) => entry.path === file && entry.pattern === name);

describe('the id patterns', () => {
  it('catch each hand-built spelling', () => {
    const q = "'";
    expect(matches('`agenda:${seriesId}/current`')).toEqual(['agenda content id template']);
    expect(matches(`${q}agenda:${q} + seriesId`)).toEqual(['agenda content id concatenation']);
    expect(matches('`${base}/plans/${planId}`')).toEqual(['plans path template']);
    expect(matches('`occ-${date}`')).toEqual(['occurrence plan id template']);
    expect(matches(`planId: ${q}occ-2030-01-06${q}`)).toEqual(['quoted occurrence plan id']);
    expect(matches('`roster-${i}`')).toEqual(['roster id template']);
    expect(matches(`${q}roster-0${q}`)).toEqual(['quoted roster id']);
    expect(matches('/^occ-(\\d{4})$/')).toEqual(['occurrence id regex']);
    expect(matches('/^(.+)\\.occ-(\\d)$/')).toEqual(['occurrence id regex']);
    expect(matches('`${seriesId}.occ-${date}`')).toEqual(['series-qualified occurrence id']);
    expect(matches(`seriesId + ${q}.occ-${q} + date`)).toEqual(['series-qualified occurrence id']);
    expect(matches('`${seriesId}.${planId}`')).toEqual([]);
  });
  it('pass ids written out whole and unrelated event names', () => {
    expect(matches("'agenda:series-a/plans/occ-2030-01-06'")).toEqual([]);
    expect(matches("'series-a.occ-2030-01-06'")).toEqual([]);
    expect(matches("reason: 'roster-required'")).toEqual([]);
  });
});

describe('no agenda id is built by hand', () => {
  const files = SCANNED.flatMap((folder) => sourceFiles(path.join(repo, folder), folder));

  it('scans the repo', () => {
    expect(files.length).toBeGreaterThan(1000);
    expect(files).toContain('__app_modules/household/agenda/server/adapters/AgendaContentAdapter.mjs');
  });

  it('finds no hand-built id outside the value objects', () => {
    const found = [];
    for (const file of files) {
      if (EXEMPT.has(file)) continue;
      const text = readFileSync(path.join(repo, file), 'utf8');
      for (const name of matches(text)) {
        if (!isAllowed(file, name)) found.push(`${file}: ${name}`);
      }
    }
    expect(found).toEqual([]);
  });

  it(`every allowlisted entry still exists and still matches (${allowed.length} allowed)`, () => {
    const stale = allowed.filter((entry) => {
      const full = path.join(repo, entry.path);
      return !existsSync(full) || !PATTERNS[entry.pattern]?.test(readFileSync(full, 'utf8'));
    });
    expect(stale).toEqual([]);
    expect(LEGACY.every((entry) => entry.removedIn === 'Phase 10')).toBe(true);
  });
});
