import test from 'node:test';
import assert from 'node:assert/strict';
import { check } from './records.ts';

const dir='__capabilities/example/server/adapters/persistence/';
const writer=dir+'YamlNotes.mjs';
const declaration=dir+'YamlNotes.record.yml';
const record={version:1,id:'notes',compatibility:'Keep unrecognized fields',recovery:'Refuse unreadable data',
  migration:'No conversion',test:'tests/unit/preservation.test.mjs'};
function run(changes:Record<string,string>={}) {
  const data:Record<string,string>={
    '__contracts/records.yml':JSON.stringify({version:1,records:[declaration]}),
    [writer]:'export class YamlNotes {}',
    [declaration]:JSON.stringify(record),
    [record.test]:'', ...changes,
  };
  return check({files:new Set(Object.keys(data)),read:file=>data[file],full:false,root:'.'})[0];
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
