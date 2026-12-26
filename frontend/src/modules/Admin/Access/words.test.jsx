import { readFileSync, readdirSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { expect, it } from 'vitest';
import { DEAD_WORDS, HEADING, HEADING_ORDER, KIND, VERB } from './words.js';

const HERE = dirname(fileURLToPath(import.meta.url));
// Everything a person can be shown: the pages and their helpers. Fixtures and specs hold server words and old-word checks.
const SOURCES = readdirSync(HERE).filter(name => /\.(jsx|js)$/.test(name) && !/\.test\.|^accessFixtures\.js$|^accessTestKit\.jsx$|^words\.js$/.test(name));

/**
 * The text a file can put on screen: its string literals that read as words
 * (they hold a space) and the text between its tags. Comments, import lines and
 * single-word literals (ids, keys, class names) are code, not copy.
 */
export function visibleStrings(source) {
  const code = source.replace(/\/\*[\s\S]*?\*\//g, ' ').replace(/(^|[\s;{(,])\/\/[^\n]*/g, '$1').replace(/^import .*$/gm, '');
  const found = [];
  for (const match of code.matchAll(/'((?:[^'\\\n]|\\.)*)'|"((?:[^"\\\n]|\\.)*)"|`((?:[^`\\\n]|\\.)*)`/g)) {
    // What a template computes is code; what it says around that is copy.
    const text = (match[1] ?? match[2] ?? match[3]).replace(/\$\{[^}]*\}/g, ' ').trim();
    if (/\s/.test(text) && !/access__|access-|=>/.test(text)) found.push(text);
  }
  // A tag closes after a name, a quote, a brace or a slash; an arrow or a comparison does not.
  for (const match of code.matchAll(/(?<=[\w"'}\/])>([^<>{}]*[A-Za-z][^<>{}]*)</g)) {
    // After a closing tag the next `<` may be far off in code: text that carries code marks is not copy.
    if (!/[;\]]\s*\n|&&|===|\?\?/.test(match[1])) found.push(match[1]);
  }
  return found;
}

it('finds copy and skips code', () => {
  const found = visibleStrings(`import { x } from './operations.js';
    // the holders of a role
    const a = 'operation'; const b = "access__callers access__rows"; const c = 'Nobody holds this role.';
    const d = <p className="access__none">Held by nobody</p>;`);
  expect(found).toContain('Nobody holds this role.');
  expect(found).toContain('Held by nobody');
  expect(found.join('|')).not.toMatch(/operation|access__callers|the holders of a role/);
});

it('shows no dead word in any visible string of the Access view', () => {
  const hits = [];
  for (const name of SOURCES) {
    for (const text of visibleStrings(readFileSync(join(HERE, name), 'utf8'))) {
      // Addresses and API paths are not copy: `operation` stays in an address and never appears on screen.
      const copy = text.replace(/(\/|api\/)[\w/:.${}*-]+/g, ' ');
      for (const dead of DEAD_WORDS) if (dead.test(copy)) hits.push(`${name}: ${dead} in “${text.trim().slice(0, 90)}”`);
    }
  }
  expect(hits).toEqual([]);
});

it('keeps one word for each thing', () => {
  expect(Object.values(KIND).map(word => word.many)).toEqual(['People', 'Screens', 'Services', 'Roles', 'Permissions', 'APIs', 'Views']);
  expect(Object.values(VERB)).toEqual(['Edit', 'Review', 'Publish', 'Cancel', 'Restore', 'Hand over']);
  expect(HEADING_ORDER).toEqual(Object.values(HEADING));
  for (const word of [...Object.values(HEADING), ...Object.values(VERB), ...Object.values(KIND).flatMap(kind => [kind.one, kind.many])]) {
    for (const dead of DEAD_WORDS) expect(dead.test(word), `${word} against ${dead}`).toBe(false);
  }
});

// How many strings each file still puts on screen from its own source, counted 2026-12-26. The glossary is where copy
// belongs; these are what was written before that was the rule. A number here only ever goes down: move the string to
// words.js and lower it. A file that is not listed has none.
const OWN_COPY = {
  'AccessHome.jsx': 16, 'AccessLayout.jsx': 12, 'AccessLists.jsx': 4, 'AccessNotFound.jsx': 3, 'AccessTree.jsx': 37,
  'CallersList.jsx': 6, 'ChangeReview.jsx': 56, 'EntityPage.jsx': 12, 'GivenTree.jsx': 8, 'Membership.jsx': 42,
  'ModeControl.jsx': 28, 'OperationPage.jsx': 17, 'PermissionPage.jsx': 10, 'PersonAccess.jsx': 45, 'PolicyHistory.jsx': 18,
  'PrincipalPage.jsx': 24, 'Refusals.jsx': 115, 'RoleEditing.jsx': 39, 'RoleLimits.jsx': 7, 'RolePage.jsx': 44,
  'ScreenAreas.jsx': 35, 'SystemPage.jsx': 2, 'TreePage.jsx': 10, 'WarningsPage.jsx': 16, 'accessLinks.js': 4,
  'accessShell.js': 1, 'rolePatterns.js': 2, 'roleSelections.js': 20, 'useAccessModel.js': 23, 'useMembership.js': 13,
  'usePolicyEditing.js': 14,
};

it('puts no new copy anywhere but the glossary', () => {
  const over = [];
  const counted = {};
  for (const name of SOURCES) {
    const found = visibleStrings(readFileSync(join(HERE, name), 'utf8'));
    counted[name] = found.length;
    if (found.length > (OWN_COPY[name] ?? 0)) over.push(`${name}: ${found.length} strings, ${OWN_COPY[name] ?? 0} allowed. Put the new copy in words.js. Last found: “${found.at(-1).trim().slice(0, 80)}”`);
  }
  expect(over).toEqual([]);
  // A file that lost copy has its number lowered, so the copy cannot come back unnoticed.
  expect(Object.keys(OWN_COPY).filter(name => (counted[name] ?? 0) < OWN_COPY[name]).map(name => `${name}: lower to ${counted[name] ?? 0}`)).toEqual([]);
});
