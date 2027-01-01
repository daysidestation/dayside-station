import assert from 'node:assert/strict';
import test from 'node:test';
import { check } from './configuration.ts';

function run(entries="sample:'sample/config'",access="'sample/config':'none'",template='sample/config') {
  const data:Record<string,string>={
    'shared/contracts/householdConfig.mjs':`export const HOUSEHOLD_APP_CONFIGS = Object.freeze({${entries}});
      export const HOUSEHOLD_APP_CONFIG_ADMIN_ACCESS = Object.freeze({${access}});`,
    ['__config/templates/household/'+template+'.example.yml']:'enabled: true',
  };
  return check({root:'.',files:new Set(Object.keys(data)),read:path=>data[path],full:false})[0];
}
test('a separate decision is required before a config can enter the editor',()=>{
  assert.deepEqual(run().findings,[]);
  for(const invalid of ['',"'sample/config':'yes'","'other':'write'"])
    assert.ok(run(undefined,invalid).findings.some(issue=>issue.code==='editor'));
});
test('a template can expose an unregistered path and optional files can lack examples',()=>{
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
