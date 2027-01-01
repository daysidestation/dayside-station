import test from 'node:test';
import assert from 'node:assert/strict';
import { audit, format, history } from './audit.ts';
import { catalogPath } from './runner.ts';
import type { Catalog, Context } from './types.ts';

const policy = {kind:'example', id:'example.conformance', version:1, owner:'platform', reason:'Example',
  mode:'block' as const, checker:'example', registry:'registry.yml'};
const rules:Catalog = {policies:[policy],baseline:[],waivers:[]};
function snapshot(catalog:Catalog|undefined, extra:Record<string,string>={}):Context {
  const files:Record<string,string> = {
    'tools/governance/checkers/example.ts':'', 'registry.yml':'',
    ...(catalog ? {[catalogPath]:JSON.stringify(catalog)} : {}), ...extra
  };
  return {root:'.',files:new Set(Object.keys(files)),read:path=>files[path],full:false};
}
const valid = snapshot(rules);
const checker = () => [{kind:'example',registered:['reader'],discovered:['reader'],findings:[]}];

test('trusted history rejects weakened policies or missing inputs', () => {
  assert.deepEqual(history(valid,snapshot(rules)),[]);
  assert.throws(()=>history(valid,snapshot(undefined)));
  assert.match(history(valid,snapshot({...rules,policies:[{...policy,mode:'warn'}]})).join(),/weakened/);
});
test('report includes coverage and limits, exposes failures and can be serialized', () => {
  const good=audit(valid,valid,{example:checker});
  assert.equal(good.blocked,false);
  assert.match(format(good),/example.conformance.*1.*1/);
  assert.equal(good.results[0].guide, '__docs/reference/core/governance.md#example');
  assert.ok(format(good).includes(good.results[0].guide));
  assert.deepEqual(JSON.parse(JSON.stringify(good)).baseline,[]);
  const bad=audit(valid,valid,{example:()=>[{...checker()[0],registered:[]}]});
  assert.equal(bad.blocked,true);
  assert.match(format(bad),/registry.yml/);
  assert.match(format(bad),/Review the owner/);
});
test('omitting a checker, its file or registry cannot silently shrink coverage', () => {
  assert.equal(audit(valid,valid,{example:checker,additional:checker}).blocked,true);
  for (const path of ['tools/governance/checkers/example.ts','registry.yml']) {
    const next=snapshot(rules);
    (next.files as Set<string>).delete(path);
    assert.equal(audit(valid,next,{example:checker}).blocked,true);
  }
});

test('a blocking policy distinguishes advisory reviews from violations in both reports', () => {
  const finding = {subject:'reader',path:'reader.yml',code:'candidate',message:'Review',remedy:'Inspect'};
  const inspect = (advisory:boolean) => audit(valid,valid,{
    example:()=>[{...checker()[0],findings:[{...finding,advisory}]}],
  });
  const warn = inspect(true);
  assert.equal(warn.blocked, false);
  assert.deepEqual(warn.results[0].counts, {violations:0, advisories:1});
  assert.match(format(warn), /0 violations, 1 advisory/);
  const block = inspect(false);
  assert.equal(block.blocked, true);
  assert.deepEqual(block.results[0].counts, {violations:1, advisories:0});
  assert.match(format(block), /1 violation, 0 advisories/);
});
