import { describe, it, expect } from 'vitest';
import { existsSync, mkdirSync, mkdtempSync, readdirSync, readFileSync, rmSync, statSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { execFileSync } from 'node:child_process';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import yaml from 'js-yaml';

/**
 * Party games names no real household person (agenda refactor, audit 8.8). The repo is
 * public, so code, tests and fixtures use invented ids (`learner1`, `parent1`).
 *
 * The real ids are never listed here. They are discovered at test time from the
 * household roster (`household/household.yml`: `head` and `users`) in a data directory:
 *   1. PERSON_SCAN_DATA_DIR (a fixture data directory, as the roster test builds),
 *   2. DAYSIDE_DATA_PATH,
 *   3. DAYSIDE_BASE_PATH/data, from the environment or the checkout's `.env`.
 * Where no roster is found (CI has no household), the household scan is skipped and says so.
 * Every file under the module is scanned, tests included.
 */
const here = path.dirname(fileURLToPath(import.meta.url));
const repo = path.resolve(here, '../../..');
const rel = (file) => path.relative(repo, file);

function envFileBase(dir) {
  const file = path.join(dir, '.env');
  if (!existsSync(file)) return null;
  const line = readFileSync(file, 'utf8').split('\n').find((l) => /^(DAYSIDE|DAYLIGHT)_BASE_PATH=/.test(l));
  return line ? line.slice(line.indexOf('=') + 1).trim().replace(/^["']|["']$/g, '') || null : null;
}

function checkoutRoots() {
  const roots = [repo];
  try {
    const common = execFileSync('git', ['rev-parse', '--path-format=absolute', '--git-common-dir'], { cwd: repo, encoding: 'utf8' }).trim();
    roots.push(path.dirname(common));
  } catch { /* not a git checkout */ }
  return roots;
}

function dataDirs() {
  const dirs = [process.env.PERSON_SCAN_DATA_DIR, process.env.DAYSIDE_DATA_PATH];
  const bases = [process.env.DAYSIDE_BASE_PATH, ...checkoutRoots().map(envFileBase)];
  for (const base of bases) if (base) dirs.push(path.join(base, 'data'));
  return dirs.filter(Boolean);
}

export function rosterIds(dataDir) {
  const file = path.join(dataDir, 'household', 'household.yml');
  if (!existsSync(file)) return null;
  const doc = yaml.load(readFileSync(file, 'utf8')) || {};
  const ids = [doc.head, ...(Array.isArray(doc.users) ? doc.users : [])]
    .map((u) => (typeof u === 'string' ? u : u?.id ?? u?.username))
    .filter((id) => typeof id === 'string' && /^[a-z][a-z0-9_]{2,}$/i.test(id) && id !== 'default');
  return [...new Set(ids)];
}

function discoveredIds() {
  for (const dir of dataDirs()) {
    try {
      const ids = rosterIds(dir);
      if (ids?.length) return ids;
    } catch { /* unreadable roster: try the next source */ }
  }
  return null;
}

function sources(dir) {
  return readdirSync(dir).flatMap((name) => {
    const full = path.join(dir, name);
    if (statSync(full).isDirectory()) return name === 'node_modules' ? [] : sources(full);
    return /\.(mjs|js|jsx|json|ya?ml)$/.test(name) ? [full] : [];
  });
}

/** Whole-word, case-blind hits of the ids. Reports file:line only, never the id. */
export function personHits(files, ids, read = (f) => readFileSync(f, 'utf8')) {
  if (!ids.length) return [];
  const re = new RegExp(`(?<![A-Za-z0-9_])(?:${ids.map((id) => id.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')).join('|')})(?![A-Za-z0-9_])`, 'i');
  const hits = [];
  for (const file of files) {
    read(file).split('\n').forEach((line, i) => { if (re.test(line)) hits.push(`${rel(file)}:${i + 1}`); });
  }
  return hits;
}

describe('party games names no real household person', () => {
  it('the scan finds a whole-word id in code and tests, case-blind, and nothing inside a longer word', () => {
    const files = { 'a.test.mjs': "members: ['pat_example', 'x']", 'b.js': 'const who = Pat_Example;', 'c.js': "id: 'pat_examples'" };
    const hits = personHits(Object.keys(files), ['pat_example'], (f) => files[f]);
    expect(hits.map((h) => h.split(':')[0])).toEqual(['a.test.mjs', 'b.js']);
  });

  it('the roster gives the head and the users, never the default household id', () => {
    const fixture = mkdtempSync(path.join(tmpdir(), 'person-scan-'));
    try {
      mkdirSync(path.join(fixture, 'household'));
      writeFileSync(path.join(fixture, 'household', 'household.yml'),
        'household_id: default\nhead: parent_example\nusers:\n  - parent_example\n  - child_example\n  - default\n');
      expect(rosterIds(fixture)).toEqual(['parent_example', 'child_example']);
      expect(rosterIds(path.join(fixture, 'missing'))).toBeNull();
    } finally {
      rmSync(fixture, { recursive: true, force: true });
    }
  });

  const ids = discoveredIds();
  it.skipIf(!ids)('no file under party-games, tests included, names a household person id (skipped: no household roster)', () => {
    const hits = personHits(sources(here), ids);
    expect(hits, 'use an invented id (learner1, parent1)').toEqual([]);
  });
});
