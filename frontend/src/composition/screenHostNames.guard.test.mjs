import { describe, expect, it } from 'vitest';
import { readdirSync, readFileSync, statSync } from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

/**
 * The screen host (the TV and kiosk shell), the participant launch host and the
 * app container name no item type, no experience and no series (agenda
 * refactor, audit items 1 and 8). What a screen opens is declared in its config
 * and by the owners' registries; the host only wires them.
 *
 * 1. Item-type and experience names are discovered, not listed: every participant
 *    consumer's `id` and the app ids its targets claim, and the party-games
 *    experience registry's keys. They may not appear in host code or its tests,
 *    except in a module path (wiring an owner's published entry is the host's job)
 *    and in the widget registry, where a name is registered. Host tests use
 *    invented names (`app-x`, `item-type-a`); a test of the real registration
 *    takes the owner's published key rather than spelling it.
 * 2. Series stems may not appear in host code or its tests, in any case or word.
 *    `lesson`, `plex` and `clip` are left out: the host has a school lesson widget,
 *    the Plex player and player clips, none of them a series.
 *
 * The host is folders and single files. A single file's tests are its siblings
 * named after it (`MenuStack.jsx`: `MenuStack.test.jsx`, `MenuStack.*.test.jsx`).
 */
const here = path.dirname(fileURLToPath(import.meta.url));
const repo = path.resolve(here, '../../..');
// The host: the item-type, experience and consumer-key rules read these.
const HOST = [
  'frontend/src/composition/screens',
  'frontend/src/composition/participants',
  'frontend/src/modules/AppContainer',
  // The TV menu host: the menu stack, and the agenda's menu host and its controller.
  '__app_modules/media/media-library/browser/menu/MenuStack.jsx',
  '__app_modules/household/agenda/browser/AgendaMenuHost.jsx',
  '__app_modules/household/agenda/browser/agendaMenuController.js',
];
// Where series stems are looked for: the host, and the lists below.
const SCANNED = [
  ...HOST,
];
// The series-stem rule also scans these, tests included: a shell an owner ships to
// the screen host, whose fixtures would otherwise carry a live series id.
const SERIES_SCANNED = [
  ...SCANNED,
  '__app_modules/games/party-games/browser/app',
];
// Where a name is registered: the screen widget registry.
const REGISTRIES = new Set(['frontend/src/composition/screens/widgets/builtins.js']);
const SERIES_STEMS = ['fhe', 'hymn', 'spotlight', 'singalong', 'family-selector'];
const CONSUMER_ID = /\bid\s*=\s*['"]([a-z0-9][a-z0-9-]*)['"]\s*;\s*version\s*=/g;
const TARGET_APP = /appId\s*:\s*['"]([a-z0-9][a-z0-9-]*)['"]/g;
const MODULE_PATH = /(\bfrom\s*|\bimport\s*\(\s*|\bimport\s+)(['"])[^'"\n]*\2/g;
const isTest = (name) => /\.test\.(mjs|js|jsx)$/.test(name);
const rel = (full) => path.relative(repo, full).split(path.sep).join('/');

function files(folder, keep) {
  return readdirSync(folder).flatMap((name) => {
    const full = path.join(folder, name);
    if (statSync(full).isDirectory()) return name === 'node_modules' || name === '__fixtures__' ? [] : files(full, keep);
    return keep(name) ? [full] : [];
  });
}

/** A scanned entry's files: a folder's, or a single file and its own tests. */
function entryFiles(entry, keep) {
  const full = path.join(repo, entry);
  if (statSync(full).isDirectory()) return files(full, keep);
  const stem = path.basename(entry).replace(/\.(mjs|js|jsx)$/, '');
  const own = (name) => name === path.basename(entry) || (isTest(name) && name.startsWith(`${stem}.`));
  return readdirSync(path.dirname(full)).filter((name) => own(name) && keep(name)).map((name) => path.join(path.dirname(full), name));
}

function discoveredNames() {
  const names = new Set();
  for (const full of files(path.join(repo, '__app_modules'), (name) => /ParticipantConsumer\.mjs$/.test(name))) {
    const text = readFileSync(full, 'utf8');
    for (const [, name] of text.matchAll(CONSUMER_ID)) names.add(name);
    for (const [, name] of text.matchAll(TARGET_APP)) names.add(name);
  }
  const registry = readFileSync(path.join(repo, '__app_modules/games/party-games/browser/app/experienceRegistry.js'), 'utf8');
  const body = registry.slice(registry.indexOf('EXPERIENCE_REGISTRY'));
  for (const [, key] of body.matchAll(/^\s{2}'([a-z0-9-]+)'\s*:/gm)) names.add(key);
  for (const [, list] of body.matchAll(/games:\s*\[([^\]]*)\]/g)) for (const [, game] of list.matchAll(/'([a-z0-9-]+)'/g)) names.add(game);
  return [...names];
}

const named = (text, name) => new RegExp(`(^|[^a-z0-9-])${name}($|[^a-z0-9-])`, 'i').test(text);
const stems = (text) => (text.match(/[a-z0-9_-]+/gi) || []).filter((word) => SERIES_STEMS.some((stem) => word.toLowerCase().includes(stem)));

describe('the screen host names no item type, experience or series', () => {
  const names = discoveredNames();
  const source = (name) => /\.(mjs|js|jsx)$/.test(name);
  const sources = SCANNED.flatMap((entry) => entryFiles(entry, source));
  const hostSources = HOST.flatMap((entry) => entryFiles(entry, source));

  it('discovers the item types and experiences', () => {
    expect(names.length).toBeGreaterThan(1);
  });

  it('scans the TV menu host files and their own tests', () => {
    const scanned = hostSources.map(rel);
    for (const file of [
      '__app_modules/media/media-library/browser/menu/MenuStack.jsx',
      '__app_modules/media/media-library/browser/menu/MenuStack.participants.test.jsx',
      '__app_modules/household/agenda/browser/AgendaMenuHost.jsx',
      '__app_modules/household/agenda/browser/AgendaMenuHost.test.jsx',
      '__app_modules/household/agenda/browser/agendaMenuController.js',
      '__app_modules/household/agenda/browser/agendaMenuController.test.js',
    ]) expect(scanned).toContain(file);
    // A single file brings only its own tests, not its folder.
    expect(scanned).not.toContain('__app_modules/media/media-library/browser/menu/PlexMenuRouter.jsx');
    expect(sources.map(rel)).toEqual(expect.arrayContaining(scanned));
  });

  it('catches a name in a test too, but not in a module path', () => {
    const text = "import x from '../owner-x/browser/app-x.mjs';\nit('opens', () => open('app-x/a'));".replace(MODULE_PATH, '$1$2$2');
    expect(named(text, 'app-x')).toBe(true);
    expect(named("import x from '../owner-x/browser/app-x.mjs';".replace(MODULE_PATH, '$1$2$2'), 'app-x')).toBe(false);
  });

  it('no item type or experience is named in host code or its tests', () => {
    const hits = [];
    for (const full of hostSources.filter((file) => !REGISTRIES.has(rel(file)))) {
      const text = readFileSync(full, 'utf8').replace(MODULE_PATH, '$1$2$2');
      for (const name of names) if (named(text, name)) hits.push(`${rel(full)}: ${name}`);
    }
    expect(hits).toEqual([]);
  });

  it('no series stem is named in host code or its tests', () => {
    const hits = [];
    const scanned = SERIES_SCANNED.flatMap((entry) => entryFiles(entry, (name) => /\.(mjs|js|jsx)$/.test(name)));
    for (const full of scanned) {
      if (full === fileURLToPath(import.meta.url)) continue;
      for (const word of stems(readFileSync(full, 'utf8'))) hits.push(`${rel(full)}: ${word}`);
    }
    expect([...new Set(hits)]).toEqual([]);
  });
});

/**
 * A participant consumer's key (its id and version, and the schemas of its
 * launch result and preview) is the consumer owner's, published with it (party
 * games: `portable/participantConsumer.mjs`). The screen host and the app
 * registry spread that key; they never spell one.
 */
const CONSUMER_KEY = /\b(?:outputSchema|previewSchema)\s*:\s*['"`]|\bconsumer\s*:\s*\{\s*id\s*:\s*['"`]/;
const KEY_SCANNED = ['frontend/src/lib/appRegistry.js'];

describe('the screen host and the app registry spell no participant-consumer key', () => {
  it('catches an inline key', () => {
    expect(CONSUMER_KEY.test("participantLaunch:{consumer:{id:'app-x',version:1}}")).toBe(true);
    expect(CONSUMER_KEY.test("outputSchema:'app-x-launch-result/v1'")).toBe(true);
    expect(CONSUMER_KEY.test('participantLaunch:{consumer:APP_X_KEY.consumer,outputSchema:APP_X_KEY.outputSchema}')).toBe(false);
  });

  it('none in host code or the app registry', () => {
    const scanned = [
      ...HOST.flatMap((entry) => entryFiles(entry, (name) => /\.(mjs|js|jsx)$/.test(name) && !isTest(name))),
      ...KEY_SCANNED.map((file) => path.join(repo, file)),
    ];
    expect(scanned.map(rel)).toContain('frontend/src/lib/appRegistry.js');
    const hits = scanned.flatMap((full) => readFileSync(full, 'utf8').split('\n')
      .map((line, index) => (CONSUMER_KEY.test(line) ? `${rel(full)}:${index + 1}` : null)).filter(Boolean));
    expect(hits).toEqual([]);
  });
});

/**
 * Host tests spell no real consumer key either: a neutral test uses an invented
 * consumer (`app-x`, `app-x-launch-result/v1`), and a test of the real
 * registration takes the owner's published key (party games:
 * `PARTY_GAMES_PARTICIPANT_KEY`). A key is real when its id or schema starts
 * with a discovered item-type name.
 */
const KEY_VALUE = /\b(?:outputSchema|previewSchema|schema)\s*:\s*['"`]([^'"`]+)['"`]|\bconsumer\s*:\s*\{\s*id\s*:\s*['"`]([^'"`]+)['"`]|\bid\s*:\s*['"`]([^'"`]+)['"`]\s*,\s*version\s*:/g;
const realKeys = (line, names) => [...line.matchAll(KEY_VALUE)].map((match) => match[1] ?? match[2] ?? match[3])
  .filter((value) => names.some((name) => value === name || value.startsWith(`${name}-`) || value.startsWith(`${name}/`)));

describe('host tests spell no real participant-consumer key', () => {
  const names = discoveredNames();

  it('catches a real key and lets an invented one through', () => {
    expect(realKeys("consumer:{id:'app-x',version:1},output:{schema:'app-x-launch-result/v1'}", ['app-y'])).toEqual([]);
    expect(realKeys("consumer:{id:'app-y',version:1},output:{schema:'app-y-launch-result/v1'}", ['app-y'])).toEqual(['app-y', 'app-y-launch-result/v1']);
    expect(realKeys("resolvePassthrough({id:'app-y',version:1})", ['app-y'])).toEqual(['app-y']);
  });

  it('none in host tests', () => {
    const tests = HOST.flatMap((entry) => entryFiles(entry, isTest));
    expect(tests.length).toBeGreaterThan(0);
    const hits = tests.flatMap((full) => readFileSync(full, 'utf8').split('\n')
      .flatMap((line, index) => realKeys(line, names).map((value) => `${rel(full)}:${index + 1} ${value}`)));
    expect(hits).toEqual([]);
  });
});
