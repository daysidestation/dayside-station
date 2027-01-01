import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { load } from 'js-yaml';

type Required = {if?:unknown; 'continue-on-error'?:unknown};
type Step = Required & {run?:string; uses?:string; with?:Record<string,unknown>};
type Jobs = Record<string,Required & {needs?:unknown;steps:Step[]}>;
const {jobs}=load(readFileSync('.github/workflows/architecture.yml','utf8')) as {jobs:Jobs};
const id='governance-examples';
const command='npm run governance:examples';

function verify(jobs:Jobs) {
  const job=jobs[id];
  assert.ok(job,'Missing independent governance examples job');
  assert.equal(job.needs,undefined,'Examples must run independently of the optional IAM job');
  for (const item of [job,...job.steps]) {
    assert.equal(item.if,undefined,'Examples and their dependencies must always run');
    assert.equal(item['continue-on-error'] ?? false,false,'Example failures must fail Architecture');
  }
  const runs=Object.values(jobs).flatMap(job=>job.steps).filter(step=>step.run?.includes(command));
  assert.equal(runs.length,1,'Run the examples once across Architecture');
  const examples=job.steps.findIndex(step=>step.run?.trim()===command);
  assert.ok(examples>=0,'Run the examples directly so failures propagate');
  const setup=job.steps.slice(0,examples);
  const checkout=setup.findIndex(step=>step.uses?.startsWith('actions/checkout@'));
  const node=setup.findIndex(step=>step.uses?.startsWith('actions/setup-node@') && step.with?.['node-version-file']==='.nvmrc');
  assert.ok(checkout>=0 && node>checkout,'Check out the sources before selecting the project Node version');
  const commands=setup.slice(node+1).flatMap(step=>step.run?.trim().split('\n').map(line=>line.trim()) ?? []);
  const native=commands.findIndex(line=>line.includes('apt-get install') && line.includes('libcairo2-dev') && line.includes('libpango1.0-dev'));
  const links=commands.indexOf('node tools/scripts/setup-owner-dependencies.mjs --check');
  for (const prefix of ['', '__backend', 'frontend']) {
    const install=commands.findIndex(line=>/^npm ci\b/.test(line) && !line.includes('--ignore-scripts') &&
      (line.match(/--prefix[ =](\S+)/)?.[1] ?? '')===prefix);
    assert.ok(native>=0 && native<install && install<links,
      'Install native build dependencies, then '+(prefix || 'root')+' packages with scripts, then check owner links');
  }
}

test('Architecture runs contributor examples once on an independently prepared checkout',()=>verify(jobs));

test('a removed, conditional, dependent, duplicate or nonblocking example run cannot pass',()=>{
  const missing={...jobs};
  delete missing[id];
  assert.throws(()=>verify(missing),/Missing/);
  for (const change of [{if:false},{needs:'api-contracts'},{'continue-on-error':true}])
    assert.throws(()=>verify({...jobs,[id]:{...jobs[id],...change}}));
  assert.throws(()=>verify({...jobs,duplicate:{steps:[{run:command}]}}),/once/);
  for (const change of [{if:false},{'continue-on-error':true},{run:command+' || true'}]) {
    const copy=structuredClone(jobs);
    Object.assign(copy[id].steps.find(step=>step.run===command)!,change);
    assert.throws(()=>verify(copy));
  }
});

test('examples cannot precede dependency installation or use the scriptless static install',()=>{
  const copy=structuredClone(jobs);
  const steps=copy[id].steps;
  const [run]=steps.splice(steps.findIndex(step=>step.run===command),1);
  steps.unshift(run);
  assert.throws(()=>verify(copy),/Check out/);
  for (const install of ['npm ci --prefix frontend','npm ci --prefix __backend','npm ci --legacy-peer-deps']) {
    const changed=structuredClone(jobs);
    const step=changed[id].steps.find(step=>step.run?.includes(install))!;
    step.run=step.run!.replace(install,install+' --ignore-scripts');
    assert.throws(()=>verify(changed),/packages with scripts/);
  }
});
