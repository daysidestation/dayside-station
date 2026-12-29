import { expect, it } from 'vitest';
import { parseManifest, discover } from '../../../tools/scripts/registration/read.mjs';
import { fixture } from './fixture.mjs';
import { mkdtempSync, mkdirSync, writeFileSync, rmSync, symlinkSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join, dirname } from 'node:path';
import { stringify } from 'yaml';

it('accepts declarative owner YAML and rejects duplicate owner keys', () => {
  expect(parseManifest('owner: demo\nexperiences: []\nfeatures: []','manifest.yaml'))
    .toEqual({owner:'demo', experiences:[], features:[]});
  expect(parseManifest(stringify(fixture()), 'manifest.yaml')).toEqual(fixture());
  expect(() => parseManifest('owner: a\nowner: b','manifest.yaml')).toThrow(/manifest.yaml:2/);
});

it.each([
  ['[x]: 0', /Expected string/], ['constructor: x', /Unknown field/], ['__proto__: null', /Unknown field/],
  ['features: {}', /Expected an array/], ['features: [,]', /./],
  ['experiences: [{order: .inf}]', /Expected number/], ['experiences: [', /./],
])('rejects malformed fields at their source location for %s', (property, reason) => {
  expect(() => parseManifest('owner: demo\n' + property, 'bad.yaml'))
    .toThrow(new RegExp('bad.yaml:2:\\d+ .*' + reason.source));
});

it('rejects custom tags, multiple documents and incorrect scalar types', () => {
  const valid = 'owner: demo\nexperiences: []\nfeatures: []';
  expect(() => parseManifest(valid.replace('features: []', 'features: !custom []'), 'bad.yaml')).toThrow(/bad.yaml:3:/);
  expect(() => parseManifest(valid + '\n---\n' + valid, 'bad.yaml')).toThrow(/bad.yaml:4:/);
  expect(() => parseManifest(valid.replace('demo', '1'), 'bad.yaml')).toThrow(/bad.yaml:1:8 Expected string/);
});

it('reports nested fields and refuses aliases or executable input', () => {
  expect(() => parseManifest('owner: demo\nexperiences:\n  - id: sample\n    routes:\n      - typo: x', 'bad.yaml'))
    .toThrow(/bad.yaml:5:9 .*typo/);
  expect(() => parseManifest('owner: demo\nfeatures: &empty []\nexperiences: *empty', 'bad.yaml'))
    .toThrow(/bad.yaml:3:/);
  expect(() => parseManifest('export default {}', 'bad.yaml')).toThrow(/bad.yaml:1:/);
});

it('discovers only owner positions and rejects a symlink outside the root', () => {
  const temp = mkdtempSync(join(tmpdir(), 'registration-'));
  const root = join(temp, 'repo');
  const paths = ['__app_modules/media/demo/manifest.yaml', '__backend/src/5_composition/manifest.yaml', 'frontend/src/composition/manifest.yaml'];
  try {
    for (const path of [...paths, '__app_modules/media/demo/nested/manifest.yaml', '../other.yaml']) {
      mkdirSync(dirname(join(root, path)), {recursive:true});
      writeFileSync(join(root,path), stringify(fixture()));
    }
    expect(discover(root)).toEqual(paths.map(path => ({path,manifest:fixture()})));
    const parallel = join(root, dirname(paths[0]), 'manifest.mjs');
    writeFileSync(parallel, 'export default {}');
    expect(() => discover(root)).toThrow(/manifest.mjs/);
    rmSync(parallel);
    rmSync(join(root, paths[0]));
    symlinkSync(join(temp,'other.yaml'), join(root, paths[0]));
    expect(() => discover(root)).toThrow(/outside/);
  } finally {
    rmSync(temp, {recursive:true, force:true});
  }
});
