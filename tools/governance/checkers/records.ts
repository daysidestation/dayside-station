import { Ajv } from 'ajv';
import { posix } from 'node:path';
import { traverseFast, type Node, type Statement } from '@babel/types';
import { load } from 'js-yaml';
import type { Context, Outcome } from '../types.ts';
import { packageResolver } from './capabilities.ts';
import { statements } from './pilot-source.ts';

const registry = '__contracts/records.yml';
const text = {type:'string',pattern:'\\S'};
type RecordContract = {id:string; test:string; cases:{compatibility:string; recovery:string}};
const fields = {
  version:{const:1}, id:{type:'string',pattern:'^[a-z][a-z0-9.-]*$'},
  compatibility:text, migration:text, recovery:text, test:{type:'string',pattern:'\\.test\\.[cm]?[jt]sx?$'},
  cases:{type:'object',properties:{compatibility:text,recovery:text},required:['compatibility','recovery'],additionalProperties:false},
};
const valid = new Ajv({strict:true}).compile<RecordContract>({
  type:'object', properties:fields, required:Object.keys(fields), additionalProperties:false,
});

const extensions = ['mjs','js','cjs','ts','mts','cts','jsx','tsx'];
const sourceFile = new RegExp('\\.(?:'+extensions.join('|')+')$');
const omit = /(?:\.(?:test|spec|case|stories|d)\.|\/(?:tests?|testing|__tests__|fixtures|vendor|dist|build|node_modules)\/)/;
const adapter = /\/(?:1_)?adapters\/persistence\/(?:.*\/)?Yaml[^/.]+\.mjs$/;
const yamlHelper = /^(?:write|save|append|atomic|replace)\w*ya?ml(?:ToPath|Text|File)?(?:Atomic|Strict)?(?:Async|Result)?$/i;
const fileWrite = /^(?:write|append)(?:Binary|TextFile|File)(?:Atomic|Strict|Exclusive)?(?:Sync|Async)?$/;

function name(node:Node):string {
  if (node.type==='Identifier') return node.name;
  if (node.type==='PrivateName') return node.id.name;
  if (node.type==='StringLiteral') return node.value;
  if (node.type==='MemberExpression' || node.type==='OptionalMemberExpression')
    return node.computed && node.property.type!=='StringLiteral' ? '' : name(node.property);
  return '';
}

// Resolve named re-exports in the candidate tree. A test importing another
// symbol through the same public entry does not exercise this writer.
function writerBindings(ctx: Context, writer: string, file: string, body: Statement[]) {
  const bindings = new Set<string>();
  const alias = packageResolver(ctx);
  const resolve = (from: string, request: string) => request.startsWith('.') ?
    posix.join(posix.dirname(from), request) : request.startsWith('#') ? alias(from, request) : undefined;
  const seen = new Set<string>();
  function exportsWriter(target: string | undefined, symbol: string): boolean {
    if (!target || !ctx.files.has(target) || !sourceFile.test(target)) return false;
    if (target === writer) return true;
    const key = target + '#' + symbol;
    if (seen.has(key)) return false;
    seen.add(key);
    for (const item of statements(ctx,target)) {
      if ((item.type !== 'ExportNamedDeclaration' && item.type !== 'ExportAllDeclaration') ||
          !item.source || item.exportKind === 'type') continue;
      const next = resolve(target,item.source.value);
      if (item.type === 'ExportAllDeclaration') {
        if (symbol !== 'default' && exportsWriter(next,symbol)) return true;
      } else for (const spec of item.specifiers) {
        if (spec.type === 'ExportSpecifier' && spec.exportKind !== 'type' && name(spec.exported) === symbol &&
            exportsWriter(next,name(spec.local))) return true;
      }
    }
    return false;
  }
  for (const item of body) {
    if (item.type !== 'ImportDeclaration' || item.importKind === 'type') continue;
    const target = resolve(file,item.source.value);
    for (const spec of item.specifiers) {
      if (spec.type === 'ImportSpecifier' && spec.importKind === 'type') continue;
      const symbol = spec.type === 'ImportSpecifier' ? name(spec.imported) :
        spec.type === 'ImportDefaultSpecifier' ? 'default' : '*';
      seen.clear();
      if (exportsWriter(target,symbol)) bindings.add(spec.local.name);
    }
  }
  return bindings;
}

// Verify source linkage without loading the writer or executing test code.
// The actual preservation behavior is checked by running these suites in CI.
function evidenceProblems(ctx: Context, writer: string, record: RecordContract) {
  const {test,cases} = record;
  if (cases.compatibility === cases.recovery) return ['Use distinct compatibility and recovery cases.'];
  const body = statements(ctx,test);
  const imported = writerBindings(ctx,writer,test,body);
  if (!imported.size) return ['No import of '+writer+' in '+test+'.'];
  const titles = new Map(Object.values(cases).map(title=>[title,[] as boolean[]]));
  const vitest = new Map<string,string>();
  for (const item of body) {
    if (item.type !== 'ImportDeclaration' || item.source.value !== 'vitest') continue;
    for (const spec of item.specifiers) if (spec.type === 'ImportSpecifier') vitest.set(spec.local.name,name(spec.imported));
  }
  const api = (node: Node) => node.type === 'Identifier' ? vitest.get(node.name) ?? node.name : '';
  const member = (node: Node) => node.type === 'MemberExpression' || node.type === 'OptionalMemberExpression';
  // Follow the constructors, setup hooks and simple local factories used by
  // the owners. A constructor alone cannot demonstrate an attempted write.
  function inspect(node: Node, bindings: Set<string>) {
    let exercised = false, asserted = false;
    function bound(value: Node | null | undefined): boolean {
      if (!value) return false;
      if (value.type === 'Identifier') return bindings.has(value.name);
      if (value.type === 'NewExpression' || value.type === 'CallExpression') return bound(value.callee);
      if (value.type === 'ArrowFunctionExpression') return bound(value.body);
      if (value.type === 'AwaitExpression') return bound(value.argument);
      return member(value) && bound(value.object);
    }
    traverseFast(node, item=>{
      if (item.type === 'VariableDeclarator' && item.id.type === 'Identifier' && bound(item.init)) bindings.add(item.id.name);
      if (item.type === 'AssignmentExpression' && item.left.type === 'Identifier' && bound(item.right)) bindings.add(item.left.name);
      if (item.type !== 'CallExpression' && item.type !== 'OptionalCallExpression') return;
      const {callee} = item;
      if ((callee.type === 'Identifier' && imported.has(callee.name)) || (member(callee) && bound(callee.object)))
        exercised = true;
      if (!member(callee)) return;
      let root = callee.object;
      while (member(root)) root = root.object;
      if ((root.type === 'CallExpression' && api(root.callee) === 'expect') || api(root) === 'assert') asserted = true;
    });
    return exercised && asserted;
  }
  function suite(nodes: Statement[], parent: Set<string>) {
    const bindings = new Set(parent);
    const calls = nodes.flatMap(node=>node.type === 'ExpressionStatement' && node.expression.type === 'CallExpression'
      ? [node.expression] : []);
    for (const node of nodes) if (node.type === 'VariableDeclaration') inspect(node,bindings);
    for (const call of calls) if (['beforeEach','beforeAll'].includes(api(call.callee))) inspect(call,bindings);
    for (const call of calls) {
      const [title, callback] = call.arguments;
      if (callback?.type !== 'FunctionExpression' && callback?.type !== 'ArrowFunctionExpression') continue;
      const fn = api(call.callee);
      if ((fn === 'describe' || fn === 'suite') && callback.body.type === 'BlockStatement') suite(callback.body.body,bindings);
      if ((fn === 'it' || fn === 'test') && title.type === 'StringLiteral')
        titles.get(title.value)?.push(inspect(callback.body,new Set(bindings)));
    }
  }
  suite(body,imported);
  return Object.entries(cases).flatMap(([role,title])=>{
    const found = titles.get(title)!;
    if (found.length !== 1) return [`Expected one active ${role} case named "${title}" in ${test}. Found ${found.length}.`];
    return found[0] ? [] : [`The ${role} case "${title}" in ${test} needs a writer call and an assertion.`];
  });
}

function yamlPath(target?:Node):boolean {
  if (target?.type==='LogicalExpression') return yamlPath(target.right);
  if (target?.type==='ConditionalExpression') return yamlPath(target.consequent) || yamlPath(target.alternate);
  if (target?.type==='CallExpression' && /^(join|resolve)$/.test(name(target.callee)))
    return yamlPath(target.arguments.at(-1));
  const suffix=target?.type==='StringLiteral' ? target.value :
    target?.type==='TemplateLiteral' ? target.quasis.at(-1)?.value.raw : undefined;
  return !!suffix && /\.ya?ml$/i.test(suffix);
}

// Inspect call sites, including aliased imports. A helper can serve several
// callers, and one source may write more than one record. Report it once.
export function yamlWrite(ctx:Context,path:string,directOnly=false):string|undefined {
  if (!/^(?:__app_modules|__capabilities|__backend\/src)\//.test(path) || !sourceFile.test(path) || omit.test(path)) return;
  const source=ctx.read(path);
  if (!/write|save|append|atomic|replaceYa?ml/i.test(source) || !/ya?ml|writeAtomic|\bwrite\b/i.test(source)) return;
  const body=statements(ctx,path,source);
  const imports=new Map<string,string>();
  const serializers=new Set(['yaml','YAML']);
  for (const node of body) {
    if (node.type!=='ImportDeclaration') continue;
    const yaml=node.source.value==='js-yaml' || node.source.value==='yaml';
    for (const spec of node.specifiers) {
      if (spec.type==='ImportSpecifier') {
        const imported=name(spec.imported);
        imports.set(spec.local.name,yaml && /^(dump|stringify)$/.test(imported) ? 'dumpYaml' : imported);
      } else if (yaml) serializers.add(spec.local.name);
    }
  }
  const strictReads=new Set<string>();
  const atomicWrites=new Map<string,string>();
  const defaults=new Map<string,string>();
  const calls=new Map<string,string>();
  const methodOf=(node:Node)=>node.type==='Identifier' ? imports.get(node.name) ?? node.name : name(node);
  let serializer:string|undefined, file:string|undefined, direct:string|undefined;
  for (const node of body) {
    traverseFast(node, call=>{
      // An injected implementation often defaults to a YAML helper. Require
      // both the binding and a call to its local name in this module.
      if (call.type==='ObjectProperty' || call.type==='AssignmentPattern' || call.type==='VariableDeclarator') {
        const key=call.type==='ObjectProperty' ? call.key : call.type==='AssignmentPattern' ? call.left : call.id;
        const value=call.type==='ObjectProperty' ? call.value : call.type==='AssignmentPattern' ? call.right : call.init;
        const fallback=value?.type==='LogicalExpression' ? value.right : value;
        if (fallback && fallback.type!=='StringLiteral' && name(key) && yamlHelper.test(methodOf(fallback)))
          defaults.set(name(key),methodOf(fallback));
      }
      if (call.type!=='CallExpression' && call.type!=='OptionalCallExpression') return;
      const {callee}=call;
      const receiver=callee.type==='MemberExpression' || callee.type==='OptionalMemberExpression' ? name(callee.object) : '';
      const method=methodOf(callee);
      const site=method+'() at line '+call.loc?.start.line;
      calls.set(method,site);
      if (yamlHelper.test(method)) direct ??= site;
      // DataService scopes write YAML even when the relative path has no suffix.
      // On a renamed scope, pair the atomic write with its strict read API.
      if (receiver && /^(?:readStrict|readStrictEntry)$/.test(method)) strictReads.add(receiver);
      if (receiver && /^(?:write|writeAtomic|writeAtomicResult)$/.test(method)) {
        if (/^(user|household|system|content)$/.test(receiver)) direct ??= receiver+'.'+site;
        else if (method!=='write') atomicWrites.set(receiver,site);
      }
      if (method==='dumpYaml' || method==='amendYamlText' || (serializers.has(receiver) && /^(dump|stringify)$/.test(method)))
        serializer ??= site;
      if (fileWrite.test(method)) {
        if (yamlPath(call.arguments[0])) direct ??= site+' with a YAML path';
        file ??= site;
      }
    });
    if (direct) return direct;
  }
  if (directOnly) return;
  for (const [alias,helper] of defaults) if (calls.has(alias)) return calls.get(alias)+' with '+helper+' as a default';
  for (const [receiver,site] of atomicWrites) if (strictReads.has(receiver)) return site+' with a strict read';
  // Serialization can live in a different method from the actual disk write.
  if (file && serializer) return file+' and YAML serialization via '+serializer+' in this module';
}

export function check(ctx:Context): Outcome[] {
  const table=load(ctx.read(registry)) as {version?:unknown;records?:unknown};
  if (table?.version!==1 || !Array.isArray(table.records)) throw new Error('Expected version 1 and records in '+registry);
  const out:Outcome={kind:'record',registered:table.records,discovered:[],findings:[],
    limits:['Counts compare declarations with the record index. Adapter filenames suggest further review. No stored files are read or migrated.']};
  const ids=new Set<string>();
  let candidates=0, declared=0;
  for (const path of ctx.files) {
    if (!/^(?:__app_modules|__capabilities|__backend)\//.test(path)) continue;
    if (path.endsWith('.record.yml')) {
      out.discovered.push(path);
      const siblings=extensions.map(ext=>path.replace(/\.record\.yml$/,'.'+ext)).filter(file=>ctx.files.has(file));
      const writer=siblings[0] ?? path.replace(/\.record\.yml$/,'.mjs');
      const issue=(code:string,message:string,remedy:string) => out.findings.push({path,subject:writer,code,message,remedy});
      let record:unknown;
      try { record=load(ctx.read(path)); }
      catch {
        issue('record-yaml','Could not read this record declaration.','Repair the YAML and check for duplicate keys.');
        continue;
      }
      if (siblings.length!==1) issue('writer',siblings.length ? 'Ambiguous writer.' : 'No matching writer.',
        'Keep the declaration beside exactly one owning JavaScript or TypeScript writer with the same stem.');
      if (!valid(record)) {
        issue('format','Invalid record declaration. '+valid.errors?.[0].message,
          'Specify version 1, id, compatibility, migration, recovery, test and literal cases.compatibility and cases.recovery titles.');
        continue;
      }
      if (ids.has(record.id)) issue('duplicate-id','Duplicate record ID '+record.id,'Give each family a single owner.');
      ids.add(record.id);
      if (!ctx.files.has(record.test)) issue('preservation-test','Missing '+record.test,'Add a test for unreadable data and legacy fields.');
      else if (siblings.length===1) {
        for (const message of evidenceProblems(ctx,writer,record)) issue('preservation-case', message,
          'Import this writer, exercise it in two named cases with assertions and run npm run test:file -- '+record.test+'.');
      }
    } else if (sourceFile.test(path)) {
      const named=adapter.test(path);
      const sibling=path.replace(sourceFile,'.record.yml');
      const changed = ctx.changed?.has(path) || ctx.changed?.has(sibling);
      const evidence=ctx.full || changed ? yamlWrite(ctx,path) : undefined;
      if (evidence) candidates++;
      const stripped = ctx.previous?.files.has(sibling) && !ctx.files.has(sibling);
      if (!named && !evidence && !stripped) continue;
      if (ctx.files.has(sibling)) {
        if (evidence) declared++;
        continue;
      }
      // Check the destination, not a list supplied by the change. A filename
      // or a likely serializer next to an unrelated write remains advisory.
      const added = changed && ctx.previous && evidence && yamlWrite(ctx,path,true) &&
        !(ctx.previous.files.has(path) && yamlWrite(ctx.previous,path,true));
      if (stripped || added) {
        out.findings.push({subject:path, path, code:'writer-contract',
          message: stripped ? 'A writer lost its preservation contract.' : 'New direct YAML writer: '+evidence+'.',
          remedy:'Use an existing writer or declare compatibility, migration, recovery and tested cases in '+sibling+' and register it in '+registry+'.'});
        continue;
      }
      out.findings.push({subject:path,path,advisory:true,code:named?'adapter-review':'writer-review',
        message:evidence ? 'Potential YAML writer without a declaration. Found '+evidence+'.' :
          'Potential YAML adapter without a record declaration.',
        remedy:'Trace the saved data to its owner. For durable records add '+sibling+' and a preservation test, then index the declaration in '+registry+'.'});
    }
  }
  out.limits!.push(ctx.full
    ? `${candidates} potential YAML writer modules in applications, capabilities and backend src, ${declared} with sibling declarations. Static calls and serializer/file-write pairs cannot establish ownership or trace all wrappers.`
    : 'Use --full for JavaScript and TypeScript write calls beyond conventionally named persistence adapters.');
  return [out];
}
