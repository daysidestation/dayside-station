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
const GUARDED = [
  '__app_modules/games/party-games/browser/app/PartyGamesApp.jsx',
  '__app_modules/games/party-games/browser/app/flowReducer.js',
  '__app_modules/games/party-games/browser/app/itemParams.js',
  '__app_modules/games/party-games/browser/app/sessionClient.js',
  'frontend/src/modules/AppContainer/AppContainer.jsx',
  'frontend/src/composition/participants',
];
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
  if (!statSync(full).isDirectory()) return [full];
  return readdirSync(full).flatMap((name) => (/\.test\.|\.css$/.test(name) ? [] : files(path.join(target, name))));
}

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
  it('no guarded file names an experience, a screen route, or reads output.data', () => {
    // A name as a whole word: `-`, `_` and `/` separate words, so a schema id or a
    // setup field built on a name (`name-presentation/v1`, `name_presentation`) is caught.
    const word = (name) => new RegExp(`(?<![A-Za-z0-9])${name}(?![A-Za-z0-9])`, 'i');
    const hits = [];
    for (const file of GUARDED.flatMap(files)) {
      const text = readFileSync(file, 'utf8');
      for (const name of names) if (word(name).test(text)) hits.push(`${path.relative(repo, file)}: ${name}`);
      for (const route of screenRouteNames(text)) hits.push(`${path.relative(repo, file)}: screen route ${route}`);
      if (/output\??\.data/.test(text)) hits.push(`${path.relative(repo, file)}: output.data`);
    }
    expect(hits).toEqual([]);
  });
});
