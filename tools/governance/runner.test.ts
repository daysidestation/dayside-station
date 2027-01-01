import { test } from 'node:test';
import assert from 'node:assert/strict';
import { evaluate, readCatalog, compareCatalogs } from './runner.ts';
import type { Catalog, Context, Outcome, Exception, Finding } from './types.ts';

const policy = { id: 'widget.conformance', kind:'widget', version:1, mode:'block' as const,
  registry:'widgets', checker:'native', owner:'ui', reason:'Provide loading feedback' };
const catalog: Catalog = { policies:[policy], baseline:[], waivers:[] };
const ctx: Context = {root:'.',files:new Set(['widgets']),read:()=>'',full:false};
const outcome = (): Outcome => ({kind:'widget', discovered:['reader'], registered:['reader'], findings:[]});
const check = (out:Outcome, rules=catalog) => evaluate(ctx, rules, {native:()=>[out]});
const defect = {subject:'reader',code:'legacy-placeholder',path:'app/manifest.yaml',message:'Missing placeholder',remedy:'Declare a placeholder'};
const exception: Exception = {policy:policy.id,version:1,subject:defect.subject,code:defect.code,path:defect.path,
  owner:'ui',approver:'maintainer',reason:'Review existing loading state',repair:'follow-up',expires:'2099-01-01'};
const bad = () => ({...outcome(),findings:[defect]});

test('catalog rejects ambiguous policy metadata and duplicate identities', () => {
  assert.deepEqual(readCatalog(JSON.stringify(catalog)),catalog);
  for (const edits of [{mode:'ignore'},{version:'1'},{checker:''},{owner:'  '},{spurious:true}])
    assert.throws(()=>readCatalog(JSON.stringify({...catalog,policies:[{...policy,...edits}]})));
  assert.throws(()=>readCatalog(JSON.stringify({...catalog,policies:[policy,policy]})));
  assert.throws(()=>readCatalog('policies: []\npolicies: []'));
  assert.throws(()=>readCatalog(JSON.stringify({...catalog,waivers:[{...exception,reason:42}]})));
});

test('registration does not define discovery coverage', () => {
  assert.equal(check(outcome()).blocked,false);
  for (const change of [{registered:[]},{discovered:[]},{registered:['reader','reader']},{discovered:['reader','reader']}]){
    const report=check({...outcome(),...change});
    assert.equal(report.blocked,true);
    assert.ok(report.results[0].findings[0].remedy);
  }
});

test('only the event checker can flag a missing cross-owner declaration as inferred', () => {
  const candidate: Finding = {...defect, code:'missing', advisory:true, inference:'cross-owner-event'};
  function run(kind:string, checker:string, finding:Finding) {
    const rule = {...policy, id:kind+'.conformance', kind, checker};
    const out = {...outcome(),kind,registered:[],findings:[finding]};
    return evaluate(ctx, {...catalog, policies:[rule]}, {[checker]:()=>[out]});
  }
  assert.equal(run('event','topics',candidate).blocked, false);
  for (const [kind, checker] of [['topic','topics'], ['widget','native'], ['event','native']]) {
    assert.equal(run(kind,checker,candidate).blocked, true);
  }
  assert.equal(run('event','topics',{...defect, code:'missing', advisory:true}).blocked, true);
  assert.equal(run('event','topics',{...candidate, subject:'another'}).blocked, true);
  assert.equal(run('event','topics',{...candidate, advisory:false}).blocked, true);
});

test('missing checkers, crashed readers, incomplete and duplicate results cannot pass', () => {
  for (const adapter of [undefined,()=>{throw Error('read failed')},()=>[],()=>[outcome(),outcome()],()=>[{...outcome(),registered:null}]]){
    const report=evaluate(ctx, catalog, adapter ? {native:adapter as any} : {});
    assert.equal(report.blocked,true);
    assert.equal(report.results[0].status,'incomplete');
  }
});

test('warn and off are distinct, and inferred findings remain advisory', () => {
  assert.equal(check(bad()).blocked,true);
  assert.equal(check({...outcome(),findings:[{...defect,advisory:true}]}).blocked,false);
  const warn = check(bad(), {...catalog,policies:[{...policy,mode:'warn'}]});
  assert.equal(warn.blocked,false);
  assert.equal(warn.results[0].status,'warn');
  assert.equal(check(bad(),{...catalog,policies:[{...policy,mode:'off'}]}).results[0].status,'off');
});

test('exceptions have an exact identity, no substitution, reuse, or silent expiry', () => {
  for (const list of ['baseline','waivers']){
    const rules={...catalog,[list]:[exception]};
    assert.equal(check(bad(),rules).blocked,false);
    assert.equal(check(outcome(),rules).blocked,true);
    assert.equal(check({...outcome(),findings:[defect,defect]},rules).blocked,true);
    assert.equal(check({...outcome(),findings:[{...defect,subject:'other'}]},rules).blocked,true);
    assert.equal(check(bad(),{...catalog,[list]:[{...exception,expires:'2000-01-01'}]}).blocked,true);
    assert.equal(check({...outcome(),registered:[]},{...catalog,[list]:[{...exception,path:'widgets',code:'missing'}]}).blocked,true);
  }
});

test('a candidate cannot approve its own debt, waive its findings or disable a policy', () => {
  assert.deepEqual(compareCatalogs(catalog,catalog),[]);
  for(const candidate of [{...catalog,baseline:[exception]}, {...catalog,waivers:[exception]},
    {...catalog,policies:[]}, {...catalog,policies:[{...policy,mode:'warn' as const}]}]){
    assert.ok(compareCatalogs(catalog,candidate).length);
  }
});

test('a partial static observation cannot recommend deleting a live registration', () => {
  const report=check({...outcome(),discovered:[],staleAdvisory:true});
  assert.equal(report.blocked,false);
  assert.match(report.results[0].findings[0].remedy,/dynamic/);
});

test('an empty mandatory inventory cannot erase a whole policy', () => {
  const result=check({...outcome(),discovered:[],registered:[]});
  assert.equal(result.blocked,true);
  assert.equal(result.results[0].status,'incomplete');
});

test('reviewed setup omissions explain missing templates only for exact configuration paths', () => {
  const omitted = { ...outcome(), discovered: [], staleAdvisory: true, reviewedAbsent: ['reader'] };
  const rules = { ...catalog, policies: [{ ...policy, kind: 'configuration', checker: 'configuration' }] };
  const explain = (reviewedAbsent: string[]) => evaluate(ctx, rules, {
    configuration: () => [{ ...omitted, kind: 'configuration', reviewedAbsent }],
  });
  const reviewed = explain(['reader']);
  assert.equal(reviewed.results[0].status, 'pass');
  assert.deepEqual(reviewed.results[0].reviewedAbsent, ['reader']);
  assert.equal(explain(['other']).blocked, true);
  assert.equal(check(omitted).blocked, true);
  assert.equal(explain([]).results[0].status, 'warn');
});
