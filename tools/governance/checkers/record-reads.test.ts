import test from 'node:test';
import assert from 'node:assert/strict';
import type { Context } from '../types.ts';
import { readRegression } from './record-reads.ts';

const path='__capabilities/example/server/Notes.ts';
function snapshot(source?:string):Context {
  return {root:'.',full:false,files:new Set(source===undefined ? [] : [path]),read:file=>{
    assert.equal(file,path);
    assert.ok(source!==undefined);
    return source;
  }};
}
const compare=(old:string|undefined, current:string) =>
  readRegression({...snapshot(current),previous:snapshot(old)},path);

test('detect a weakened update read even with an existing display read on the same store',()=>{
  const writer=`class Notes {
    #files: any;
    show() { return this.#files.user.read(KEY, name); }
    save() { const entry = this.#files.user.readStrictEntry(KEY, name); }
  }`;
  for (const method of ['readStrictEntry','readStrict']) {
    const message=compare(writer.replace('readStrictEntry',method), writer.replace('readStrictEntry','read'));
    assert.match(message!,new RegExp(method));
    assert.match(message!,/\bread\b/);
    assert.match(message!,/line 4/);
  }
});

test('compare repeated reads individually and handle optional calls and literal method keys',()=>{
  const before='function save(){ files.readStrict(file); files.readStrict(file); }';
  assert.match(compare(before,'function save(){ files.readStrict(file); files?.["read"]?.(file); }')!,/readStrict/);
  assert.equal(compare(before,before.replaceAll('readStrict','readStrictEntry')),undefined);
});

test('match the YAML path expression independently of the removed validator and local import name',()=>{
  const old=`import {loadYamlForUpdate as open} from './io.mjs';
    const save = () => open(join(base, 'notes.yml'), valid).value;`;
  const current=`import {loadYamlSafe as open} from './io.mjs';
    const save = () => open(join(base,"notes.yml")) ?? {};`;
  const message=compare(old,current);
  assert.match(message!,/loadYamlForUpdate/);
  assert.match(message!,/loadYamlSafe/);
  assert.equal(compare(old,current.replace('notes.yml','labels.yml')),undefined);
  assert.match(compare('loadYamlForUpdate(this.file(), valid);','loadYamlSafe(this.file());')!,/loadYamlSafe/);
  assert.match(compare('io.loadYamlForUpdate(file, valid);','loadYamlSafe(file);')!,/loadYamlSafe/);
});

test('a change elsewhere must not pair an old strict read with an unrelated display read',()=>{
  const old='class Notes { save(){ this.store.user.readStrict(file); } }';
  for(const current of [
    old, old+' // this.store.user.read(file)',
    old.replace('readStrict(file)','readStrict(file); this.store.user.read(file)'),
    old.replace('readStrict(file)','read(other)'),
    old.replace('store.user.readStrict','cache.user.read'),
    old.replace('readStrict','read').replace('save()','show()'),
    old.replace('readStrict','read').replace('Notes','Preview'),
    old.replace('this.store.user.readStrict(file)',"log('this.store.user.read(file)')"),
    old.replace('readStrict','read').replace('.read(file)', '.read'),
  ]) assert.equal(compare(old,current),undefined,current);
  assert.equal(compare('const save=()=>loadYamlForUpdate(file,valid);','const show=()=>loadYamlSafe(file);'),undefined);
  assert.equal(compare('store.readStrict(path);','loadYamlSafe(path);'),undefined);
});

test('do not block existing tolerant reads or a writer without a trusted predecessor',()=>{
  const debt='store.read(file); loadYamlSafe(file);';
  assert.equal(compare(debt,debt+' store.read(other);'),undefined);
  assert.equal(compare(undefined,debt),undefined);
  assert.equal(readRegression(snapshot(debt),path),undefined);
});
