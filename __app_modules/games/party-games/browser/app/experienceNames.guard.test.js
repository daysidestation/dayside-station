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
  'frontend/src/modules/AppContainer/AppContainer.jsx',
  'frontend/src/composition/participants',
];
// Screen route names are the host's (a screen's config), never the app's.
const ROUTE_NAMES = ['fhe'];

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
  it('no guarded file names an experience, a screen route, or reads output.data', () => {
    const word = (name) => new RegExp(`(?<![A-Za-z0-9-])${name}(?![A-Za-z0-9-])`, 'i');
    const hits = [];
    for (const file of GUARDED.flatMap(files)) {
      const text = readFileSync(file, 'utf8');
      for (const name of [...names, ...ROUTE_NAMES]) if (word(name).test(text)) hits.push(`${path.relative(repo, file)}: ${name}`);
      if (/output\??\.data/.test(text)) hits.push(`${path.relative(repo, file)}: output.data`);
    }
    expect(hits).toEqual([]);
  });
});
