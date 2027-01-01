import { describe, it, expect } from 'vitest';
import { existsSync, readdirSync, readFileSync, statSync } from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

/**
 * No agenda id is built or picked apart by hand anywhere in the repo: every
 * occurrence, content, scope and roster id comes from `portable/OccurrenceId.mjs`
 * and `portable/AgendaContentId.mjs`. On 2026-12-13 three hand-built spellings
 * of one id disagreed and every launch of the evening failed; this keeps a
 * fourth from appearing. The whole repo is scanned, tests, platforms,
 * shared code and CLIs included; only the ignored root _deleteme archive and installed, built and tool folders
 * (`node_modules`, `dist`, `build`, `coverage`, dot-folders) are skipped.
 */
const root = path.dirname(fileURLToPath(import.meta.url));
const repo = path.resolve(root, '../../..');
const SKIPPED_FOLDERS = new Set(['node_modules', 'dist', 'build', 'coverage']);
/** `.git`, `.claude` (worktrees), `.github` and the like: not the repo's source. */
const skipped = (name) => SKIPPED_FOLDERS.has(name) || name.startsWith('.');
const SOURCE = /\.(mjs|js|jsx)$/;

const PATTERNS = Object.freeze({
  'agenda content id template': /`agenda:\$\{/,
  'agenda content id concatenation': /['"]agenda:['"]\s*\+/,
  'plans path template': /\/plans\/\$\{/,
  // `occ-${date}`, alone or as a path segment (`…/plans/occ-${date}`).
  'occurrence plan id template': /[`/]occ-\$\{/,
  // An agenda list's route assembled by hand (`/api/v1/list/agenda/${series}/current`): it
  // comes from content-catalog's `listRoute` of an AgendaContentId. A route written out
  // whole (a test's expected value) passes.
  'agenda list route template': /\/list\/agenda\/\$\{/,
  'quoted occurrence plan id': /['"]occ-/,
  'roster id template': /`roster-\$\{/,
  // A roster entry id (`roster-0`) or its bare prefix; not the `roster-…` event names other modules log.
  'quoted roster id': /['"]roster-(?:\d|['"])/,
  'occurrence id regex': /\/\^occ-|\\\.occ-/,
  // The 2026-12-13 spelling assembled by hand: `${series}.occ-${date}`, or a quoted '.occ-' fragment.
  // A whole id written out ('series-a.occ-2030-01-06') and a comment's `<series>.occ-<date>` pass.
  'series-qualified occurrence id': /`[^`\n]*\$\{[^`\n]*\.occ-|`[^`\n]*\.occ-[^`\n]*\$\{|['"]\.occ-/,
});

/**
 * Only in the agenda's own code and tests, where any content id may be an
 * agenda id: a content id picked apart into a route by hand
 * (`id.replace(':','/')`). Other owners do it for their own sources' ids.
 * The route comes from content-catalog's `listRoute` and an agenda id from
 * `AgendaContentId`.
 */
const AGENDA_PATTERNS = Object.freeze({
  // The canonical occurrence id assembled by hand: `${series}/${date}` (the second part named for a date, day,
  // target or key). It comes from `OccurrenceId.of(series, date)`. A file path such as `${series}/${name}` and a
  // whole id written out ('series-a/2030-01-06') pass.
  'series-dated occurrence id template': /\$\{[A-Za-z_.]*[sS]eries[A-Za-z_.]*\}\/\$\{[A-Za-z_.]*(?:[dD]ate|[dD]ay|[tT]arget|[kK]ey)[A-Za-z_.]*\}/,
  'content id picked apart into a route': /\.replace\(\s*(['"]):\1\s*,\s*(['"])\/\2\s*\)/,
});
const isAgendaOwned = (file) => file.startsWith('__app_modules/household/agenda/') || /^tests\/(?:.*\/)?agenda\//.test(file);

/** The two value objects and their tests: the only place these spellings live. */
const EXEMPT = new Set([
  '__app_modules/household/agenda/portable/OccurrenceId.mjs',
  '__app_modules/household/agenda/portable/OccurrenceId.test.mjs',
  '__app_modules/household/agenda/portable/AgendaContentId.mjs',
  '__app_modules/household/agenda/portable/AgendaContentId.test.mjs',
  '__app_modules/household/agenda/id.guard.test.mjs',
  // Names the legacy roster spelling as a word to look for, not an id.
  '__app_modules/household/agenda/legacyReaders.guard.test.mjs',
]);

/**
 * Legacy code that went with the legacy files. Phase 10 emptied it (PR 3
 * deleted the last one-way steps and the alias registry); it stays empty.
 */
const LEGACY = Object.freeze([]);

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
]);

function sourceFiles(folder, relative) {
  if (!existsSync(folder)) return [];
  const files = [];
  for (const name of readdirSync(folder).sort()) {
    if (skipped(name) || (folder === repo && name === '_deleteme')) continue;
    const full = path.join(folder, name);
    const rel = `${relative}/${name}`;
    if (statSync(full).isDirectory()) files.push(...sourceFiles(full, rel));
    else if (SOURCE.test(name)) files.push(rel);
  }
  return files;
}

/** The pattern names `text` matches; `file`'s agenda-only patterns too when it is the agenda's. */
function matches(text, file = '') {
  const patterns = isAgendaOwned(file) ? { ...PATTERNS, ...AGENDA_PATTERNS } : PATTERNS;
  return Object.entries(patterns).filter(([, pattern]) => pattern.test(text)).map(([name]) => name);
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
    expect(matches('`${base}/plans/occ-${date}`')).toEqual(['occurrence plan id template']);
    expect(matches('`/api/v1/list/agenda/${seriesId}/current`')).toEqual(['agenda list route template']);
    expect(matches('request(app).get(`/list/agenda/${address}`)')).toEqual(['agenda list route template']);
    expect(matches(`planId: ${q}occ-2030-01-06${q}`)).toEqual(['quoted occurrence plan id']);
    expect(matches('`roster-${i}`')).toEqual(['roster id template']);
    expect(matches(`${q}roster-0${q}`)).toEqual(['quoted roster id']);
    expect(matches('/^occ-(\\d{4})$/')).toEqual(['occurrence id regex']);
    expect(matches('/^(.+)\\.occ-(\\d)$/')).toEqual(['occurrence id regex']);
    expect(matches('`${seriesId}.occ-${date}`')).toEqual(['series-qualified occurrence id']);
    const agendaFile = '__app_modules/household/agenda/server/x.mjs';
    expect(matches('`${seriesId}/${date}`', agendaFile)).toEqual(['series-dated occurrence id template']);
    expect(matches('`${command.seriesId}/${target}`', agendaFile)).toEqual(['series-dated occurrence id template']);
    expect(matches('`${seriesId}/${name}`', agendaFile)).toEqual([]);
    expect(matches("'series-a/2030-01-06'", agendaFile)).toEqual([]);
    expect(matches('`${series}/${date}`')).toEqual([]);
    expect(matches(`seriesId + ${q}.occ-${q} + date`)).toEqual(['series-qualified occurrence id']);
    expect(matches('`${seriesId}.${planId}`')).toEqual([]);
  });
  it("catch a content id picked apart into a route, in the agenda's code and tests only", () => {
    const q = "'";
    const text = `fetcher(\`/api/v1/list/\${id.replace(${q}:${q},${q}/${q})}\`)`;
    expect(matches(text, '__app_modules/household/agenda/browser/x.js')).toEqual(['content id picked apart into a route']);
    expect(matches('id.replace(":", "/")', 'tests/live/flow/agenda/x.mjs')).toEqual(['content id picked apart into a route']);
    expect(matches(text, '__app_modules/media/media-library/browser/x.js')).toEqual([]);
    expect(matches(`id.replace(${q}:${q}, ${q}-${q})`, '__app_modules/household/agenda/browser/x.js')).toEqual([]);
  });
  it('pass ids written out whole and unrelated event names', () => {
    expect(matches("'agenda:series-a/plans/occ-2030-01-06'")).toEqual([]);
    expect(matches("'series-a.occ-2030-01-06'")).toEqual([]);
    expect(matches("'/api/v1/list/agenda/series-a/current'")).toEqual([]);
    expect(matches('`/api/v1/list/${source}/${localId}`')).toEqual([]);
    expect(matches("reason: 'roster-required'")).toEqual([]);
  });
});

describe('no agenda id is built by hand', () => {
  const files = sourceFiles(repo, '').map((file) => file.slice(1));

  it('scans the whole repo, tests, platforms, shared code and CLIs included', () => {
    expect(files.length).toBeGreaterThan(1000);
    expect(files.some(file => file.startsWith('_deleteme/'))).toBe(false);
    const folders = new Set(files.map((file) => file.split('/')[0]));
    for (const folder of ['__app_modules', '__capabilities', '__backend', 'frontend', 'tests', '__platforms', 'shared', 'tools']) {
      expect(folders).toContain(folder);
    }
    expect(files).toContain('__app_modules/household/agenda/server/adapters/AgendaContentAdapter.mjs');
    expect(files).toContain('tests/live/flow/agenda/fixture.mjs');
    expect([...folders].filter((folder) => folder.startsWith('.') || SKIPPED_FOLDERS.has(folder))).toEqual([]);
  });

  it('finds no hand-built id outside the value objects', () => {
    const found = [];
    for (const file of files) {
      if (EXEMPT.has(file)) continue;
      const text = readFileSync(path.join(repo, file), 'utf8');
      for (const name of matches(text, file)) {
        if (!isAllowed(file, name)) found.push(`${file}: ${name}`);
      }
    }
    expect(found).toEqual([]);
  });

  it('allows no legacy code any more: the LEGACY list is empty', () => {
    expect(LEGACY).toEqual([]);
  });

  it(`every allowlisted entry still exists and still matches (${allowed.length} allowed)`, () => {
    const stale = allowed.filter((entry) => {
      const full = path.join(repo, entry.path);
      const pattern = PATTERNS[entry.pattern] ?? AGENDA_PATTERNS[entry.pattern];
      return !existsSync(full) || !pattern?.test(readFileSync(full, 'utf8'));
    });
    expect(stale).toEqual([]);
  });
});
