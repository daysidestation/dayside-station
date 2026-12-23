import { execFileSync } from 'node:child_process';
import { readFileSync } from 'node:fs';
import yaml from 'js-yaml';
import { expect, it } from 'vitest';

const sources = execFileSync('git', ['ls-files', '__backend/src/*.mjs', '__app_modules/*.mjs', '__capabilities/*.mjs'], { encoding: 'utf8', maxBuffer: 64 * 1024 * 1024 })
  .trim().split('\n').filter(file => !/\.test\.mjs$|\/tests?\//.test(file));
const registered = sources.flatMap(file => [...readFileSync(file, 'utf8').matchAll(/registerTask(?:\?\.)?\(\s*(['"`])([^'"`]+)\1/g)].map(match => ({ file, name: match[2] })));
const declared = new Set(yaml.load(readFileSync('__backend/api.contract.yml', 'utf8')).operations.filter(row => row.channel === 'job').map(row => row.operation));

// Many tasks register only when their feature is set up, so a server's own inventory can
// miss one. With permissions enforced, an undeclared task is refused every time it is due.
it('has a reviewed permission for every task the code can schedule', () => {
  expect(registered.length).toBeGreaterThan(15);
  expect(registered.filter(row => !declared.has(row.name))).toEqual([]);
});
