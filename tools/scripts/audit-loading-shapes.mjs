// Static evidence, never a claim of visual correctness. No application code executes.
import { execFileSync } from 'node:child_process';
import { readFileSync, writeFileSync } from 'node:fs';
import { dirname, join, basename } from 'node:path';
import { parse } from '@babel/parser';
import { VISITOR_KEYS } from '@babel/types';
import { discover } from './registration/read.mjs';
import { needsPlaceholder, shellTarget } from './registration/resolve.mjs';

const files = execFileSync('git', ['ls-files','-co','--exclude-standard','-z','--',
  'frontend/src','__capabilities','__app_modules','shared'], {maxBuffer: 32e6})
  .toString().split('\0').filter(f => /\.[cm]?[jt]sx?$/.test(f)).sort();
const modules = new Map(), skipped = [], entries = [], excluded = [];
import { declarations, census, reviewKeys } from './loading-declarations.mjs';
const functions = [], scans = [];
const line = n => n.loc.start.line;
const label = n => n?.name ?? n?.property?.name ?? n?.id?.name;
const children = n => (VISITOR_KEYS[n.type] ?? []).flatMap(k => n[k] ?? []).filter(Boolean);
const wait = /\b(?:isLoading|isPending|loading|pending|fetching|isFetching|hasResult|isReady|booting|hydrating)\b/i;
const action = /^(?:on[A-Z]|handle[A-Z]|save|submit|remove|delete|upload|mutate|startPlayback)/;
const generic = /^(?:LoadingState|Spinner|Loader|Loading|LoadingOverlay|ProgressSpinner|CircularProgress)$/;

function scan(file, source) {
  const ast = parse(source, { sourceType:'unambiguous', plugins:['jsx','typescript','decorators-legacy'] });
  scans.push(declarations(ast.program,file,source));
  const mod = { imports:new Map(), exports:new Map(), defs:new Map() };
  modules.set(file,mod);
  const text = n => source.slice(n.start,n.end);
  function visit(n, owner, hint, parent, control = false, callback = false) {
    if (n.type === 'ImportDeclaration' || n.type === 'ExportNamedDeclaration') {
      for (const s of n.specifiers) {
        const name = s.local?.name ?? s.exported.name;
        const local = s.exported && n.source ? s.exported.name : name;
        if (n.source) mod.imports.set(local,[n.source.value,s.imported?.name ?? (s.exported ? name : 'default')]);
        if (s.exported) mod.exports.set(s.exported.name,local);
      }
    }
    if (n.type === 'ExportDefaultDeclaration') {
      const name = label(n.declaration) ?? (basename(file).split('.')[0] === 'index' ? basename(dirname(file)) : basename(file).split('.')[0]);
      mod.exports.set('default',name);
      return visit(n.declaration,owner,name,n);
    }
    if (n.type === 'VariableDeclarator' && n.init) return visit(n.init,owner,label(n.id),n,control,callback);
    if (n.type === 'JSXAttribute' && action.test(label(n.name))) return;
    if (n.type === 'ClassDeclaration' && n.superClass) {
      const render = n.body.body.find(x => x.key?.name === 'render');
      if (render) return visit(render,owner,label(n) ?? hint,n);
    }
    if (/^(FunctionDeclaration|FunctionExpression|ArrowFunctionExpression|ClassMethod)$/.test(n.type)) {
      const name = label(n) ?? hint;
      if (name && action.test(name)) return;
      callback = Boolean(owner);
      if (name && (!owner || /^[A-Z]|^use[A-Z]/.test(name))) {
        const scope = owner && [owner.scope, owner.name].filter(Boolean).join('.');
        owner = {file,name,scope,line:line(n),jsx:false,reads:[],calls:[],tags:[],regions:[],guards:[],timers:[]};
        callback = false;
        functions.push(owner);
        mod.defs.set(name,owner);
      }
    }
    if (n.type === 'CallExpression' && ['memo','forwardRef','observer'].includes(label(n.callee)) && n.arguments[0])
      return visit(n.arguments[0],owner,hint,n);
    if (n.type === 'JSXElement' && /(?:[Bb]utton|ActionIcon|IconButton)$/.test(text(n.openingElement.name))) control = true;
    if (owner) {
      if (['JSXText','StringLiteral'].includes(n.type) && /^loading(…|\.\.\.)$/i.test(n.value.trim()) && parent.type !== 'JSXAttribute') {
        if (control) excluded.push({file,line:line(n),reason:'button progress'});
        else owner.regions.push({line:line(n),tag:'loading text',generic:true,timing:'review'});
      }
      if (n.type === 'CallExpression' || n.type === 'OptionalCallExpression') {
        const name = label(n.callee);
        const call = text(n.callee);
        if (name === 'createElement') owner.jsx = true;
        if (name === 'useLoadingRegion') owner.timers.push(line(n));
        if (/^(fetch|DaysideAPI|DaylightAPI|use(ApiResource|ScreenData|Query|SWR|InfiniteQuery|SuspenseQuery)|axios)$/.test(name)
          || /(?:api|client|axios|resource)\.(?:get|read|list|load|fetch|query|people|begin|bootstrap)\w*$/i.test(call)) {
          if (!n.arguments.some(a => /^(POST|PATCH|DELETE|PUT)$/.test(a.value)) || /join-active/.test(text(n)))
            owner.reads.push(name+'@'+line(n));
        } else if (name && !n.callee.object) owner.calls.push(name);
      }
      if (n.type === 'JSXFragment') owner.jsx = true;
      if (n.type === 'JSXOpeningElement') {
        owner.jsx = true;
        const tag = text(n.name);
        const props = new Map(n.attributes.map(a => [a.name?.name,a.value]));
        if (/^[A-Z]/.test(tag)) owner.tags.push(tag);
        if (control && generic.test(tag)) {
          excluded.push({file,line:line(n),reason:'button progress'});
          return;
        }
        const slot = /^(DataSlot|LoadingState|ReadSlot|PlanReadSlot|SchoolRead|PanelFrame)$/.test(tag);
        // Form inputs use placeholder for hints, including translated strings.
        const raw = props.get('placeholder');
        const placeholder = raw?.type === 'JSXExpressionContainer' &&
          (slot || /(?:Shape|Skeleton)\b/.test(text(raw))) ? raw : undefined;
        const shape = /(?:Shape|Skeleton|SkeletonText|SkeletonRows|SkeletonGrid|SkeletonList|SkeletonStage|SkeletonPoster)$/.test(tag);
        const literal = key => props.get(key)?.type === 'StringLiteral' ? props.get(key).value : undefined;
        if (slot || shape || generic.test(tag) || tag === 'Suspense' || placeholder && /^[A-Z]/.test(tag)) {
          owner.regions.push({line:line(n),tag,componentId:literal('componentId'),regionId:literal('regionId'),
            waitType:literal('waitType'), outcome:literal('outcome'), shape:shape || Boolean(placeholder && !/^{(?:null|undefined)}$/.test(text(placeholder))),
            placeholder:placeholder ? text(placeholder).slice(0,100) : undefined,
            generic:generic.test(tag) && !placeholder || (tag === 'DataSlot' && !placeholder && literal('outcome') !== 'empty' && !n.attributes.some(a => a.type === 'JSXSpreadAttribute')),
            timing:['DataSlot','LoadingState'].includes(tag) ? (props.has('timing') ? 'owner' : props.has('componentId') ? 'slot' : 'shared') : 'review'});
        }
      }
      const test = n.test ?? (n.type === 'LogicalExpression' && n.operator === '&&' ? n.left : null);
      if (test && /^(IfStatement|ConditionalExpression|LogicalExpression)$/.test(n.type)) {
        const condition = text(test);
        const branch = n.consequent ?? n.right;
        const blank = !callback && !/^!(?:pending|loading|isLoading)\b/.test(condition) && /^(?:\{\s*)?(?:return\s+)?null\b/.test(text(branch)) && (parent?.type === 'ReturnStatement' || n.type === 'IfStatement' || parent?.type === 'JSXExpressionContainer');
        if (wait.test(condition) || blank && /^!\w+$/.test(condition))
          owner.guards.push({line:line(n),blank,loading:wait.test(condition)});
      }
    }
    for (const child of children(n)) visit(child,owner,undefined,n,control,callback);
  }
  visit(ast.program);
}

for (const file of files) {
  if (/\.(?:test|spec|stories|fixture|d)\.|\/(?:tests?|__tests__|__mocks__|fixtures|prototypes|vendor|generated|dist|node_modules)\//.test(file)
    || !/^(frontend\/src|shared)\/|\/browser\/|\.[jt]sx$/.test(file)) { skipped.push(file); continue; }
  try { scan(file,readFileSync(file,'utf8')); }
  catch (e) { throw new Error(file+': '+e.message); }
}
function resolve(file,name,depth=0) {
  const m = modules.get(file);
  if (!m || depth>10) return;
  name = m.exports.get(name) ?? name;
  if (m.defs.has(name)) return m.defs.get(name);
  const ref = m.imports.get(name);
  if (!ref) return;
  const path = ref[0].startsWith('.') ? join(dirname(file),ref[0]) : ref[0].replace(/^(@|#frontend)\//,'frontend/src/');
  const target = ['', '.jsx','.js','.mjs','.tsx','.ts','/index.js','/index.jsx','/index.mjs'].map(s => path+s).find(f => modules.has(f));
  return resolve(target,ref[1],depth+1);
}
for (const {path,manifest} of discover(process.cwd())) for (const app of manifest.experiences)
  for (const role of ['launch','widget']) {
    const part = app[role];
    if (!part) continue;
    const target = shellTarget(path,part.entry.file,role+'.entry') ?? join(dirname(path),part.entry.file);
    const fn = resolve(target,part.entry.exported);
    const shapeFile = part.placeholder && (shellTarget(path,part.placeholder.file,role+'.placeholder') ??
      join(dirname(path),part.placeholder.file));
    const definition = shapeFile && resolve(shapeFile,part.placeholder.exported);
    const entry = { id:app.id, key:part.key, appContainer:part.appContainer, waitsFor:part.waitsFor, shapeDefinition:definition?.name, nestedShapes:definition ? childShapes(definition) : [], role, data:part.data, required:needsPlaceholder(part), shape:part.placeholder?.exported,
      target, component:fn?.name };
    entries.push(entry);
    if (fn) (fn.entries ??= []).push(entry);
  }

function trace(fn,seen=new Set(),depth=0) {
  if (!fn || depth>6 || seen.has(fn)) return [];
  seen.add(fn);
  return [...fn.reads, ...new Set(fn.calls)].flatMap(name => {
    if (name.includes('@')) return [name];
    return trace(resolve(fn.file,name),seen,depth+1).map(r => name+' > '+r);
  });
}
function childShapes(fn,seen=new Set(),depth=0) {
  if (!fn || depth>7 || seen.has(fn)) return [];
  seen.add(fn);
  return [...fn.regions.filter(r=>r.shape).map(r=>r.placeholder ?? r.tag),
    ...[...new Set(fn.tags)].flatMap(name => childShapes(resolve(fn.file,name),seen,depth+1))];
}
const components = [];
for (const fn of functions) {
  if (!fn.entries && (!fn.jsx || !/^[A-Z]/.test(fn.name))) continue;
  const {file,name,line,regions,guards,timers} = fn;
  const reads = trace(fn);
  const declared = fn.entries?.filter(e=>e.required && ['self','mixed'].includes(e.data));
  const shape = regions.some(r=>r.shape);
  const host = fn.entries?.some(e=>['host','mixed'].includes(e.data));
  const fallback = regions.some(r=>r.generic) || guards.some(g=>g.loading && g.blank);
  const dependent = reads.length || declared?.length || host || guards.some(g=>g.loading);
  const children = dependent ? [...new Set(childShapes(fn))] : [];
  const unconfirmed = declared?.filter(e => {
    const names = [e.shape, e.shapeDefinition, ...e.nestedShapes].filter(x => x && !['default','Skeleton','SkeletonText'].includes(x));
    return !children.some(x => names.some(n => x.includes(n)));
  }).map(e=>e.id+' '+e.role);
  const uncertain = fn.calls.filter(c=>/^use.*(Data|Resource|Query|Load|Fetch|Remote|Catalog|Request|Bootstrap)/.test(c));
  const status = /(?:Shape|Skeleton|SkeletonText)$/.test(name) ? 'no initial wait detected'
    : fallback ? 'generic or blank fallback'
    : unconfirmed?.length ? 'needs review'
    : shape || (host && !declared.length) || (declared?.length && children.length) ? 'shape present'
    : dependent ? guards.length || children.length || regions.length ? 'needs review' : 'no loading branch'
    : uncertain.length ? 'needs review' : 'no initial wait detected';
  const module = file.startsWith('__app_modules/') ? file.split('/').slice(1,3).join('/') : file.split('/').slice(0,2).join('/');
  components.push({module,file,line,name,scope:fn.scope,status,reads,guards,regions,timers,children,
    unresolvedHooks:reads.length ? [] : [...new Set(uncertain)], unconfirmed, entries:fn.entries});
}
function counts(rows) {
  const result = {total:rows.length};
  for (const {status} of rows) result[status] = (result[status] ?? 0)+1;
  return result;
}
const overall = counts(components);
const byModule = Object.fromEntries(Object.entries(Object.groupBy(components,c=>c.module)).map(([k,v])=>[k,counts(v)]));
console.log(overall);
console.log('Required entries',entries.filter(e=>e.required).length,'missing',entries.filter(e=>e.required&&!e.shape).length);
const inventory = census(scans);
console.log('Declared local regions',inventory.regions.length,'contract errors',inventory.errors.length);
if (process.argv.includes('--check') && inventory.errors.length) {
  console.error(inventory.errors.join('\n'));
  process.exitCode = 1;
}
const report = {inventory,overall,byModule,entries,scanned:modules.size,skipped,excluded,components};
report.reviewKeys = reviewKeys(report);
if (process.argv[2] && process.argv[2] !== '--check') writeFileSync(process.argv[2],JSON.stringify(report,null,2)+'\n');
else if (!process.argv.includes('--check')) console.table(byModule);
