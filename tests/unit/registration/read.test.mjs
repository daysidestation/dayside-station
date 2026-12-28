import { expect, it } from 'vitest';
import { parseManifest, discover } from '../../../tools/scripts/registration/read.mjs';
import { fixture } from './fixture.mjs';
import { mkdtempSync, mkdirSync, writeFileSync, rmSync, symlinkSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join, dirname } from 'node:path';

it('rejects code and unknown properties', () => {
  for (const text of ['import "./boom.js"', 'export default {...other}', 'export default {owner:run()}', 'export default {extra:0}'])
    expect(() => parseManifest(text,'owner/manifest.mjs')).toThrow(/owner\/manifest.mjs/);
  expect(parseManifest('export default '+JSON.stringify(fixture()),'ok')).toEqual(fixture());
});

it.each(['[x]:0', 'constructor:"x"', '__proto__:null', 'owner:"a",owner:"b"', 'experiences:[{routes:[{typo:0}]}]', 'features:[,]'])('reports a location for %s', property => {
  expect(() => parseManifest('export default {\n' + property + '\n}', 'bad')).toThrow(/bad:2:\d+/);
});

it('discovers only owner positions and rejects a symlink outside the root', () => {
  const temp = mkdtempSync(join(tmpdir(), 'registration-'));
  const root = join(temp, 'repo');
  const paths = ['__app_modules/media/demo/manifest.mjs', '__backend/src/5_composition/manifest.mjs', 'frontend/src/composition/manifest.mjs'];
  try {
    for (const path of [...paths, '__app_modules/media/demo/nested/manifest.mjs', '../other.mjs']) {
      mkdirSync(dirname(join(root, path)), {recursive:true});
      writeFileSync(join(root,path), 'export default '+JSON.stringify(fixture()));
    }
    expect(discover(root)).toEqual(paths.map(path => ({path,manifest:fixture()})));
    rmSync(join(root, paths[0]));
    symlinkSync(join(temp,'other.mjs'), join(root, paths[0]));
    expect(() => discover(root)).toThrow(/outside/);
  } finally {
    rmSync(temp, {recursive:true, force:true});
  }
});
