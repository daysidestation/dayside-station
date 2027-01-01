import test from 'node:test';
import assert from 'node:assert/strict';
import { check } from './operations.ts';
import type { Context } from '../types.ts';

function fixture(overrides:Record<string,string> = {}, full=false): Context {
  const docs:Record<string,string>={
    '__contracts/api.manifest.yml':'version: 1\ncontracts:\n- owner: __capabilities/example\n  source: __capabilities/example/api.contract.yml',
    '__capabilities/example/api.contract.yml':'version: 1\nowner: __capabilities/example\noperations: []',
    ...overrides,
  };
  return {root:'.',files:new Set(Object.keys(docs)),read:path=>docs[path],full};
}
test('find contract owners independent of the API index',()=>{
  const [ok]=check(fixture());
  assert.deepEqual(ok.discovered,ok.registered);
  assert.equal(ok.findings.length,0);
  const [extra]=check(fixture({'__backend/api.contract.yml':'owner: __backend'}));
  assert.ok(extra.discovered.includes('__backend/api.contract.yml'));
  assert.ok(!extra.registered.includes('__backend/api.contract.yml'));
});
test('reject a mismatched owner in the native contract',()=>{
  const [bad]=check(fixture({'__capabilities/example/api.contract.yml':'owner: tools'}));
  assert.match(bad.findings[0].message,/owner/i);
});
test('a duplicate owner in the native index is invalid',()=>{
  assert.throws(()=>check(fixture({'__contracts/api.manifest.yml':'version: 1\ncontracts:\n- &entry {owner: tools,source: tools/api.contract.yml}\n- *entry'})),/Duplicate/);
});

test('unreadable YAML identifies the broken owner file',()=>{
  const path='__capabilities/example/api.contract.yml';
  const [bad]=check(fixture({[path]:'owner: ['}));
  assert.equal(bad.findings[0].path,path);
});

test('owner subjects precede audiences without mistaking a browser route for an HTTP address',async()=>{
  const {reviewAddress}=await import('./operations.ts');
  const row={id:'notes.list', owner:'__capabilities/example', channel:'http', operation:'GET /api/v1/admin/notes'};
  const issue=reviewAddress(row);
  assert.equal(issue?.advisory,true);
  assert.equal(issue?.path,'__capabilities/example/api.contract.yml');
  assert.match(issue?.remedy ?? '',/permission/);
  assert.equal(reviewAddress({...row,operation:'GET /api/v1/notes/admin'}),undefined);
  assert.equal(reviewAddress({...row,channel:'browser'}),undefined);
});
