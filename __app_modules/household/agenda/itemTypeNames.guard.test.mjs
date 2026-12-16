import { describe, it, expect } from 'vitest';
import { readdirSync, readFileSync, statSync } from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

/**
 * No item type is named above the adapters (owner direction: no specifics at
 * the integration layer). The names are discovered, not listed: every
 * registered item type (a participant consumer's `id`, and the app ids its
 * targets claim). They may not appear in the agenda's domain, application or
 * api code, its portable modules (shared with the browser), nor in the launch
 * capability's application code. The agenda's
 * own tests there use invented names too (`item-type-a`), as their fixtures
 * are read as examples of the code they test.
 */
const root = path.dirname(fileURLToPath(import.meta.url));
const repo = path.resolve(root, '../../..');
const CONSUMER_ID = /\bid\s*=\s*['"]([a-z0-9][a-z0-9-]*)['"]\s*;\s*version\s*=/g;
const TARGET_APP = /appId\s*:\s*['"]([a-z0-9][a-z0-9-]*)['"]/g;
const GUARDED = [
  '__app_modules/household/agenda/server/domain',
  '__app_modules/household/agenda/server/application',
  '__app_modules/household/agenda/server/api',
  '__app_modules/household/agenda/portable',
  '__capabilities/content-catalog/server/application/participants',
];
// Shrink-only: the one-way series migration, deleted with the legacy code.
const LEGACY = Object.freeze([
]);
const isTest = (name) => /\.test\.(mjs|js|jsx)$/.test(name);

function files(folder, keep) {
  const found = [];
  for (const name of readdirSync(folder)) {
    if (name === 'node_modules' || name === '__fixtures__') continue;
    const full = path.join(folder, name);
    if (statSync(full).isDirectory()) found.push(...files(full, keep));
    else if (keep(name)) found.push(full);
  }
  return found;
}

/** Item type names, from every participant consumer in the repo. */
function itemTypeNames() {
  const names = new Set();
  for (const full of files(path.join(repo, '__app_modules'), (name) => /ParticipantConsumer\.mjs$/.test(name))) {
    const text = readFileSync(full, 'utf8');
    for (const match of text.matchAll(CONSUMER_ID)) names.add(match[1]);
    for (const match of text.matchAll(TARGET_APP)) names.add(match[1]);
  }
  return [...names];
}

describe('item type names above the adapters', () => {
  const names = itemTypeNames();

  it('discovers the registered item types', () => {
    expect(names.length).toBeGreaterThan(0);
  });

  it('scans the agenda portable modules and their tests', () => {
    const scanned = GUARDED.flatMap((folder) => files(path.join(repo, folder), (name) => /\.(mjs|js|jsx)$/.test(name)))
      .map((full) => path.relative(repo, full).split(path.sep).join('/'));
    expect(scanned).toContain('__app_modules/household/agenda/portable/agendaRoutes.mjs');
    expect(scanned).toContain('__app_modules/household/agenda/portable/agendaRoutes.test.mjs');
  });

  function hitsIn({ tests = false } = {}) {
    const hits = [];
    for (const folder of GUARDED) {
      const keep = (name) => /\.(mjs|js|jsx)$/.test(name) && isTest(name) === tests;
      for (const full of files(path.join(repo, folder), keep)) {
        const text = readFileSync(full, 'utf8');
        for (const name of names) {
          if (new RegExp(`(^|[^a-z0-9-])${name}($|[^a-z0-9-])`, 'i').test(text)) {
            hits.push(`${path.relative(repo, full)}: ${name}`);
          }
        }
      }
    }
    return hits;
  }

  it('none is named in agenda domain, application or api code, nor in the launch capability', () => {
    const allowed = new Set(LEGACY.map((entry) => entry.path));
    expect(hitsIn().filter((hit) => !allowed.has(hit.slice(0, hit.indexOf(':'))))).toEqual([]);
  });

  it('none is named in the agenda tests there either', () => {
    expect(hitsIn({ tests: true }).filter((hit) => hit.startsWith('__app_modules/household/agenda/'))).toEqual([]);
  });

  it(`every allowed legacy file still names one, so the list only shrinks (${LEGACY.length} allowed)`, () => {
    const hitFiles = new Set(hitsIn().map((hit) => hit.slice(0, hit.indexOf(':'))));
    expect(LEGACY.filter((entry) => !hitFiles.has(entry.path))).toEqual([]);
  });
});

/**
 * The agenda's acceptance and e2e tests (`tests/**\/agenda/`) may drive a real
 * item type, but their files and the helpers they export are named for what
 * they check, not for a game: an item type's or experience's name in a file
 * name or an exported identifier is a leak. Experience names are discovered
 * from party games' experience registry, as the screen-host guard does.
 */
const words = (text) => text.replace(/([a-z0-9])([A-Z])/g, '$1 $2').replace(/([A-Z])([A-Z][a-z])/g, '$1 $2').toLowerCase().split(/[^a-z0-9]+/).filter(Boolean);
const containsWords = (haystack, needle) => haystack.some((_, index) => needle.every((word, offset) => haystack[index + offset] === word));
const EXPORTED = /\bexport\s+(?:async\s+)?(?:function\*?|const|let|class)\s+([A-Za-z_$][\w$]*)/g;

function experienceNames() {
  const registry = readFileSync(path.join(repo, '__app_modules/games/party-games/browser/app/experienceRegistry.js'), 'utf8');
  const body = registry.slice(registry.indexOf('EXPERIENCE_REGISTRY'));
  const names = new Set();
  for (const [, key] of body.matchAll(/^\s{2}'([a-z0-9-]+)'\s*:/gm)) names.add(key);
  for (const [, list] of body.matchAll(/games:\s*\[([^\]]*)\]/g)) for (const [, game] of list.matchAll(/'([a-z0-9-]+)'/g)) names.add(game);
  return [...names];
}

function agendaTestFolders(folder) {
  return readdirSync(folder).flatMap((name) => {
    const full = path.join(folder, name);
    if (!statSync(full).isDirectory() || name === 'node_modules') return [];
    return name === 'agenda' ? [full] : agendaTestFolders(full);
  });
}

/** `file: name` for each item-type or experience name in a file name or an exported identifier. */
export function namedFor(file, text, names) {
  const spots = [path.basename(file).replace(/\.[^.]*$/, ''), ...[...text.matchAll(EXPORTED)].map((match) => match[1])];
  return spots.flatMap((spot) => names.filter((name) => containsWords(words(spot), words(name))).map((name) => `${file}: ${spot} (${name})`));
}

describe('agenda test files and helpers are named for what they check', () => {
  const names = [...new Set([...itemTypeNames(), ...experienceNames()])];

  it('discovers the experiences and finds a name by its words', () => {
    expect(names.length).toBeGreaterThan(1);
    const text = 'export function assertAppXSchedule() {}\nexport const ok = 1;';
    expect(namedFor('tests/live/flow/agenda/appXSchedule.mjs', text, ['app-x'])).toEqual([
      'tests/live/flow/agenda/appXSchedule.mjs: appXSchedule (app-x)',
      'tests/live/flow/agenda/appXSchedule.mjs: assertAppXSchedule (app-x)',
    ]);
    expect(namedFor('tests/live/flow/agenda/mapXs.mjs', 'export function happy() {}', ['app-x', 'x'])).toEqual([]);
  });

  it('none in tests/**/agenda', () => {
    const folders = agendaTestFolders(path.join(repo, 'tests'));
    expect(folders.length).toBeGreaterThan(1);
    const hits = folders.flatMap((folder) => files(folder, (name) => /\.(mjs|js|jsx)$/.test(name)))
      .flatMap((full) => namedFor(path.relative(repo, full), readFileSync(full, 'utf8'), names));
    expect(hits).toEqual([]);
  });
});
