import assert from 'node:assert/strict';
import test from 'node:test';
import { check } from './configuration.ts';
import { evaluate } from '../runner.ts';
import type { Outcome, Policy } from '../types.ts';

const evidence = '__app_modules/personal/extra/server/composition.mjs';
const reason = 'The reader uses an empty target list when this setting is absent.';
const decision = (subject='extra/config', why=reason, source=evidence) =>
  JSON.stringify({[subject]:{reason:why, evidence:source}}).slice(1,-1);
function run(entries="sample:'sample/config'",access="'sample/config':'none'",template='sample/config',absent='') {
  const data:Record<string,string>={
    'shared/contracts/householdConfig.mjs':`export const HOUSEHOLD_APP_CONFIGS = Object.freeze({${entries}});
      export const HOUSEHOLD_APP_CONFIG_ADMIN_ACCESS = Object.freeze({${access}});
      export const HOUSEHOLD_APP_CONFIG_NO_TEMPLATE = Object.freeze({${absent}});`,
    [evidence]: "const targets = configService.getHouseholdAppConfig(id, 'extra')?.targets ?? [];",
    '__backend/src/other.mjs': "configService.getHouseholdAppConfig(id, 'other')",
    ['__config/templates/household/'+template+'.example.yml']:'enabled: true',
  };
  return check({root:'.',files:new Set(Object.keys(data)),read:path=>data[path],full:false})[0];
}
test('a separate decision is required before a config can enter the editor',()=>{
  assert.deepEqual(run().findings,[]);
  for(const invalid of ['',"'sample/config':'yes'","'other':'write'"])
    assert.ok(run(undefined,invalid).findings.some(issue=>issue.code==='editor'));
});
test('example discovery stays independent of the registry',()=>{
  const out=run(undefined,undefined,'extra/config');
  assert.ok(out.discovered.includes('extra/config'));
  assert.ok(!out.registered.includes('extra/config'));
  assert.equal(out.staleAdvisory,true);
});
test('ambiguous and unsafe paths fail even when both declarations agree',()=>{
  for(const path of ['auth/key','../other','/bad','app/secret.yml','app//bad'])
    assert.ok(run(`app:'${path}'`,`'${path}':'write'`).findings.some(issue=>issue.code==='path'));
  assert.throws(()=>run("a:'app/one',a:'app/other'"));
});

function report(outcome: Outcome) {
  const policy: Policy = {kind:'configuration', id:'configuration.conformance', version:1,
    owner:'Configuration', reason:'Check household settings.', mode:'block',
    registry:'shared/contracts/householdConfig.mjs', checker:'configuration'};
  return evaluate({root:'.',files:new Set(),read:()=>'',full:false},
    {policies:[policy],baseline:[],waivers:[]}, {configuration:()=>[outcome]});
}

function withExtra(absent:string, access="'sample/config':'none','extra/config':'none'") {
  return run("sample:'sample/config',extra:'extra/config'", access, 'sample/config', absent);
}

test('an omission needs its own path and evidence, never confers access or counts as a template', () => {
  const result = report(withExtra(decision()));
  assert.equal(result.blocked, false);
  const [config] = result.results;
  assert.deepEqual([config.discovered,config.registered], [1,2]);
  assert.deepEqual(config.reviewedAbsent, ['extra/config']);
  assert.deepEqual(config.findings, []);
  assert.equal(report(withExtra(decision(), "'sample/config':'none'")).blocked, true);
});

test('unexplained omissions fail with an actionable setup finding', () => {
  const out = run("sample:'sample/config',extra:'extra/config'",
    "'sample/config':'none','extra/config':'read'");
  const result = report(out);
  assert.equal(result.blocked, true);
  assert.equal(result.results[0].findings.length, 1);
  const finding = result.results[0].findings.find(f => f.code === 'setup');
  assert.ok(finding);
  assert.equal(finding.subject, 'extra/config');
  assert.equal(finding.disposition, 'new');
  assert.match(finding.remedy, /extra\/config\.example\.yml/);
});

test('only an absent registered path and a usable evidence reference can be reviewed', () => {
  for (const entry of [
    decision('extra/typo'), decision('extra/config.yml'), decision('extra/*'),
    decision(undefined,''), decision(undefined,'   '), decision(undefined,'TODO'),
    decision(undefined,undefined,'__backend/src/removed.mjs'),
    decision(undefined,undefined,'__backend/src/other.mjs'),
    decision(undefined,undefined,'shared/contracts/householdConfig.mjs'),
    "'extra/config': { reason: 'Unused' }", "'extra/config': 'none'",
    "'extra/config': { reason: 'No setup', evidence: '"+evidence+"', access: 'write' }",
  ]) {
    const result = report(withExtra(entry));
    assert.equal(result.blocked, true, entry);
    assert.deepEqual(result.results[0].reviewedAbsent, [], entry);
  }
  assert.throws(() => withExtra(decision()+','+decision()), /Duplicate/);
  assert.equal(report(run(undefined,undefined,undefined,decision())).blocked, true);
  assert.equal(report(run("extra:'extra/config'", "'extra/config':'none'", 'extra/config', decision())).blocked, true);
});

test('a template typo reports both the unregistered path and the missing setup decision', () => {
  const out = run(undefined, undefined, 'sample/confg');
  const result = report(out);
  assert.equal(result.blocked, true);
  assert.ok(result.results[0].findings.some(f => f.subject === 'sample/confg' && f.code === 'missing'));
  assert.ok(result.results[0].findings.some(f => f.subject === 'sample/config' && f.code === 'setup'));
});

test('setup only loads .example.yml, even when the runtime also accepts .yaml', () => {
  const out = check({root:'.',full:false,
    files:new Set(['__config/templates/household/sample/config.example.yaml']),
    read:()=>`export const HOUSEHOLD_APP_CONFIGS = Object.freeze({sample:'sample/config'});
      export const HOUSEHOLD_APP_CONFIG_ADMIN_ACCESS = Object.freeze({'sample/config':'none'});
      export const HOUSEHOLD_APP_CONFIG_NO_TEMPLATE = Object.freeze({});`})[0];
  assert.deepEqual(out.discovered, []);
  assert.ok(out.findings.some(f => f.code === 'template-extension' && !f.advisory));
  assert.equal(report(out).blocked, true);
});
