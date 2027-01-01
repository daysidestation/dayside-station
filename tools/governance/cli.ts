import { parseArgs } from 'node:util';
import { execFileSync } from 'node:child_process';
import { readFileSync } from 'node:fs';
import { changedFiles, source } from './source.ts';
import type { Context, Checker } from './types.ts';

const names=['registration','capabilities','operations','configuration','records','devices','topics'];
async function loadCheckers() {
  const checks:Record<string,Checker>=Object.create(null);
  for (const name of names) {
    try { checks[name]=(await import('./checkers/'+name+'.ts')).check; }
    catch (error) { checks[name]=()=>{ throw error; }; }
  }
  return checks;
}

// Policy declarations come from the requested snapshot. The Node process
// loads checker code from disk, so reject mismatched implementations.
function verifyCode(snapshot:Context) {
  const inputs=[
    '__backend/src/0_system/config/apiRegistry.mjs',
    '__backend/src/5_composition/access/browserEntryContract.mjs',
    '__backend/src/5_composition/access/apiContract.schema.json',
    '__backend/src/5_composition/access/contractManifest.mjs',
    'scripts/access/docs/model.mjs',
    ...[...snapshot.files].filter(path=>/^tools\/(?:governance\/(?:checkers\/)?[^/]+\.ts|scripts\/registration\/[^/]+\.mjs)$/.test(path)
      && !path.endsWith('.test.ts')),
  ];
  for (const path of inputs) {
    if (snapshot.read(path)!==readFileSync(new URL('../../'+path,import.meta.url),'utf8'))
      throw new Error('Checker and snapshot differ at '+path+'. Stage the checker or run from the candidate checkout.');
  }
}

try {
  const started=performance.now();
  const {values}=parseArgs({options:{
    full:{type:'boolean'}, json:{type:'boolean'}, staged:{type:'boolean'},
    base:{type:'string'}, ref:{type:'string'}, 'history-only':{type:'boolean'},
  }});
  const historyOnly=values['history-only']===true;
  if (values.staged && values.ref!==undefined) throw new Error('Choose --staged or --ref.');
  if (values.ref!==undefined && (!values.base || !/^[a-f0-9]{40}$/.test(values.ref)))
    throw new Error('A revision check needs --ref and --base with full Git object IDs.');
  if (historyOnly && !values.ref) throw new Error('History verification requires --ref and --base.');
  const baseId=values.base ?? execFileSync('git',['rev-parse','--verify','HEAD'],{encoding:'utf8'}).trim();
  if (!/^[a-f0-9]{40}$/.test(baseId)) throw new Error('Expected a full Git object ID for --base.');
  const { audit, format, history }=await import('./audit.ts');
  const base=source('.',false,baseId,true);
  const candidate=source('.',Boolean(values.full),values.staged?'index':values.ref,historyOnly);
  if (historyOnly) {
    const problems=history(base,candidate);
    if (problems.length) throw new Error(problems.join('\n'));
    console.log(values.json ? JSON.stringify({blocked:false,problems}) : 'Governance history verified.');
  } else {
    if (values.ref || values.staged) verifyCode(candidate);
    candidate.previous = base;
    candidate.changed = changedFiles(candidate, baseId, values.staged ? 'index' : values.ref);
    const report=audit(base,candidate,await loadCheckers());
    report.elapsedMs=Math.round(performance.now()-started);
    console.log(values.json ? JSON.stringify(report) : format(report));
    if (report.blocked) process.exitCode=1;
  }
} catch (error) {
  const message=error instanceof Error ? error.message : String(error);
  if (process.argv.includes('--json')) console.log(JSON.stringify({blocked:true,problems:[message],results:[]}));
  else console.error('Governance incomplete. '+message);
  process.exitCode=1;
}
