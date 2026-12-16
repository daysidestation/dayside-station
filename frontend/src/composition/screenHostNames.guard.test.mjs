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
 *    experience registry's keys. They may not appear in non-test host code, except
 *    in a module path (wiring an owner's published entry is the host's job) and in
 *    the widget registry, where a name is registered.
 * 2. Series stems may not appear in host code or its tests, in any case or word.
 *    `lesson`, `plex` and `clip` are left out: the host has a school lesson widget,
 *    the Plex player and player clips, none of them a series.
 */
const here = path.dirname(fileURLToPath(import.meta.url));
const repo = path.resolve(here, '../../..');
const SCANNED = [
  'frontend/src/composition/screens',
  'frontend/src/composition/participants',
  'frontend/src/modules/AppContainer',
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
  const sources = SCANNED.flatMap((folder) => files(path.join(repo, folder), (name) => /\.(mjs|js|jsx)$/.test(name)));

  it('discovers the item types and experiences', () => {
    expect(names.length).toBeGreaterThan(1);
  });

  it('no item type or experience is named in host code', () => {
    const hits = [];
    for (const full of sources.filter((file) => !isTest(path.basename(file)) && !REGISTRIES.has(rel(file)))) {
      const text = readFileSync(full, 'utf8').replace(MODULE_PATH, '$1$2$2');
      for (const name of names) if (named(text, name)) hits.push(`${rel(full)}: ${name}`);
    }
    expect(hits).toEqual([]);
  });

  it('no series stem is named in host code or its tests', () => {
    const hits = [];
    for (const full of sources) {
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
      ...SCANNED.flatMap((folder) => files(path.join(repo, folder), (name) => /\.(mjs|js|jsx)$/.test(name) && !isTest(name))),
      ...KEY_SCANNED.map((file) => path.join(repo, file)),
    ];
    expect(scanned.map(rel)).toContain('frontend/src/lib/appRegistry.js');
    const hits = scanned.flatMap((full) => readFileSync(full, 'utf8').split('\n')
      .map((line, index) => (CONSUMER_KEY.test(line) ? `${rel(full)}:${index + 1}` : null)).filter(Boolean));
    expect(hits).toEqual([]);
  });
});
