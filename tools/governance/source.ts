import { execFileSync } from 'node:child_process';
import { readFileSync, realpathSync } from 'node:fs';
import { join, posix } from 'node:path';
import type { Context } from './types.ts';

const maxBuffer = 128*1024*1024;
const hash = /^[0-9a-f]{40}$/;
const ownerEntry = /\/(?:browser|server|portable|src|src\/composition)\/[^/]+\.[cm]?[jt]sx?$|^__capabilities\/[^/]+\/browser\/.+\.[cm]?[jt]sx?$/;
const quick = /(?:\/(?:manifest\.yaml|capability\.yml|api\.contract\.yml)|\/device-profiles\/[^/]+\/[^/]+\.ya?ml|^__contracts\/.*|^tools\/scripts\/(?:registration\/.*|owner-entry-policy\.mjs)|^shared\/registration\/generated\/.*|^frontend\/src\/composition\/generated\/.*)$/;

const supporting = /^(?:__docs\/reference\/core\/business-events\.md|tools\/device\/|__config\/templates\/household\/|__backend\/src\/(?:3_applications\/auth|5_composition\/generated)\/|shared\/contracts\/|tests\/unit\/registration\/baseline.json)|\/(?:browser|eventbus)\/.+\.[cm]?[jt]sx?$/;

export function changedFiles(ctx: Context, base: string, ref?: string): ReadonlySet<string> {
  if (!hash.test(base) || (ref !== undefined && ref !== 'index' && !hash.test(ref)))
    throw new Error('Only full Git object IDs can select the changes.');
  const git = (...args: string[]) => execFileSync('git', args, {cwd: ctx.root, maxBuffer, encoding:'utf8'}).split('\0').filter(Boolean);
  const target = ref === 'index' ? ['--cached', base] : ref ? [base, ref] : [base];
  const changed = new Set(git('diff','--no-ext-diff','--no-renames','--name-only','-z',...target,'--'));
  if (!ref) for (const name of git('ls-files','--others','--exclude-standard','-z')) changed.add(name);
  return changed;
}

export function source(location:string, full:boolean, ref?:string, historyOnly=false):Context {
  const root=realpathSync(location);
  function list(...args:string[]) {
    return execFileSync('git',args,{cwd:root,maxBuffer,encoding:'utf8'}).split('\0').filter(Boolean);
  }
  if (!ref) {
    const files=new Set(list('ls-files','--cached','--others','--exclude-standard','-z'));
    for (const deleted of list('ls-files','--deleted','-z')) files.delete(deleted);
    const read=(path:string)=>{
      const filename=join(root,path);
      if (!files.has(path) || realpathSync(filename)!==filename) throw new Error('Not a regular project path: '+path);
      return readFileSync(filename,'utf8');
    };
    return {root,files,full,read};
  }
  if (ref!=='index' && !hash.test(ref)) throw new Error('Use a full Git object ID for a revision.');
  // Read immutable blob IDs even if a concurrent edit changes the index after enumeration.
  const records=ref==='index' ? list('ls-files','--stage','-z') : list('ls-tree','-rz',ref);
  const objects=new Map<string,string>();
  for (const row of records) {
    const tab=row.indexOf('\t');
    const [mode,object,stage]=row.slice(0,tab).split(' ');
    const path=row.slice(tab+1);
    if (ref==='index' && stage!=='0') throw new Error('Unmerged file: '+path);
    objects.set(path,mode.startsWith('100') ? (ref==='index'?object:stage) : '');
  }
  const files=new Set(objects.keys());
  const cache=new Map<string,string>();
  function load(paths:string[]) {
    const ids=paths.map(path=>objects.get(path));
    if (ids.some(id=>!id || !hash.test(id))) throw new Error('Expected regular Git source files.');
    const buf=execFileSync('git',['cat-file','--batch'],{cwd:root,maxBuffer,input:ids.join('\n')+'\n'});
    let start=0;
    for (const path of paths) {
      const end=buf.indexOf(10,start);
      const [oid,type,length]=buf.toString('ascii',start,end).split(' ');
      const size=Number(length);
      if (end<0 || type!=='blob' || oid!==objects.get(path) || !Number.isSafeInteger(size) || end+size>=buf.length)
        throw new Error('Incomplete Git snapshot at '+path);
      cache.set(path,buf.toString('utf8',end+1,end+1+size));
      start=end+size+2;
    }
  }
  // Include transitive facade targets and checker inputs in the batch. Reading
  // those one by one would launch a Git process for each referenced module.
  const batch=historyOnly ? [] : [...files].filter(path=>objects.get(path) && !/\.(test|spec|stories)\.[cm]?[jt]sx?$/.test(path)
    && (quick.test(path) || ownerEntry.test(path) || supporting.test(path) ||
    /^(?:tools\/governance\/(?:checkers\/)?[^/]+\.ts|frontend\/src\/assets\/app-icons\/[^/]+\.svg)$/.test(path) ||
    /\.record\.yml$/.test(path) ||
    /\/[^/]*EventBus[^/]*\.[cm]?[jt]sx?$/.test(path) ||
    /^(?:frontend\/src|__capabilities\/[^/]+\/(?:server|portable))\/.+\.[cm]?[jt]sx?$/.test(path) ||
    (full && /\/esp32\/.+\.(?:h|cpp|ino)$/.test(path)) ||
    (full && /^(?:__app_modules|__capabilities|__backend\/src)\/.+\.[cm]?[jt]sx?$/.test(path))));
  function preload(paths:Iterable<string>) {
    const pending=[...new Set(paths)].filter(path=>objects.get(path) && !cache.has(path));
    for (let n=0;n<pending.length;n+=512) load(pending.slice(n,n+512));
  }
  preload(batch);
  if (!historyOnly) {
    // Hints only. The checkers still parse the original declarations and
    // read() fetches every missed path from the same immutable object map.
    const related=['package.json','frontend/package.json','__backend/package.json'];
    const suites=new Set<string>();
    for (const [path,text] of cache) {
      if (path.endsWith('.record.yml')) {
        const test=/^test:[ \t]*['"]?([\w./-]+\.test\.[cm]?[jt]sx?)\b/m.exec(text)?.[1];
        if (test) suites.add(test);
      } else if (path==='tools/scripts/owner-entry-policy.mjs' || path==='shared/contracts/householdConfig.mjs') {
        for (const [,target] of text.matchAll(/['"]((?:__\w+|frontend)\/[\w./-]+\.[cm]?[jt]sx?)['"]/g)) related.push(target);
      }
    }
    preload([...related,...suites]);
    // Record proofs inspect the test's direct imports for writer re-exports.
    const imports:string[]=[];
    for (const suite of suites) {
      const text=cache.get(suite) ?? '';
      for (const [,target] of text.matchAll(/\bfrom\s*['"](\.\.?\/[\w./-]+\.[cm]?[jt]sx?)['"]/g))
        imports.push(posix.join(posix.dirname(suite),target));
    }
    preload(imports);
  }
  const read=(path:string)=>{
    if (!cache.has(path)) load([path]);
    return cache.get(path)!;
  };
  return {root,files,full,read};
}
