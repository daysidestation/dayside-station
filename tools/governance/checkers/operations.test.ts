import test from 'node:test';
import assert from 'node:assert/strict';
import { requestHttpMethods } from '../../../__backend/src/0_system/http/terminalHttpMount.mjs';
import { check } from './operations.ts';
import type { Context } from '../types.ts';

function fixture(overrides:Record<string,string> = {}, full=false): Context {
  const docs:Record<string,string>={
    '__contracts/api.manifest.yml':'version: 1\ncontracts:\n- owner: __capabilities/example\n  source: __capabilities/example/api.contract.yml',
    '__capabilities/example/api.contract.yml':'version: 1\nowner: __capabilities/example\npermissions: []\noperations: []',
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
  assert.ok(extra.findings.some(f=>f.code==='missing' && f.subject==='__backend/api.contract.yml'));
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

const path='__capabilities/example/api.contract.yml';
const operation={
  surfaceId:'http.notes', channel:'http', operation:'GET /api/v1/notes', variant:'', operationId:'notes.list',
  action:null, access:'public', reason:'Public sample list',
  publication:{visibility:'internal', reason:'Test fixture'}, stability:'experimental',
  sandbox:{support:'unavailable', reason:'Test fixture'},
  documentation:{resource:'notes', group:'Notes', title:'List notes', summary:'Read sample notes.'},
  http:{responses:{'200':{description:'Sample notes'}}},
};
const declaration=(row:object)=>JSON.stringify({
  version:1, owner:'__capabilities/example', permissions:[], operations:[row],
});

test('catch misnamed contracts and abandoned API tests at owner roots without scanning documentation examples',()=>{
  for(const file of ['__capabilities/foo/api.contract.yaml','__app_modules/media/demo/api-contract.yml',
    'frontend/api.contract.json','__backend/API.contract.yml','tools/api.contract.test.mjs','__contracts/api.manifest.yaml']) {
    const [out]=check(fixture({[file]: ''}));
    assert.ok(out.findings.some(f=>f.path===file && !f.advisory),file);
  }
  assert.deepEqual(check(fixture({'__docs/examples/api.contract.yaml':'', 'tools/fixtures/api-contract.yml':''}))[0].findings,[]);
});

test('validate the native schema and expansion in both modes, reporting the owner path',()=>{
  for(const full of [false,true]) {
    assert.deepEqual(check(fixture({[path]:declaration(operation)},full))[0].findings,[]);
    for(const broken of [
      'version: 1\nowner: __capabilities/example\noperations: []',
      declaration({...operation,channel:'unsupported'}),
      declaration({...operation,http:undefined}),
      declaration({...operation,access:'private'}),
      declaration({...operation,variant:'read'}),
      declaration({...operation,unexpected:'field'}),
    ]) {
      const [out]=check(fixture({[path]:broken},full));
      assert.ok(out.findings.some(f=>f.path===path && !f.advisory && f.code==='invalid-contract'),broken);
    }
  }
});

test('a scaffold, missing documentation choice or undeclared permission cannot pass as a reviewed operation',()=>{
  for(const full of [false,true]) {
    for(const change of [{access:'unresolved'}, {publication:undefined}, {access:'protected',action:'notes.missing'}]) {
      const [out]=check(fixture({[path]:declaration({...operation,...change})},full));
      assert.ok(out.findings.some(f=>f.subject===operation.operationId && f.path===path && !f.advisory));
    }
  }
});

test('review grouped addresses in both modes and reject duplicate identities',()=>{
  const {operation:address,operationId:id,...defaults}=operation;
  const grouped=JSON.stringify({owner:'__capabilities/example',version:1,permissions:[],operations:[],
    operationGroups:[{defaults,methods:['GET'],paths:[{path:'/api/v1/admin/notes',id:'notes'}]}]});
  assert.equal(check(fixture({[path]:grouped}))[0].findings[0].code,'audience-first');
  const [full]=check(fixture({[path]:grouped},true));
  assert.deepEqual(full.findings.map(f=>[f.subject,f.code,f.advisory]),[['notes.get','audience-first',true]]);
  const duplicate=JSON.stringify({...JSON.parse(grouped),operations:[{...operation,operationId:'notes.get'}]});
  assert.ok(check(fixture({[path]:duplicate}))[0].findings.some(f=>!f.advisory && /duplicate/i.test(f.message)));
});

test('new permission IDs must be unique and prerequisites must resolve',()=>{
  const permission={id:'notes.read', label:'Read notes', serviceId:'notes', resourceType:'app', scope:'household',
    defaultRoles:[], sensitive:true, resolver:'notes.owner', effects:['read']};
  const doc={...JSON.parse(declaration({...operation,access:'protected',action:permission.id})),permissions:[permission]};
  const findings=(changes:object)=>check(fixture({[path]:JSON.stringify({...doc,...changes})}))[0].findings;
  assert.deepEqual(findings({}),[]);
  assert.equal(findings({permissions:[permission,permission]})[0].code,'duplicate-permission');
  const [missing]=findings({operations:[{...doc.operations[0],additionalActions:['notes.publish']}]});
  assert.equal(missing.code,'unknown-action');
  assert.match(missing.message,/notes.publish/);
});

test('protect new addresses against the trusted owner, method, variant and path in both modes', () => {
  const legacy={...operation,operation:'GET /api/v1/admin/notes'};
  const previous=fixture({[path]:declaration(legacy)});
  for(const full of [true,false]) {
    const address=(row:object, base=previous) => {
      const [out]=check({...fixture({[path]:declaration(row)},full), previous:base, changed:new Set([path])});
      return out.findings.filter(f=>f.code==='audience-first');
    };
    assert.equal(address(legacy)[0]?.advisory,true);
    assert.equal(address({...legacy,operationId:'notes.read'})[0]?.advisory,false);
    assert.equal(address({...legacy,operation:'GET /api/v1/admin/books'})[0]?.advisory,false);
    assert.equal(address(legacy,fixture())[0]?.advisory,false);
    assert.equal(address(legacy,{...previous,files:new Set()})[0]?.advisory,false);
    assert.deepEqual(address(operation),[]);
  }
});

test('check grouped developer routes for every installed HTTP method, preserving only exact legacy identities',()=>{
  const {operation:address,operationId:id,...defaults}=operation;
  const grouped=(methods:readonly string[])=>JSON.stringify({
    owner:'__capabilities/example',version:1,permissions:[],operations:[],
    operationGroups:[{defaults,methods,paths:[{path:'/api/v1/dev/notes',id:'notes'}]}],
  });
  const previous=fixture({[path]:grouped(['GET'])});
  for (const full of [false,true]) {
    const [out]=check({...fixture({[path]:grouped(requestHttpMethods)},full),previous,changed:new Set([path])});
    const issues=out.findings.filter(f=>f.code==='audience-first');
    assert.equal(issues.length,requestHttpMethods.length);
    assert.deepEqual(issues.filter(f=>f.advisory).map(f=>f.subject),['notes.get']);
    assert.ok(issues.some(f=>f.subject==='notes.m-search' && !f.advisory));
  }
});

test('detect audience segments across HTTP method tokens, mount boundaries, case and optional children',()=>{
  for(const address of [
    'M-SEARCH /api/v1/admin/notes', '* /api/v1/admin/{*splat}', 'GET /api/v1/dev',
    'GET /API/V2/Admin', 'POST //api/v1/dev/notes', 'HEAD /api//v1//ADMIN/notes',
    'GET /api/v1/admin{/:id}', 'GET /api/v1/dev{/*splat}',
  ]) {
    const [out]=check({...fixture({[path]:declaration({...operation,operation:address})}),previous:fixture()});
    assert.deepEqual(out.findings.map(f=>[f.code,f.advisory]),[['audience-first',false]],address);
  }
  for(const address of [
    'GET /api/v1/device', 'GET /api/v1/administrator', 'GET /api/v1/dev-tools',
    'GET /api/v1/notes/dev', 'GET /api/v1/notes/admin',
  ]) {
    const [out]=check({...fixture({[path]:declaration({...operation,operation:address})}),previous:fixture()});
    assert.deepEqual(out.findings,[],address);
  }
});
