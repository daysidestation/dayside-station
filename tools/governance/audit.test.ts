import test from 'node:test';
import assert from 'node:assert/strict';
import { audit, format, history } from './audit.ts';
import { catalogPath } from './runner.ts';
import type { Catalog, Context } from './types.ts';

const policy = {kind:'example', id:'example.conformance', version:1, owner:'platform', reason:'Example',
  mode:'block' as const, checker:'example', registry:'registry.yml'};
const rules:Catalog = {policies:[policy],baseline:[],waivers:[]};
function snapshot(debt:string[], catalog:Catalog|undefined, extra:Record<string,string>={}):Context {
  const files:Record<string,string> = {
    'tools/scripts/registration/placeholder-debt.mjs':'export const PLACEHOLDER_DEBT = new Set('+JSON.stringify(debt)+');',
    'tools/governance/checkers/example.ts':'', 'registry.yml':'',
    ...(catalog ? {[catalogPath]:JSON.stringify(catalog)} : {}), ...extra
  };
  return {root:'.',files:new Set(Object.keys(files)),read:path=>files[path],full:false};
}
const valid = snapshot(['reader launch'],rules);
const checker = () => [{kind:'example',registered:['reader'],discovered:['reader'],findings:[]}];

test('trusted history accepts repair and rejects substitution, new exceptions or missing inputs', () => {
  assert.deepEqual(history(valid,snapshot([],rules)),[]);
  assert.match(history(valid,snapshot(['other launch'],rules)).join(),/other launch/);
  assert.match(history(snapshot([],undefined),valid).join(),/reader launch/);
  assert.throws(()=>history(valid,snapshot([],undefined)));
  assert.throws(()=>history(snapshot([],undefined,{'tools/scripts/registration/placeholder-debt.mjs':''}),valid));
  assert.match(history(valid,snapshot([],{...rules,policies:[{...policy,mode:'warn'}]})).join(),/weakened/);
});
test('report includes coverage, limits and known debt, exposes failures and can be serialized', () => {
  const good=audit(valid,valid,{example:checker});
  assert.equal(good.blocked,false);
  assert.match(format(good),/example.conformance.*1.*1/);
  assert.match(format(good),/reader launch/);
  assert.deepEqual(JSON.parse(JSON.stringify(good)).baseline,[]);
  const bad=audit(valid,valid,{example:()=>[{...checker()[0],registered:[]}]});
  assert.equal(bad.blocked,true);
  assert.match(format(bad),/registry.yml/);
  assert.match(format(bad),/Review the owner/);
});
test('omitting a checker, its file or registry cannot silently shrink coverage', () => {
  assert.equal(audit(valid,valid,{example:checker,additional:checker}).blocked,true);
  for (const path of ['tools/governance/checkers/example.ts','registry.yml']) {
    const next=snapshot([],rules);
    (next.files as Set<string>).delete(path);
    assert.equal(audit(valid,next,{example:checker}).blocked,true);
  }
});
