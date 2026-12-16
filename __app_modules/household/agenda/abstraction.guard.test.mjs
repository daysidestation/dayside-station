import { describe, it, expect } from 'vitest';
import { existsSync, readdirSync, readFileSync, statSync } from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { parse } from '@babel/parser';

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
 * The agenda's tests use invented series and row vocabulary, as the screen
 * host's do (`frontend/src/composition/screenHostNames.guard.test.mjs`): its
 * series stems may not appear in an agenda test, here or in the repo's
 * `tests/**\/agenda/` folders. `lesson`, `plex` and `clip` are left out, as
 * there: the tests drive real content sources and players by those names
 * (`PlexMenuRouter`, `plex:1`). The golden legacy fixture (`__fixtures__`) is
 * skipped by design.
 */
const TEST_SERIES_STEMS = ['fhe', 'hymn', 'spotlight', 'singalong', 'family-selector'];
/**
 * Real content ids a test opens on a real screen, where an invented one would
 * open nothing. Each is a content id (`<source>:<id>`), not series vocabulary,
 * and says why. Shrink-only.
 */
const REAL_CONTENT_IDS = Object.freeze([
  { file: 'tests/live/flow/agenda/planning-over-time.runtime.test.mjs', id: 'app:family-selector', reason: 'an app the screen registry knows, opened on the live shadow tree; nothing in the house changes when it opens' },
]);

function testFilesIn(folder) {
  return readdirSync(folder).sort().flatMap((name) => {
    const full = path.join(folder, name);
    if (statSync(full).isDirectory()) return SKIPPED_FOLDERS.has(name) ? [] : testFilesIn(full);
    return /\.test\.(mjs|js|jsx)$/.test(name) ? [full] : [];
  });
}

function agendaTestFolders(folder) {
  return readdirSync(folder).flatMap((name) => {
    const full = path.join(folder, name);
    if (!statSync(full).isDirectory() || SKIPPED_FOLDERS.has(name)) return [];
    return name === 'agenda' ? [full] : agendaTestFolders(full);
  });
}

/** The words in `text` that contain a test series stem. */
function seriesWords(text) {
  return [...new Set((text.match(WORD) || []).filter((word) => TEST_SERIES_STEMS.some((stem) => word.toLowerCase().includes(stem))))];
}

describe('agenda tests use invented series vocabulary', () => {
  const self = fileURLToPath(import.meta.url);
  const tests = [root, ...agendaTestFolders(path.join(repo, 'tests'))].flatMap(testFilesIn).filter((full) => full !== self);
  const relative = (full) => path.relative(repo, full).split(path.sep).join('/');
  const realIds = (file) => REAL_CONTENT_IDS.filter((entry) => entry.file === file);

  it('scans the agenda module tests and the repo agenda test folders', () => {
    const scanned = tests.map(relative);
    expect(scanned).toContain('__app_modules/household/agenda/server/domain/services/seriesCommandsFor.test.mjs');
    expect(scanned).toContain('tests/live/flow/agenda/participant-item.runtime.test.mjs');
    expect(scanned.some((file) => file.includes('/__fixtures__/'))).toBe(false);
  });

  it('finds a stem in a row id, a content id and a class name', () => {
    expect(seriesWords("row: 'row-hymn', input: 'hymn:3', '.family-selector', 'Spotlight'")).toEqual(['row-hymn', 'hymn', 'family-selector', 'Spotlight']);
    expect(seriesWords("PlexMenuRouter, 'plex:1', 'row-lesson'")).toEqual([]);
  });

  it('no agenda test names a series', () => {
    const hits = tests.flatMap((full) => {
      const file = relative(full);
      let text = readFileSync(full, 'utf8');
      for (const { id } of realIds(file)) text = text.split(id).join('');
      return seriesWords(text).map((word) => `${file}: ${word}`);
    });
    expect(hits).toEqual([]);
  });

  it('every real content id is still opened, so the list only shrinks', () => {
    const stale = REAL_CONTENT_IDS.filter(({ file, id }) => !readFileSync(path.join(repo, file), 'utf8').includes(id));
    expect(stale).toEqual([]);
  });
});

/**
 * Storage words stay in the adapters: the domain, the use cases and the API
 * name no file, folder, digest or write lane, and say nothing is "on disk".
 * They talk about the series, the occurrence and the stored record.
 * Shrink-only, and empty since Phase 11: a new hit is moved below the
 * adapters, not listed here. Comments count, so a stale explanation goes too.
 */
const STORAGE_WORDS = Object.freeze({
  '.yml': /\.yml\b/,
  'plans/': /plans\//,
  digest: /digest/i,
  withSeriesLane: /withSeriesLane/,
  _purged: /_purged/,
  'agendas/': /agendas\//,
  folder: /\bfolders?\b/i,
  // "file", "date file", "series file", "files".
  file: /\bfiles?\b/i,
  'on disk': /\bon disk\b/i,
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

/* ---------- literals: dates, people and magic numbers (Phase 11, F4) ---------- */

/**
 * Policy values live in the policy modules, each with its reason:
 * `server/domain/agendaPolicy.mjs`, `portable/agendaPolicy.mjs` for what
 * the browser shares, and `server/api/requestPolicy.mjs` for the API's request
 * limits (the API may import neither the domain nor the use cases). Above the adapters and in `portable/`, any other number
 * is a hit unless it is structural (0 and 1, a positional index, an arity
 * check against `.length`, a unit factor in a product, an HTTP status in the
 * API) or its line, or the line above, says why: `// literal: <reason>`.
 * A module-level numeric constant outside the policy modules is a hit even
 * when built from unit factors: it is a policy value by its shape.
 */
const LITERAL_SCOPE = ['server/domain', 'server/application', 'server/api', 'portable'];
const POLICY_FILES = new Set(['server/domain/agendaPolicy.mjs', 'portable/agendaPolicy.mjs', 'server/api/requestPolicy.mjs']);
const UNIT_FACTORS = new Set([60, 1000, 24, 7]);
const HTTP_STATUSES = new Set([200, 201, 204, 400, 401, 403, 404, 409, 410, 412, 422, 428, 500, 503]);
const COMPARISONS = new Set(['===', '!==', '==', '!=', '<', '<=', '>', '>=']);
const LITERAL_REASON = /\/\/ literal: \S/;

function parseSource(text) {
  return parse(text, { sourceType: 'module', plugins: ['jsx'], errorRecovery: true });
}

/** Every node of `ast` with its parent, depth first. */
function* nodesOf(node, parent = null) {
  if (!node || typeof node.type !== 'string') return;
  yield { node, parent };
  for (const [key, value] of Object.entries(node)) {
    if (['loc', 'start', 'end', 'extra', 'leadingComments', 'trailingComments', 'innerComments'].includes(key)) continue;
    if (Array.isArray(value)) {
      for (const child of value) yield* nodesOf(child, node);
    } else if (value && typeof value.type === 'string') {
      yield* nodesOf(value, node);
    }
  }
}

const isLength = (node) => node?.type === 'MemberExpression' && !node.computed && node.property?.name === 'length';
const isNumericExpression = (node) => node?.type === 'NumericLiteral'
  || (node?.type === 'UnaryExpression' && isNumericExpression(node.argument))
  || (node?.type === 'BinaryExpression' && isNumericExpression(node.left) && isNumericExpression(node.right));

/** Whether a number literal is structural rather than a value someone chose. */
function structural({ node, parent: direct }, file, parents) {
  const value = node.value;
  if (value === 0 || value === 1) return true;
  // A negated number is judged where the negation stands (`-7 * n`).
  const negated = direct?.type === 'UnaryExpression' && direct.operator === '-';
  const parent = negated ? parents.get(direct) : direct;
  if (negated) node = direct;
  if (parent?.type === 'MemberExpression' && parent.computed && parent.property === node) return true;
  if (parent?.type === 'BinaryExpression' && COMPARISONS.has(parent.operator)
    && isLength(parent.left === node ? parent.right : parent.left)) return true;
  if (parent?.type === 'BinaryExpression' && ['*', '/', '%'].includes(parent.operator) && UNIT_FACTORS.has(value)) return true;
  return file.startsWith('server/api/') && HTTP_STATUSES.has(value);
}

/** `file:line value` for each unexplained number in `text`. */
function magicNumbers(text, file) {
  if (POLICY_FILES.has(file)) return [];
  const lines = text.split('\n');
  const explained = (line) => LITERAL_REASON.test(lines[line - 1] ?? '') || LITERAL_REASON.test(lines[line - 2] ?? '');
  const ast = parseSource(text);
  const hits = [];
  // A module-level numeric constant is a policy value by its shape.
  for (const statement of ast.program.body) {
    const declaration = statement.type === 'ExportNamedDeclaration' ? statement.declaration : statement;
    if (declaration?.type !== 'VariableDeclaration') continue;
    for (const declarator of declaration.declarations) {
      const flag = declarator.init?.type === 'NumericLiteral' && [0, 1].includes(declarator.init.value);
      if (isNumericExpression(declarator.init) && !flag && !explained(declarator.loc.start.line)) {
        hits.push(`${file}:${declarator.loc.start.line} const ${declarator.id.name}`);
      }
    }
  }
  const entries = [...nodesOf(ast.program)];
  const parents = new Map(entries.map(({ node, parent }) => [node, parent]));
  for (const entry of entries) {
    if (entry.node.type !== 'NumericLiteral' || structural(entry, file, parents)) continue;
    const line = entry.node.loc.start.line;
    if (!explained(line)) hits.push(`${file}:${line} ${entry.node.value}`);
  }
  return [...new Set(hits)];
}

/** `file:line 'YYYY-MM-DD…'` for each date written into code (comments are not code). */
function dateLiterals(text, file) {
  const hits = [];
  for (const { node } of nodesOf(parseSource(text).program)) {
    const value = node.type === 'StringLiteral' ? node.value : node.type === 'TemplateElement' ? node.value.raw : null;
    if (typeof value === 'string' && /\b\d{4}-\d{2}-\d{2}\b/.test(value)) hits.push(`${file}:${node.loc.start.line} ${value}`);
  }
  return hits;
}

/**
 * The people of the repo's fixture people directory (`tests/_fixtures/data`):
 * each user's id and given name, discovered here, never listed.
 */
function fixturePeople() {
  const users = path.join(repo, 'tests/_fixtures/data/users');
  const people = new Set();
  for (const name of existsSync(users) ? readdirSync(users) : []) {
    const profile = path.join(users, name, 'profile.yml');
    if (!existsSync(profile)) continue;
    const text = readFileSync(profile, 'utf8');
    const id = text.match(/^id:\s*['"]?([^'"\s]+)/m)?.[1];
    const given = text.match(/^name:\s*['"]?([A-Za-z]+)/m)?.[1];
    for (const token of [id, given]) {
      const plain = token?.replace(/^_+/, '').toLowerCase();
      if (plain && plain.length > 2) people.add(plain);
    }
  }
  return [...people];
}

/** `file:line` for each person reference or fixture person written into code. */
function personLiterals(text, file, people) {
  const hits = [];
  const named = people.length ? new RegExp(`\\b(${people.join('|')})\\b`, 'i') : null;
  for (const { node } of nodesOf(parseSource(text).program)) {
    const value = node.type === 'StringLiteral' ? node.value : node.type === 'TemplateElement' ? node.value.raw : null;
    if (typeof value !== 'string') continue;
    if (/^(user|guest):[A-Za-z0-9_-]+$/.test(value) || named?.test(value)) hits.push(`${file}:${node.loc.start.line} ${value}`);
  }
  return hits;
}

describe('the literal scans find what they look for', () => {
  it('a chosen number, unless it is structural or says why', () => {
    const code = [
      'const LIMIT = 5;',
      'const SPAN = 15 * 60 * 1000;',
      'export function f(parts, match) {',
      '  if (parts.length !== 5) return match[2];',
      '  const at = 3 * 60 * 1000 + 0 - 7 * at;',
      '  return parts.slice(0, 10); // literal: an ISO date prefix',
      '}',
    ].join('\n');
    expect(magicNumbers(code, 'server/application/x.mjs')).toEqual([
      'server/application/x.mjs:1 const LIMIT',
      'server/application/x.mjs:2 const SPAN',
      'server/application/x.mjs:1 5',
      'server/application/x.mjs:2 15',
      'server/application/x.mjs:5 3',
    ]);
    expect(magicNumbers(code, 'server/domain/agendaPolicy.mjs')).toEqual([]);
    expect(magicNumbers('res.status(422);', 'server/api/x.mjs')).toEqual([]);
    expect(magicNumbers('res.status(422);', 'server/application/x.mjs')).toEqual(['server/application/x.mjs:1 422']);
  });

  it('a date in a string, not in a comment', () => {
    expect(dateLiterals("// on '2030-01-06'\nconst at = '2030-01-06';", 'a.mjs')).toEqual(['a.mjs:2 2030-01-06']);
  });

  it('a person reference or a fixture person in a string', () => {
    const people = fixturePeople();
    expect(people.length).toBeGreaterThan(0);
    expect(personLiterals(`const a = 'user:${people[0]}'; const b = '${people[0]}';`, 'a.mjs', people)).toHaveLength(2);
    expect(personLiterals("const kind = 'user';", 'a.mjs', people)).toEqual([]);
  });
});

describe('no chosen literal above the adapters or in portable', () => {
  const files = LITERAL_SCOPE.flatMap((folder) => sourceFiles(path.join(root, folder), folder));
  const people = fixturePeople();
  for (const file of files) {
    it(file, () => {
      const text = readFileSync(path.join(root, file), 'utf8');
      expect(magicNumbers(text, file)).toEqual([]);
      expect(dateLiterals(text, file)).toEqual([]);
      expect(personLiterals(text, file, people)).toEqual([]);
    });
  }
});
