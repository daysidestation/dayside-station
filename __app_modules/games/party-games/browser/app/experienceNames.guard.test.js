import { describe, it, expect } from 'vitest';
import { readdirSync, readFileSync, statSync } from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

/**
 * The party games shell and the host surfaces name no experience (owner
 * direction: no specifics at the integration layer; H3). What differs per
 * experience lives in its manifest entry (experienceRegistry.js). The names are
 * discovered from that manifest, not listed: its presenter ids, the games it
 * claims and the experience ids a frozen launch may mount. A launch reaches an
 * experience as {payload, runtimeRef, onComplete, onExit}, so no guarded file
 * reads a result's `output.data` either.
 */
const here = path.dirname(fileURLToPath(import.meta.url));
const repo = path.resolve(here, '../../../../..');
// The whole shell folder, stylesheets included. The manifest (experienceRegistry.js)
// is where the names are declared, and an `experiences/` folder is an experience's own.
const SHELL_FOLDER = '__app_modules/games/party-games/browser/app';
const NOT_SCANNED = new Set([`${SHELL_FOLDER}/experienceRegistry.js`]);
const GUARDED = [
  SHELL_FOLDER,
  'frontend/src/modules/AppContainer/AppContainer.jsx',
  'frontend/src/composition/participants',
];
// The shell's own files, which also host an experience while it plays.
const SHELL = GUARDED;
// Clients that ask the server: their routes come from the owners' route tables.
const ROUTE_CLIENTS = [
  '__app_modules/games/party-games/browser/app/sessionClient.js',
  'frontend/src/composition/participants/participantLaunchClient.js',
];

/** What experiences declare for the shell to act on: item params and audio channels. */
function declaredVocabulary() {
  const manifest = readFileSync(path.join(here, 'experienceRegistry.js'), 'utf8');
  const words = new Set();
  for (const [, key] of manifest.matchAll(/itemParam:\s*'([^']+)'/g)) words.add(key);
  for (const [, list] of manifest.matchAll(/audioChannels:\s*\[([^\]]*)\]/g)) for (const [, channel] of list.matchAll(/'([^']+)'/g)) words.add(channel);
  return [...words];
}
// Screen route names are the host's (a screen's config), never the app's: a
// guarded file may name a route segment under a screen only when it is the app's
// own route, which is this module's folder name. Nothing live is listed here.
const OWN_ROUTE = path.basename(path.resolve(here, '../..'));
// `/screens?/<screen>/<segment>` in a regex literal (`\/screens?\/[^/]+\/seg`)
// or a path string (`/screen/<id>/seg`, `/screens/${id}/seg`).
const SCREEN_SEGMENT = /screens?\??(?:\\?\/)(?:\[\^\/\]\+|\$\{[^}]*\}|[A-Za-z0-9_-]+)(?:\\?\/)([A-Za-z][A-Za-z0-9_-]*)/g;
const screenRouteNames = (text) => [...text.matchAll(SCREEN_SEGMENT)].map(([, segment]) => segment).filter((segment) => segment !== OWN_ROUTE);

function discoveredNames() {
  const manifest = readFileSync(path.join(here, 'experienceRegistry.js'), 'utf8');
  const body = manifest.slice(manifest.indexOf('EXPERIENCE_REGISTRY'));
  const names = new Set();
  for (const [, key] of body.matchAll(/^\s{2}'([a-z0-9-]+)'\s*:/gm)) names.add(key);
  for (const [, list] of body.matchAll(/games:\s*\[([^\]]*)\]/g)) for (const [, game] of list.matchAll(/'([a-z0-9-]+)'/g)) names.add(game);
  for (const [, list] of body.matchAll(/frozenExperiences:\s*\[([^\]]*)\]/g)) for (const [, ref] of list.matchAll(/'([a-z0-9-]+):\d+'/g)) names.add(ref);
  return [...names];
}

function files(target) {
  const full = path.join(repo, target);
  if (NOT_SCANNED.has(target)) return [];
  if (!statSync(full).isDirectory()) return [full];
  return readdirSync(full).flatMap((name) => (/\.test\.|\.css$/.test(name) || name === 'experiences' ? [] : files(path.join(target, name))));
}

/** The words of a text: camelCase and PascalCase split, lower-cased, split on anything else. */
const words = (text) => text.replace(/([a-z0-9])([A-Z])/g, '$1 $2').replace(/([A-Z])([A-Z][a-z])/g, '$1 $2').toLowerCase().split(/[^a-z0-9]+/).filter(Boolean);
const containsWords = (haystack, needle) => haystack.some((_, index) => needle.every((word, offset) => haystack[index + offset] === word));

describe('experience names and launch output stay out of the shell and hosts', () => {
  const names = discoveredNames();
  it('discovers the manifest names', () => {
    expect(names.length).toBeGreaterThanOrEqual(5);
  });
  it('finds a screen route named under a screen, and allows only the app\'s own', () => {
    expect(screenRouteNames(String.raw`const R = /^\/screens?\/[^/]+\/route-x\/game/;`)).toEqual(['route-x']);
    expect(screenRouteNames('go(`/screens/${id}/route-y`); go("/screen/tv/route-z")')).toEqual(['route-y', 'route-z']);
    expect(screenRouteNames(String.raw`/^\/screens?\/[^/]+\/${OWN_ROUTE}(?:\/|$)/`)).toEqual([]);
  });
  it('scans the whole shell folder, stylesheets included, but not the manifest', () => {
    const scanned = files(SHELL_FOLDER).map((file) => path.relative(repo, file));
    expect(scanned).toContain(`${SHELL_FOLDER}/PartyGamesApp.scss`);
    expect(scanned).toContain(`${SHELL_FOLDER}/PartyGamesExperience.jsx`);
    expect(scanned).not.toContain(`${SHELL_FOLDER}/experienceRegistry.js`);
  });
  it('finds a name by its words, inside an identifier or a selector', () => {
    expect(containsWords(words('createAppXOrder() .app-x__stage'), words('app-x'))).toBe(true);
    expect(containsWords(words('// the App X frame'), words('app-x'))).toBe(true);
    expect(containsWords(words('const mapXs = 1;'), words('app-x'))).toBe(false);
  });
  it('no guarded file names an experience, a screen route, or reads output.data', () => {
    // A name by its words: `-`, `_`, `/`, `.` and a case change separate words, so a schema
    // id, a setup field, an identifier or a CSS class built on a name is caught.
    const hits = [];
    for (const file of GUARDED.flatMap(files)) {
      const text = readFileSync(file, 'utf8');
      const textWords = words(text);
      for (const name of names) if (containsWords(textWords, words(name))) hits.push(`${path.relative(repo, file)}: ${name}`);
      for (const route of screenRouteNames(text)) hits.push(`${path.relative(repo, file)}: screen route ${route}`);
      if (/output\??\.data/.test(text)) hits.push(`${path.relative(repo, file)}: output.data`);
    }
    expect(hits).toEqual([]);
  });
  it('the shell names no item param or audio channel an experience declares', () => {
    const words = declaredVocabulary();
    expect(words.length).toBeGreaterThanOrEqual(2);
    const hits = [];
    for (const file of SHELL.flatMap(files)) {
      const text = readFileSync(file, 'utf8');
      for (const word of words) if (text.includes(`'${word}'`) || text.includes(`"${word}"`) || new RegExp(`\\.${word}\\b`).test(text)) hits.push(`${path.relative(repo, file)}: ${word}`);
    }
    expect(hits).toEqual([]);
  });
  it('the clients spell no API route: they take it from a route table', () => {
    const hits = [];
    for (const file of ROUTE_CLIENTS.flatMap(files)) {
      readFileSync(file, 'utf8').split('\n').forEach((line, index) => { if (/['"`]\/?api\/v1\//.test(line)) hits.push(`${path.relative(repo, file)}:${index + 1}`); });
    }
    expect(hits).toEqual([]);
  });
});
