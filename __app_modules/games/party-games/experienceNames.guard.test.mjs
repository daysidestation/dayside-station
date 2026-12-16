import { describe, it, expect } from 'vitest';
import { readdirSync, readFileSync, statSync } from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

/**
 * Party games names no experience for behaviour (agenda refactor, audit item 9). What
 * an experience does differently is declared where it is described: its manifest's
 * `capabilities` (server), its rule module (`restartable`), its browser registry entry
 * (experienceRegistry.js, the phone controller's hostPresenterRegistry.js). The names
 * are discovered from those registries, not listed.
 *
 * 1. Nowhere in the server, portable or browser code is a name a branch: compared,
 *    matched in a `case`, looked up with includes/has/startsWith/endsWith, put in a
 *    literal list or set that is looked up, held in a named constant that is then
 *    compared or looked up, or built into a regular expression.
 * 2. The code that reads capabilities does not name an experience at all, even in a
 *    setup field or schema id built on a name (`name_field`, `name-thing/v1`).
 * 3. No server file names an experience at all, as a word: not in a log event, an
 *    error code, a file name, a message or an identifier (`createNameThing` is caught:
 *    identifiers are split into words, as itemTypeNames.guard does). The only
 *    exceptions are listed in SERVER_VOCABULARY, each an identifier in one file, and
 *    the guard fails when one is no longer there.
 *
 * A name may still appear as vocabulary: a registry key, a module path (a ruleset a
 * file builds on), a stored settings key, a log event, an experience's own folder.
 * Tests are not scanned.
 */
const here = path.dirname(fileURLToPath(import.meta.url));
const repo = path.resolve(here, '../../..');
const rel = (file) => path.relative(repo, file);

const CAPABILITY_READERS = [
  'server/application/runtime/experienceCapabilities.mjs',
  'server/application/runtime/gamingSessionSetup.mjs',
  'server/application/runtime/GamingApplication.mjs',
  'server/application/runtime/GamingDiagnosticSessions.mjs',
  'server/application/runtime/GamingSessionRestarts.mjs',
  'server/application/usecases/PartyGamesCatalog.mjs',
  'server/application/participants/PartyGamesParticipantConsumer.mjs',
  'portable/participantEligibility.mjs',
  'browser/surfaces/PartyGamesHost.jsx',
];

/**
 * Identifiers rule 3 lets a server file keep although they share a word with an
 * experience name. Keep it minimal: each entry is one file's exact identifiers.
 */
const SERVER_VOCABULARY = [
  // Composition registers every ruleset by its module's export: wiring, not a name the server acts on.
  { file: 'server/composition/gamingApi.mjs', identifiers: ['jeopardyRuleModule', 'activityPartyRuleModule', 'diceRuleModule', 'selectorRuleModule'] },
  // `selector` here is the participant selector of a launch, not the selector experience.
  { file: 'server/application/participants/PartyGamesParticipantConsumer.mjs', identifiers: ['selectorSupport'] },
  // `selector` here is the MQTT button selector the buzzers ride on, not the selector experience.
  { file: 'server/application/effects/partyGamesBuzzerInput.mjs', identifiers: ['MQTTSelectorAdapter', 'selectorId', 'makeSelectorSelectHandler'] },
];

/** The words of a text: camelCase and PascalCase split, lower-cased, split on anything else. */
export const words = (text) => text.replace(/([a-z0-9])([A-Z])/g, '$1 $2').replace(/([A-Z])([A-Z][a-z])/g, '$1 $2').toLowerCase().split(/[^a-z0-9]+/).filter(Boolean);
const containsWords = (haystack, needle) => haystack.some((_, index) => needle.every((word, offset) => haystack[index + offset] === word));
/** The names `line` spells as words, after removing the identifiers it may keep. */
export function namesIn(line, names, keep = []) {
  const kept = keep.reduce((text, identifier) => text.replace(new RegExp(`(?<![\\w$])${escape(identifier)}(?![\\w$])`, 'g'), ' '), line);
  const lineWords = words(kept);
  return names.filter((name) => containsWords(lineWords, words(name)));
}

function discoveredNames() {
  const names = new Set();
  const registry = readFileSync(path.join(here, 'browser/app/experienceRegistry.js'), 'utf8');
  const body = registry.slice(registry.indexOf('EXPERIENCE_REGISTRY'));
  for (const [, key] of body.matchAll(/^\s{2}'([a-z0-9-]+)'\s*:/gm)) names.add(key);
  for (const [, list] of body.matchAll(/games:\s*\[([^\]]*)\]/g)) for (const [, game] of list.matchAll(/'([a-z0-9-]+)'/g)) names.add(game);
  for (const [, list] of body.matchAll(/frozenExperiences:\s*\[([^\]]*)\]/g)) for (const [, ref] of list.matchAll(/'([a-z0-9-]+):\d+'/g)) names.add(ref);
  const host = readFileSync(path.join(here, 'browser/surfaces/hostPresenterRegistry.js'), 'utf8');
  const hostBody = host.slice(host.indexOf('PARTY_GAMES_HOST_REGISTRY'));
  for (const [, key] of hostBody.matchAll(/^\s{2}'?([a-z][a-z0-9-]*)'?\s*:/gm)) names.add(key);
  return [...names];
}

function sources(dir) {
  return readdirSync(dir).flatMap((name) => {
    const full = path.join(dir, name);
    if (statSync(full).isDirectory()) return name === 'node_modules' ? [] : sources(full);
    return /\.(mjs|js|jsx)$/.test(name) && !/\.test\./.test(name) ? [full] : [];
  });
}

const escape = (name) => name.replace(/[-/\\^$*+?.()|[\]{}]/g, '\\$&');
/** Each use of a name as a branch in `text`: a comparison, a case label, a lookup. */
export function branchesOn(text, names) {
  const alternatives = names.map(escape).join('|');
  const literal = `['"\`](?:${alternatives})['"\`]`;
  const pattern = new RegExp([
    `(?:===|!==|==|!=)\\s*${literal}`,
    `${literal}\\s*(?:===|!==|==|!=)`,
    `\\bcase\\s+${literal}`,
    `\\.(?:includes|has|startsWith|endsWith)\\(\\s*${literal}`,
  ].join('|'), 'gi');
  const hits = [...text.matchAll(pattern)].map((match) => match[0]);
  const bare = `(?<![A-Za-z0-9_-])(?:${alternatives})(?![A-Za-z0-9_])`;
  // A literal list or set that is looked up: ['name', ...].includes(x), new Set([...]).has(x).
  const list = new RegExp(`\\[[^\\]\\n]*${literal}[^\\]\\n]*\\]\\s*\\)?\\s*\\.(?:includes|has|indexOf|some|find)\\(`, 'gi');
  // A regular expression built on a name: /name/.test(x), x.match(/name/), new RegExp('name').
  const regex = new RegExp([
    `/[^/\\n]*${bare}[^/\\n]*/[a-z]*\\.(?:test|exec)\\(`,
    `\\.(?:match|matchAll|search|replace|replaceAll|split)\\(\\s*/[^/\\n]*${bare}`,
    `new\\s+RegExp\\(\\s*['"\`][^'"\`\\n]*${bare}`,
  ].join('|'), 'gi');
  for (const expression of [list, regex]) hits.push(...[...text.matchAll(expression)].map((match) => match[0]));
  // A named constant holding a name (or a list or set of them) that is then used as a branch.
  const declared = new RegExp(`\\b(?:const|let|var)\\s+([A-Za-z_$][\\w$]*)\\s*=\\s*(?:Object\\.freeze\\(\\s*)?(?:new\\s+Set\\(\\s*)?(?:\\[[^\\]\\n]*)?${literal}`, 'gi');
  for (const [declaration, constant] of text.matchAll(declared)) {
    const name = escape(constant);
    const used = new RegExp([
      `(?:===|!==|==|!=)\\s*${name}\\b`,
      `(?<![\\w$.])${name}\\s*(?:===|!==|==|!=)`,
      `\\bcase\\s+${name}\\b`,
      `(?<![\\w$.])${name}\\.(?:includes|has|indexOf|some|find)\\(`,
      `\\.(?:includes|has|startsWith|endsWith)\\(\\s*${name}\\b`,
    ].join('|'));
    if (used.test(text)) hits.push(declaration);
  }
  return hits;
}

describe('party games names no experience for behaviour', () => {
  const names = discoveredNames();

  it('discovers the names from the registries', () => {
    expect(names.length).toBeGreaterThanOrEqual(8);
  });

  it('finds a name used as a branch in every form it guards against', () => {
    const [a, b] = names;
    expect(branchesOn(`if (x.id === '${a}') {}`, names)).toHaveLength(1);
    expect(branchesOn(`'${a}' !== id`, names)).toHaveLength(1);
    expect(branchesOn(`switch (id) { case "${b}": }`, names)).toHaveLength(1);
    expect(branchesOn(`ids.includes(\`${a}\`)`, names)).toHaveLength(1);
    expect(branchesOn(`const registry = { '${a}': X }; import '${b}';`, names)).toEqual([]);
    // A literal list or set that is looked up.
    expect(branchesOn(`if (['${a}', 'other'].includes(id)) {}`, names)).toHaveLength(1);
    expect(branchesOn(`new Set(["other", "${b}"]).has(id)`, names)).toHaveLength(1);
    // A named constant holding a name, then compared, matched or looked up.
    expect(branchesOn(`const SPECIAL = '${a}';\nif (id === SPECIAL) {}`, names)).toHaveLength(1);
    expect(branchesOn(`const SPECIAL_GAMES = ['${a}', '${b}'];\nSPECIAL_GAMES.includes(id);`, names)).toHaveLength(1);
    // A regular expression built on a name.
    expect(branchesOn(`if (/^${a}$/.test(id)) {}`, names)).toHaveLength(1);
    expect(branchesOn(`if (new RegExp('${b}').test(id)) {}`, names)).toHaveLength(1);
    expect(branchesOn(`id.match(/${a}/)`, names)).toHaveLength(1);
    // Vocabulary stays allowed: a registry key, a module path, a log event, a stored settings key.
    expect(branchesOn(`logger.info('${a}.started'); settings.${a.replace(/-/g, '_')} = {};`, names)).toEqual([]);
  });

  it('no server, portable or browser file branches on an experience name', () => {
    const hits = [];
    for (const folder of ['server', 'portable', 'browser']) {
      for (const file of sources(path.join(here, folder))) {
        for (const hit of branchesOn(readFileSync(file, 'utf8'), names)) hits.push(`${rel(file)}: ${hit}`);
      }
    }
    expect(hits).toEqual([]);
  });

  it('finds a name inside an identifier, and keeps only the listed vocabulary', () => {
    expect(words('createAppXChallengeOrder')).toEqual(['create', 'app', 'x', 'challenge', 'order']);
    expect(namesIn('createAppXChallengeOrder({})', ['app-x'])).toEqual(['app-x']);
    expect(namesIn("log('app_x.started')", ['app-x'])).toEqual(['app-x']);
    expect(namesIn('const appXRuleModule = 1;', ['app-x'], ['appXRuleModule'])).toEqual([]);
    expect(namesIn('appXRuleModule; makeAppX()', ['app-x'], ['appXRuleModule'])).toEqual(['app-x']);
    expect(namesIn('const mapXs = 1;', ['app-x', 'x'])).toEqual([]);
  });

  it('no server file names an experience at all, even inside an identifier', () => {
    // `-`, `_`, `.`, `/` and a case change separate words. A module path is a dependency
    // (a ruleset the composition wires), not a name the server acts on.
    const hits = [];
    const vocabulary = new Map(SERVER_VOCABULARY.map(({ file, identifiers }) => [file, identifiers]));
    for (const file of sources(path.join(here, 'server'))) {
      const keep = vocabulary.get(path.relative(here, file).split(path.sep).join('/')) || [];
      const text = readFileSync(file, 'utf8').replace(/\bfrom\s+(['"])[^'"]*\1/g, 'from ""').replace(/\bimport\(\s*(['"])[^'"]*\1/g, 'import(""');
      text.split('\n').forEach((line, index) => {
        for (const name of namesIn(line, names, keep)) hits.push(`${rel(file)}:${index + 1}: ${name}`);
      });
    }
    expect(hits).toEqual([]);
  });

  it('every vocabulary entry is still in use and still needed', () => {
    const stale = [];
    for (const { file, identifiers } of SERVER_VOCABULARY) {
      const text = readFileSync(path.join(here, file), 'utf8');
      for (const identifier of identifiers) {
        if (!new RegExp(`(?<![\\w$])${escape(identifier)}(?![\\w$])`).test(text)) stale.push(`${file}: ${identifier} is gone`);
        else if (!namesIn(identifier, names).length) stale.push(`${file}: ${identifier} names no experience`);
      }
    }
    expect(stale).toEqual([]);
  });

  it('the capability readers name no experience at all', () => {
    // A name as a whole word: `-`, `_` and `/` separate words.
    const word = (name) => new RegExp(`(?<![A-Za-z0-9])${escape(name)}(?![A-Za-z0-9])`, 'i');
    const hits = [];
    for (const file of CAPABILITY_READERS) {
      // A module path is a dependency (a ruleset the reader builds on), not a name it acts on.
      const text = readFileSync(path.join(here, file), 'utf8').replace(/\bfrom\s+(['"])[^'"]*\1/g, 'from ""');
      for (const name of names) if (word(name).test(text)) hits.push(`${file}: ${name}`);
    }
    expect(hits).toEqual([]);
  });
});
