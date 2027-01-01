import test from 'node:test';
import assert from 'node:assert/strict';
import { execFileSync } from 'node:child_process';
import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { dirname, join } from 'node:path';
import { source } from '../source.ts';
import { check, yamlWrite } from './records.ts';

const dir='__capabilities/example/server/adapters/persistence/';
const writer=dir+'YamlNotes.mjs';
const declaration=dir+'YamlNotes.record.yml';
const record={version:1,id:'notes',compatibility:'Keep unrecognized fields',recovery:'Refuse unreadable data',
  migration:'No conversion',test:'tests/unit/preservation.test.mjs',
  cases:{compatibility:'keeps old fields', recovery:'rejects malformed notes'}};
const suite = `import { it, expect } from 'vitest';
import { YamlNotes as Notes } from '../../${writer}';
const make = () => new Notes();
it('keeps old fields', () => {
  const store = make();
  expect(store.save({ extension: 1 })).toEqual({ extension: 1 });
});
it('rejects malformed notes', () => {
  expect(() => new Notes().save(null)).toThrow();
});`;
function run(changes:Record<string,string>={}, full=false) {
  const data:Record<string,string>={
    '__contracts/records.yml':JSON.stringify({version:1,records:[declaration]}),
    [writer]:'export class YamlNotes {}',
    [declaration]:JSON.stringify(record),
    [record.test]:suite, ...changes,
  };
  return check({files:new Set(Object.keys(data)),read:file=>data[file],full,root:'.'})[0];
}
test('each writer contract must have a test and an independent registry entry',()=>{
  const ok=run();
  assert.deepEqual(ok.discovered,[declaration]);
  assert.deepEqual(ok.registered,ok.discovered);
  assert.deepEqual(ok.findings,[]);
  const other=run({[dir+'YamlOther.record.yml']:JSON.stringify({...record,id:'other'})});
  assert.notDeepEqual(other.discovered,other.registered);
  assert.ok(other.findings.some(item=>item.code==='writer'));
  assert.ok(run({[declaration]:JSON.stringify({...record,test:'tests/lost.test.mjs'})}).findings.length);
});
test('invalid migration or recovery guidance and accidental duplicate IDs fail',()=>{
  for(const recovery of ['',null,[]])
    assert.ok(run({[declaration]:JSON.stringify({...record,recovery})}).findings.length);
  assert.ok(run({[dir+'YamlOther.record.yml']:JSON.stringify(record)}).findings.some(item=>item.code==='duplicate-id'));
});
test('persistence adapter names alone are advisory',()=>{
  const [issue]=run({[dir+'YamlOther.mjs']:''}).findings;
  assert.equal(issue.advisory,true);
  assert.equal(issue.path,dir+'YamlOther.mjs');
});

test('a broken record declaration names its writer path',()=>{
  assert.equal(run({[declaration]:'id: ['}).findings[0].path,declaration);
});

test('unrelated, skipped, empty or ambiguous preservation tests block either check',()=>{
  const file='tests/unit/other.test.mjs';
  const unrelated = suite.replace(writer,dir+'Other.mjs');
  for (const source of [
    '', unrelated,
    suite.replace('expect(() => new Notes()', 'new Notes().toString(); expect(true).toBe(true); return; expect(() => new Notes()'),
    suite.replace('expect(() => new Notes().save(null)).toThrow();','expect(new Notes().toString()).toBeDefined();'),
    suite.replace("it('keeps", "it.skip('keeps"), suite.replace("it('keeps", "it.todo('keeps"),
    suite.replace('keeps old fields','changed title'), suite.replace('store.save','other.save'),
    suite.replace('new Notes().save(null)','null'), suite.replace('new Notes().save(null)','new Notes()'),
    suite.replace('expect(store.save({ extension: 1 })).toEqual({ extension: 1 });','store.save({});'),
    suite + "\nit('keeps old fields',()=>{});",
    suite.replace('const make', "describe.skip('gone', () => {const make")+'});',
  ]) {
    for (const full of [false,true]) {
      const out=run({[file]:source,[declaration]:JSON.stringify({...record,test:file})},full);
      assert.ok(out.findings.some(issue=>issue.code?.startsWith('preservation-') && !issue.advisory),source);
    }
  }
  for (const cases of [undefined,{}, {compatibility:record.cases.compatibility},
    {...record.cases,recovery:record.cases.compatibility}]) {
    assert.ok(run({[declaration]:JSON.stringify({...record,cases})}).findings.length);
  }
});

test('a reviewed alias can connect an owner test to a writer declared through a public entry',()=>{
  const entry='__capabilities/example/server/public.mjs';
  const fixture={
    'package.json':JSON.stringify({imports:{'#example/*':'./__capabilities/example/server/*'}}),
    [entry]:"export {YamlNotes} from './adapters/persistence/YamlNotes.mjs';",
    [record.test]:suite.replace('../../'+writer,'#example/public.mjs'),
  };
  assert.deepEqual(run(fixture).findings,[]);
  assert.ok(run({...fixture,[entry]:"export {Other} from './adapters/persistence/YamlNotes.mjs';"}).findings.length);
});

test('nested suites inherit the actual instance from setup but cannot borrow calls from another case',()=>{
  const fixture=`import { YamlNotes as Store } from '../../${writer}';
    import { describe, beforeEach, it as verify, expect } from 'vitest';
    describe('notes',()=>{
      let store;
      beforeEach(()=>{store=new Store();});
      describe('existing records',()=>{
        verify('keeps old fields',()=>expect(store.save(old)).toEqual(old));
        verify('rejects malformed notes',()=>expect(()=>store.save(null)).toThrow());
      });
    });`;
  assert.deepEqual(run({[record.test]:fixture}).findings,[]);
  const [missing]=run({[record.test]:fixture.replace('store.save(null)','unrelated()')}).findings;
  assert.equal(missing.code,'preservation-case');
  assert.match(missing.message,/recovery/);
});

test('candidate snapshots select the writer calls and the test bodies together', t=>{
  const root=mkdtempSync(join(tmpdir(),'record-governance-'));
  t.after(()=>rmSync(root,{recursive:true,force:true}));
  const git=(...args:string[])=>execFileSync('git',args,{cwd:root,encoding:'utf8'}).trim();
  const put=(path:string,data:string)=>{
    mkdirSync(dirname(join(root,path)),{recursive:true});
    writeFileSync(join(root,path),data);
  };
  const helper=dir+'helper.mjs';
  git('init','-q');
  put('__contracts/records.yml', JSON.stringify({version:1,records:[declaration]}));
  put(writer,'export class YamlNotes { save(value) { saveYaml(path,value); } }');
  put(declaration,JSON.stringify(record));
  put(record.test,suite);
  put(helper,'readYaml(path);');
  git('add','.');
  const prior=git('write-tree');
  put(helper,'saveYaml(path,value);');
  put(record.test,suite.replace('store.save','other.save'));
  git('add',helper,record.test);
  put(helper,'readYaml(path);');
  put(record.test,suite);
  assert.deepEqual(check(source(root,true,prior))[0].findings,[]);
  assert.deepEqual(check(source(root,true))[0].findings,[]);
  for (const full of [false,true]) {
    const index=source(root,full,'index');
    const findings=check(index)[0].findings;
    assert.deepEqual(findings.map(item=>item.code).sort(),full ? ['preservation-case','writer-review'] : ['preservation-case']);
    assert.match(yamlWrite(index,helper)!,/saveYaml/);
  }
});

test('new writer detection avoids nonproduction paths and ignores unrelated working files',()=>{
  const context={root:'.',files:new Set<string>(),read:()=>{throw new Error('unexpected read');},full:false};
  for (const path of ['README.md',dir+'notes.test.mjs',dir+'fixtures/save.js','__backend/tests/setup.mjs'])
    assert.equal(yamlWrite(context,path),undefined);
  assert.match(yamlWrite({...context,read:()=> 'saveYaml(file, value);'},dir+'store.js')!,/saveYaml/);
});

test('full inspection finds YAML write calls regardless of directory, casing or existing declarations',()=>{
  const files = {
    [dir+'healthYaml.mjs']: 'saveYamlToPathAtomic(path, value); saveYaml(path, data);',
    '__app_modules/personal/notes/server/application/save.js': 'files?.writeYaml?.(file, notes);',
    '__capabilities/example/server/adapters/ledger.ts': "import { saveYaml as persist } from '#system/utils/FileIO.mjs'; persist(path, notes);",
    '__backend/src/0_system/utils/revisions.mjs': 'replaceYamlText(file, { text });',
    '__app_modules/games/chess/server/composition/runtime.mjs': 'dataService.user.write(path, progress);',
    '__backend/src/1_adapters/auth/session.mjs': 'store.readStrictEntry(path); store.writeAtomic(path, value);',
    '__capabilities/example/server/storage.mjs': 'service.household.writeAtomicResult(path, value);',
    '__app_modules/personal/notes/cli/repair.mjs': 'writeFileSync("notes.yml", bytes);',
    '__app_modules/media/art/server/adapters/artRecencyStore.mjs': "import yaml from 'js-yaml'; writeFile(filePath, yaml.dump(doc));",
    '__capabilities/example/server/doc.cjs': 'writeTextFileStrictAsync(staging, YAML.stringify(value));',
  };
  assert.deepEqual(run(files).findings, []);
  const out = run({...files, [writer]: 'saveYaml(path, data);'}, true);
  assert.deepEqual(out.discovered, [declaration]);
  assert.deepEqual(out.findings.map(issue=>issue.path).sort(), Object.keys(files).sort());
  assert.ok(out.limits!.some(line=>line.includes((Object.keys(files).length+1)+' potential YAML or JSON writer modules')));
  for (const issue of out.findings) {
    assert.equal(issue.advisory, true);
    assert.equal(issue.code, 'writer-review');
    assert.equal(issue.subject, issue.path);
    assert.match(issue.message, /line 1/);
    assert.match(issue.remedy, /\.record\.yml/);
  }
});

test('recognizes injected writer defaults, binary YAML output and a missing-file fallback',()=>{
  const files = {
    [dir+'schoolcalc/store.mjs']: 'const io = { save: options.save ?? saveYamlToPathAtomic }; io.save(file, value);',
    [dir+'repository.mjs']: 'function record({commit = saveYaml}) { commit(file, value); }',
    [dir+'healthYamlList.mjs']: 'const row = value => yaml.dump([value]); writeBinaryAtomic(path, Buffer.from(rows.map(row).join("")));',
    '__backend/src/0_system/utils/yamlAmend.mjs': 'writeFileAtomic(file ?? `${base}.yml`, text);',
    '__app_modules/sample/example/server/service.mjs': 'dataService.content.write(path, value);',
  };
  assert.deepEqual(run(files,true).findings.map(item=>item.path).sort(),Object.keys(files).sort());
});

test('a filename and multiple calls yield one review under the original identity',()=>{
  const path = dir+'YamlUnclassified.mjs';
  const files = {[path]: 'writeYaml(path, data); saveYamlToPathAtomic(path, value);'};
  for (const full of [false,true]) {
    const {findings} = run(files, full);
    assert.deepEqual(findings.map(({subject,path,code})=>({subject,path,code})), [{subject:path,path,code:'adapter-review'}]);
    assert.equal(findings[0].advisory,true);
  }
});

test('a reader, import, comment, serializer or unrelated write alone does not establish a YAML write',()=>{
  const folder = '__capabilities/example/server/';
  const out = run({
    [folder+'read.mjs']: "import { saveYaml } from './files.mjs'; // saveYaml(path, value)\nloadYamlForUpdate(file, valid);",
    [folder+'other.mjs']: 'const hint = "writeYaml(path, data)"; parseYaml(value); output.writeAtomic(file, bytes);',
    [folder+'dump.mjs']: 'export function writeYaml() { return yaml.dump(data); }',
    [folder+'strict.mjs']: 'store.readStrict(path); writeTextFileStrictAsync(file, text);',
    [folder+'demo.test.mjs']: 'saveYaml(file, data);',
    [folder+'fixtures/prepare.js']: 'writeYaml(file, data);',
  }, true);
  assert.deepEqual(out.findings, []);
});

test('an approved writer leaves review when it gains a declaration, index entry and preservation test',()=>{
  const source = '__capabilities/example/server/adapters/ledger.ts';
  const sibling = source.replace('.ts', '.record.yml');
  const out = run({
    [source]: 'export const save = (value: unknown) => saveYaml(path, value);',
    [sibling]: JSON.stringify({...record,id:'ledger',test:'tests/unit/ledger.test.mjs'}),
    'tests/unit/ledger.test.mjs':`import {save} from '../../${source}';
      test('keeps old fields',()=>expect(save(old)).toEqual(old));
      test('rejects malformed notes',()=>expect(()=>save(null)).toThrow());`,
    '__contracts/records.yml': JSON.stringify({version:1,records:[declaration,sibling]}),
  }, true);
  assert.deepEqual(out.discovered,out.registered);
  assert.deepEqual(out.findings,[]);
});

test('new direct writers and removed declarations fail without turning a filename into a violation', () => {
  const path = '__app_modules/home/notes/server/store/entries.mjs';
  const data = { [path]:"saveYamlToPathAtomic(file, notes);", '__contracts/records.yml':'version: 1\nrecords: []' };
  const snapshot = (values:Record<string,string>) => ({root:'.',full:false,files:new Set(Object.keys(values)),read:(p:string)=>values[p]});
  for (const full of [false,true]) {
    const inspect = (previous:Record<string,string>, file=path, source=data[path]) =>
      check({...snapshot({...data,[file]:source}),full, previous:snapshot(previous),changed:new Set([file])})[0];
    const hard = (f:{advisory?:boolean}) => !f.advisory;
    assert.ok(inspect({}).findings.some(hard));
    assert.ok(inspect({[path]:'export const value = 1;'}).findings.some(hard));
    assert.equal(inspect(data).findings.filter(hard).length,0);
    assert.ok(inspect({...data,[path.replace('.mjs','.record.yml')]:'prior'}).findings.some(hard));
    assert.equal(inspect(data, dir+'YamlReader.mjs','loadYaml(file)').findings.filter(hard).length,0);
    assert.equal(inspect({},path,'writeFile(path, bytes); yaml.dump(item)').findings.filter(hard).length,0);
  }
});

test('declared writers keep strict update reads across refactors', () => {
  const fixture = (body:string) => {
    const files:Record<string,string> = { [writer]:body, [declaration]:JSON.stringify(record), [record.test]:suite,
      '__contracts/records.yml':JSON.stringify({version:1,records:[declaration]}) };
    return {root:'.',files:new Set(Object.keys(files)),full:false,read:(key:string)=>files[key]};
  };
  const previous=fixture('function save(k){return loadYamlForUpdate(k,valid).value}');
  for(const full of [true,false]) {
    const issues=(next:string) => check({...fixture(next), previous, full, changed:new Set([writer])})[0]
      .findings.filter(f=>!f.advisory && f.code==='unsafe-read');
    for(const replacement of ['loadYaml','loadYamlFromPath','loadYamlSafe']) {
      assert.equal(issues('function save(k){return '+replacement+'(k) || {}}').length,1);
      assert.equal(issues('function save(key){return '+replacement+'(key) || {}}').length,1);
      assert.equal(issues('const load = key => '+replacement+'(key); function save(k){return load(k)}').length,1);
    }
    assert.deepEqual(issues('const read = key => loadYamlForUpdate(key,valid).value; function save(k){return read(k)}'),[]);
  }
});

test('a mere writer call paired with a constant comparison proves no preservation', () => {
  for (const check of ['expect(true).toBe(true)', 'expect(1 + 1).toEqual(2)', 'assert.ok(true)', 'assert.equal("yes", "yes")']) {
    const fake = suite.replace('expect(() => new Notes().save(null)).toThrow();', 'new Notes().read(); ' + check + ';');
    assert.ok(run({[record.test]:fake}).findings.some(item=>item.code==='preservation-case'),check);
  }
});

test('a record declaration with a near-miss suffix cannot vanish silently', () => {
  for (const suffix of ['.record.yaml','.record.YML','.records.yml']) {
    const path = dir + 'Other' + suffix;
    assert.ok(run({[path]:'id: other'}).findings.some(f => f.path===path && !f.advisory));
  }
});

test('a serialized record passed into a file writer is direct evidence even with a variable filename', () => {
  const path = dir+'notes.mjs';
  for (const code of [
    "const file = 'notes.yml'; writeFileSync(file, yaml.dump(notes))",
    "const file = 'notes.yaml'; writeFileSync(file, content)",
    "import { stringify as encode } from 'yaml'; writeFileSync(file, encode(notes))",
    "import y from 'js-yaml'; const text = y.dump(notes); writeTextFileStrict(file, text)",
    "const file = 'notes.json'; writeFileSync(file, JSON.stringify(notes))",
    "writeFileSync('notes.json', content)",
    "writeTextFileStrictAsync(file, JSON.stringify(doc));",
    "const file = 'notes.yml'; fs.promises.writeFile(root + '/' + file, content);",
    "createWriteStream(path.join(root, 'notes.jsonl'))",
    "renameSync(tmp, path.resolve(root, 'notes.yml'))",
    "createHardLinkAsync(tmp, path.resolve(root, 'notes.yml'))",
    "fs.linkSync(tmp, 'notes.json')",
    "function encode(data) { return JSON.stringify(data); } writeFileSync(file, encode(notes));",
    "const encode = doc => yaml.dump(doc); writeFileSync(file, encode(notes))",
    "let data; data = JSON.stringify(doc); writeFileSync(path, data)",
  ]) assert.ok(yamlWrite({root:'.',files:new Set([path]),read:()=>code,full:false}, path, true),code);
  for (const code of [
    'yaml.dump(notes); writeFileSync(file, bytes)',
    "const render = doc => { console.log(JSON.stringify(doc)); return doc.label; }; writeFileSync(file, render(doc))",
    "let data; writeFileSync(path, data); data = JSON.stringify(doc);",
    "let data = JSON.stringify(doc); data = bytes; writeFileSync(path, data);",
    "writeFileSync('readme.md', text); const other='notes.yml'",
    "console.log(JSON.stringify(notes)); writeFileSync(file, bytes)",
  ]) assert.equal(yamlWrite({root:'.',files:new Set([path]),read:()=>code,full:false},path,true),undefined,code);
});
