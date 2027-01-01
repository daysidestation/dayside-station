import { test } from 'node:test';
import assert from 'node:assert/strict';
import childProcess, { execFileSync } from 'node:child_process';
import { syncBuiltinESMExports } from 'node:module';
import { mkdirSync, mkdtempSync, rmSync, symlinkSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { dirname, join } from 'node:path';
import { source, changedFiles } from './source.ts';

test('working, staged and committed manifests are independent, with no traversal', t => {
  const dir=mkdtempSync(join(tmpdir(),'gov-'));
  t.after(()=>rmSync(dir,{recursive:true,force:true}));
  const git=(...args:string[])=>execFileSync('git',args,{cwd:dir,encoding:'utf8'}).trim();
  git('init','-q');
  writeFileSync(join(dir,'manifest.yaml'),'prior');
  git('add','manifest.yaml');
  const ref=git('write-tree');
  writeFileSync(join(dir,'manifest.yaml'),'staged');
  git('add','manifest.yaml');
  writeFileSync(join(dir,'manifest.yaml'),'candidate');
  writeFileSync(join(dir,'new.md'),'new');
  symlinkSync('../somewhere',join(dir,'link'));
  const disk=source(dir,false);
  assert.deepEqual([...changedFiles(disk,ref)].sort(), ['link','manifest.yaml','new.md']);
  assert.deepEqual([...changedFiles(disk,ref,'index')], ['manifest.yaml']);
  const current = git('write-tree');
  assert.deepEqual([...changedFiles(disk,ref,current)], ['manifest.yaml']);
  assert.deepEqual([...changedFiles(disk,ref,ref)], []);
  assert.throws(()=>changedFiles(disk,'--bad'));
  const index=source(dir,false,'index');
  assert.equal(disk.read('manifest.yaml'),'candidate');
  assert.equal(index.read('manifest.yaml'),'staged');
  assert.equal(source(dir,false,ref).read('manifest.yaml'),'prior');
  assert.ok(disk.files.has('new.md') && !index.files.has('new.md'));
  assert.throws(()=>disk.read('link'));
  assert.throws(()=>index.read('../manifest.yaml'));
  assert.throws(()=>source(dir,false,'--help'));
  assert.throws(()=>source(dir,false,'0'.repeat(40)));
});

test('candidate snapshots batch registered sources and preservation imports without scanning unrelated tests', t => {
  const dir=mkdtempSync(join(tmpdir(),'gov-batch-'));
  t.after(()=>rmSync(dir,{recursive:true,force:true}));
  const git=(...args:string[])=>execFileSync('git',args,{cwd:dir,encoding:'utf8'}).trim();
  git('init','-q');
  const module='__app_modules/sample/clock/server';
  const entry=module+'/composition/entry.mjs';
  const evidence=module+'/application/config.ts';
  const writer=module+'/adapters/Store.mjs';
  const suite='tests/isolated/preservation.test.mjs';
  const files:Record<string,string>={
    'package.json':'{}',
    'tools/scripts/owner-entry-policy.mjs':"export default { '"+entry+"': 'composition' };",
    'shared/contracts/householdConfig.mjs':'export default { evidence: "'+evidence+'" };',
    [module+'/adapters/Store.record.yml']:'test: '+suite+'\n',
    [entry]:'export const entry = 1;',
    [evidence]:'export const config = 1;',
    [suite]:"import { Store } from '../../"+writer+"';\nimport link from './link.mjs';",
    [writer]:'export class Store {}',
  };
  for (const [name,contents] of Object.entries(files)) {
    mkdirSync(dirname(join(dir,name)),{recursive:true});
    writeFileSync(join(dir,name),contents);
  }
  symlinkSync('other.test.mjs',join(dir,'tests/isolated/link.mjs'));
  writeFileSync(join(dir,'tests/isolated/other.test.mjs'),'unrelated');
  git('add','.');
  const tree=git('write-tree');
  writeFileSync(join(dir,suite),'different checkout');

  const calls=t.mock.method(childProcess,'execFileSync');
  syncBuiltinESMExports();
  try {
    for (const ref of ['index',tree]) {
      const start=calls.mock.callCount();
      const candidate=source(dir,false,ref);
      const before=calls.mock.callCount();
      assert.ok(before-start<=4,'one listing and at most three batches for this fixture');
      for (const [name,contents] of Object.entries(files)) assert.equal(candidate.read(name),contents);
      assert.equal(calls.mock.callCount(),before,'registered inputs should already be in the batch');
      assert.equal(candidate.read('tests/isolated/other.test.mjs'),'unrelated');
      assert.equal(calls.mock.callCount(),before+1);
      assert.throws(()=>candidate.read('tests/isolated/link.mjs'));
    }
    const before=calls.mock.callCount();
    source(dir,false,tree,true);
    assert.equal(calls.mock.callCount(),before+1,'history enumeration should not preload candidate files');
  } finally {
    calls.mock.restore();
    syncBuiltinESMExports();
  }
});
