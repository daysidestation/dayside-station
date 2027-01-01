import assert from 'node:assert/strict';
import test from 'node:test';
import { check } from './capabilities.ts';

const policy = 'tools/scripts/owner-entry-policy.mjs';
const ui = '__capabilities/timer/browser';
const api = '__capabilities/timer/server';
const consumer = '__app_modules/games/grid/browser/Board.jsx';
const entry = `${ui}/public.mjs`;
const declared = `'${entry}': null, '${api}/public.mjs': 'application'`;

function inspect(entries = declared, overrides: Record<string, string> = {}, full = false, changed?: Set<string>) {
  const files: Record<string, string> = {
    [policy]: `export const OWNER_ENTRY_POLICY = Object.freeze({${entries}})`,
    [entry]: "export { Timer } from './Timer.jsx'",
    [`${ui}/Timer.jsx`]: "export function Timer() { return <time/> } throw new Error('never evaluate')",
    [`${api}/public.mjs`]: 'export const now = () => 0',
    [consumer]: `import { Timer } from '../../../../${entry}'`,
    ...overrides,
  };
  return check({root: '/fixture', files: new Set(Object.keys(files)), read: name => files[name], full, changed});
}

test('public entry and consumer pass, private imports and missing exports fail at the consumer', () => {
  for (const result of inspect()) {
    assert.deepEqual(result.findings, []);
    assert.deepEqual(result.registered, result.discovered);
    assert.ok(result.discovered.length);
  }
  for (const [file, name] of [['Timer.jsx', 'Timer'], ['public.mjs', 'Missing']]) {
    const results = inspect(declared, {[consumer]: `import { ${name} } from '../../../../${ui}/${file}'`});
    assert.ok(results.flatMap(row => row.findings).some(f => f.path === consumer && f.message.includes(name)));
  }
});

test('detect loss of a whole owner, an omitted browser facet and a stale or duplicate policy key', () => {
  const [capability, shared] = inspect(`${declared}, '${entry}': null, '${api}/retired.mjs': 'application'`, {
    '__capabilities/other/server/private.mjs': 'export const internal = 2',
  });
  assert.ok(capability.discovered.includes('__capabilities/other'));
  assert.ok(!capability.registered.includes('__capabilities/other'));
  assert.ok(capability.findings.some(f => f.subject.endsWith('retired.mjs')));
  assert.ok(shared.findings.some(f => f.subject === entry && f.code === 'duplicate-entry'));
  const [, missing] = inspect(`'${ui}/Timer.jsx': null, '${api}/public.mjs': 'application'`);
  assert.ok(missing.findings.some(f => f.subject === entry));
  assert.throws(() => inspect('...getEntries()'), /literal/);
});

test('reverse dependencies are forbidden even through public app entries', () => {
  const results = inspect(`${declared}, '${consumer}': null`, {
    [entry]: `export { Timer } from '../../../${consumer}'`,
  });
  assert.ok(results.flatMap(row => row.findings).some(f => f.path === entry && f.code === 'direction'));
});

test('Android shell and payload discover one part independently from capability.yml', () => {
  const folder = '__capabilities/timer/android/clock';
  const parts = {
    [`${folder}/build.gradle`]: "ext.daysideCapability = 'clock'",
    [`${folder}/shell/build.gradle`]: '',
    [`${folder}/payload/build.gradle`]: '',
  };
  const [before] = inspect(declared, parts);
  assert.equal(before.discovered.length, before.registered.length + 1);
  const [after] = inspect(declared, {...parts, [`${folder}/capability.yml`]: 'entry: dev.Clock'});
  assert.deepEqual(after.discovered, after.registered);
  assert.deepEqual(after.findings, []);
});

test('public re-exports must point to real local exports, and browser imports may omit their extension', () => {
  const [, renamed] = inspect(declared, {[`${ui}/Timer.jsx`]: 'export function Clock() {}'});
  assert.ok(renamed.findings.some(f => f.path === entry && /Timer/.test(f.message)));
  const [, gone] = inspect(declared, {[entry]: "export { Timer } from './Retired.jsx'"});
  assert.ok(gone.findings.some(f => f.path === entry && /Retired/.test(f.message)));
  const [, valid] = inspect(declared, {[consumer]: `import { Timer } from '../../../../${ui}/public'`});
  assert.deepEqual(valid.findings, []);
});

test('destructured exports expose their bound names, including aliases, defaults and rest', () => {
  const provider = 'export const {Timer, nested: [tick = 0], label: title, ...other} = clock';
  const request = (names: string) => inspect(declared, {
    [entry]: provider, [consumer]: `import { ${names} } from '../../../../${entry}'`,
  })[1].findings;
  assert.deepEqual(request('Timer, tick, title, other'), []);
  assert.deepEqual(request('nested, label').map(f => f.code), ['missing-export', 'missing-export']);
});

test('type-only names cross a public facade as types and cannot satisfy runtime imports', () => {
  const typed = `${ui}/public.ts`;
  const board = consumer.replace('.jsx', '.tsx');
  const path = `'../../../../${typed}'`;
  const inspectType = (source: string, declarations = 'export type { Time } from "./types.ts"') =>
    inspect(`${declared}, '${typed}': null`, {
      [typed]: declarations, [`${ui}/types.ts`]: 'export interface Time { hour: number }',
      [board]: source,
    })[1].findings;
  assert.deepEqual(inspectType(`import type { Time } from ${path}`), []);
  assert.deepEqual(inspectType(`import { type Time, now } from ${path}`,
    'export { type Time } from "./types.ts"; export const now = 0'), []);
  assert.equal(inspectType(`import type { Missing } from ${path}`)[0]?.code, 'missing-export');
  assert.equal(inspectType(`import { Time } from ${path}; console.log(Time)`)[0]?.path, board);
  assert.equal(inspectType('', 'export { Time } from "./types.ts"')[0]?.path, typed);
  assert.equal(inspectType(`import { Time } from ${path}`, 'export type * from "./types.ts"')[0]?.path, board);
  assert.equal(inspectType(`import Time from ${path}`, 'export default interface Time {}')[0]?.path, board);
  assert.deepEqual(inspectType(`import { Time } from ${path}`,
    'export type Time = number; export const Time = 0'), []);
});

test('full scan includes nested consumers while production coverage excludes test helpers', () => {
  const nested = '__app_modules/games/grid/browser/views/Detail.tsx';
  const invalid = `import Timer from '../../../../../${ui}/Timer.jsx'`;
  const [, result] = inspect(declared, {[nested]: invalid, [nested.replace('.tsx', '.test.tsx')]: invalid}, true);
  assert.deepEqual(result.findings.map(f => f.path), [nested]);
});

test('malformed Android metadata names the file for repair without hiding other checks', () => {
  const path = '__app_modules/games/grid/android/timer/capability.yml';
  const [capability] = inspect(declared, {[path]: 'entry: [unterminated'});
  assert.ok(capability.findings.some(f => f.path === path && f.code === 'android-entry'));
});

test('frontend code cannot import the root-only frontend alias across its package boundary', () => {
  const path = 'frontend/src/composition/parts/Panel.jsx';
  const alias = "import { Skeleton } from '#frontend/lib/ui/Skeleton.jsx'";
  for (const full of [false, true]) {
    const [service, ui] = inspect(declared, {[path]:alias}, full);
    assert.deepEqual(service.findings, []);
    assert.ok(ui.findings.some(issue=>issue.path===path && issue.code==='frontend-alias'));
  }
  const fixed = inspect(declared, {[path]:alias.replace('#frontend/','../../'),[consumer]:alias}, true);
  assert.deepEqual(fixed.flatMap(result=>result.findings),[]);
});

test('literal lazy imports respect the same owner policy as static imports and re-exports', () => {
  const path = consumer.replace('.jsx', '.tsx');
  const target = '../../../../' + ui + '/Timer';
  const requests = [
    `export const lazy = () => import('${target}.jsx')`,
    'async function load() { return import(`' + target + '?raw`) }',
    `export * from '${target}.jsx'`,
    `export {Timer as Clock} from '${target}.jsx'`,
    `const clock = require('${target}.jsx')`,
    `const path = require.resolve('${target}.jsx')`,
    `type Timer = import('${target}.jsx').Timer`,
    `const escaped = () => import('${target.replaceAll('/', '\\/')}.jsx')`,
  ];
  for (const full of [false, true]) {
    for (const source of requests) {
      const [, ui] = inspect(declared, { [path]: source }, full);
      assert.ok(ui.findings.some(f => f.path === path && f.code === 'private-entry'), source);
    }
    const [, valid] = inspect(declared, {
      [path]: `const load = () => import('../../../../${entry}'); const dynamic = x => import(x)`,
    }, full);
    assert.deepEqual(valid.findings, []);
  }
});

test('an application can use its own internals but a second app must use an approved entry', () => {
  const login = '__app_modules/games/quiz/browser/login.ts';
  const local = '__app_modules/games/quiz/browser/home.ts';
  const launch = '../../quiz/browser/login.ts';
  for (const full of [false, true]) {
    const [service] = inspect(declared, {
      [login]: 'export const login = 1', [local]: "export { login } from './login.ts'",
      [consumer]: `const lazy = () => import('${launch}')`,
    }, full);
    assert.deepEqual(service.findings.map(f => [f.path, f.code]), [[consumer, 'private-entry']]);
  }
});

test('package imports use the nearest snapshot package and prefer exact and specific mappings', () => {
  const packageFile = JSON.stringify({ imports: {
    '#timer/*': './' + ui + '/*',
    '#timer/public': './' + entry,
    '#timer/internal/*': './' + ui + '/*.jsx',
    '#grid': './' + consumer,
  } });
  const nested = 'frontend/src/view/Other.tsx';
  for (const full of [false, true]) {
    const [service, browser] = inspect(declared, {
      'package.json': packageFile,
      'frontend/package.json': JSON.stringify({type:'module'}),
      [consumer]: "export {Timer} from '#timer/public'; const load = () => import('#timer/internal/Timer')",
      [entry]: "export const Timer = 0; const view = () => import('#grid')",
      [nested]: "export const load = () => import('#frontend/private.js')",
    }, full);
    assert.ok(browser.findings.some(f => f.path === consumer && f.code === 'private-entry' &&
      f.subject.endsWith('/Timer.jsx')));
    assert.ok(browser.findings.some(f => f.path === nested && f.code === 'frontend-alias'));
    assert.ok([...browser.findings, ...service.findings].some(f => f.path === entry && f.code === 'direction'));
    assert.equal(browser.findings.filter(f => f.path === consumer).length, 1);
    const valid = inspect(declared, {
      'package.json': packageFile,
      'frontend/package.json': JSON.stringify({imports:{'#timer/*':'./src/*'}}),
      [consumer]: "export {Timer} from '#timer/public'",
      [nested]: "const local = () => import('#timer/Timer.jsx')",
    }, full);
    assert.deepEqual(valid.flatMap(r => r.findings), []);
  }
});

test('the focused pass checks changed nested sources for dynamic private imports', () => {
  const file = '__app_modules/example/demo/server/application/seeded.mjs';
  const bad = "const read = await import('../../../../../" + ui + "/Timer.jsx');";
  const result = inspect(declared, {[file]:bad}, false, new Set([file]));
  assert.ok(result.some(r => r.findings.some(f => f.code === 'private-entry' && f.path === file)));
});
