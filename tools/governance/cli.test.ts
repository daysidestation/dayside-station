import test from 'node:test';
import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';

test('CLI refuses an unavailable baseline or incompatible snapshot flags with machine-readable errors',()=>{
  for (const args of [['--base','0'.repeat(40)],['--staged','--ref','bad'],['--unknown']]) {
    const result=spawnSync(process.execPath,['tools/governance/cli.ts','--json',...args],{encoding:'utf8'});
    assert.equal(result.status,1);
    const report=JSON.parse(result.stdout);
    assert.equal(report.blocked,true);
    assert.ok(report.problems[0].length);
  }
});

test('commit, branch update and CI cover the index, destination and exact candidate',async()=>{
  const {readFileSync}=await import('node:fs');
  const read=(name:string)=>readFileSync(name,'utf8');
  assert.match(read('tools/scripts/git-hooks/pre-commit'),/gate .*governance .*--staged/);
  assert.match(read('tools/scripts/git-hooks/pre-push'),/governance\/cli\.ts .*--ref "\$local_sha" --base "\$governance_base"/);
  const ci=read('.github/workflows/architecture.yml');
  assert.match(ci,/governance\/cli\.ts" --history-only/);
  assert.match(ci,/governance -- --full --ref/);
});
