import { describe, it, expect } from 'vitest';
import { readdirSync, readFileSync, statSync } from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

/**
 * The party games server names no experience (agenda refactor, audit item 9): what
 * differs per experience is declared in its manifest's `capabilities`. The names
 * are discovered from the browser's experience manifest (experienceRegistry.js),
 * as the browser guard (browser/app/experienceNames.guard.test.js) does.
 *
 * For now this is a ratchet: the files that still name an experience are listed,
 * and no other file may start. PR B removes the capability name fallback and the
 * remaining entries, then the list must be empty.
 */
const here = path.dirname(fileURLToPath(import.meta.url));
const repo = path.resolve(here, '../../../..');

// file (repo-relative) -> the names it may still use, and why.
const KNOWN = {
  // The name fallback for manifests written before capabilities, and the data step's source (PR B removes the fallback).
  '__app_modules/games/party-games/server/application/runtime/experienceCapabilities.mjs': ['charades', 'jeopardy'],
  // Not capabilities yet: a ruleset registry, a restart rule, the clue history store and bank, legacy people.
  '__app_modules/games/party-games/server/api/gaming.mjs': ['jeopardy'],
  '__app_modules/games/party-games/server/composition/gamingApi.mjs': ['charades', 'jeopardy'],
  '__app_modules/games/party-games/server/application/runtime/GamingSessionRestarts.mjs': ['jeopardy'],
  '__app_modules/games/party-games/server/application/usecases/PartyGamesCatalog.mjs': ['jeopardy'],
  '__app_modules/games/party-games/server/adapters/persistence/readClueBank.mjs': ['charades'],
  '__app_modules/games/party-games/server/adapters/persistence/YamlCharadesClueHistory.mjs': ['charades'],
  '__app_modules/games/party-games/server/application/participants/PartyGamesParticipantConsumer.mjs': ['charades'],
  '__app_modules/games/party-games/server/application/participants/legacyRulesPeople.mjs': ['charades'],
};

function discoveredNames() {
  const manifest = readFileSync(path.join(here, '../browser/app/experienceRegistry.js'), 'utf8');
  const body = manifest.slice(manifest.indexOf('EXPERIENCE_REGISTRY'));
  const names = new Set();
  for (const [, key] of body.matchAll(/^\s{2}'([a-z0-9-]+)'\s*:/gm)) names.add(key);
  for (const [, list] of body.matchAll(/games:\s*\[([^\]]*)\]/g)) for (const [, game] of list.matchAll(/'([a-z0-9-]+)'/g)) names.add(game);
  for (const [, list] of body.matchAll(/frozenExperiences:\s*\[([^\]]*)\]/g)) for (const [, ref] of list.matchAll(/'([a-z0-9-]+):\d+'/g)) names.add(ref);
  return [...names];
}

function files(dir) {
  return readdirSync(dir).flatMap((name) => {
    const full = path.join(dir, name);
    if (statSync(full).isDirectory()) return files(full);
    return /\.(mjs|js)$/.test(name) && !/\.test\./.test(name) ? [full] : [];
  });
}

describe('the party games server names no experience', () => {
  const names = discoveredNames();
  // A name as a whole word: `-`, `_` and `/` separate words, so a setup field or a
  // schema id built on a name counts.
  const word = (name) => new RegExp(`(?<![A-Za-z0-9])${name}(?![A-Za-z0-9])`, 'i');
  const hits = {};
  for (const file of files(here)) {
    const text = readFileSync(file, 'utf8');
    const found = names.filter((name) => word(name).test(text));
    if (found.length) hits[path.relative(repo, file)] = found.sort();
  }

  it('discovers the manifest names', () => {
    expect(names.length).toBeGreaterThanOrEqual(5);
  });

  it('no file names an experience beyond the known list, and the list holds no stale entry', () => {
    expect(hits).toEqual(Object.fromEntries(Object.entries(KNOWN).map(([file, list]) => [file, [...list].sort()])));
  });

  it('the session setup and the application read capabilities, not names', () => {
    for (const file of ['gamingSessionSetup.mjs', 'GamingApplication.mjs', 'GamingDiagnosticSessions.mjs']) {
      expect(hits[`__app_modules/games/party-games/server/application/runtime/${file}`]).toBeUndefined();
    }
  });

  it.todo('PR B: the known list is empty (the name fallback and the remaining names are gone)');
});
