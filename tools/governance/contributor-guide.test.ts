import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { posix, resolve } from 'node:path';
import test from 'node:test';
import { load } from 'js-yaml';
import { auditPages, linksIn, trackedTree } from '../scripts/audit-doc-links.mjs';
import { readMountedEvidence } from '../../scripts/access/mounted-evidence.mjs';
import { registeredRows } from '../../scripts/access/docs/model.mjs';
import { catalogPath, readCatalog } from './runner.ts';

const root = resolve(import.meta.dirname, '../..');
const guide = '__docs/reference/core/governance.md';
const recipes = ['api', 'configuration', 'client'].map(name => '__docs/runbooks/contributing-' + name + '.md');
const entries = ['AGENTS.md', 'CLAUDE.md', 'Readme.md', '.github/CONTRIBUTING.md',
  '.github/instructions/backend.instructions.md', '.github/instructions/frontend.instructions.md'];
const read = (name: string) => readFileSync(resolve(root, name), 'utf8');

function targets(page: string) {
  return linksIn(read(page)).map(target => posix.join(posix.dirname(page), target.split('#')[0]));
}

test('contributors and agents can reach the governance index and worked examples', () => {
  for (const page of [...entries, ...recipes]) assert.ok(targets(page).includes(guide), page + ' needs a link to ' + guide);
  for (const page of recipes) assert.ok(targets(guide).includes(page), 'Missing recipe: ' + page);
});

test('the index maps each policy to its section, actual checker and current enforcement', () => {
  const lines = read(guide).split('\n');
  for (const policy of readCatalog(read(catalogPath)).policies) {
    const rows = lines.filter(line => line.startsWith('|') && line.includes('[' + policy.id + ']'));
    assert.equal(rows.length, 1, policy.id + ' needs one index row in ' + guide);
    const links = linksIn(rows[0]);
    assert.ok(links.includes('#' + policy.kind), 'Missing section link for ' + policy.id);
    assert.ok(links.includes('../../../tools/governance/checkers/' + policy.checker + '.ts'), 'Wrong checker for ' + policy.id);
    assert.ok(rows[0].endsWith('| `' + policy.mode + '` |'), 'Update the enforcement mode for ' + policy.id);
  }
});

test('governance examples link to real sources and use installed npm commands', () => {
  const pages = [guide, ...recipes, '.github/CONTRIBUTING.md'];
  const tree = trackedTree(root);
  assert.deepEqual(auditPages({...tree, pages}), []);
  const {scripts} = JSON.parse(read('package.json'));
  for (const page of pages) {
    for (const [, command] of read(page).matchAll(/\bnpm run (?:--silent )?([a-zA-Z0-9:_-]+)/g)) {
      assert.ok(Object.hasOwn(scripts, command), page + ' references unknown npm script ' + command);
    }
  }
});

test('each HTTP example in the operation class table is registered under the linked owner', () => {
  const recipe = read('__docs/runbooks/contributing-api.md');
  const rows: Array<{owner: string; operation: string}> = registeredRows(undefined, read);
  const examples = [...recipe.matchAll(/^\| [^|]+ \| \[\x60([A-Z]+ \/api\/v\d+\/[^\x60]+)\x60\]\(\.\.\/(.+)\/api\.contract\.yml\)/gm)];
  assert.ok(examples.length >= 9, 'Show an operation for each documented class');
  for (const [, operation, path] of examples) {
    const owner = posix.normalize(posix.join('__docs', path));
    assert.ok(rows.some(row => row.owner === owner && row.operation === operation), owner + ' has no ' + operation);
  }
});

test('the worked HTTP example matches the declared binding and its mounted test', () => {
  const recipe = read(recipes[0]);
  const match = recipe.match(/```yaml\n(- surfaceId:[\s\S]*?)\n```/);
  assert.ok(match, 'Include the dispatch excerpt in the API guide');
  const [example] = load(match[1]) as Array<Record<string, unknown>>;
  const path = recipe.match(/\[api\.contract\.yml\]\(\.\.\/\.\.\/(.*?)\)/)?.[1];
  assert.ok(path, 'Link the worked contract');
  const owner = load(read(path)) as {operations: Array<Record<string, unknown>>};
  const declared = owner.operations.filter(op => op.operationId === example.operationId && op.variant === example.variant);
  assert.equal(declared.length, 1);
  for (const [key, value] of Object.entries(example)) assert.deepEqual(declared[0][key], value, key);
  const scenario = readMountedEvidence(read).tests
    .find((row: {id:string}) => row.id === example.operationId);
  assert.ok(scenario, 'Use a worked operation with registered mounted evidence');
  assert.ok(recipe.includes('npm run test:file -- ' + scenario.file));
  assert.ok(read('tools/governance/examples.ts').includes("'" + scenario.file + "'"));
  for (const [name, statuses] of Object.entries(scenario.cases))
    assert.ok(recipe.includes(name + ': ' + JSON.stringify(statuses)), 'Document the ' + name + ' response');
});
